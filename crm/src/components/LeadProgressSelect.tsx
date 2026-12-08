import type { AccountTab } from '../../../shared/crmRoutes';
import { useEffect, useRef, useState } from 'react';
import { LEAD_PROGRESS_LABELS, displayedLeadProgress, leadProgressRequiresFollowUp, parseLeadProgress, type LeadProgress } from '../../../shared/leadProgress';
import { emptyLeadSnooze, validateLeadSnooze, type LeadSnooze } from '../../../shared/leadSnooze';
import { agencyDay } from '../../../shared/agencyTime';
import { addCalendarDays } from '../../../shared/renewalPolicy';
import { communicationRequest as request, type LeadWorkflow } from '../lib/communications';
import { useAccountPermissions } from './AccountPermissions';
import { useAsyncResource } from '../lib/useAsyncResource';
import { useLiveUpdateBlock } from '../lib/useLiveUpdates';
import { SaveStatus, useSaveStatus } from './SaveStatus';
import { Select } from './ui/Select';
import { Input } from './ui/Input';
import { Button } from './ui/Button';
import Modal from './Modal';

type Context = {workflow: LeadWorkflow | null; snooze: LeadSnooze};
type FollowUpDraft = {progress: LeadProgress; date: string; workflowVersion: number; snoozeVersion: number};
const nextActions = {
  NEW: {tab:'activity', label:'Contact lead'}, CONTACTED: {tab:'documents',label:'Review documents'},
  SUBMITTED: {tab:'submissions',label:'Track submissions'}, QUOTED: {tab:'quotes',label:'Review quotes'},
  PRESENTED: {tab:'activity',label:'Follow up on proposal'}, PENDING_SIGNATURE: {tab:'activity',label:'Follow up on signature'},
  BOUND: {tab:'policies',label:'View policies'}, DECLINED: {tab:'activity',label:'Review follow-up'},
  FOLLOW_UP: {tab:'activity',label:'Review follow-up'}, ZOMBIE: {tab:'activity',label:'Review lead'},
} as const;

export default function LeadProgressSelect({ accountId, onNavigate, onSnoozeChange }: {
  accountId: string; onNavigate?: (tab: AccountTab) => void; onSnoozeChange?: (snooze: LeadSnooze | null | undefined) => void;
}) {
  const permissions = useAccountPermissions();
  const saved = useRef<Context | null>(null), pending = useRef(false);
  const [draft, setDraft] = useState<FollowUpDraft | null>(null);
  const status = useSaveStatus();
  const resource = useAsyncResource<Context | null>(async () => {
    const context = await request('leadProgress', { accountId });
    const previous = saved.current?.snooze.accountId === accountId ? saved.current : null;
    return {
      workflow: previous && (previous.workflow?.version ?? 0) > (context.workflow?.version ?? 0) ? previous.workflow : context.workflow,
      snooze: previous && previous.snooze.version > (context.snooze?.version ?? 0) ? previous.snooze : context.snooze ?? emptyLeadSnooze(accountId),
    };
  }, [accountId], { initialData: null, errorMessage: 'Could not load lead status', clearDataOnError: () => true, live: true });
  useEffect(() => { onSnoozeChange?.(!resource.loaded ? undefined : resource.error || resource.refreshError ? null : resource.data?.snooze ?? null); }, [resource.data?.snooze, resource.loaded, resource.error, resource.refreshError, onSnoozeChange]);
  useLiveUpdateBlock(status.busy || !!draft);
  const today = agencyDay(new Date());
  const readError = resource.error || resource.refreshError;
  const progress = displayedLeadProgress(resource.data?.workflow?.leadProgress, resource.data?.workflow?.disposition);
  const inactive = resource.data?.workflow && resource.data.workflow.disposition !== 'ACTIVE';
  async function save(value: LeadProgress, followUp?: FollowUpDraft) {
    if (pending.current || !permissions.edit || !resource.data || readError || inactive) return;
    pending.current = true;
    try { await status.run(async () => {
      if (followUp) validateLeadSnooze(followUp.date, '', agencyDay(new Date()));
      const result = await request('saveLeadProgress', {
        accountId, leadProgress: value, version: followUp?.workflowVersion ?? resource.data!.workflow?.version ?? 0,
        ...(followUp ? {followUpOn: followUp.date, snoozeVersion: followUp.snoozeVersion} : {}),
      }, true);
      const next = {workflow: result.workflow, snooze: result.snooze ?? resource.data!.snooze};
      saved.current = next; resource.setData(next); setDraft(null);
    }, { savedMessage: followUp ? 'Status and follow-up saved.' : 'Lead status saved.', errorMessage: 'Could not save lead status.' }); }
    finally { pending.current = false; }
  }
  function change(value: string) {
    if (!resource.data || readError || pending.current || !permissions.edit || inactive) return;
    const selected = parseLeadProgress(value);
    if (selected === 'BOUND') return;
    if (leadProgressRequiresFollowUp(selected)) {
      status.markDirty();
      const snooze = resource.data.snooze;
      setDraft({progress: selected, date: snooze.followUpOn && snooze.followUpOn > today ? snooze.followUpOn : '', workflowVersion: resource.data.workflow?.version ?? 0, snoozeVersion: snooze.version});
    } else void save(selected);
  }
  const refresh = async () => { setDraft(null); status.markDirty(); await resource.refetch(); };
  return <div className="card account-lead-progress">
    <label className="field">Status<Select aria-label="Lead status" value={progress} disabled={!resource.loaded || !!readError || !permissions.edit || status.busy || !!inactive || !!draft} onChange={e => change(e.target.value)}>
      {Object.entries(LEAD_PROGRESS_LABELS).map(([value, label]) => <option key={value} value={value} disabled={value === 'BOUND'}>{label}</option>)}
    </Select></label>
    {inactive && progress !== 'BOUND' && <p className="muted small">Reopen this lead before changing its sales status.</p>}
    {onNavigate && resource.loaded && !readError && !inactive && <div className="lead-next-action"><Button variant="link" controlSize="compact" onClick={() => onNavigate(nextActions[progress].tab)}>{nextActions[progress].label}</Button></div>}
    {!draft && <SaveStatus {...status.status} />}
    {readError && <p role="alert">{readError}</p>}
    {!draft && (readError || status.status.state === 'error') && <Button variant="link" onClick={() => void refresh()}>Refresh lead status</Button>}
    {draft && <Modal title={`Schedule follow-up · ${LEAD_PROGRESS_LABELS[draft.progress]}`} className="lead-status-dialog" onClose={() => { if (!pending.current) { setDraft(null); status.markDirty(); } }}>
      <form className="lead-status-form" onSubmit={event => { event.preventDefault(); void save(draft.progress, draft); }}>
        <p className="muted">Choose when to return to this lead. It will appear in Follow-up due on that date.</p>
        <label className="field">Follow-up date<Input type="date" required min={addCalendarDays(today, 1)} value={draft.date} disabled={status.busy} onChange={event => setDraft({...draft, date: event.target.value})}/></label>
        <SaveStatus {...status.status}/>
        {status.status.state === 'error' && <Button type="button" variant="link" onClick={() => void refresh()}>Refresh lead status</Button>}
        <div className="form-actions"><Button type="submit" variant="primary" disabled={status.busy || !draft.date || draft.date <= today}>Save status &amp; follow-up</Button><Button type="button" variant="secondary" disabled={status.busy} onClick={() => {setDraft(null); status.markDirty();}}>Cancel</Button></div>
      </form>
    </Modal>}
  </div>;
}
