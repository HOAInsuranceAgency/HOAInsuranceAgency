import Modal from './Modal';
import {carrierPolicyNumber} from '../../../shared/policyNumber';
import {automaticTask} from '../../../shared/handoffFacts';
import HandoffResources from './HandoffResources';
import {reviewPolicyNumber} from '../lib/commissions';
import './PolicyHandoff.css';
import {useEffect,useRef,useState} from 'react';
import {Button} from './ui/Button';
import {Input} from './ui/Input';
import {Textarea} from './ui/Textarea';
import {Table} from './ui/Table';
import {Select} from './ui/Select';
import {communicationRequest} from '../lib/communications';
import type {CommunicationInput} from '../lib/communicationContracts';
import {useAsyncResource} from '../lib/useAsyncResource';
import {useLiveUpdateBlock} from '../lib/useLiveUpdates';
import {friendlyError} from '../lib/client';
import {useAccountPermissions} from './AccountPermissions';
import {inheritedWork,handoffTaskActionAt,type HandoffView,type HandoffTask} from '../../../shared/policyHandoff';
function localDateTime(value?:string){
 if(!value)return '';const date=new Date(value);if(!Number.isFinite(date.getTime()))return '';
 const pad=(n:number)=>String(n).padStart(2,'0');
 return date.getFullYear()+'-'+pad(date.getMonth()+1)+'-'+pad(date.getDate())+'T'+pad(date.getHours())+':'+pad(date.getMinutes());
}
export default function PolicyHandoffs({accountId,policyNumbers={},onLoaded,onSummary}:{accountId:string;onSummary?:(rows:HandoffView[]|undefined)=>void;policyNumbers?:Record<string,string>;onLoaded?:(policyIds:string[])=>void}){
  const resource=useAsyncResource(()=>communicationRequest('policyHandoffs',{accountId}),[accountId],{live:true});
  useEffect(()=>{if(resource.data)onLoaded?.(resource.data.handoffs.map(h=>h.policyId));},[resource.data,onLoaded]);
  useEffect(()=>{onSummary?.(resource.error||resource.refreshError?undefined:resource.data?.handoffs);},[onSummary,resource.data,resource.error,resource.refreshError]);
  const linked=useAsyncResource(()=>resource.data?.handoffs.length?communicationRequest('handoffResources',{accountId}):Promise.resolve(null),[accountId,resource.data?.handoffs.length??0],{live:true,clearDataOnError:()=>true});
  const team=useAsyncResource(()=>communicationRequest('team',{}),[],{live:true});
  const [editing,setEditing]=useState<{handoff:HandoffView;taskId:string}|null>(null),[status,setStatus]=useState('DONE'),[evidence,setEvidence]=useState(''),[followUp,setFollowUp]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const [carrierPromise,setCarrierPromise]=useState('');
  const [ownerChange,setOwnerChange]=useState<{handoff:HandoffView;task?:HandoffTask;userId:string;backupIds:string[]}|null>(null);
  const [discrepancy,setDiscrepancy]=useState<HandoffView|null>(null);
  const [numberChange,setNumberDraft]=useState<{handoff:HandoffView;review:boolean;number:string}|null>(null);
  function setNumberChange(change:typeof numberChange) {
    // Normalize only the initial proposal. Keep typed text and review evidence intact.
    setNumberDraft(change && !change.review
      ? {...change,number:carrierPolicyNumber(change.number,change.handoff.policyId)} : change);
  }
  const permissions=useAccountPermissions(),actor=resource.data?.actorId;
  const [start,setStart]=useState<{handoff:HandoffView;task:HandoffTask;value:string}|null>(null);
  const eligible=(id:string)=>resource.data?.accountEligibleIds?.includes(id)??true;
  const moving=(h:HandoffView)=>inheritedWork(h).map(t=>t.label).join(' · ')||'No open inherited tasks';
  const formOpen=!!start||!!editing||!!ownerChange||!!discrepancy||!!numberChange;
  const surfaceRef=useRef<HTMLElement>(null),returnFocusRef=useRef<HTMLElement|null>(null);
  useEffect(()=>{
    if(formOpen){
      // The shared dialog has already focused its shell. The trigger was captured on click.
      const heading=surfaceRef.current?.querySelector<HTMLElement>('.quote-flow-panel h4');
      heading?.focus({preventScroll:true});
      heading?.scrollIntoView?.({block:'start',behavior:'instant'});
    }else if(returnFocusRef.current?.isConnected){
      returnFocusRef.current.focus({preventScroll:true});
      returnFocusRef.current.scrollIntoView?.({block:'nearest',behavior:'instant'});
      returnFocusRef.current=null;
    }
  },[formOpen]);
  useLiveUpdateBlock(formOpen||busy);
  const canAssign=(h:HandoffView,t?:HandoffTask)=>permissions.edit&&(resource.data?.administrator||actor===h.ownerId||!!t&&actor===t.ownerId);
  const canUpdate=(h:HandoffView,t:HandoffTask)=>canAssign(h,t)||permissions.edit&&!!actor&&t.backupIds?.includes(actor);
  // A designated backup can propose a correction, but cannot transfer a task.
  const canManage=(h:HandoffView,reviewer?:HandoffTask)=>reviewer?canUpdate(h,reviewer):canAssign(h);
  async function update(handoff:HandoffView,input:Omit<CommunicationInput<'updatePolicyHandoff'>,'accountId'|'policyId'|'version'>){
    if(busy)return;setBusy(true);setError('');
    try{await communicationRequest('updatePolicyHandoff',{accountId,policyId:handoff.policyId,version:handoff.version,...input},true);setStart(null);setEditing(null);setOwnerChange(null);setDiscrepancy(null);setNumberChange(null);await resource.refetch();}
    catch(e){setError(friendlyError(e,'Could not update handoff.'));}finally{setBusy(false);}
  }
  async function reviewNumber(decision:'APPROVE'|'REJECT'){
    if(!numberChange?.handoff.policyNumberChange||busy)return;setBusy(true);setError('');
    const handoff=numberChange.handoff;
    try{
      await reviewPolicyNumber({accountId,policyId:handoff.policyId,version:handoff.version,requestId:handoff.policyNumberChange!.id,decision,evidence});
      setNumberChange(null);
      await resource.refetch();
    }
    catch(e){setError(friendlyError(e,'Could not review the policy number.'));}finally{setBusy(false);}
  }
  function changeOwner(handoff:HandoffView,task?:HandoffTask){setError('');setOwnerChange({handoff,task,userId:task?.requestedOwnerId||task?.ownerId||'',backupIds:task?.backupIds??[]});}

  const name=(id:string)=>{const user=team.data?.team.find(u=>u.userId===id);return user?`${user.name}${user.enabled?'':' (unavailable)'}`:id?'Assigned teammate':'Needs assignment';};
  async function save(){
    if(!editing||busy)return;
    const task=editing.handoff.tasks.find(t=>t.id===editing.taskId);
    const changedPromise=editing.taskId==='policyCollection'&&carrierPromise!==localDateTime(task?.carrierPromisedAt);
    if(editing.taskId==='discrepancyTriage'&&status==='DONE'&&!evidence.trim()){setError('Describe how the discrepancy was resolved.');return;}
    if(status==='WAITING'){
      if(!followUp||!Number.isFinite(Date.parse(followUp))||Date.parse(followUp)<=Date.now()){setError('Choose a future next follow-up time before saving.');return;}
      if(changedPromise&&(!carrierPromise||!Number.isFinite(Date.parse(carrierPromise))||Date.parse(carrierPromise)<=Date.now())){setError('Keep the recorded carrier promise or enter a new future delivery time.');return;}
    }
    setBusy(true);setError('');
    try{await communicationRequest('updatePolicyHandoff',{accountId,policyId:editing.handoff.policyId,version:editing.handoff.version,action:'TASK',taskId:editing.taskId,status,evidence,...(status==='WAITING'?{nextFollowUpAt:new Date(followUp).toISOString(),...(changedPromise&&carrierPromise?{carrierPromisedAt:new Date(carrierPromise).toISOString()}:{})}:{})},true);setEditing(null);await resource.refetch();}
    catch(e){setError(friendlyError(e,'Could not update handoff.'));}finally{setBusy(false);}
  }
  if(!resource.data?.handoffs.length&&!resource.error&&!resource.refreshError)return null;
  const active=start?.handoff??editing?.handoff??ownerChange?.handoff??numberChange?.handoff??discrepancy;
  const finalNumber=(h:HandoffView)=>carrierPolicyNumber(
    h.policyNumberChange?.status==='APPLIED'?h.policyNumberChange.proposedNumber:policyNumbers[h.policyId],h.policyId);
  const policyLabel=active && finalNumber(active);
  const validNumber=numberChange && carrierPolicyNumber(numberChange.number,numberChange.handoff.policyId);
  const unchanged=numberChange && !numberChange.review && validNumber && validNumber===policyLabel;
  const reviewNeedsNumber=editing?.taskId==='policyReview' && !policyLabel;
  const tasks=resource.data?.handoffs.flatMap(h=>h.tasks.filter(t=>t.status!=='DONE'))??[];
  const unassigned=tasks.filter(t=>!t.ownerId||!eligible(t.ownerId));
  const provisional=tasks.some(t=>t.provisional&&!t.payment&&!t.awaitingStart);
  const resolution=editing?.taskId==='discrepancyTriage'&&status==='DONE';
  function closePanel(){
    if(busy)return;
    setStart(null);setEditing(null);setOwnerChange(null);setDiscrepancy(null);setNumberChange(null);setError('');
  }
  return <section ref={surfaceRef} onClickCapture={e=>{
    if(!formOpen && e.target instanceof Element) returnFocusRef.current=e.target.closest('button');
  }} className="policy-handoff workflow-surface"><div className="section-header"><div><h3>Post-bind handoff</h3><p className="small muted">Issuance, delivery and billing — with a clear owner for each step.</p></div>{!resource.error && !resource.refreshError && resource.data && <span className="workflow-tag">{tasks.length} outstanding</span>}</div>{(resource.error||resource.refreshError)&&<p role="alert">{resource.error||resource.refreshError} <Button variant="secondary" disabled={resource.loading||busy} onClick={()=>void resource.refetch()}>Retry handoff</Button></p>}
    {!resource.error && !resource.refreshError && <div className="handoff-notices">
      {unassigned.length>0 && <p><strong>{unassigned.length} unassigned</strong> · {[...new Set(unassigned.map(t=>t.label))].join(', ')}. The handoff owner or administrator can request an assignment under Manage owner.</p>}
      {provisional && <p><strong>Provisional dates</strong> · Confirm the marked targets against the agency calendar. Carrier deadlines still apply.</p>}
      {resource.data?.administrator && (provisional || resource.data.handoffs.some(h=>h.calendarReviewNeeded)) &&
        <p>Check the calendar period and closures in Admin Settings → Hours &amp; holidays. Review existing targets separately.</p>}
    </div>}
    {resource.data?.handoffs.map(h=>{
      const issueOpen=!!h.discrepancy&&!h.discrepancy.resolvedAt,reviewer=h.tasks.find(t=>t.id==='policyReview');
      const openTasks=h.tasks.filter(t=>t.status!=='DONE');
      const missingOwners=openTasks.filter(t=>!t.ownerId||!eligible(t.ownerId)).length;
      const pending=h.policyNumberChange?.status==='PENDING';
      const number=finalNumber(h);
      const needsNumber=!number && !pending && reviewer && reviewer.status!=='DONE' && h.tasks.some(t=>t.id==='policyCollection' && t.status==='DONE');
      return <details key={h.policyId} open={resource.data?.handoffs.length===1}>
        <summary>
          <span className="handoff-policy-title">
            <strong>{number||'Policy number pending'}</strong><span>{name(h.ownerId)}</span>
            {issueOpen && <small>Discrepancy open</small>}
            {pending && <small>Awaiting number review</small>}
            {needsNumber && <small>Final number needed</small>}
            {missingOwners>0 && <small>{missingOwners} unassigned</small>}
          </span>
          <span className="workflow-tag">{openTasks.length} outstanding</span>
        </summary>
        <div className="toolbar">
          <p className="small muted">{h.requestedOwnerId?`Awaiting ${name(h.requestedOwnerId)} to accept. ${name(h.ownerId)} remains responsible.`:'The current owner remains responsible until a teammate accepts.'}</p>
          {permissions.edit&&h.requestedOwnerId===actor&&!!actor&&<Button disabled={busy||formOpen} onClick={()=>void update(h,{action:'ACCEPT_OWNER'})}>Accept handoff</Button>}
          {canManage(h)&&<Button controlSize="compact" variant="link" disabled={busy||formOpen} onClick={()=>changeOwner(h)}>Transfer ownership</Button>}
          {canManage(h,reviewer)&&h.policyNumberChange?.status!=='PENDING'&&<Button controlSize="compact" variant="link" disabled={busy||formOpen} onClick={()=>{setNumberChange({handoff:h,review:false,number:h.policyNumberChange?.status==='APPLIED'?h.policyNumberChange.proposedNumber:policyNumbers[h.policyId]||''});setEvidence('');setError('');}}>Propose final policy number</Button>}
          {!issueOpen&&reviewer&&canUpdate(h,reviewer)&&<Button controlSize="compact" variant="link" disabled={busy||formOpen} onClick={()=>{setDiscrepancy(h);setEvidence('');setError('');}}>Report discrepancy</Button>}
        </div>
        {h.policyNumberChange&&<div className={h.policyNumberChange.status==='PENDING'?'handoff-number alert warning':'handoff-number small muted'}>
          <strong>{h.policyNumberChange.status==='PENDING'?'Policy number awaiting review':h.policyNumberChange.status==='APPLIED'?'Policy number updated':'Policy number returned for correction'}</strong>
          <p>{carrierPolicyNumber(h.policyNumberChange.previousNumber,h.policyId)||'Not recorded'} → {h.policyNumberChange.proposedNumber}</p>
          <details><summary>Source &amp; review reference</summary><p>{h.policyNumberChange.evidence}</p>{h.policyNumberChange.reviewEvidence&&<p>{h.policyNumberChange.reviewEvidence}</p>}</details>
          {h.policyNumberChange.status==='PENDING'&&resource.data?.canApprovePolicyNumber&&<Button disabled={busy||formOpen} onClick={()=>{setNumberChange({handoff:h,review:true,number:h.policyNumberChange!.proposedNumber});setEvidence('');setError('');}}>Review policy number</Button>}
        </div>}
        {h.requestedOwnerId && <p className="small muted">On acceptance · {moving(h)}</p>}
        {resource.data?.administrator && !!h.dateChanges?.length && <details className="handoff-date-review">
          <summary>Review provisional dates <span>{h.dateChanges.length} internal {h.dateChanges.length===1?'target':'targets'}</span></summary>
          <p className="small muted">Only the listed targets will change. Carrier promises, invoice terms and completed work stay as recorded.</p>
          {h.dateChanges.map(c=><p className="small" key={c.id}><strong>{h.tasks.find(t=>t.id===c.id)?.label}</strong> · {new Date(c.previous).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'})} → {new Date(c.proposed).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'})}</p>)}
          <Button disabled={!permissions.edit||busy||formOpen} onClick={()=>void update(h,{action:'RECALCULATE_DATES',dateChanges:h.dateChanges})}>Apply reviewed dates</Button>
        </details>}
        {h.discrepancy&&<div className={issueOpen?'alert warning':'small muted'} role="status">
          <strong>{issueOpen?'Policy discrepancy — review and delivery paused':'Policy discrepancy resolved'}</strong><p>{h.discrepancy.description}</p>
          {h.discrepancy.resolution&&<p>Resolution: {h.discrepancy.resolution}</p>}
        </div>}
        {linked.error?<p role="alert">{linked.error} <Button controlSize="compact" variant="link" onClick={()=>void linked.refetch()}>Retry linked records</Button></p>:linked.data?<HandoffResources accountId={accountId} policyId={h.policyId} resource={linked.data.policies.find(p=>p.policyId===h.policyId)}/>:<p className="small muted">Loading linked documents and billing…</p>}
        <div className="table-wrap"><Table><thead><tr><th>Next action</th><th>Owner</th><th>Due / completed</th><th>Status</th><th/></tr></thead><tbody>
          {h.tasks.map(t=>{
            const dependency=t.id==='policyReview'?'policyCollection':t.id==='policyDelivery'?'policyReview':undefined;
            const blockedByIssue=issueOpen&&['policyReview','policyDelivery'].includes(t.id);
            const waitingOnNumber=h.policyNumberChange?.status==='PENDING'&&['policyReview','policyDelivery'].includes(t.id);
            const waiting=waitingOnNumber||blockedByIssue||!!dependency&&h.tasks.find(x=>x.id===dependency)?.status!=='DONE';
            const missingNumber=t.id==='policyReview' && needsNumber && !waiting;
            return <tr key={t.id}>
              <td>{t.label}{automaticTask(t.id)?<small>{t.evidence}</small>:t.evidence&&<details><summary className="small">Reference</summary><p>{t.evidence}</p></details>}</td>
              <td>{name(t.ownerId)}{t.ownerId && !eligible(t.ownerId) && <small className="warning-text">Reassign · access unavailable</small>}
                {!!t.backupIds?.length&&<details className="small"><summary>{t.backupIds.length} backup{t.backupIds.length===1?'':'s'}</summary>{t.backupIds.map(id=><div key={id}>{name(id)}{!eligible(id)&&' · needs access'}</div>)}</details>}
                {t.requestedOwnerId&&<small className="muted"> · Awaiting {name(t.requestedOwnerId)}</small>}
                {permissions.edit&&t.status!=='DONE'&&t.requestedOwnerId===actor&&!!actor&&<Button controlSize="compact" variant="link" disabled={busy||formOpen} onClick={()=>void update(h,{action:'ACCEPT_TASK_OWNER',taskId:t.id})}>Accept task</Button>}
                {t.status!=='DONE'&&canAssign(h,t)&&<Button controlSize="compact" variant="link" disabled={busy||formOpen} onClick={()=>changeOwner(h,t)}>Manage owner</Button>}
              </td>
              <td>{t.payment?t.payment.dueOn?new Date(t.payment.dueOn+'T12:00:00').toLocaleDateString():t.payment.issuedAt?'Due upon receipt':'Check invoice terms':t.awaitingStart&&t.status!=='DONE'?'Clock not started':t.status==='DONE'?t.completedAt?new Date(t.completedAt).toLocaleDateString():'—':waiting?(waitingOnNumber?'After policy number review':blockedByIssue?'After discrepancy resolution':'After preceding step'):!handoffTaskActionAt(t)?'Confirm target':<>{t.provisional && 'Provisional · '}{new Date(handoffTaskActionAt(t)).toLocaleDateString()}{t.status==='WAITING'&&<small>{new Date(handoffTaskActionAt(t)).toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit',timeZoneName:'short'})}</small>}{t.internalDueAt&&t.internalDueAt!==handoffTaskActionAt(t)&&<small>Internal target {new Date(t.internalDueAt).toLocaleString()}</small>}{t.carrierPromisedAt&&<small className="muted"> · Carrier promise {new Date(t.carrierPromisedAt).toLocaleString()}</small>}</>}</td>
              <td>{t.payment?t.payment.needsAttention?'Check payment':'Payment pending':t.awaitingStart&&t.status!=='DONE'?t.id==='binderDelivery'?'Awaiting receipt':'Awaiting billing inputs':missingNumber?'Record the final policy number first':waiting?(waitingOnNumber?'Number review pending':blockedByIssue?'Needs resolution':'Waiting on prior step'):t.status==='DONE'?'Complete':t.status==='WAITING'?'Waiting':'Outstanding'}{!t.payment&&!waiting&&h.escalations[t.id]&&h.escalations[t.id]!=='NONE'&&<small className="warning-text"> · {h.escalations[t.id].toLowerCase()} follow-up{h.escalationTargets?`: ${h.escalationTargets[t.id]?name(h.escalationTargets[t.id]):'needs assignment'}`:''}</small>}</td>
              <td>{!t.startedAt&&!t.payment&&t.status!=='DONE'&&['binderDelivery','invoicePreparation'].includes(t.id)&&<Button controlSize="compact" variant="link" disabled={!canUpdate(h,t)||busy||formOpen} onClick={()=>{setError('');setStart({handoff:h,task:t,value:localDateTime(new Date().toISOString())});}}>{t.id==='binderDelivery'?'Binder received':'Billing inputs ready'}</Button>}{t.awaitingStart&&t.status!=='DONE'?null:automaticTask(t.id)?<span className="handoff-auto">Automatic</span>:<Button controlSize="compact" variant="link" disabled={!canUpdate(h,t)||busy||formOpen||waiting} onClick={()=>{setEditing({handoff:h,taskId:t.id});setStatus(t.status==='WAITING'?'WAITING':t.status==='DONE'||missingNumber?'OPEN':'DONE');setEvidence(t.status==='WAITING'?t.evidence??'':'');setFollowUp(localDateTime(t.nextFollowUpAt));setCarrierPromise(localDateTime(t.carrierPromisedAt));setError('');}}>Update</Button>}</td>
            </tr>;
          })}
        </tbody></Table></div>
      </details>;
    })}
    {formOpen && <Modal title={policyLabel?'Policy handoff · '+policyLabel:'Policy handoff'} className="modal-form handoff-modal" onClose={closePanel}>
    {start&&<section className="quote-flow-panel">
      <h4 tabIndex={-1}>{start.task.id==='binderDelivery'?'Record binder receipt':'Confirm complete billing inputs'}</h4>
      <p className="small muted">The internal deadline starts from this event. The CRM will record your confirmation.</p>
      <label className="field">{start.task.id==='binderDelivery'?'Received':'Ready'} at (your local time)<Input type="datetime-local" value={start.value} max={localDateTime(new Date().toISOString())} disabled={busy} onChange={e=>setStart({...start,value:e.target.value})}/></label>
      <div className="form-actions"><Button variant="primary" disabled={busy||!Number.isFinite(Date.parse(start.value))||Date.parse(start.value)>Date.now()} onClick={()=>void update(start.handoff,{action:'START_TASK',taskId:start.task.id,startedAt:new Date(start.value).toISOString()})}>Confirm and start deadline</Button><Button disabled={busy} onClick={closePanel}>Cancel</Button></div>
    </section>}
    {numberChange&&<section className="quote-flow-panel">
      <h4 tabIndex={-1}>{numberChange.review?'Review final policy number':'Propose final policy number'}</h4><p className="small muted">Approval updates the policy and its commission reference together. Original issued documents and payroll reports retain their recorded numbers.</p>
      <label className="field">Carrier policy number<Input placeholder="Policy number pending" value={numberChange.number} maxLength={128} disabled={busy||numberChange.review} onChange={e=>setNumberDraft({...numberChange,number:e.target.value})}/></label>
      {numberChange.number.trim() && !validNumber && <p className="warning-text" role="alert">{numberChange.review?'Return this placeholder for correction.':'Enter the final number printed on the carrier policy.'}</p>}
      {unchanged && <p className="small muted">This number is already recorded.</p>}
      <label className="field">{numberChange.review?'Review evidence':'Issued policy or carrier confirmation reference'}<Input value={evidence} maxLength={2000} disabled={busy} onChange={e=>setEvidence(e.target.value)}/></label>
      <div className="form-actions">{numberChange.review?<><Button variant="primary" disabled={busy||!evidence.trim()||!validNumber} onClick={()=>void reviewNumber('APPROVE')}>Approve &amp; synchronize</Button><Button disabled={busy||!evidence.trim()} onClick={()=>void reviewNumber('REJECT')}>Return for correction</Button></>:<Button variant="primary" disabled={busy||!evidence.trim()||!validNumber||!!unchanged} onClick={()=>void update(numberChange.handoff,{action:'PROPOSE_POLICY_NUMBER',policyNumber:numberChange.number.trim(),evidence})}>Submit for review</Button>}<Button disabled={busy} onClick={()=>{setNumberChange(null);setError('');}}>Cancel</Button></div>
    </section>}
    {ownerChange&&<div className="quote-flow-panel">
      <h4 tabIndex={-1}>{ownerChange.task?`${ownerChange.task.label} · responsibility`:'Transfer handoff ownership'}</h4>
      <p className="small muted">The current owner stays responsible until the teammate accepts. Assignments do not grant account access.</p>
      {!ownerChange.task && <p className="small"><strong>Moves on acceptance</strong> · {moving(ownerChange.handoff)}</p>}
      {team.error&&<p role="alert">{team.error} <Button controlSize="compact" variant="link" disabled={busy} onClick={()=>void team.refetch()}>Reload team</Button></p>}
      <label className="field">{ownerChange.task?'Task owner':'New handoff owner'}<Select value={ownerChange.userId} disabled={busy} onChange={e=>setOwnerChange({...ownerChange,userId:e.target.value})}>
        <option value="">Choose a teammate</option>{team.data?.team.filter(u=>u.enabled&&eligible(u.userId)&&(!!ownerChange.task||u.userId!==ownerChange.handoff.ownerId)).map(u=><option key={u.userId} value={u.userId}>{u.name}</option>)}
      </Select></label>
      {ownerChange.task&&<details><summary>Backup teammates · {ownerChange.backupIds.length} selected</summary>
        <fieldset disabled={busy}><legend className="small">Backups can update this task if they have account access.</legend>
          {team.data?.team.filter(u=>(u.enabled&&eligible(u.userId)||ownerChange.backupIds.includes(u.userId))&&u.userId!==ownerChange.task?.ownerId).map(u=><label key={u.userId} className="checkbox-label"><Input type="checkbox" disabled={!u.enabled&&!ownerChange.backupIds.includes(u.userId)} checked={ownerChange.backupIds.includes(u.userId)} onChange={e=>setOwnerChange({...ownerChange,backupIds:e.target.checked?[...ownerChange.backupIds,u.userId]:ownerChange.backupIds.filter(id=>id!==u.userId)})}/>{u.name}{(!u.enabled||!eligible(u.userId))&&' (unavailable)'}</label>)}
          {ownerChange.backupIds.filter(id=>!team.data?.team.some(u=>u.userId===id)).map(id=><label key={id} className="checkbox-label"><Input type="checkbox" checked onChange={()=>setOwnerChange({...ownerChange,backupIds:ownerChange.backupIds.filter(value=>value!==id)})}/>Unavailable teammate</label>)}
        </fieldset>
      </details>}
      <div className="form-actions"><Button variant="primary" disabled={busy||!ownerChange.userId} onClick={()=>void update(ownerChange.handoff,ownerChange.task?{action:'TASK_RESPONSIBILITY',taskId:ownerChange.task.id,userId:ownerChange.userId,backupIds:ownerChange.backupIds}:{action:'REQUEST_OWNER',userId:ownerChange.userId})}>{ownerChange.task?'Save responsibility':'Request handoff'}</Button><Button disabled={busy} onClick={()=>{setOwnerChange(null);setError('');}}>Cancel</Button></div>
    </div>}
    {discrepancy&&<div className="quote-flow-panel">
      <h4 tabIndex={-1}>Report policy discrepancy</h4><p className="small muted">Explain the difference from the confirmed terms. The policy reviewer will own resolution, and review and delivery will pause.</p>
      <label className="field">Discrepancy and carrier reference<Textarea value={evidence} maxLength={2000} rows={3} disabled={busy} onChange={e=>setEvidence(e.target.value)}/></label>
      <div className="form-actions"><Button variant="primary" disabled={busy||!evidence.trim()} onClick={()=>void update(discrepancy,{action:'REPORT_DISCREPANCY',evidence})}>Create resolution task</Button><Button disabled={busy} onClick={()=>{setDiscrepancy(null);setError('');}}>Cancel</Button></div>
    </div>}
    {editing&&<div className="quote-flow-panel">
      <h4 tabIndex={-1}>{editing.handoff.tasks.find(t=>t.id===editing.taskId)?.label}</h4>
      <p className="small muted">Save progress after the work is done. The CRM links this update to the policy and records who saved it and when.</p>
      {reviewNeedsNumber && <p className="warning-text">Propose the final carrier number and get approval before completing policy review. You can still schedule a follow-up.</p>}
      <div className="form-grid">
        <label className="field">Status<Select value={status} disabled={busy} onChange={e=>{
          setStatus(e.target.value);setError('');
          if(evidence===editing.handoff.tasks.find(t=>t.id===editing.taskId)?.evidence)setEvidence('');
        }}><option value="DONE" disabled={reviewNeedsNumber}>Complete</option><option value="WAITING">Waiting</option><option value="OPEN">Outstanding</option></Select></label>
        {status==='WAITING'&&<label className="field">Next follow-up (your local time)<Input type="datetime-local" value={followUp} onChange={e=>setFollowUp(e.target.value)} disabled={busy}/></label>}
      </div>
      {status==='WAITING'&&editing.taskId==='policyCollection'&&<details className="workflow-optional" open={!!carrierPromise}><summary>Carrier promised delivery <span>When provided</span></summary><label className="field">Promised delivery (your local time)<Input type="datetime-local" value={carrierPromise} onChange={e=>setCarrierPromise(e.target.value)} disabled={busy}/></label><p className="small muted">The earliest of your follow-up, the internal target and the carrier promise drives the next action. Holidays never move the promise.</p></details>}
      {resolution ? <label className="field">Resolution or carrier follow-up reference<Input value={evidence} maxLength={2000} onChange={e=>setEvidence(e.target.value)} disabled={busy}/></label> :
        <details className="workflow-optional" open={!!evidence}>
          <summary>Add a note or document link <span>Optional</span></summary>
          <label className="field">Document, delivery or follow-up reference<Input value={evidence} maxLength={2000} onChange={e=>setEvidence(e.target.value)} disabled={busy}/></label>
        </details>}
      {status==='WAITING'&&!followUp&&<p className="small muted">Choose the next follow-up time to save.</p>}
      <div className="form-actions">
        <Button variant="primary" disabled={busy||reviewNeedsNumber&&status==='DONE'||resolution&&!evidence.trim()||status==='WAITING'&&!followUp} onClick={()=>void save()}>{busy?'Saving…':'Save progress'}</Button>
        <Button variant="secondary" disabled={busy} onClick={closePanel}>Cancel</Button>
      </div>
    </div>}
    {error&&<p role="alert" className="error-text">{error}</p>}
    </Modal>}
    {!formOpen&&error&&<p role="alert" className="error-text">{error}</p>}
  </section>;
}
