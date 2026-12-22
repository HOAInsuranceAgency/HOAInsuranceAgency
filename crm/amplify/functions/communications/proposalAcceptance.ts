import {checkReplacement,programStatus} from '../../../../shared/proposalProgram';
import {PROGRAM_WORDING_VERSION} from '../../../../shared/proposalAcceptance';
import {applicationHistory,pendingApplicationSigners} from '../../../../shared/carrierApplication';
import {freezeApplications} from './proposalSources';
import {assertProposalContactCurrent} from '../../../../shared/proposalDesign';
import {quotePropertyScheduleChecks} from './quotePropertySchedule';
import { proposalRequestOptions } from '../../../../shared/proposalPreparation';
import { loadOptionalProposalQuotes, resolveProposalInformation } from './proposalPreparation';
import {loadProposalComparison} from './proposalComparison';
import {accountRows} from './workflow';
import { randomBytes, randomUUID } from 'node:crypto';
import { signerChoicesDiffer, acceptanceExpiry, acceptanceWording, ACCEPTANCE_WORDING_VERSION, type ProposalSigner } from '../../../../shared/proposalAcceptance';
import type { PublishedProposal,PaperProposalPacket } from '../../../../shared/proposalClient';
import { agencyClock } from '../../../../shared/salesWorkflowCalendar';
import { proposalEffectiveInstant } from '../../../../shared/proposalTime';
import { readWorkflowSettings } from './salesWorkflowSettings';
import { DEFAULT_SALES_WORKFLOW_SETTINGS, SALES_WORKFLOW_SETTINGS_KEY } from '../../../../shared/salesWorkflowSettings';
import { get, row, put, commit, absent, check, audit, hash, type Write } from './store';
import { deliveryId, deliverySourceChecks } from './businessDeliverySources';
import { readProposalDesign, proposalDesignChecks } from './proposalDesign';
import { createBusinessProposalPdf } from './businessProposalPdf';
import { materialFingerprint, proposalKey, writeProposalPdf, proposalDownload } from '../proposal-client/store';
export function parseProposalSigners(value: unknown): ProposalSigner[] {
  if (!Array.isArray(value) || !value.length || value.length > 8) throw new Error('Choose one to eight required signers.');
  const result = value.map((v, index) => {
    if (!v || typeof v !== 'object') throw new Error('Review the signers.');
    const c = v as Record<string, unknown>;
    for (const field of ['name', 'email', 'authorityBasis']) if (typeof c[field] !== 'string' || !String(c[field]).trim() || String(c[field]).length > 250 || /[\r\n]/.test(String(c[field]))) throw new Error('Record each signer’s name, email and authority basis.');
    const email = String(c.email).trim().toLowerCase();
    if (!/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(email)) throw new Error('Use a valid individual signer email.');
    return { id: `signer-${index + 1}`, name: String(c.name).trim(), email, authorityBasis: String(c.authorityBasis).trim(), required: true };
  });
  if (new Set(result.map(s => s.email)).size !== result.length) throw new Error('Each signer needs a separate email address.');
  return result;
}
export async function proposalAcceptanceOperation(operation: string, input: Record<string, unknown>, actor: string, admin: boolean) {
  const accountId = deliveryId(input.accountId, 'account'), optionId = deliveryId(input.optionId, 'package');
  if(operation==='proposalAcceptanceDocument'){
    const stored=await get<PublishedProposal>(proposalKey(deliveryId(input.proposalId,'proposal')));
    if(!stored||stored.data.snapshot.accountId!==accountId||stored.data.optionId!==optionId)throw new Error('Choose a proposal on this account.');
    if(input.paperPacketId){const packet=await get<PaperProposalPacket>(`paper-packet:${deliveryId(input.paperPacketId,'paper packet')}`);if(!packet||packet.accountId!==accountId||packet.data.proposalId!==stored.data.snapshot.id)throw new Error('Choose a paper packet on this proposal.');return {url:await proposalDownload(packet.data.pdfKey)};}
    const record=input.recordId?stored.data.signatures.find(s=>s.id===input.recordId)??stored.data.applications?.find(f=>f.signed?.id===input.recordId)?.signed:undefined;
    if(input.recordId&&!record)throw new Error('Choose a retained signed record.');
    // Expired or withdrawn versions retain their original records for staff and paper copies.
    return {url:await proposalDownload(record?.pdfKey??stored.data.pdfKey)};
  }
  const describe=(p:PublishedProposal)=>({programDecline:p.snapshot.programDecline,removalRequest:p.snapshot.removalRequest,pendingApplications:pendingApplicationSigners(p),applicationRecords:applicationHistory(p),id:p.snapshot.id,choicesDiffer:signerChoicesDiffer(p.snapshot,p.signatures),reference:p.snapshot.reference,version:p.snapshot.version,expiresAt:p.snapshot.expiresAt,revokedAt:p.snapshot.revokedAt,signers:p.snapshot.signers,signatures:p.signatures.map(s=>({id:s.id,signerId:s.signerId,intent:s.intent,signedAt:s.signedAt}))});
  if(operation==='proposalAcceptanceHistory')return {proposals:(await accountRows<PublishedProposal>(accountId,'PROPOSAL_ACCEPTANCE')).filter(p=>p.data.optionId===optionId).map(p=>describe(p.data)).sort((a,b)=>b.version-a.version)};
  if(operation==='proposalAcceptance' && input.programStatusOnly===true){
    const plan=await get<import('../../../../shared/quotePackages').CommercialPlan>('commercial:'+accountId);
    if(plan&&plan.data.accountId!==accountId)throw new Error('Proposal account mismatch.');
    const rows=await Promise.all((plan?.data.options??[]).map(async option=>{
      const pointer=await get<{proposalId:string}>(`proposal-current:${accountId}:${option.id}`);
      if(!pointer)return [];
      const current=await get<PublishedProposal>(proposalKey(pointer.data.proposalId));
      if(!current||current.data.snapshot.accountId!==accountId||current.data.optionId!==option.id)throw new Error('Review the current proposal on this account.');
      return programStatus(current.data);
    }));
    return {version:0,proposal:null,programs:rows.flat()};
  }
  const pointerId = `proposal-current:${accountId}:${optionId}`, pointer = await get<{ proposalId: string }>(pointerId);
  const previous = pointer ? await get<PublishedProposal>(proposalKey(pointer.data.proposalId)) : undefined;
  if (previous && previous.data.snapshot.accountId !== accountId) throw new Error('Proposal account mismatch.');
  const summary = () => ({ version: pointer?.version ?? 0, proposal: previous ? describe(previous.data) : null });
  if (operation === 'proposalAcceptance') return {...summary(), timezone:(await readWorkflowSettings()).settings.timezone};
  if (input.version !== (pointer?.version ?? 0)) throw new Error('The proposal changed. Refresh before continuing.');
  if (operation === 'revokeProposalAcceptance') {
    if (!previous) throw new Error('No proposal is available to withdraw.');
    if (previous.data.signatures.length && !admin) throw new Error('An administrator must withdraw a proposal after signing starts.');
    const next = row('PROPOSAL_ACCEPTANCE', previous.id, { ...previous.data, snapshot: { ...previous.data.snapshot, revokedAt: new Date().toISOString() } }, { accountId, previous });
    await commit([put(next, previous), ...(pointer ? [check(pointer)] : []), audit(accountId, actor, 'Withdrew proposal acceptance', { proposalId: previous.data.snapshot.id })]);
    return { ...summary(), proposal: { ...summary().proposal!, revokedAt: next.data.snapshot.revokedAt } };
  }
  if (operation !== 'publishProposalAcceptance' || input.reviewed !== true) throw new Error('Review the proposal and signer details before creating client links.');
  if (previous?.data.signatures.length && !admin) throw new Error('An administrator must replace a proposal after signing starts.');
  const signers = parseProposalSigners(input.signers);
  const {source,alternatives}=await loadProposalComparison(accountId,optionId,input.alternativeOptionIds);
  if (source.quotes.length > 12) throw new Error('Use up to 12 base quotes for one client acceptance.');
  const superseded: {proposal:NonNullable<typeof previous>;pointer:NonNullable<typeof pointer>}[]=[];
  for(const a of alternatives.filter(a=>a.id!==optionId)){
    const oldPointer=await get<{proposalId:string}>(`proposal-current:${accountId}:${a.id}`);
    const old=oldPointer?await get<PublishedProposal>(proposalKey(oldPointer.data.proposalId)):undefined;
    if(old&&oldPointer&&!old.data.snapshot.revokedAt){
      if(old.data.snapshot.accountId!==accountId)throw new Error('Proposal account mismatch.');
      if(old.data.signatures.length&&!admin)throw new Error('An administrator must replace a proposal after signing starts.');
      superseded.push({proposal:old,pointer:oldPointer});
    }
  }
  const designState = await readProposalDesign(accountId, optionId);
  assertProposalContactCurrent(input.reviewedContact,designState.design);
  if (input.templateVersion !== designState.design.templateVersion || input.designVersion !== designState.design.version) throw new Error('The proposal design changed. Preview the current version.');
  const calendar = await readWorkflowSettings(), requestedTimezone = calendar.settings.timezone;
  const now = new Date().toISOString(), today = agencyClock(now,calendar.settings).date;
  const preparation = designState.design.customization.preparation;
  const prepared = await resolveProposalInformation(source,preparation,alternatives.map(a=>a.id));
  const optional = await loadOptionalProposalQuotes(source,preparation?.optionalQuoteIds ?? input.optionalQuoteIds);
  if(previous?.data.snapshot.singleProgram&&!preparation?.program)throw new Error('Review and save one revised program before issuing new links.');
  checkReplacement(previous?.data,[...source.quotes,...optional.optionalQuotes].map(q=>q.id));
  const optionalQuotes = optional.optionalQuotes, extraChecks = [...optional.checks,...prepared.checks,...await quotePropertyScheduleChecks(accountId,[...source.quotes,...optional.optionalQuotes],prepared.checks)];
  const materialTerms = Object.fromEntries(Object.entries(source.quoteTerms).map(([id, value]) => { const parsed = JSON.parse(value); return [id, JSON.stringify({ terms: parsed.terms, offerExpiresAt: parsed.offerExpiresAt ?? null })]; }));
  Object.assign(materialTerms,optional.materialTerms);
  const requestedDate = String(input.requestedDate ?? ''), requestedTime = String(input.requestedTime ?? '');
  if (source.quotes.some(q => q.effectiveDate !== requestedDate)) throw new Error('The requested effective date must match the reviewed quotes.');
  if ((input.reviewedTimezone ?? DEFAULT_SALES_WORKFLOW_SETTINGS.timezone) !== requestedTimezone) throw new Error('The agency timezone changed. Refresh signing status and review the effective time before publishing.');
  const requestedEffectiveAt = proposalEffectiveInstant(requestedDate, requestedTime, requestedTimezone);
  const unquoted = preparation ? [] : input.unquotedOptions ?? [];
  if (!Array.isArray(unquoted) || unquoted.length > 9 || unquoted.some(v => typeof v !== 'string' || !v.trim() || v.length > 100)) throw new Error('Name up to nine unquoted coverage options.');
  const dates = [...source.quotes, ...optionalQuotes].map(q => q.offerExpiresAt);
  if (dates.some(v => !v)) throw new Error('Record each carrier’s offer expiration before requesting signatures.');
  const base = process.env.SITE_BASE_URL; if (!base || !/^https:\/\//.test(base)) throw new Error('Client website address is not configured.');
  const id = randomUUID(), version = (pointer?.version ?? 0) + 1, reference = `HOA-${id.slice(0, 8).toUpperCase()}`;
  const offerExpiresAt = dates.map(date => acceptanceExpiry(new Date(Date.parse(`${date}T12:00:00Z`) - 86400000).toISOString(), [date!],requestedTimezone)).sort()[0];
  const snapshot: PublishedProposal['snapshot'] = { id, reference, version, accountId, sourceFingerprint: materialFingerprint(materialTerms), createdAt: now, expiresAt: acceptanceExpiry(now, dates as string[],requestedTimezone), offerExpiresAt, ...(preparation?.program?{singleProgram:true}:{}),wordingVersion: preparation?.program?PROGRAM_WORDING_VERSION:ACCEPTANCE_WORDING_VERSION, packageIds: alternatives.map(a=>a.id), signers, requestedEffectiveAt, requestedTimezone,
    options: [...optionalQuotes.map(q => ({ id: q.id, quoteId: q.id, label: `${q.carrierName} - ${q.lines.join(', ')}`, quoted: true })), ...proposalRequestOptions(preparation), ...unquoted.map((label, i) => ({ id: `unquoted-${i}`, label: String(label).trim(), quoted: false }))] };
  const pdfKey = `proposals/${accountId}/${id}/proposal.pdf`;
  const data: PublishedProposal = { ...(preparation?.applications?.length?{applications:await freezeApplications(accountId,id,preparation.applications,signers,input.applicationSigners)}:{}), information:prepared.information, snapshot, alternatives, accountName: source.account.legalName || source.account.name, packageName: source.packageName!, optionId, quotes: source.quotes, optionalQuotes, materialTerms, design: designState.design, wording: acceptanceWording({singleProgram:!!preparation?.program, association: source.account.legalName || source.account.name, reference, version, date: today, agency: 'HOA Insurance Agency' }), pdfKey, signatures: [], withdrawnSignerIds: [] };
  if (Buffer.byteLength(JSON.stringify(data)) > 190000) throw new Error('This proposal is too large for client signing. Split it into smaller reviewed packages.');
  const pdf = await createBusinessProposalPdf({ account: source.account, packageName: source.packageName!, requiredLines: source.requiredLines, quotes: source.quotes, alternatives, optionalQuotes, information:prepared.information, timezone:requestedTimezone, reference, preparedAt: now, design: designState.design });
  await writeProposalPdf(pdfKey, pdf.bytes);
  const links = signers.map(signer => ({ signerId: signer.id, name: signer.name, token: randomBytes(32).toString('base64url') }));
  const writes: Write[] = [calendar.saved ? check(calendar.saved) : absent(SALES_WORKFLOW_SETTINGS_KEY), absent(`deleted-account:${accountId}`), ...deliverySourceChecks(source), ...extraChecks, ...proposalDesignChecks(accountId, optionId, designState), put(row('PROPOSAL_ACCEPTANCE', proposalKey(id), data, { accountId })), put(row('PROPOSAL_CURRENT', pointerId, { proposalId: id }, { accountId, previous: pointer }), pointer),
    ...links.map(link => put(row('PROPOSAL_TOKEN', `proposal-token:${hash(link.token)}`, { proposalId: id, signerId: link.signerId }, { accountId }))), audit(accountId, actor, 'Created version-specific proposal signing links', { proposalId: id, version, signerCount: signers.length })];
  if (previous) writes.push(put(row('PROPOSAL_ACCEPTANCE', previous.id, { ...previous.data, snapshot: { ...previous.data.snapshot, revokedAt: now } }, { accountId, previous }), previous));
  for(const old of superseded){writes.push(check(old.pointer),put(row('PROPOSAL_ACCEPTANCE',old.proposal.id,{...old.proposal.data,snapshot:{...old.proposal.data.snapshot,revokedAt:now}},{accountId,previous:old.proposal}),old.proposal));}
  await commit(writes);
  return { version, proposal: { id, reference, version, expiresAt: snapshot.expiresAt, signers, signatures: [] }, links: links.map(({ token, ...link }) => ({ ...link, url: `${base.replace(/\/$/, '')}/proposal/#token=${token}` })) };
}
