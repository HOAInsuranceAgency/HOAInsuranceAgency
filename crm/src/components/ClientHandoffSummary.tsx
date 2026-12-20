import { automaticTask } from '../../../shared/handoffFacts';
import { handoffTaskActionAt, handoffTaskBlocked, type HandoffView } from '../../../shared/policyHandoff';
import { communicationRequest } from '../lib/communications';
import { useAsyncResource } from '../lib/useAsyncResource';
import { Button } from './ui/Button';
import './PolicyHandoff.css';

function nextStep(rows: HandoffView[], canReview: boolean) {
  if (rows.some(h => h.discrepancy && !h.discrepancy.resolvedAt))
    return 'Resolve the policy discrepancy before review and delivery.';
  if (rows.some(h => h.policyNumberChange?.status === 'PENDING'))
    return canReview ? 'Review the proposed policy number.' : 'Awaiting approval of the proposed policy number.';
  if (rows.some(h => h.tasks.some(t => t.status !== 'DONE' &&
      (t.payment?.needsAttention || t.concurrentPaymentIssue?.needsAttention))))
    return 'Review the payment issue on the linked invoice.';
  const available = rows.flatMap(h => h.tasks.filter(t => t.status !== 'DONE' && !handoffTaskBlocked(h, t))
    .map(task => ({ task, handoff: h })));
  if (available.some(({ task, handoff }) => task.id === 'policyReview' && handoff.missingPolicyNumber))
    return 'Propose the final carrier number before completing policy review.';
  const next = available.map(a => a.task).filter(t => !automaticTask(t.id))
    .sort((a,b) => Date.parse(handoffTaskActionAt(a)) - Date.parse(handoffTaskActionAt(b)))[0];
  if (next) {
    const label = next.status === 'WAITING' ? 'Follow up · ' + next.label : next.label;
    const when = handoffTaskActionAt(next);
    if (next.provisional && when === next.dueAt) return label + ' · Confirm the target date.';
    return label + ' · ' + new Date(when).toLocaleDateString();
  }
  if (available.some(({ task }) => task.id === 'invoicePreparation')) return 'Review billing and linked invoices.';
  if (available.some(({ task }) => task.id === 'commissionSetup')) return 'Check commission setup with HR.';
  if (rows.some(h => h.tasks.some(t => t.status !== 'DONE' && t.awaitingStart === 'BINDER_RECEIPT')))
    return 'Record binder receipt when it arrives.';
  if (rows.some(h => h.tasks.some(t => t.status !== 'DONE' && t.awaitingStart === 'BILLING_INPUTS')))
    return 'Confirm when billing inputs are ready.';
  return 'Review outstanding work under Policies.';
}

export default function ClientHandoffSummary({ accountId, onOpen }: { accountId: string; onOpen: () => void }) {
  const resource = useAsyncResource(() => communicationRequest('policyHandoffs', { accountId }), [accountId],
    { live: true, clearDataOnError: () => true });
  const rows = resource.data?.handoffs?.filter(h => h.accountId === accountId) ?? [];
  const open = rows.flatMap(h => h.tasks.filter(t => t.status !== 'DONE'));
  const eligible = resource.data?.accountEligibleIds;
  const missing = open.filter(t => !t.ownerId || (eligible && !eligible.includes(t.ownerId))).length;
  const failed = resource.error || resource.refreshError;
  if (!failed && !open.length && !rows.some(h => h.policyNumberChange?.status === 'PENDING' || h.discrepancy && !h.discrepancy.resolvedAt)) return null;

  return <section className="handoff-brief" aria-label="Client handoff">
    <div>
      <div className="handoff-brief-heading">
        <h3>Post-bind handoff</h3>
        {!failed && <><span className="workflow-tag">{open.length} outstanding</span>
          {missing > 0 && <strong>{missing} unassigned</strong>}</>}
      </div>
      {failed ? <p role="alert">Couldn’t load the handoff. Check Policies to retry.</p> :
        <p>{nextStep(rows, !!resource.data?.canApprovePolicyNumber)}</p>}
    </div>
    <Button variant="secondary" onClick={onOpen}>Open Policies</Button>
  </section>;
}
