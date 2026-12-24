import { ipfsFinancedCents, usesIpfs } from './ipfsCollection';
import type { HandoffTask, PolicyHandoff } from './policyHandoff';
import { invoiceDisplayStatus, isNonpayableAdjustmentStatement } from './invoicePaymentStatus';

export type PolicyKey = { id:string; accountId?:string|null; quoteId?:string|null; commissionSnapshotId?:string|null; billType?:string|null; clientBillingSelected?:boolean|null; brokerFee?:number|null;
  ipfsAmountFinanced?:number|null; ipfsAgreementRef?:string|null; ipfsConfirmedAt?:string|null; ipfsConfirmedBy?:string|null;
};
export type BillingRow = {
  id:string; accountId?:string|null; policyId?:string|null; quoteId?:string|null;
  groupedPolicyIds?:readonly (string|null)[]|null; number?:string|null;
  dueAt?:string|null; sentAt?:string|null; status?:string|null; stripePaymentIntentId?:string|null;
};
export type LineLink = {accountId?:string|null; invoiceId?:string|null; policyId?:string|null};

export function invoicePolicyLinks(invoice:BillingRow, lines:LineLink[]) {
  return [invoice.policyId, ...(invoice.groupedPolicyIds ?? []),
    ...lines.filter(l=>l.accountId===invoice.accountId && l.invoiceId===invoice.id).map(l=>l.policyId)].filter(Boolean);
}

export function invoicesForPolicy<T extends BillingRow>(policy:PolicyKey, invoices:T[], lines:LineLink[]): T[] {
  if (!policy.accountId) return [];
  return invoices.filter(invoice=>{
    if (invoice.accountId!==policy.accountId) return false;
    const links = invoicePolicyLinks(invoice, lines);
    // Before binding the quote may be the only anchor. Explicit policy links take precedence.
    return links.length ? links.includes(policy.id) : !!policy.quoteId && invoice.quoteId===policy.quoteId;
  });
}

export const automaticTask = (id:HandoffTask['id']) => id==='commissionSetup'||id==='invoicePreparation';

export function activityReference(task:HandoffTask, status:string, policy:string, at:string, note:string) {
  if (note.length>2000) throw new Error('Use a note of up to 2,000 characters.');
  if (task.id==='discrepancyTriage' && status==='DONE' && !note) throw new Error('Describe how the discrepancy was resolved.');
  return note || [policy, task.label, status==='DONE'?'Completed':status==='WAITING'?'Waiting':'Reopened', at].join(' · ');
}

// Binding records these fields together after confirming the agreement and down payment.
// Never expose the agreement reference or staff identifier in handoff display text.
function confirmedIpfs(policy:PolicyKey):boolean {
  if (policy.billType!=='AGENCY' || !policy.ipfsAgreementRef?.trim() ||
      !policy.ipfsConfirmedBy?.trim() || !Number.isFinite(Date.parse(policy.ipfsConfirmedAt ?? ''))) return false;
  try { return ipfsFinancedCents(policy.ipfsAmountFinanced)>0; } catch { return false; }
}

function paymentIssue(invoice: BillingRow) {
  return ['PAYMENT_FAILED','REFUNDED','REVERSED'].includes(invoiceDisplayStatus(invoice));
}

function paymentFollowUp(open: BillingRow[]) {
  const dueOn = open.flatMap(i=>i.dueAt?[i.dueAt]:[]).sort()[0];
  // Only actual issue evidence starts follow-up on due-upon-receipt work.
  const issuedAt = open.flatMap(i=>!i.dueAt && i.sentAt && Number.isFinite(Date.parse(i.sentAt))
    ? [new Date(i.sentAt).toISOString()] : []).sort()[0];
  return {dueOn,issuedAt,needsAttention:open.some(paymentIssue)};
}

function paymentEvidence(open: BillingRow[]) {
  return open.map(i=>(i.number || i.id)+' · '+invoiceDisplayStatus(i).toLowerCase().replace(/_/g,' ')).join(', ');
}

// Compute from the current records on every read. Do not overwrite the original task audit,
// including on reversals, new invoices or a temporarily missing policy.
export function currentHandoff<T extends PolicyHandoff>(handoff:T, policy:PolicyKey|undefined, invoices:BillingRow[], lines:LineLink[]):T {
  const valid = policy?.accountId===handoff.accountId && policy.id===handoff.policyId ? policy : undefined;
  const active = valid ? invoicesForPolicy(valid,invoices,lines)
    .filter(i=>i.status!=='VOID' && !isNonpayableAdjustmentStatement(i)) : [];
  const settled = active.length>0 && active.every(i=>invoiceDisplayStatus(i)==='PAID');
  const direct = !active.length && valid?.billType==='DIRECT' && valid.clientBillingSelected===true && !valid.brokerFee;
  const financed = usesIpfs(valid) || valid?.ipfsAgreementRef!=null || valid?.ipfsConfirmedAt!=null || valid?.ipfsConfirmedBy!=null;
  const externalConfirmed = !!valid && financed && confirmedIpfs(valid);
  const billingComplete = financed ? externalConfirmed && (!active.length || settled) : settled || direct;
  const setup = !!valid?.commissionSnapshotId?.trim();
  return {...handoff,tasks:handoff.tasks.map(t=>{
    // Older handoffs used binding as a stand-in for receipt/readiness. Keep
    // that historical value in storage, but do not escalate a guessed start.
    if (t.id === 'binderDelivery' && !t.startedAt && t.status !== 'DONE')
      return {...t,awaitingStart:'BINDER_RECEIPT'};
    if (!automaticTask(t.id)) return t;
    const {payment: _payment, concurrentPaymentIssue: _issue, ...original} = t;
    const billing=t.id==='invoicePreparation';
    // Drafts keep their own preparation clock. Only issued invoices supply payment terms.
    const issued=billing ? active.filter(i =>
      ['PAID','SENT','PROCESSING','PAYMENT_FAILED','PARTIALLY_PAID','REFUNDED','REVERSED'].includes(invoiceDisplayStatus(i))) : [];
    const prepared=issued.length===active.length && (!financed || externalConfirmed);
    const trackIssued=prepared || active.some(i=>i.status==='DRAFT');
    const open=issued.filter(i => trackIssued ? invoiceDisplayStatus(i)!=='PAID' : paymentIssue(i));
    const payment=open.length ? paymentFollowUp(open) : undefined;
    const paymentLabel=payment?.needsAttention ? 'Review payment issue' : 'Track invoice payment';
    if (payment && prepared) {
      return {...original, label:paymentLabel, status:'OPEN',
        payment, awaitingStart:undefined, nextFollowUpAt:undefined, completedAt:undefined, completedBy:undefined,
        evidence:'Preparation complete · ' + paymentEvidence(open)};
    }
    const complete=billing?billingComplete:setup;
    const evidence=billing
      ? financed ? !externalConfirmed ? 'Waiting for IPFS agreement and down payment confirmation.'
        : billingComplete ? 'IPFS agreement and down payment confirmed at binding.' : 'Review outstanding agency charges on this IPFS policy.'
      : direct ? 'Client pays the carrier directly. No agency invoice due.' : settled ? 'Paid · '+active.map(i=>i.number||i.id).join(', ')
        : active.some(i=>i.status==='DRAFT') ? 'Finish and issue the remaining draft invoices.' : active.length ? 'Waiting for payment on all linked invoices.' : 'Waiting for a linked invoice.'
      : setup ? 'Reviewed commission setup linked to this policy.' : 'Waiting for HR to finish commission setup.';
    return {...original, awaitingStart:billing && !complete && !t.startedAt ? 'BILLING_INPUTS' : undefined,
      ...(payment ? {concurrentPaymentIssue:payment} : {}),
      label:billing && t.payment ? 'Review billing and invoice needs' : t.label,status:complete?'DONE':'OPEN',
      evidence:payment?paymentLabel+' · '+paymentEvidence(open)+'. '+evidence:evidence,
      nextFollowUpAt:undefined,completedAt:undefined,completedBy:undefined};
  })};
}
