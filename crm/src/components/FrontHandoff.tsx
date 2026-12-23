import { Button } from './ui/Button';
import { Textarea } from './ui/Textarea';
import { Select } from './ui/Select';
import { useState } from 'react';
import { isIndividualThread, type FrontHandoffInput, type HandoffQueueItem } from '../../../shared/frontLead';
import type { LeadWorkflow, WorkflowContext } from '../../../shared/leadWorkflow';
import { isAssignableSalesperson } from '../../../shared/salespersonOwnership';
import { useIsAdmin } from '../lib/auth';
import { communicationRequest } from '../lib/communications';
import { compactDateTime } from '../lib/communicationLabels';
import { useAsyncResource } from '../lib/useAsyncResource';

type Props = {
  workflow: LeadWorkflow;
  context: WorkflowContext;
  conversationId: string;
  suggestedSummary: string;
  outstanding: string;
  onSave: (input: FrontHandoffInput) => void;
  open: (url: string) => void;
};

export function FrontHandoffForm({ workflow, context, conversationId, suggestedSummary, outstanding, onSave, open }: Props) {
  const admin = useIsAdmin();
  const { team, frontHandoff: latest, snooze } = context;
  const [to, setTo] = useState('');
  const [summary, setSummary] = useState(suggestedSummary);
  const [items, setItems] = useState(outstanding);
  const [action, setAction] = useState(snooze?.action || '');
  const name = (id?: string) => team.find(m => m.userId === id)?.name || 'Unavailable teammate';
  const eligible = team.filter(m => m.userId !== workflow.salespersonId &&
    (admin ? isAssignableSalesperson(m) : m.handoffEligible && m.enabled && m.available));
  const scope = {
    accountId: workflow.accountId, conversationId, version: workflow.version,
    handoffVersion: latest?.version ?? 0,
  };
  const pending = latest?.status === 'PENDING' && latest.from === workflow.salespersonId;
  const selected = eligible.find(m => m.userId === (pending ? latest.to : to));
  const routing = isIndividualThread(conversationId) ? 'Your inbox and email history stay private.'
    : selected && !selected.frontId ? 'This teammate has no Front mapping. Check the Front assignee separately.'
    : context.frontContext?.routing === 'MANUAL' ? 'This conversation will keep its manual Front assignment.' : '';
  if (!workflow.salespersonId) return <p>Assign a salesperson in the CRM first.</p>;
  if (pending) return <>
    <p><strong>Awaiting admin review</strong></p>
    <p>{name(latest.from)} → {name(latest.to)}</p>
    <dl className="front-recap">
      <div><dt>Summary</dt><dd>{latest.summary}</dd></div>
      <div><dt>Outstanding items</dt><dd>{latest.outstanding}</dd></div>
      <div><dt>Requested next action</dt><dd>{latest.nextAction}</dd></div>
    </dl>
    {latest.conversationId !== conversationId && isIndividualThread(latest.conversationId)
      ? <p>{admin ? 'Review this request in Handoff requests below.' : 'This request was made from an individual inbox.'}</p>
      : latest.conversationId !== conversationId
      ? <Button variant="secondary" onClick={() => open('https://app.frontapp.com/open/' + latest.conversationId)}>Open the original conversation</Button>
      : admin ? <>
        <p className="muted small">Approval changes CRM access and keeps the existing follow-up date. {routing}</p>
        {!selected && <p role="alert">This teammate is no longer eligible. Decline this request to start another.</p>}
        <div className="front-sales-buttons">
          <Button variant="primary" disabled={!selected} onClick={() => onSave({ ...scope, decision: 'APPROVE' })}>Approve and transfer</Button>
          <Button variant="secondary" onClick={() => onSave({ ...scope, decision: 'DECLINE' })}>Decline</Button>
        </div>
      </> : latest.requestedBy === context.actorId && <Button variant="secondary"
        onClick={() => onSave({ ...scope, decision: 'CANCEL' })}>Cancel request</Button>}
  </>;
  return <>
    {latest?.status === 'COMPLETED' && latest.to === workflow.salespersonId &&
      <div className="front-handoff-receipt">
        <strong>Handoff from {name(latest.from)}</strong>
        <p>{latest.summary}</p><p>Outstanding items · {latest.outstanding}</p><p>Next action · {latest.nextAction}</p>
      </div>}
    {latest?.status === 'DECLINED' && <p>The last handoff request was declined.</p>}
    <p className="muted small">{admin ? 'Transferring changes CRM access. The existing follow-up date stays in place.' :
      'An admin will review your request. You keep the lead until approval.'} The handoff stays in the CRM.</p>
    {!eligible.length ? <p>No other eligible salespeople are available. Check Team settings.</p> :
      <form onSubmit={e => {
        e.preventDefault();
        if (selected && summary.trim() && items.trim() && action.trim()) onSave({
          ...scope, decision: admin ? 'TRANSFER' : 'REQUEST',
          details: { to, summary: summary.trim(), outstanding: items.trim(), nextAction: action.trim() },
        });
      }}>
        <label className="field">Hand off to<Select value={to} onChange={e => setTo(e.target.value)} required>
          <option value="">Choose a salesperson</option>
          {eligible.map(m => <option key={m.userId} value={m.userId}>{m.name} · {m.email}</option>)}
        </Select></label>
        {routing && <p className="muted small">{routing}</p>}
        <label className="field">Short summary<Textarea rows={4} required maxLength={800} value={summary} onChange={e => setSummary(e.target.value)} /></label>
        <label className="field">Outstanding items<Textarea rows={3} required maxLength={800} placeholder="Enter None if complete" value={items} onChange={e => setItems(e.target.value)} /></label>
        <label className="field">Requested next action<Textarea rows={2} required maxLength={300} value={action} onChange={e => setAction(e.target.value)} /></label>
        <Button variant="primary" disabled={!selected || !summary.trim() || !items.trim() || !action.trim()}>
          {admin ? 'Transfer account' : 'Request handoff'}
        </Button>
      </form>}
  </>;
}

function IndividualReview({ row, refresh }: { row: HandoffQueueItem; refresh: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { accountId, conversationId, review } = row;
  if (!review) return null;
  const { version, handoffVersion, from, to, summary, outstanding, nextAction } = review;
  async function decide(decision: 'APPROVE' | 'DECLINE') {
    if (busy) return;
    setBusy(true); setError('');
    try {
      await communicationRequest('frontHandoff', { accountId, conversationId, version, handoffVersion, decision }, true);
      await refresh();
    } catch {
      setError('Could not confirm the decision. Refresh requests before trying again.');
    } finally { setBusy(false); }
  }
  return <details>
    <summary>{row.name} · Individual inbox</summary>
    <p>{from} → {to}</p>
    <p>{summary}</p><p>Outstanding items · {outstanding}</p><p>Next action · {nextAction}</p>
    <p className="muted small">Approval transfers CRM access and keeps the follow-up date. The email stays in the original inbox.</p>
    <div className="front-sales-buttons">
      <Button variant="primary" disabled={busy} onClick={() => void decide('APPROVE')}>Approve and transfer</Button>
      <Button variant="secondary" disabled={busy} onClick={() => void decide('DECLINE')}>Decline</Button>
    </div>
    {error && <p role="alert">{error}</p>}
  </details>;
}

/** Mounted only while an administrator is reviewing requests. */
function PendingHandoffs({ open }: { open: (url: string) => void }) {
  const [tokens, setTokens] = useState<string[]>([]);
  const nextToken = tokens.at(-1);
  const page = useAsyncResource(() => communicationRequest('frontHandoffQueue', { nextToken }), [nextToken]);
  const rows: HandoffQueueItem[] = page.data?.items ?? [];
  return <>
    {page.loading ? <p role="status">Checking handoffs…</p> : page.error ? <p role="alert">{page.error}</p> :
      rows.length ? rows.map(row => <div key={row.accountId} className="front-queue-item">
        {isIndividualThread(row.conversationId) ? <IndividualReview row={row} refresh={page.refetch} /> :
          <Button variant="link" onClick={() => open('https://app.frontapp.com/open/' + row.conversationId)}>{row.name}</Button>}
        <span className="small muted">{compactDateTime(row.at)}</span>
      </div>) : <p className="muted small">{nextToken || page.data?.nextToken ? 'No current requests on this page.' : 'No handoffs awaiting review.'}</p>}
    <div className="front-sales-buttons">
      <Button variant="secondary" disabled={page.loading} onClick={() => void page.refetch()}>Refresh requests</Button>
      {!!tokens.length && <Button variant="link" disabled={page.loading} onClick={() => setTokens(tokens.slice(0,-1))}>Previous</Button>}
      {page.data?.nextToken && <Button variant="link" disabled={page.loading}
        onClick={() => setTokens([...tokens, page.data!.nextToken!])}>Next page</Button>}
    </div>
  </>;
}

export function FrontHandoffQueue({ open }: { open: (url: string) => void }) {
  const admin = useIsAdmin();
  const [expanded, setExpanded] = useState(false);
  if (!admin) return null;
  return <details className="front-disclosure" onToggle={e => setExpanded(e.currentTarget.open)}>
    <summary>Handoff requests<span className="front-summary-hint">Admin review</span></summary>
    {expanded && <PendingHandoffs open={open} />}
  </details>;
}
