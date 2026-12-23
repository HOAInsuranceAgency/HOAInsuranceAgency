import { accountRelations } from './accountRelations';
import { currentHandoff, invoicePolicyLinks, invoicesForPolicy } from '../../../../shared/handoffFacts';
import { readHandoffBilling } from './handoffFacts';
import type { CommercialPlan } from '../../../../shared/quotePackages';
import { packageAssessment, packageForTracking } from '../../../../shared/quotePackages';
import { agencyDay } from '../../../../shared/agencyTime';
import type { PublishedProposal } from '../../../../shared/proposalClient';
import type { PolicyHandoff } from '../../../../shared/policyHandoff';
import type { BindingRecord } from '../../../../shared/bindingWorkflow';
import type { PackageProgress, HandoffResources } from '../../../../shared/salesProgress';
import { invoiceDisplayStatus } from '../../../../shared/invoicePaymentStatus';
import { dataClient } from './data';
import { get } from './store';
import { accountRows } from './workflow';
import { readCompleteModels } from './completeReads';
import { deliveryAccount, deliveryId } from './businessDeliverySources';
import { verifiedBindingProposal, confirmedBindingChecks } from './bindingWorkflow';
import { proposalKey } from '../proposal-client/store';

/** Read-only operational context. A summary never authorizes binding or closes a task. */
export async function handoffResources(input: Record<string, unknown>): Promise<HandoffResources> {
  const accountId = deliveryId(input.accountId, 'account');
  await deliveryAccount(accountId);
  const client = await dataClient();
  const related = await accountRelations(accountId);
  const [policies, documents, {invoices,lines}] = await Promise.all([
    readCompleteModels(nextToken => related.policies({ nextToken, limit: 100 }), 'relations', 'Could not load policies.'),
    readCompleteModels(nextToken => client.models.Document.listDocumentByEntityId({ entityId: accountId }, { nextToken }), 'relations', 'Could not load linked documents.'),
    readHandoffBilling(accountId),
  ]);
  return { checkedAt: new Date().toISOString(), policies: policies.filter(p => p.accountId === accountId).map(p => ({
    policyId: p.id,
    documents: documents.filter(d => d.entityType === 'ACCOUNT' && d.entityId === accountId &&
      (d.policyId === p.id || d.policyIds?.includes(p.id) || !!p.quoteId && (d.quoteId === p.quoteId || d.quoteIds?.includes(p.quoteId))))
      .map(d => ({ id: d.id, name: d.name, category: d.category ?? null, deliveredAt: d.deliveredAt ?? null, link: d.policyId === p.id || d.policyIds?.includes(p.id) ? `policy:${p.id}` : `quote:${p.quoteId}` })),
    invoices: invoicesForPolicy(p,invoices,lines)
      .map(i => ({ id: i.id, number: i.number ?? null, status: invoiceDisplayStatus(i), dueAt: i.dueAt ?? null,
        shared: new Set(invoicePolicyLinks(i, lines)).size > 1 })),
  })) };
}

export async function packageProgress(input: Record<string, unknown>): Promise<PackageProgress> {
  const accountId = deliveryId(input.accountId, 'account'), optionId = deliveryId(input.optionId, 'package');
  await deliveryAccount(accountId);
  const saved = await get<CommercialPlan>(`commercial:${accountId}`), option = saved?.data.options.find(o => o.id === optionId);
  if (!option || saved?.data.accountId !== accountId) throw new Error('Choose a current package on this account.');
  const pointer = await get<{ proposalId: string }>(`proposal-current:${accountId}:${optionId}`);
  const published = pointer ? await get<PublishedProposal>(proposalKey(pointer.data.proposalId)) : undefined;
  const proposal = published?.data.snapshot.accountId === accountId && published.data.optionId === optionId ? published.data : (await accountRows<PublishedProposal>(accountId,'PROPOSAL_ACCEPTANCE')).filter(p=>!p.data.snapshot.revokedAt&&p.data.alternatives?.some(a=>a.id===optionId)).sort((a,b)=>b.data.snapshot.createdAt.localeCompare(a.data.snapshot.createdAt))[0]?.data;
  const signed=proposal?.signatures.find(s=>s.intent==='BINDING_AUTHORIZATION')?.decision;
  const decision=signed?.packageId && signed.packageId!==optionId ? undefined : signed;
  const chosenBase=option.quoteIds;
  const tracking=packageForTracking(saved.data,option);
  const ids = [...new Set([...tracking.quoteIds,...(decision?.elections.filter(e=>e.choice==='SELECT').flatMap(e=>proposal?.snapshot.options.find(o=>o.id===e.optionId)?.quoteId??[])??[])])];
  const client = await dataClient();
  const related = await accountRelations(accountId);
  const [quotes, policies, handoffs] = await Promise.all([
    readCompleteModels(nextToken => related.quotes({ nextToken, limit: 100 }), 'relations', 'Could not load package quotes.'),
    readCompleteModels(nextToken => related.policies({ nextToken, limit: 100 }), 'relations', 'Could not load bound policies.'),
    accountRows<PolicyHandoff>(accountId, 'POLICY_HANDOFF'),
  ]);
  const billing=handoffs.length ? await readHandoffBilling(accountId) : {invoices:[],lines:[]};
  const carrierNames = new Map<string, string>();
  const carrierIds = [...new Set(quotes.filter(q => q.accountId === accountId && ids.includes(q.id)).map(q => q.carrierId).filter((id): id is string => !!id))];
  for (let start = 0; start < carrierIds.length; start += 5) {
    await Promise.all(carrierIds.slice(start, start + 5).map(async id => {
      const result = await client.models.Carrier.get({ id }, { selectionSet: ['id', 'name'] });
      if (result.errors?.length) throw new Error('Could not verify package carriers.');
      if (result.data?.id === id) carrierNames.set(id, result.data.name);
    }));
  }
  const items: PackageProgress['items'] = [];
  for (const quoteId of ids) {
    const quote = quotes.find(q => q.id === quoteId && q.accountId === accountId);
    const item: PackageProgress['items'][number] = { quoteId, carrierName: quote?.carrierId ? carrierNames.get(quote.carrierId) ?? 'Carrier unavailable' : undefined, lines: quote?.lines?.filter((l): l is NonNullable<typeof l> => !!l) ?? [], optional: !chosenBase.includes(quoteId), stage: 'REVIEW', detail: 'Review this quote before continuing.' };
    const policy = policies.find(p => p.quoteId === quoteId && p.accountId === accountId);
    if (policy) {
      const source = handoffs.find(h => h.data.policyId === policy.id && h.data.accountId === accountId)?.data;
      const handoff = source && currentHandoff(source,policy,billing.invoices,billing.lines);
      const outstanding = handoff?.tasks.filter(t => t.status !== 'DONE').length;
      const pendingNumber = handoff?.policyNumberChange?.status === 'PENDING', discrepancyOpen = !!handoff?.discrepancy && !handoff.discrepancy.resolvedAt;
      Object.assign(item, { policyId: policy.id, policyNumber: policy.policyNumber ?? undefined, outstanding,
        stage: handoff && outstanding === 0 && !pendingNumber && !discrepancyOpen ? 'COMPLETE' : 'HANDOFF',
        detail: pendingNumber ? 'Final policy number awaiting review.' : discrepancyOpen ? 'Resolve the open policy discrepancy.' : handoff ? `${outstanding} outstanding handoff task${outstanding === 1 ? '' : 's'}.` : 'Policy recorded. Review issuance, delivery and billing.' });
    } else if (!quote || !['QUOTED', 'PRESENTED'].includes(quote.status)) {
      item.detail = !quote ? 'The package quote is unavailable.' : quote.status === 'BOUND' ? 'Bound quote has no matching policy record. Administrator review needed.' : 'Review the quote and package terms.';
    } else if (!proposal) {
      item.stage = 'AUTHORIZATION'; item.detail = 'Publish the proposal and obtain acknowledgment and separate binding authorization.';
    } else {
      const binding = await get<BindingRecord>(`binding:${quoteId}`);
      try {
        if (binding?.data.accountId === accountId && binding.data.state === 'CONFIRMED') {
          await confirmedBindingChecks(accountId, quoteId);
          item.stage = 'POLICY'; item.detail = 'Carrier confirmation recorded. Continue through the reviewed binding action.';
        } else {
          await verifiedBindingProposal(accountId, quoteId, proposal.snapshot.id);
          if (binding?.data.accountId === accountId && binding.data.proposalId === proposal.snapshot.id && binding.data.sourceFingerprint === proposal.snapshot.sourceFingerprint) {
            item.stage = 'CONFIRMATION'; item.detail = 'Request recorded. Await carrier confirmation.'; item.followUpAt = binding.data.followUpAt;
          } else { item.stage = 'REQUEST'; item.detail = 'Client authorization complete. Send the carrier request and confirm it was sent.'; }
        }
      } catch (error) { item.stage = 'AUTHORIZATION'; item.detail = error instanceof Error ? error.message : 'Refresh and review client authorization.'; }
    }
    items.push(item);
  }
  return { name: option.name, selected: saved.data.selectedOptionId === optionId,
    coverageProblems: packageAssessment(saved.data, tracking, quotes, agencyDay(new Date().toISOString())).problems,
    items, checkedAt: new Date().toISOString() };
}
