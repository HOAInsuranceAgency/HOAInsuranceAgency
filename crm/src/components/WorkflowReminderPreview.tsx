import {useState} from 'react';
import {parseSalesWorkflowSettings,type SalesWorkflowSettings} from '../../../shared/salesWorkflowSettings';
import type {ReminderPreview, RouteState} from '../../../shared/reminderRouting';
import {communicationRequest} from '../lib/communications';
import {Button} from './ui/Button';

const labels:Record<RouteState,string>={
  READY:'Would include', QUEUED:'Waiting for window', UNROUTED:'Needs a recipient', COVERED:'Already covered',
  SENT:'Already sent', SENDING:'Awaiting confirmation', UNKNOWN:'Verify delivery', FAILED:'Delivery failed',
};
const needsReview = (state:RouteState) => ['UNROUTED','UNKNOWN','FAILED','SENDING'].includes(state);

export default function WorkflowReminderPreview({version,draft,users}:{
  version:number;draft?:SalesWorkflowSettings;users:{id:string;name:string}[];
}){
  const [result,setResult]=useState<ReminderPreview>();
  const [busy,setBusy]=useState(false), [error,setError]=useState(''), [exceptions,setExceptions]=useState(false);
  async function run(previous?:ReminderPreview){
    setBusy(true);setError('');
    if(!previous){setResult(undefined);setExceptions(false);}
    try{
      const settings=draft?parseSalesWorkflowSettings(draft):undefined;
      const page=await communicationRequest('salesWorkflowReminderPreview',{
        version,...(settings?{settings}:{}),...(previous?.nextToken?{nextToken:previous.nextToken}:{}),
      });
      setResult(previous ? {...page,rows:[...previous.rows,...page.rows]} : page);
    }catch(e){
      setError(e instanceof Error?e.message:'Could not verify all routes. Try again.');
    }finally{setBusy(false);}
  }
  const format=(at:string)=>new Date(at).toLocaleString('en-US',{timeZone:result?.timezone,month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'});
  const issues=result?.rows.filter(r=>needsReview(r.state)||r.fallback)??[];
  const rows=exceptions?issues:result?.rows??[];
  return <section aria-label="Reminder preview" className="route-review">
    <div className="route-intro">
      <div><h3>Reminder routing <span className="workflow-tag">No send</span></h3>
        <p>Check {draft?'unsaved settings':'current settings'} against open work. This preview never sends messages or saves changes.</p></div>
      <Button type="button" variant="primary" disabled={busy} onClick={()=>void run()}>{busy?'Checking routes…':result?'Refresh preview':'Preview reminders'}</Button>
    </div>
    {error&&<p className="warning-text" role="alert">{error}</p>}
    {result&&<>
      <div className="route-summary" role="status">
        <div><strong>{result.rows.length} {result.rows.length===1?'reminder':'reminders'}{result.nextToken?' so far':''} · {issues.length} {issues.length===1?'needs':'need'} review</strong>
          <p>{result.saved?'Saved settings':draft?'Unsaved draft':'Agency defaults'} · Checked {format(result.asOf)}</p></div>
        <div><strong>Next digest · {format(result.nextDigestAt)}</strong>
          <p>{result.routine?'Digest window open':'Digest window closed'} · {result.staffed?'Business hours':'No after-hours coverage'}</p></div>
        {issues.length>0&&<Button type="button" variant="secondary" aria-pressed={exceptions} onClick={()=>setExceptions(!exceptions)}>{exceptions?'Show all reminders':'Show exceptions'}</Button>}
      </div>
      {rows.length?<div className="route-list">
        <div className="route-heading"><span>Follow-up</span><span>Recipient</span><span>Routing decision</span></div>
        {rows.map((row,index)=><div className="route-line" key={index}>
          <div><strong>{row.label}</strong>
            <p>{row.kind==='BINDING'?'Binding':row.kind==='TASK'?'Handoff':row.kind==='PAYROLL'?'Payroll':'Calendar'}{row.dueAt?' · '+format(row.dueAt):''}</p>
            {row.externalAt&&<p>Carrier deadline · {format(row.externalAt)}</p>}
            {row.path.startsWith('/accounts/')&&<a href={row.path} target="_blank" rel="noreferrer">Review account ↗</a>}</div>
          <div><strong>{row.userId?users.find(u=>u.id===row.userId)?.name??'Check team directory':'No eligible recipient'}</strong><p>{row.route}</p></div>
          <div><strong className={needsReview(row.state)||row.fallback?'warning-text':''}>{labels[row.state]}</strong><p>{row.reason}</p></div>
        </div>)}
      </div>:exceptions?<p>No exceptions in the reminders shown.</p>:!result.nextToken&&<p>No reminders in this window. Completed tasks and work awaiting prerequisites are excluded.</p>}
      {result.nextToken&&<div className="route-intro">
        <p>More records remain to be checked. Totals reflect the pages reviewed so far.</p>
        <Button type="button" variant="secondary" disabled={busy} onClick={()=>void run(result)}>{busy?'Checking…':'Check next page'}</Button>
      </div>}
    </>}
    <p>Existing tasks keep their recorded owners until a transfer is accepted. Payroll notices cover calendar dates only. Payroll reports have separate controls.</p>
  </section>;
}
