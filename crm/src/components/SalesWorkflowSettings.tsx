import WorkflowReminderStatus from './WorkflowReminderStatus';
import './SalesWorkflowSettings.css';
import { Tabs } from './ui/Tabs';
import { useRef, useState } from 'react';
import { DEADLINE_KINDS, OWNER_ROLES, parseSalesWorkflowSettings, type OwnerRole, type SalesWorkflowSettings as Settings } from '../../../shared/salesWorkflowSettings';
import { agencyClock, calendarRenewalNeeded } from '../../../shared/salesWorkflowCalendar';
import { communicationRequest as request } from '../lib/communications';
import { useAsyncResource } from '../lib/useAsyncResource';
import { useFormState } from '../lib/useFormState';
import { Button } from './ui/Button';
import { Input } from './ui/Input';
import { Select } from './ui/Select';
import { SaveStatus, useSaveStatus } from './SaveStatus';

type Snapshot = { settings: Settings; version: number };
const ownerLabels: Record<OwnerRole, string> = { servicing: 'Servicing', billing: 'Corporate Finance / billing', commission: 'HR / commission', administrator: 'Agency administrator', payrollCalendar: 'HR / payroll calendar' };
const deadlineLabels: Record<typeof DEADLINE_KINDS[number], string> = { bindingFollowUp: 'Unanswered binding request', binderDelivery: 'Binder delivery after receipt', policyCollection: 'Policy collection after binding (unless promised earlier)', policyReview: 'Policy review and number after receipt', policyDelivery: 'Policy delivery after review', discrepancyTriage: 'Discrepancy triage', invoicePreparation: 'Invoice after inputs are complete', commissionSetup: 'Commission setup after binding' };

export default function SalesWorkflowSettings() {
  const [savedMessage, setSavedMessage] = useState('');
  const resource = useAsyncResource(() => request('salesWorkflowSettings'), [], { initialData: null, errorMessage: 'Could not load workflow settings', live: true });
  const roster = useAsyncResource(() => request('team'), [], { initialData: { team: [] }, errorMessage: 'Could not load the team', live: true });
  return <section className="card workflow-settings workflow-surface"><h2>Sales workflow and handoff</h2>
    <p className="muted">Set the agency calendar, responsible people and internal follow-up targets. These assignments do not grant access to accounts or payroll.</p>
    {(resource.error || roster.error) && <p role="alert">{resource.error || roster.error} <Button variant="link" onClick={() => { void resource.refetch(); void roster.refetch(); }}>Reload settings</Button></p>}
    {!resource.loaded && <p>Loading workflow settings…</p>}
    {resource.data && <SettingsEditor key={resource.data.version} snapshot={resource.data} users={roster.data.team.filter(u => u.enabled).map(u => ({ id: u.userId, name: u.name }))} usersReady={roster.loaded && !roster.error} onSaved={value => { resource.setData(value); setSavedMessage('Workflow settings saved.'); }} />}
    <WorkflowReminderStatus/>
    {savedMessage && <p role="status">{savedMessage}</p>}
  </section>;
}

function SettingsEditor({ snapshot, users, usersReady, onSaved }: { snapshot: Snapshot; users: { id: string; name: string }[]; usersReady: boolean; onSaved: (value: Snapshot) => void }) {
  const [section, setSection] = useState('people');
  const { form, setF, dirty, markSaved } = useFormState(snapshot.settings);
  const status = useSaveStatus(), inFlight = useRef(false);
  const today = agencyClock(new Date().toISOString(), snapshot.settings).date;
  const missingOwners = (['billing','commission','administrator'] as const)
    .filter(role => !users.some(user => user.id === form.owners[role].primaryUserId));
  const hasManager = form.managers.some(row => row.userId && row.managerId);
  const futureCalendar = today < form.calendarFrom;
  const selectUser = (label: string, value: string, update: (id: string) => void, empty = 'Unassigned — needs attention') => <label className="field">{label}<Select value={value} onChange={e => update(e.target.value)}><option value="">{empty}</option>{value && !users.some(u => u.id === value) && <option value={value}>Unavailable user — choose a replacement</option>}{users.map(u => <option value={u.id} key={u.id}>{u.name}</option>)}</Select></label>;
  async function save() {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      await status.run(async () => {
        const settings = parseSalesWorkflowSettings(form);
        const saved = await request('saveSalesWorkflowSettings', { settings, version: snapshot.version }, true);
        markSaved(settings); onSaved(saved);
      }, { savedMessage: 'Workflow settings saved.', errorMessage: 'Could not save workflow settings.' });
    } finally { inFlight.current = false; }
  }
  return <form onSubmit={e => { e.preventDefault(); void save(); }}><fieldset disabled={status.busy || !usersReady} style={{ border: 0, padding: 0 }}>
    <div className="workflow-settings-nav"><Tabs id="workflow-settings" label="Workflow settings sections" value={section} onChange={setSection} items={[{value:'people',label:'People & ownership'},{value:'calendar',label:'Hours & holidays'},{value:'deadlines',label:'Deadlines & escalation'}]} /><span className="muted small">{dirty ? 'Unsaved changes' : 'Current settings'}</span></div>
    {futureCalendar && <p className="small warning-text">The calendar starts on {form.calendarFrom}. Earlier targets are provisional. Check the start date and closures under Hours &amp; holidays.</p>}
    <section hidden={section !== 'people'} aria-label="People and escalation">
      <p className="muted small">Servicing starts with the assigned salesperson. The current owner remains responsible until another owner accepts.</p>
      {usersReady && (missingOwners.length > 0 || !hasManager) && <p className="small warning-text">
        {missingOwners.length > 0 && <>Choose a primary owner for {missingOwners.map(role => ownerLabels[role]).join(', ')}. </>}
        {!hasManager && 'Add manager assignments for escalations. '}
        Review existing open assignments under Policies.
      </p>}
      <div className="workflow-owner-table"><div className="workflow-owner-head"><span>Responsibility</span><span>Primary owner</span><span>Backup coverage</span></div>{OWNER_ROLES.map(role => <div className="workflow-owner-row" key={role}><h3>{ownerLabels[role]}</h3>
        {selectUser('Primary owner', form.owners[role].primaryUserId, id => setF('owners', current => ({ ...current, [role]: { ...current[role], primaryUserId: id } })), role === 'servicing' ? 'Assigned salesperson' : 'Unassigned — needs attention')}
        <PeoplePicker label="Backup users" users={users} selected={form.owners[role].backupUserIds} onChange={ids => setF('owners', current => ({ ...current, [role]: { ...current[role], backupUserIds: ids } }))} />
      </div>)}</div>
      <h3>Escalation managers</h3>
      {form.managers.map((m, index) => <div className="form-grid" key={index}>
        {selectUser('User', m.userId, id => setF('managers', rows => rows.map((r, i) => i === index ? { ...r, userId: id } : r)))}
        {selectUser('Manager', m.managerId, id => setF('managers', rows => rows.map((r, i) => i === index ? { ...r, managerId: id } : r)))}
        <Button variant="link" type="button" onClick={() => setF('managers', rows => rows.filter((_, i) => i !== index))}>Remove manager assignment</Button>
      </div>)}
      <Button variant="secondary" type="button" onClick={() => setF('managers', rows => [...rows, { userId: '', managerId: '' }])}>Add manager assignment</Button>
      <PeoplePicker label="Policy-number approvers" users={users} selected={form.policyNumberApproverIds} onChange={ids => setF('policyNumberApproverIds', ids)} />
      <p className="muted small">Approval actions also require the permitted agency role. Owners retain exception review; compensation and frozen payroll reports cannot be changed through a policy-number correction.</p>
    </section>
    <section hidden={section !== 'calendar'} aria-label="Business hours and holidays"><div className="form-grid">
      <label className="field">Timezone<Input value={form.timezone} onChange={e => setF('timezone', e.target.value)} /></label>
      {(['openAt', 'closeAt', 'digestAt', 'bindingCutoff', 'earlyClosureCutoff'] as const).map((key, i) => <label className="field" key={key}>{['Weekday opening', 'Weekday closing', 'Morning digest', 'Routine binding cutoff', 'Early-closing day cutoff'][i]}<Input type="time" value={form[key]} onChange={e => setF(key, e.target.value)} /></label>)}
      <label className="field">After-hours coverage<Select value={form.afterHours} disabled><option value="UNSTAFFED">No staffed after-hours coverage</option></Select></label>
      <label className="field">Calendar starts<Input type="date" value={form.calendarFrom} onChange={e => setF('calendarFrom', e.target.value)} /></label>
      <label className="field">Calendar ends<Input type="date" value={form.calendarThrough} onChange={e => setF('calendarThrough', e.target.value)} /></label>
    </div>
      {snapshot.settings.calendarThrough && calendarRenewalNeeded(new Date().toISOString(), snapshot.settings) && <p role="status">The holiday calendar needs renewal. Dates outside its covered period use provisional weekdays.</p>}
      <p className="muted small">Routine after-hours work queues for the next business day. Urgent flags do not promise monitoring. Explicit carrier deadlines and payment terms stay unchanged.</p>
      {form.closures.map((c, index) => <div className="workflow-holiday-row" key={index}>
        <label className="field">Holiday date<Input type="date" value={c.date} onChange={e => setF('closures', rows => rows.map((r, i) => i === index ? { ...r, date: e.target.value } : r))} /></label>
        <label className="field">Holiday / closure name<Input value={c.label} onChange={e => setF('closures', rows => rows.map((r, i) => i === index ? { ...r, label: e.target.value } : r))} /></label>
        <div className="workflow-holiday-hours"><label className="workflow-full-day"><Input type="checkbox" checked={c.closeAt == null} aria-label={`Full day — ${c.label || 'new holiday'}`} onChange={e => setF('closures', rows => rows.map((r, i) => i === index ? { ...r, closeAt: e.target.checked ? null : '12:00' } : r))} />Full day</label>
        {c.closeAt != null && <label className="field">Closing time<Input type="time" required value={c.closeAt} onChange={e => setF('closures', rows => rows.map((r, i) => i === index ? { ...r, closeAt: e.target.value } : r))} /></label>}</div>
        <Button variant="link" type="button" onClick={() => setF('closures', rows => rows.filter((_, i) => i !== index))}>Remove closure</Button>
      </div>)}
      <Button variant="secondary" type="button" onClick={() => setF('closures', rows => [...rows, { date: '', closeAt: null, label: '' }])}>Add holiday or early closure</Button>
    </section>
    <section hidden={section !== 'deadlines'} aria-label="Deadlines and escalation targets"><div className="form-grid">
      {DEADLINE_KINDS.map(key => <label className="field" key={key}>{deadlineLabels[key]} (business days)<Input type="number" min={1} max={60} value={form.deadlines[key]} onChange={e => setF('deadlines', current => ({ ...current, [key]: Number(e.target.value) }))} /></label>)}
      {(Object.keys(form.escalations) as (keyof Settings['escalations'])[]).map((key, i) => <label className="field" key={key}>{['Overdue owner reminder', 'Overdue manager escalation', 'Overdue administrator escalation', 'Upcoming digest window', 'Payroll cutoff advance alert'][i]} (business days)<Input type="number" min={1} max={60} value={form.escalations[key]} onChange={e => setF('escalations', current => ({ ...current, [key]: Number(e.target.value) }))} /></label>)}
    </div><p className="muted small">Urgent coverage, external-deadline and payroll exceptions need immediate attention. Waiting tasks must retain a follow-up date.</p></section>
    <div className="form-actions workflow-save"><span className="muted small">Changes apply across the agency after saving.</span><Button type="submit" variant="primary" disabled={!dirty}>Save workflow settings</Button><SaveStatus {...status.status} /></div>
  </fieldset></form>;
}

function PeoplePicker({label, users, selected, onChange}: {label:string; users:{id:string;name:string}[]; selected:string[]; onChange:(ids:string[])=>void}) {
  const [query,setQuery]=useState('');
  const choices=[...users,...selected.filter(id=>!users.some(u=>u.id===id)).map(id=>({id,name:'Unavailable user — remove assignment'}))];
  return <div className="field workflow-people"><span>{label}</span><details><summary>{selected.length ? selected.map(id=>choices.find(u=>u.id===id)?.name).join(', ') : 'Choose people'}<span aria-hidden="true">⌄</span></summary><div className="workflow-people-menu"><Input aria-label={`Search ${label.toLowerCase()}`} placeholder="Find a teammate…" value={query} onChange={e=>setQuery(e.target.value)}/>{choices.filter(u=>u.name.toLowerCase().includes(query.toLowerCase())).map(u=><label key={u.id}><Input type="checkbox" checked={selected.includes(u.id)} onChange={e=>onChange(e.target.checked?[...selected,u.id]:selected.filter(id=>id!==u.id))}/>{u.name}</label>)}</div></details></div>;
}
