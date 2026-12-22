import { Button } from './ui/Button';
import { Input } from './ui/Input';
import { Textarea } from './ui/Textarea';
import { Select } from './ui/Select';
import { withAccountTab } from '../../../shared/crmRoutes';
import { useEffect, useRef, useState } from 'react';
import { displayedLeadProgress, LEAD_PROGRESS_LABELS } from '../../../shared/leadProgress';
import type { Communication, LeadWorkflow, WorkflowContext } from '../../../shared/leadWorkflow';
import { isIndividualThread, type FrontLeadUpdate } from '../../../shared/frontLead';
import { individualActivity, type ReadIndividualMail } from '../lib/individualFront';
import { useAsyncResource } from '../lib/useAsyncResource';
import type { AccountCommunicationSummary } from '../lib/communicationContracts';
import { compactDateTime, communicationChannelLabels } from '../lib/communicationLabels';
import { communicationRequest } from '../lib/communications';
import { friendlyError, fmtDate } from '../lib/client';
import { isAuthorizationError } from '../../../shared/authorizationError';
import type { LeadDraft } from '../lib/frontLead';
import { activityExcerpt, customerActivity, emailSuggestions, replyLabels, salesReply, submissionChecklist, type ReplyKind } from '../lib/frontSales';
import { useMounted } from '../lib/useMounted';
import { FrontHandoffForm } from './FrontHandoff';
import './FrontSalesTools.css';

export interface SalesThread {
  readIndividual?: ReadIndividualMail;
  onReplyDraft: (messageId: string, body: string) => Promise<void>;
  context: WorkflowContext;
  workflow: LeadWorkflow;
  seed: LeadDraft;
  conversationId: string;
  onInteraction: (working: boolean) => void;
  onDenied: (error: unknown) => void;
  refreshContext: () => Promise<void>;
  refreshKey: number;
}
type Mode = 'checklist' | 'suggestions' | 'replies' | 'handoff';
type Props = SalesThread & {
  summary: AccountCommunicationSummary;
  refreshSummary: () => Promise<void>;
  open: (url: string) => void;
};

function Recent({ label, message }: { label: string; message?: Communication }) {
  return <div><dt>{label}</dt><dd>{message ? <>
    <span className="front-sales-time">{communicationChannelLabels[message.channel]} · {compactDateTime(message.at)}</span>
    {activityExcerpt(message)}
  </> : 'None in recent activity'}</dd></div>;
}

function quoteProgress(summary: AccountCommunicationSummary) {
  const counts = new Map<string, number>();
  for (const { status } of summary.quotes) counts.set(status, (counts.get(status) ?? 0) + 1);
  const text = [...counts].map(([state, count]) => count + ' ' + state.toLowerCase().replaceAll('_', ' ')).join(' · ');
  return (text || 'No quotes recorded') + ((summary.moreQuotes ?? summary.more) ? ' · See CRM for the full list' : '');
}

export default function FrontSalesTools({ context, workflow, conversationId, summary, seed, open, readIndividual, refreshKey,
  onDenied, onInteraction, refreshContext, refreshSummary, onReplyDraft }: Props) {
  const [mode, setMode] = useState<Mode>();
  const [selected, setSelected] = useState<string[]>([]);
  const [kind, setKind] = useState<ReplyKind>('introduction');
  const [body, setBody] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false), mounted = useMounted();
  const heading = useRef<HTMLHeadingElement>(null);
  const individual = isIndividualThread(conversationId);
  const mail = useAsyncResource(() => individualActivity(context, readIndividual),
    [conversationId, workflow.accountId, context.frontContext?.purpose, refreshKey],
    // The SDK can switch readers without switching conversations. The CRM's
    // refresh coordinator defers reads during edits and discards stale results.
    { initialData: [], manual: !individual, clearDataOnError: () => true,
      live: individual && { intervalMs: 15_000, paused: !!mode } });
  const { response, outreach, email } = customerActivity({ ...context, communications: [...mail.data, ...context.communications] });
  const suggestions = email && summary.updatedAt ? emailSuggestions(email, summary, seed) : [];
  const checklist = submissionChecklist(summary);
  const missing = checklist.filter(item => item.state === 'missing');
  const verify = checklist.filter(item => item.state === 'verify');
  const outstanding = [...missing.map(item => item.label), ...verify.map(item => 'Verify ' + item.label)].join(', ');
  const quotes = quoteProgress(summary);
  const progress = LEAD_PROGRESS_LABELS[displayedLeadProgress(workflow.leadProgress, workflow.disposition)];
  const rep = context.team.find(m => m.userId === context.actorId)?.name;
  const pending = context.frontHandoff?.status === 'PENDING' && context.frontHandoff.from === workflow.salespersonId;
  const carrier = context.frontContext?.purpose === 'CARRIER';
  const titles = { checklist: 'Submission readiness', suggestions: 'Email suggestions', replies: 'Sales replies', handoff: 'Warm handoff' };
  const snooze = context.snooze;
  useEffect(() => {
    if (mode) heading.current?.focus();
    onInteraction(!!mode);
    return () => onInteraction(false);
  }, [mode, onInteraction]);

  function compose(template: ReplyKind, requests = missing.map(i => i.request)) {
    setKind(template);
    setBody(salesReply(template, summary, email, requests, rep));
    setMode('replies');
    setNotice('');
    setError('');
  }
  function show(next?: Mode) {
    setError('');
    setNotice('');
    setSelected(next === 'checklist' ? missing.map(item => item.label) : []);
    if (next === 'replies') compose('introduction');
    else setMode(next);
  }
  function toggle(key: string) {
    setSelected(prev => prev.includes(key) ? prev.filter(item => item !== key) : [...prev, key]);
  }
  async function run(work: () => Promise<string>, reload = true) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const message = await work();
      if (!mounted.current) return;
      if (reload) await Promise.all([refreshSummary(), refreshContext()]);
      if (mounted.current) { setMode(undefined); setNotice(message); }
    } catch (e) {
      if (!mounted.current) return;
      if (isAuthorizationError(e)) onDenied(e);
      else setError(friendlyError(e, 'Could not complete this action. Refresh and try again.'));
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  async function verifyMessage(original: Communication) {
    const current = await communicationRequest('context', {
      accountId: workflow.accountId, conversationId,
    });
    if (!mounted.current) return false;
    const preview = await individualActivity(current, readIndividual);
    if (!mounted.current) return false;
    const latest = customerActivity({ ...current, communications: [...preview, ...current.communications] }).email;
    if (current.workflow?.accountId !== workflow.accountId || current.workflow.disposition === 'BOUND' ||
        current.frontContext?.conversationId !== conversationId || latest?.providerId !== original.providerId ||
        latest.from !== original.from || latest.version !== original.version || latest.text !== original.text)
      throw new Error('This conversation changed. Refresh and review the latest email first.');
    return true;
  }

  function applySuggestions() {
    if (!email || !summary.updatedAt || !selected.length) return;
    const changes: FrontLeadUpdate = {
      accountId: workflow.accountId, conversationId, updatedAt: summary.updatedAt, fields: {},
    };
    for (const suggestion of suggestions.filter(item => selected.includes(item.key))) {
      if (suggestion.key === 'contact') changes.contact = { name: suggestion.name, email: suggestion.email, addContact: true };
      else if (suggestion.key === 'unitCount') changes.fields.unitCount = suggestion.units;
      else changes.fields.currentPolicyExpiration = suggestion.date;
    }
    void run(async () => {
      if (!await verifyMessage(email)) return '';
      await communicationRequest('updateFrontLead', changes, true);
      return 'Selected updates saved to the CRM.';
    });
  }

  function openReply() {
    if (!email || !body.trim()) return;
    void run(async () => {
      // Bind the draft to this exact customer message. A switched conversation,
      // revoked account or newer inbound email must never inherit the text.
      if (!await verifyMessage(email)) return '';
      try {
        await onReplyDraft(email.providerId, body.trim());
      } catch {
        throw new Error('Could not confirm the draft. Check Front before trying again. You can also copy the reply.');
      }
      return 'Draft prepared. Review the recipient and message in Front before sending.';
    }, false);
  }

  const counts = {
    checklist: missing.length ? missing.length + ' missing' : verify.length ? 'Verify' : 'On file',
    suggestions: String(suggestions.length),
    replies: '4 templates',
    handoff: pending ? 'Pending review' : context.frontHandoff?.status === 'COMPLETED' ? 'View handoff' : '',
  };
  return <section className="front-sales" aria-label="Sales tools">
    {individual && mail.loading && <p role="status">Checking this conversation in Front…</p>}
    {individual && (mail.error || mail.refreshError) && <p className="front-sales-warning">Front could not load the latest email. Refresh to try again or copy a reply.</p>}
    {notice && <p className="front-sales-success" role="status">{notice}</p>}
    {!mode ? <>
      <div className="front-sales-menu">
        {(['checklist', 'suggestions', 'replies', 'handoff'] as const).map(key =>
          (key !== 'suggestions' && key !== 'replies' || !carrier) && <Button key={key} type="button"
            aria-label={titles[key]} onClick={() => show(key)}>
            {titles[key]}{counts[key] && <span className={key === 'handoff' && pending || key === 'suggestions' && suggestions.length ? 'highlight' : ''}>{counts[key]}</span>}
          </Button>)}
      </div>
      <details open className="front-sales-summary">
        <summary>Sales summary <span>{progress}</span></summary>
        <dl className="front-recap">
          <Recent label="Last customer response" message={response} />
          <Recent label="Last outreach" message={outreach} />
          <div><dt>Quote progress</dt><dd>{quotes}</dd></div>
          <div><dt>Outstanding items</dt><dd>{outstanding || 'Checklist items on file'}</dd></div>
          <div><dt>Next action</dt><dd>{snooze?.followUpOn
            ? (snooze.action || snooze.note || 'Follow up') + ' · ' + fmtDate(snooze.followUpOn) : 'No follow-up scheduled'}</dd></div>
        </dl>
        {context.communicationNextToken && <p className="muted small">Based on loaded activity. Load older activity for more history.</p>}
        {context.trackingHealthy === false && <p className="front-sales-warning">Activity sync may be delayed. Check the latest message in Front.</p>}
      </details>
    </> : <>
      <Button type="button" variant="link" disabled={busy} onClick={() => show()}>‹ Back to sales tools</Button>
      <h3 tabIndex={-1} ref={heading}>{titles[mode]}</h3>
      <fieldset disabled={busy}>
        {mode === 'checklist' && <>
          <p className="small muted">Select the missing items to request. Check the documents for completeness before submitting.</p>
          {checklist.map(item => <label key={item.label} className="front-check">
            {item.state === 'missing' ? <Input type="checkbox" checked={selected.includes(item.label)} onChange={() => toggle(item.label)} /> :
              <span className={item.state === 'present' ? 'front-checked' : ''} aria-hidden="true">{item.state === 'present' ? '✓' : '?'}</span>}
            <span>{item.label}<small>{item.state === 'present' ? 'On file' : item.state === 'verify' ? 'Verify in CRM' : 'Missing'}
              {item.evidence && ' · ' + item.evidence}</small></span>
          </label>)}
          {!!verify.length && <p className="small muted">More documents are in the CRM. Verify those items separately.</p>}
          <div className="front-sales-buttons">
            {!carrier && <Button variant="primary" disabled={!selected.length} onClick={() => compose('documents',
              missing.filter(i => selected.includes(i.label)).map(i => i.request))}>Prepare request ({selected.length})</Button>}
            <Button variant="link" onClick={() => open(withAccountTab(summary.url, 'documents'))}>Open documents</Button>
          </div>
          {carrier && <p>Use a prospect conversation to request items.</p>}
        </>}
        {mode === 'suggestions' && <>
          {email && <p className="muted small">Customer email · {compactDateTime(email.at)}<br />{email.from}</p>}
          {suggestions.length ? <>
            <p className="small">Check the changes you approve. Adding a contact preserves existing contacts.</p>
            {suggestions.map(item => <label className="front-check" key={item.key}>
              <Input type="checkbox" checked={selected.includes(item.key)} onChange={() => toggle(item.key)} />
              <span>{item.key === 'contact' ? 'Add contact' : item.key === 'unitCount' ? 'Unit count' : 'Policy expiration'}
                <strong>{item.key === 'contact' ? item.name + ' · ' + item.email : item.key === 'unitCount'
                  ? (summary.unitCount ?? 'Unknown') + ' → ' + item.units
                  : (summary.currentPolicyExpiration || 'Unknown') + ' → ' + item.date}</strong>
                <small>{item.evidence}</small></span>
            </label>)}
            <Button variant="primary" disabled={!selected.length} onClick={applySuggestions}>Save selected updates ({selected.length})</Button>
          </> : <p>{email ? 'No clear changes found in the latest customer email.' :
            individual ? 'No customer email is available in this conversation.' : 'No synced customer email is available for this thread yet.'}</p>}
        </>}
        {mode === 'replies' && <>
          <label className="field">Reply template<Select value={kind} onChange={e => compose(e.target.value as ReplyKind)}>
            {Object.entries(replyLabels).map(([key,label]) => <option key={key} value={key}>{label}</option>)}
          </Select></label>
          <p className="small muted">{email ? 'Replying to ' + (email.from || 'the latest customer email') + ' · ' + compactDateTime(email.at)
            : individual ? 'No customer email available. Copy the text to review in Front.' : 'No synced customer email on this thread. Copy the text to review in Front.'}</p>
          <label className="field">Reply text<Textarea rows={9} value={body} maxLength={8000} onChange={e => setBody(e.target.value)} /></label>
          <p className="small muted">Switching templates replaces your edits. Review and send in Front.</p>
          <div className="front-sales-buttons">
            <Button variant="primary" disabled={!email || !body.trim()} onClick={openReply}>Open reply draft</Button>
            <Button variant="secondary" disabled={!body.trim()} onClick={async () => {
              try { await navigator.clipboard.writeText(body.trim()); setNotice('Reply copied.'); setError(''); }
              catch { setError('Select and copy the reply text manually.'); }
            }}>Copy reply</Button>
          </div>
        </>}
        {mode === 'handoff' && <FrontHandoffForm context={context} workflow={workflow} conversationId={conversationId} open={open}
          suggestedSummary={[summary.name, progress, quotes, !individual && response && activityExcerpt(response)].filter(Boolean).join(' · ').slice(0, 800)}
          outstanding={outstanding || 'None'} onSave={input => void run(async () => {
            const result = await communicationRequest('frontHandoff', input, true);
            return result.notice || 'Handoff saved.';
          })} />}
      </fieldset>
      {busy && <p role="status">Working…</p>}
      {error && <p className="error-text" role="alert">{error}</p>}
    </>}
  </section>;
}
