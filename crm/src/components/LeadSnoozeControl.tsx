import { useLiveUpdateBlock } from "../lib/useLiveUpdates";
import { Input } from "./ui/Input";
import { Textarea } from "./ui/Textarea";
import { Button } from "./ui/Button";
import { useRef, useState } from 'react';
import { communicationRequest } from '../lib/communications';
import { fmtDate, friendlyError } from '../lib/client';
import { addCalendarDays } from '../../../shared/renewalPolicy';
import { leadSnoozeStatus, validateLeadSnooze, type LeadSnooze } from '../../../shared/leadSnooze';
import './LeadSnoozeControl.css';
import { useRowInteraction, type InteractionChange } from '../lib/useRefreshOnReturn';

export function LeadSnoozeControl({ accountName, snooze, today, onSaved, onRefresh, onInteractionChange, nextAction = false }: {
  nextAction?: boolean;
  accountName: string;
  snooze: LeadSnooze;
  today: string;
  onSaved: (snooze: LeadSnooze) => void;
  onRefresh: () => Promise<void>;
  onInteractionChange?: InteractionChange;
}) {
  const [editing, setEditing] = useState(false);
  const [editingVersion, setEditingVersion] = useState(snooze.version);
  const [followUpOn, setFollowUpOn] = useState('');
  const [note, setNote] = useState('');
  const [action, setAction] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const status = leadSnoozeStatus(snooze, today);
  useLiveUpdateBlock(editing || busy);
  useRowInteraction(`snooze:${snooze.accountId}`, editing || busy, onInteractionChange);

  async function save(date: string | null, nextNote: string, version = snooze.version) {
    if (saving.current) return;
    saving.current = true;
    setBusy(true); setError('');
    try {
      const fields = validateLeadSnooze(date, nextNote, today);
      const result = await communicationRequest('saveLeadSnooze', {
        accountId: snooze.accountId, version, ...fields,
        ...(date && nextAction ? { action: action.trim() } : {}),
      }, true);
      onSaved(result.snooze);
      setEditing(false);
    } catch (err) {
      setError(friendlyError(err, 'Could not save the follow-up. Try again.'));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  return <div className="lead-snooze-control" onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}>
    {snooze.followUpOn && <div className="lead-snooze-summary">
      {snooze.action && <strong>{snooze.action}</strong>}
      <span className={`badge ${status === 'DUE' ? 'amber' : 'gray'}`}>
        {nextAction ? (snooze.followUpOn === today ? 'Due today' : status === 'DUE' ? 'Overdue' : 'Upcoming')
          : status === 'DUE' ? 'Follow-up due' : 'Snoozed'}
      </span>
      <time dateTime={snooze.followUpOn}>{fmtDate(snooze.followUpOn)}</time>
      {snooze.note && <p className="small">{snooze.note}</p>}
    </div>}
    {editing ? <form onSubmit={event => { event.preventDefault(); void save(followUpOn, note, editingVersion); }}>
      {nextAction && <label className="field">Action<Input required maxLength={160} disabled={busy} value={action}
        placeholder="Call the property manager" onChange={event => setAction(event.target.value)} /></label>}
      <label className="field">Follow-up date<Input type="date" value={followUpOn} min={addCalendarDays(today, 1)} required disabled={busy} onChange={event => setFollowUpOn(event.target.value)} /></label>
      <label className="field">Follow-up note<Textarea value={note} placeholder="Optional — what to follow up on" maxLength={1000} rows={2} disabled={busy} onChange={event => setNote(event.target.value)} /></label>
      {nextAction && <p className="muted small">This lead will be snoozed in the CRM until the follow-up date.</p>}
      <div className="form-actions"><Button variant="primary" disabled={busy || nextAction && !action.trim()}>{nextAction ? 'Save next action' : 'Snooze lead'}</Button><Button type="button" variant="secondary" disabled={busy} onClick={() => { setEditing(false); setError(''); }}>Cancel</Button></div>
    </form> : <div className="lead-snooze-actions">
      <Button variant="link" aria-label={nextAction ? undefined : snooze.followUpOn ? `Edit follow-up for ${accountName}` : `Snooze ${accountName}`} disabled={busy} onClick={() => {
        setAction(snooze.action ?? '');
        setEditingVersion(snooze.version);
        setFollowUpOn(status === 'SNOOZED' ? snooze.followUpOn! : addCalendarDays(today, 1)); setNote(snooze.note); setEditing(true); setError('');
      }}>{nextAction ? (snooze.followUpOn ? 'Edit next action' : 'Set next action') : snooze.followUpOn ? 'Reschedule' : 'Snooze'}</Button>
      {snooze.followUpOn && <Button variant="link" disabled={busy} onClick={() => void save(null, '')}>{nextAction ? 'Mark complete' : status === 'DUE' ? 'Mark followed up' : 'Bring back now'}</Button>}
    </div>}
    {busy && <p className="muted small" role="status">Saving…</p>}
    {error && <p className="error-text small" role="alert">{error} <Button variant="link"  disabled={busy} onClick={() => { setEditing(false); setError(''); void onRefresh(); }}>Retry</Button></p>}
  </div>;
}
