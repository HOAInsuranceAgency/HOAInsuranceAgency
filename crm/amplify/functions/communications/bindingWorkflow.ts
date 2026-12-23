import {bindingApplication,checkElectronicReturn} from '../../../../shared/carrierApplication';
import {proposalDownload} from '../proposal-client/store';
import { eligibleApplicationReturn, distinctApplicationReturn } from '../../../../shared/bindingWorkflow';
import {packageTerms, type PackageQuote} from '../../../../shared/quotePackages';
import {selectedProposalQuotes} from '../../../../shared/proposalComparison';
import {archiveEvidence,readEvidencePdf,archivedEvidenceDownload} from './archivedEvidence';
import type {AttachedEvidence} from '../../../../shared/documentEvidence';
import {readWorkflowSettings} from './salesWorkflowSettings';
import type { PublishedProposal } from '../../../../shared/proposalClient';
import { sentRequestReference, type BindingRecord, type BindingContext } from '../../../../shared/bindingWorkflow';
import { acceptanceReadiness } from '../../../../shared/proposalAcceptance';
import { SALES_WORKFLOW_SETTINGS_KEY } from '../../../../shared/salesWorkflowSettings';
import { internalDeadline, externalDeadline, bindingWindow } from '../../../../shared/salesWorkflowCalendar';
import { currentProposal, proposalKey } from '../proposal-client/store';
import { get, row, put, check, absent, audit, commit, type Write } from './store';
import { dataClient } from './data';
import { accountRows } from './workflow';
import { deliveryId,allowedDocument } from './businessDeliverySources';

type ArchivedBinding = { previous:BindingRecord; replacedAt:string };
function selectedQuote(p: PublishedProposal, quoteId: string) {
  const decision=p.signatures.find(s=>s.intent==='BINDING_AUTHORIZATION')?.decision;
  return !!decision && selectedProposalQuotes(p,decision).some(q=>q.id===quoteId);
}
/** Validate stored signatures, never a staff assertion of client consent. */
export async function verifiedBindingProposal(accountId: string, quoteId: string, proposalId: string, authorizedAt=new Date().toISOString(), observeQuote?: (id:string, quote:Record<string,unknown>)=>void) {
  const p = await get<PublishedProposal>(proposalKey(proposalId));
  if (!p || p.data.snapshot.accountId !== accountId) throw new Error('Choose a signed proposal on this account.');
  const pointer = await get<{proposalId:string}>(`proposal-current:${accountId}:${p.data.optionId}`);
  if (!pointer || pointer.data.proposalId !== proposalId) throw new Error('Use the current proposal version.');
  const current = await currentProposal(p, observeQuote), readiness = acceptanceReadiness(p.data.snapshot, p.data.signatures, current.fingerprint, authorizedAt);
  if (!readiness.authorizedToRequestBinding) throw new Error(readiness.problems.join(' '));
  if (!selectedQuote(p.data, quoteId)) throw new Error('The client did not select this coverage.');
  return { proposal:p, checks:[check(p),check(pointer),absent(`deleted-account:${accountId}`),...current.checks] };
}
export async function confirmedBindingChecks(accountId: string, quoteId: string) {
  const binding = await get<BindingRecord>(`binding:${quoteId}`);
  if (!binding || binding.data.accountId !== accountId || binding.data.state !== 'CONFIRMED') throw new Error('Record the binding request and carrier confirmation before creating the policy.');
  const sources = new Map<string,Record<string,unknown>>();
  const verified = await verifiedBindingProposal(accountId,quoteId,binding.data.proposalId,binding.data.confirmedAt,
    (id,quote)=>sources.set(id,quote));
  const p=verified.proposal.data, s=p.snapshot;
  if(verified.proposal.data.applications?.some(f=>f.quoteId===quoteId)&&!binding.data.signedApplication)
    throw new Error('Verify the signed carrier application for this quote.');
  const electronic=p.applications?.find(f=>f.quoteId===quoteId&&f.electronic);
  if(electronic&&(!electronic.signed||electronic.signed.pdfSha256!==binding.data.signedApplication?.archive.sha256))
    throw new Error('The signed carrier application no longer matches this request.');
  if (binding.data.proposalVersion !== s.version || binding.data.sourceFingerprint !== s.sourceFingerprint || binding.data.effectiveAt !== s.requestedEffectiveAt || !binding.data.confirmationEvidence) throw new Error('The carrier confirmation must match the current client-authorized terms and effective time.');
  const authorization=p.signatures.find(r=>r.intent==='BINDING_AUTHORIZATION')!;
  const selected=selectedProposalQuotes(p,authorization.decision);
  const optionalIds=new Set((p.optionalQuotes??[]).map(q=>q.id));
  const declined = new Set(authorization.decision.elections.filter(e=>e.choice==='DECLINE')
    .map(e=>s.options.find(o=>o.id===e.optionId)?.quoteId??e.optionId));
  const selection={
    selectedOptionId:authorization.decision.packageId,
    selectedAt:authorization.signedAt,
    selectedOptionalQuoteIds:selected.filter(q=>optionalIds.has(q.id)).map(q=>q.id),
    declinedOptionalQuoteIds:[...optionalIds].filter(id=>declined.has(id)),
    selectedTerms:Object.fromEntries(selected.map(q=>{
      const source=sources.get(q.id);
      if(!source)throw new Error('Review the signed quote before recording this policy.');
      return [q.id,packageTerms(source as unknown as PackageQuote)];
    })),
  };
  return { checks:[check(binding),...verified.checks], binding:binding.data, selection };
}
const evidence = (value:unknown) => { if(typeof value!=='string'||!value.trim()||value.trim().length>2000)throw new Error('Record the carrier message, document or confirmation reference (up to 2,000 characters).');return value.trim(); };
export async function bindingWorkflowOperation(operation:string,input:Record<string,unknown>,actor:string) {
  const accountId=deliveryId(input.accountId,'account'),quoteId=deliveryId(input.quoteId,'quote');
  const q=(await (await dataClient()).models.Quote.get({id:quoteId})).data;
  if(!q||q.accountId!==accountId)throw new Error('Choose a quote on this account.');
  const previous=await get<BindingRecord>(`binding:${quoteId}`);
  if(operation==='bindingEvidenceDocument'){
    if(input.historyVersion!==undefined){
      const version=input.historyVersion;
      if(typeof version!=='number'||!Number.isSafeInteger(version)||version<1)throw new Error('Choose a previous carrier record.');
      const saved=await get<ArchivedBinding>(`binding-history:${quoteId}:${version}`);
      const prior=saved?.data.previous;
      const pdf=input.intent==='REQUEST'?prior?.requestDocument:input.intent==='CONFIRMATION'?prior?.confirmationDocument:undefined;
      if(saved?.kind!=='BINDING_HISTORY'||saved.accountId!==accountId||prior?.accountId!==accountId||prior.quoteId!==quoteId||!pdf)
        throw new Error('Choose retained carrier evidence on this quote.');
      return {url:await archivedEvidenceDownload(accountId,pdf.archive)};
    }
    if(input.intent==='APPLICATION'){
      const verified=await verifiedBindingProposal(accountId,quoteId,deliveryId(input.proposalId,'proposal'));
      const signed=verified.proposal.data.applications?.find(f=>f.quoteId===quoteId)?.signed;
      if(!signed)throw new Error('This policy is still waiting for a signed application.');
      return {url:await proposalDownload(signed.pdfKey)};
    }
    const source=input.intent==='REQUEST'?previous?.data.requestDocument:input.intent==='CONFIRMATION'?previous?.data.confirmationDocument:undefined;
    if(previous?.data.accountId!==accountId||!source)throw new Error('Choose retained carrier evidence on this quote.');
    return {url:await archivedEvidenceDownload(accountId,source.archive)};
  }
  if(operation==='bindingWorkflow') {
    const proposals:BindingContext['proposals']=[];
    for(const p of await accountRows<PublishedProposal>(accountId,'PROPOSAL_ACCEPTANCE')) {
      if(p.data.snapshot.revokedAt||!Object.hasOwn(p.data.materialTerms,quoteId))continue;
      let problems:string[]=[];
      try {await verifiedBindingProposal(accountId,quoteId,p.data.snapshot.id,previous?.data.state==='CONFIRMED'&&previous.data.proposalId===p.data.snapshot.id?previous.data.confirmedAt:undefined);}catch(error){problems=[(error as Error).message];}
      const app=bindingApplication(p.data,quoteId);
      if(!problems.length&&app.applicationSigner&&!app.applicationRecordId)problems.push('Waiting for '+app.applicationSigner+' to sign the separate carrier application using their proposal link.');
      proposals.push({...app,id:p.data.snapshot.id,reference:p.data.snapshot.reference,version:p.data.snapshot.version,ready:!problems.length,problems,effectiveAt:p.data.snapshot.requestedEffectiveAt,requestedTimezone:p.data.snapshot.requestedTimezone});
    }
    const {settings}=await readWorkflowSettings();
    const history=(await accountRows<ArchivedBinding>(accountId,'BINDING_HISTORY'))
      .filter(r=>r.accountId===accountId&&r.data.previous.accountId===accountId&&r.data.previous.quoteId===quoteId)
      .map(({id,data})=>({version:Number(id.split(':').pop()),replacedAt:data.replacedAt,
        proposalVersion:data.previous.proposalVersion,requestPdf:!!data.previous.requestDocument,
        confirmationPdf:!!data.previous.confirmationDocument}))
      .sort((a,b)=>b.version-a.version);
    return {version:previous?.version??0,history,binding:previous?.data??null,proposals,timing:{...bindingWindow(new Date().toISOString(),settings),timezone:settings.timezone}};
  }
  if(!['QUOTED','PRESENTED'].includes(q.status))throw new Error('Choose an open reviewed quote.');
  if(input.version!==(previous?.version??0))throw new Error('Binding information changed. Refresh before saving.');
  if(input.requirementsReviewed!==true)throw new Error('Review carrier requirements and confirm they are satisfied.');
  const proposalId=deliveryId(input.proposalId,'proposal'),verified=await verifiedBindingProposal(accountId,quoteId,proposalId),s=verified.proposal.data.snapshot,at=new Date().toISOString();
  let data:BindingRecord;const checks:Write[]=[...verified.checks];
  if(operation==='recordBindingRequest' && previous?.data.state==='CONFIRMED'){
    if(previous.data.accountId!==accountId||previous.data.quoteId!==quoteId||previous.data.proposalId===proposalId)
      throw new Error('A carrier confirmation is already recorded. Review the existing binding before starting another request.');
    if(input.replaceConfirmedProposalId!==previous.data.proposalId)
      throw new Error('Review the previous confirmation and resolve it with the carrier before recording a replacement request.');
    // Keep the immutable prior record, including its original evidence links. The version
    // guard on the current record and this insert must both succeed in one transaction.
    checks.push(put(row('BINDING_HISTORY',`binding-history:${quoteId}:${previous.version}`,{
      previous:previous.data,replacedBy:actor,replacedAt:at,replacementProposalId:proposalId,
    },{accountId})));
  }else if(input.replaceConfirmedProposalId!==undefined)throw new Error('The prior confirmation changed. Refresh before saving.');
  const form=operation==='recordBindingRequest'?verified.proposal.data.applications?.find(f=>f.quoteId===quoteId):undefined;
  let attachment:AttachedEvidence|undefined;
  if(form?.electronic){
    const signed=checkElectronicReturn(verified.proposal.data,form,input);
    const source=await readEvidencePdf(signed.pdfKey);
    if(source.sha256!==signed.pdfSha256)throw new Error('The signed application could not be verified.');
    attachment={documentId:signed.id,documentName:'Electronically signed carrier application.pdf',
      documentVersion:signed.signedAt,archive:await archiveEvidence(accountId,'carrier',signed.pdfKey,source)};
  }else if(input.documentId){
    const documentId=deliveryId(input.documentId,'carrier evidence'),result=await (await dataClient()).models.Document.get({id:documentId}),document=result.data;
    if(result.errors?.length||!document||!allowedDocument(document,accountId,true)||document.updatedAt!==input.documentVersion)throw new Error('Select and review the current carrier PDF on this account.');
    if(form&&!eligibleApplicationReturn(document,quoteId))throw new Error('Choose the signed return for this policy, or upload it here.');
    const source=await readEvidencePdf(document.s3Key);
    if(form && (input.applicationVerified!==true || !distinctApplicationReturn(verified.proposal.data.applications!,documentId,source.sha256)))
      throw new Error('Attach and verify the separately signed carrier application before recording the request.');
    attachment={documentId,documentName:document.name,documentVersion:document.updatedAt,archive:await archiveEvidence(accountId,'carrier',document.s3Key,source)};
    checks.push({ConditionCheck:{TableName:process.env.DOCUMENT_TABLE!,Key:{id:documentId},ConditionExpression:'updatedAt = :at',ExpressionAttributeValues:{':at':document.updatedAt}}});
  }

  if(operation==='recordBindingRequest') {
    if(form&&!attachment)
      throw new Error('Attach and verify the separately signed carrier application before recording the request.');
    const {saved:settings,settings:values}=await readWorkflowSettings();
    checks.push(settings?check(settings):absent(SALES_WORKFLOW_SETTINGS_KEY));
    const carrierDeadlineAt=input.carrierDeadlineAt?externalDeadline(String(input.carrierDeadlineAt)).dueAt:undefined;
    const internalDueAt=internalDeadline(at,values.deadlines.bindingFollowUp,values).dueAt;
    data={accountId,quoteId,proposalId,proposalVersion:s.version,sourceFingerprint:s.sourceFingerprint,state:'REQUESTED',requestedAt:at,requestedBy:actor,requestEvidence:typeof input.evidence === "string" && input.evidence.trim() ? evidence(input.evidence) : sentRequestReference(s.reference,s.version,quoteId,at),...(attachment?{requestDocument:attachment,...(form?{signedApplication:attachment}:{})}:{}),requirementsReviewed:true,...(carrierDeadlineAt?{carrierDeadlineAt}:{}),followUpAt:carrierDeadlineAt&&Date.parse(carrierDeadlineAt)<Date.parse(internalDueAt)?carrierDeadlineAt:internalDueAt};
  }else if(operation==='recordCarrierConfirmation') {
    if(!previous||previous.data.state!=='REQUESTED'||previous.data.proposalId!==proposalId||previous.data.sourceFingerprint!==s.sourceFingerprint)throw new Error('Record a carrier request for the current signed terms first.');
    if(input.effectiveAt!==s.requestedEffectiveAt)throw new Error('A different effective time requires updated client authorization.');
    data={...previous.data,state:'CONFIRMED',confirmedAt:at,confirmedBy:actor,confirmationEvidence:evidence(input.evidence),...(attachment?{confirmationDocument:attachment}:{}),effectiveAt:s.requestedEffectiveAt};
  }else throw new Error('Unknown binding action.');
  const next=row('BINDING_WORKFLOW',`binding:${quoteId}`,data,{accountId,previous});
  await commit([...checks,put(next,previous),audit(accountId,actor,data.state==='REQUESTED'?'Recorded carrier binding request':'Recorded carrier binding confirmation',{quoteId,proposalId,previous:previous?.data??null,next:data})]);
  return {version:next.version,binding:data,proposals:[]};
}
