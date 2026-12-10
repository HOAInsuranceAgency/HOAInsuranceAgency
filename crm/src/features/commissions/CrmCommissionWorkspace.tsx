import { useEffect, useRef, useState, type ReactNode } from 'react';
import { zipSync } from 'fflate';
import { batchPaidCents, decimal, type CommissionOverview } from '../../../../shared/commissions';
import { exactPolicyMatches, rowIssues } from '../../../../shared/commissionIntake';
import {depositRemainingCents} from '../../../../shared/commissionDeposits';
import { payrollDay, payrollSentDay, suggestPayrollDates, type PayrollCycle } from '../../../../shared/commissionPayroll';
import { changedRunAmounts, changedPolicyFacts, currentRun, runSourceCoverage, runAgencyCents, type CommissionRunPreview, type CommissionRunWorkspace, type CommissionRunReceiptChoice, type RunHold } from '../../../../shared/commissionRun';
import { formatUsdCents as money } from '../../../../shared/money';
import { isAuthorizationError } from '../../../../shared/authorizationError';
import { workspaceAction as action, commissionWorkspaceApi, type SourceRunInput, type PayrollEventInput } from '../../lib/commissionWorkspaceApi';
import { CommissionWorkflowContext, useCommissionWorkflow, useCommissionPreference, type CommissionDestination } from '../../lib/commissionWorkflow';
import { useAsyncResource } from '../../lib/useAsyncResource';
import { useEditProtection, useCommissionUnsavedChanges } from '../../lib/commissionEditProtection';
import CommissionIntake from '../../components/CommissionIntake';
import CommissionPayroll from '../../components/CommissionPayroll';
import CommissionReferenceField from '../../components/CommissionReferenceField';
import CommissionPaymentConfirmation from '../../components/CommissionPaymentConfirmation';
import '../../components/LeadWorkspaceHeader.css';
import '../../components/LeadRecordBrief.css';
import '../../components/RecordWorkspace.css';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { Table } from '../../components/ui/Table';
import '../../components/CommissionMonthlyWorkspace.css';
import './CrmCommissionWorkspace.css';

type Props = {data:CommissionOverview;refresh:()=>Promise<void>;denied:(error:unknown)=>void;renderPolicySetup:(number:string,carrierId:string,adopted:(id:string)=>void)=>ReactNode};
type Dialog = {kind:'statement';target:CommissionDestination}|{kind:'calendar'}|{kind:'source-run'}|{kind:'release-hold'}|{kind:'hold';item:{kind:RunHold['kind'];id:string;version:number;reference:string}}|{kind:'event';eventKind:'SUBMISSION'|'PAYMENT'};
export default function CrmCommissionWorkspace(props:Props) {
  const workflow=useCommissionWorkflow(), {requestLeave}=useEditProtection();
  const [selected,setSelected]=useCommissionPreference('monthly-run','');
  const [closeToday,setCloseToday]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
  const [dialog,setDialog]=useState<Dialog|null>(null),[view,setView]=useState<'decisions'|'lines'|'sources'>('decisions');
  const baseline=useRef<CommissionRunPreview>();
  const [acceptedToken,setAcceptedToken]=useState('');
  const saving=useRef(false);
  const resource=useAsyncResource(async()=>{
    try{return await action('commissionRunWorkspace',{...(selected?{id:selected}:{}),closeToday});}
    catch(e){if(isAuthorizationError(e))props.denied(e);throw e;}
  },[selected,closeToday],{clearDataOnError:()=>true,live:{topics:['OWNER'],protectEdits:true}});
  const workspace=resource.data,cycle=workspace?currentRun(workspace.payroll.cycles,selected):undefined,preview=workspace?.preview;
  useEffect(()=>{if(workspace&&!selected){const only=currentRun(workspace.payroll.cycles);if(only)setSelected(only.id);}},[workspace,selected]);
  useEffect(()=>{baseline.current=undefined;setAcceptedToken('');setCloseToday(false);},[selected]);
  useEffect(()=>{if(preview&&!baseline.current){baseline.current=preview;setAcceptedToken(preview.token);}},[preview]);
  const changed=!!preview&&!!baseline.current&&preview.token!==acceptedToken;
  const differences=changed?changedRunAmounts(baseline.current!,preview!):[];
  const refresh=async()=>{await props.refresh();await resource.refetch();};
  const run=async(work:()=>Promise<unknown>,success:string)=>{
    if(saving.current)return;saving.current=true;setBusy(true);setError('');setMessage('');
    try{await work();await refresh();setMessage(success);}
    catch(e){if(isAuthorizationError(e))props.denied(e);setError(e instanceof Error?e.message:'Could not complete this action. Refresh and try again.');await resource.refetch();}
    finally{saving.current=false;setBusy(false);}
  };
  const closeDialog=()=>requestLeave(()=>setDialog(null));
  const switchView=(next:typeof view)=>requestLeave(()=>setView(next));
  const openStatement=(id?:string)=>setDialog({kind:'statement',target:{tab:'statements',intakeId:id??'',cycleId:cycle?.id}});
  if(!workspace)return <section className="monthly-commissions"><p role={resource.error?'alert':'status'}>{resource.error||'Preparing your commission workspace…'}</p><Button onClick={()=>void resource.refetch()}>Retry workspace</Button></section>;
  const batches=workspace.payroll.batches.filter(b=>cycle?.batchIds.includes(b.id));
  const paid=batches.reduce((n,b)=>n+batchPaidCents(b),0);
  const approved=!!cycle&&cycle.status!=='OPEN';
  const coverage=runSourceCoverage(workspace,cycle);
  const groups=approved?[]:workspace.groups.filter(group=>group.rows.some(ref=>{const source=coverage.find(s=>s.intake.id===ref.intakeId)!;const row=source.rows.find(r=>r.id===ref.rowId)!;return source.included&&rowIssues(row,source.intake.carrierId,props.data.policies,source.rows).length>0;}));
  const scopeReceipts=workspace.sources.flatMap(s=>s.settlements.filter(r=>r.status!=='VOID'&&(!cycle||r.receivedOn<=cycle.cutoff&&(cycle.sourceSettlementIds?cycle.sourceSettlementIds.includes(r.id):!cycle.selectedEarningKeys||r.status==='POSTED'))).map(r=>({...r,intake:s.intake})));
  const unresolvedDeposits=workspace.deposits.filter(d=>d.status==='AWAITING_REMITTANCE');
  const holds=workspace.runState?.holds??[];
  const pending=scopeReceipts.filter(s=>['RECORDED','POSTING'].includes(s.status));
  const ready=!!preview&&!preview.issues.length;
  const status=!cycle?'Choose a payroll run':cycle.status==='PAID'?'Completed run':cycle?.reviewRequired?'On hold':approved?(cycle?.submittedOn?'Submitted · awaiting payment':'Approved · ready for payroll'):ready?'Ready for your approval':'Needs your decision';
  const embedded={...workflow,target:dialog?.kind==='statement'?dialog.target:{tab:'payroll',cycleId:cycle?.id},
    navigate:(next:CommissionDestination)=>{if(next.tab==='payroll'){setDialog(null);if(next.cycleId)setSelected(next.cycleId);}else if(['statements','queue'].includes(next.tab))setDialog({kind:'statement',target:next});else workflow.navigate(next);},
    remember:(patch:Partial<CommissionDestination>)=>setDialog(old=>old?.kind==='statement'?{...old,target:{...old.target,...patch,cycleId:cycle?.id}}:old)};
  const download=async()=>{
    const result=await action('downloadPayrollCycle',{id:cycle!.id,...(cycle!.status==='PAID'?{historicalConfirmed:true}:{})});
    const files=Object.fromEntries(result.files.map(f=>[f.filename,Uint8Array.from(atob(f.content),c=>c.charCodeAt(0))]));
    const url=URL.createObjectURL(new Blob([zipSync(files)],{type:'application/zip'}));
    const a=document.createElement('a');a.href=url;a.download='Commission-'+cycle!.id+'-revision-'+cycle!.revision+'.zip';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  };
  return <section className="monthly-commissions" aria-label="Monthly commission workspace" data-crm-workspace="authoritative">
    <header className="lead-workspace-header monthly-heading"><div><p className="lead-workspace-eyebrow">COMMISSION WORKSPACE</p><h2>{cycle?(cycle.reason||cycle.id)+' commission payroll':'Your commission payroll'}</h2><p>{cycle?'Pay date '+cycle.payDate+' · Receipts through '+cycle.cutoff+' · '+cycle.id:'Choose a saved run once; its schedule and unpaid receipts carry forward.'}</p></div><span className="badge blue">{status}</span></header>
    <div className="monthly-actions"><label className="field">Payroll run<Select disabled={busy||!!dialog} value={selected} onChange={e=>{const id=e.target.value;requestLeave(()=>setSelected(id));}}><option value="">Choose a saved run…</option>{workspace.payroll.cycles.filter(c=>c.status!=='CANCELLED').map(c=><option key={c.id} value={c.id}>{c.id} · {c.payDate} · {c.status}</option>)}</Select></label><Button disabled={busy||!!dialog} onClick={()=>setDialog({kind:'calendar'})}>Review schedule & history</Button>{!workspace.payroll.cycles.length&&<Button disabled={busy||!!dialog} onClick={()=>void run(()=>action('initializePayrollCalendar',{}),'Payroll calendar is ready.')}>Prepare monthly calendar</Button>}</div>
    <nav className="monthly-steps" aria-label="Payroll progress"><Button variant="step" disabled={busy||!!dialog} aria-current={!approved&&!!preview?.issues.length?'step':undefined} onClick={()=>openStatement()}>1 Prepare</Button><Button variant="step" disabled={busy||!!dialog} aria-current={!approved&&!preview?.issues.length?'step':undefined} onClick={()=>switchView('lines')}>2 Review</Button><Button variant="step" aria-current={approved?'step':undefined} disabled={!approved||busy||!!dialog} onClick={()=>document.getElementById('commission-handoff')?.scrollIntoView({block:'start'})}>3 Finish</Button></nav>
    <div className="monthly-totals"><div><span>Agency receipts represented</span><strong>{money(preview?.agencyCents??runAgencyCents(batches.flatMap(b=>b.lines)))}</strong></div><div><span>{approved?'Approved':'Proposed'} employee commission</span><strong>{money(approved?cycle!.totalCents:preview?.totalCents??0)}</strong></div><div><span>Payroll submission</span><strong>{cycle?.submittedOn??'Not recorded'}</strong></div><div><span>Employee payments recorded</span><strong>{money(paid)}</strong></div></div>
    {(!dialog&&(error||resource.refreshError))&&<p role="alert" className="error-text">{error||resource.refreshError}</p>}{message&&<p role="status">{message}</p>}
    <div className={"crm-workspace-body"+(dialog?" has-inspector":"")}><div className="monthly-run-content"><fieldset disabled={busy||!!dialog||resource.loading||resource.refreshing||!!resource.refreshError}>
    {cycle?.reviewRequired&&<section className="card" role="alert"><h3>Payroll review hold</h3><p>{cycle.reviewRequired}</p><p>Resolve the underlying issue first. A submitted report can continue only if the saved employee amounts remain unchanged and HR confirms it should still be paid.</p><Button onClick={()=>{setError('');setDialog({kind:'release-hold'});}}>Review and release payroll hold</Button></section>}
    <section className="card monthly-coverage"><div><h3>Statements included in this run</h3><p>{coverage.filter(s=>s.included).length} included statements · {approved?0:pending.length} unposted receipts · {holds.length} held items</p>{coverage.filter(s=>s.included).map(s=><p key={s.intake.id}>{s.intake.reference}</p>)}<p className="small muted">Saved carrier formats, policy terms, account history and employee agreements are reused. Receipt dates determine the payroll cutoff.</p></div><Button onClick={()=>openStatement()}>Add statements & payments</Button><Button onClick={()=>{setError('');setDialog({kind:'source-run'});}}>Create a run from selected receipts</Button></section>
    {!!coverage.filter(s=>!s.included).length&&<details className="card"><summary>Outside this payroll ({coverage.filter(s=>!s.included).length} statements)</summary>{coverage.filter(s=>!s.included).map(s=><div className="monthly-source" key={s.intake.id}><p>{s.intake.reference}<br/>{s.reason}</p><Button onClick={()=>openStatement(s.intake.id)}>Review outside statement</Button></div>)}</details>}
    {cycle?.status==='OPEN'&&cycle.cutoff===payrollDay()&&<label className="monthly-confirm"><Input type="checkbox" checked={closeToday} onChange={e=>setCloseToday(e.target.checked)}/> Close today’s reviewed receipt scope for this run. Later receipts require a new review.</label>}
    {changed&&<section className="card monthly-change" aria-live="polite"><h3>Review changes before continuing</h3><p>Source records changed since this review began. Earlier approved reports stay unchanged.</p>{differences.length?differences.map(d=><p key={d.id}>{d.name}: {money(d.before)} → <strong>{money(d.after)}</strong> ({money(d.after-d.before)} difference)</p>):<p>The source details or versions changed; the employee total remains {money(preview!.totalCents)}.</p>}<p>Your final payroll confirmation includes these updated records.</p></section>}
    <div className="monthly-actions" aria-label="Review views"><Button onClick={()=>switchView('decisions')}>Needs your decision ({groups.length})</Button><Button onClick={()=>switchView('lines')}>Employee calculations</Button><Button onClick={()=>switchView('sources')}>Payments & sources</Button></div>
    {!approved&&view==='decisions'&&<><h3>{groups.length?'Just the items that need your judgment':'Saved policy and source reviews carry forward'}</h3>{groups.map(group=><GroupReview key={group.key+group.token} group={group} workspace={workspace} {...props} run={run} openStatement={openStatement}/>)}{!groups.length&&<p>No repeated policy confirmation is needed. Review any receipt issues below, then approve the displayed payroll.</p>}</>}
    {view==='sources'&&<section className="card"><h3>Statements and actual receipts</h3>{workspace.sources.map(source=><div className="monthly-source" key={source.intake.id}><div><strong>{source.intake.carrierName} · {source.intake.reference}</strong><p>Statement received {source.intake.documentReceivedOn} · {source.intake.totalCents===undefined?'Total needs review':money(source.intake.totalCents)}</p>{source.settlements.filter(s=>s.status!=='VOID').map(s=><p key={s.id}>{s.reference} · {money(s.totalCents)} · actual receipt {s.receivedOn} · {s.status}{cycle&&s.receivedOn>cycle.cutoff?' · Outside this cutoff':''}</p>)}</div><Button onClick={()=>openStatement(source.intake.id)}>Review statement & original</Button></div>)}</section>}
    {unresolvedDeposits.length>0&&<section className="card"><h3>Payments awaiting a statement</h3>{unresolvedDeposits.map(d=><div className="monthly-source" key={d.id}><p>{d.reference} · {money(depositRemainingCents(d))} · {d.receivedOn}{cycle&&d.receivedOn>cycle.cutoff?' · Later than this cutoff':''}</p><Button onClick={()=>setDialog({kind:'statement',target:{tab:'statements',depositId:d.id}})}>Match payment</Button>{cycle?.status==='OPEN'&&d.receivedOn<=cycle.cutoff&&!holds.some(h=>h.kind==='deposit'&&h.id===d.id)&&<Button onClick={()=>setDialog({kind:'hold',item:{kind:'deposit',...d}})}>Hold for later</Button>}</div>)}</section>}
    {!approved&&!!preview?.issues.length&&<section className="card monthly-change"><h3>Finish these items before approval</h3>{preview.issues.map((issue,i)=><div className="monthly-source" key={i}><p>{issue.message}</p>{issue.intakeId&&<Button onClick={()=>openStatement(issue.intakeId)}>Resolve here</Button>}{issue.settlementId&&pending.some(s=>s.id===issue.settlementId)&&<Button onClick={()=>{const s=pending.find(s=>s.id===issue.settlementId)!;setDialog({kind:'hold',item:{kind:'settlement',...s}});}}>Hold affected receipt</Button>}</div>)}</section>}
    {!!holds.length&&<section className="card"><h3>Held outside this payroll</h3>{holds.map(h=><div className="monthly-source" key={h.kind+h.id}><p><strong>{h.reference} · {money(h.amountCents)}</strong><br/>{h.reason}. Source review remains open.</p>{!approved&&<Button onClick={()=>void run(()=>action('holdCommissionRunItem',{id:cycle!.id,version:workspace.runState!.version,kind:h.kind,itemId:h.id,release:true}),'Receipt returned to review.')}>Return to review</Button>}</div>)}</section>}
    {(view==='lines'||ready||approved)&&<section className="card"><h3>{approved?'Approved employee amounts':'Proposed employee amounts'}</h3><div className="commission-scroll"><Table><thead><tr><th>Employee</th><th>Commission</th><th>Paid</th><th>Remaining</th></tr></thead><tbody>{(approved?batches.map(b=>({id:b.producerId,name:b.producerName,amountCents:b.totalCents,paid:batchPaidCents(b)})):(preview?.employees??[]).map(e=>({...e,paid:0}))).map(e=><tr key={e.id}><td>{e.name}</td><td>{money(e.amountCents)}</td><td>{money(e.paid)}</td><td>{money(e.amountCents-e.paid)}</td></tr>)}</tbody></Table></div><details><summary>Policy-by-policy calculation</summary><div className="commission-scroll"><Table><thead><tr><th>Account / policy</th><th>Actual receipt</th><th>Calculation</th><th>Employee commission</th></tr></thead><tbody>{(approved?batches.flatMap(b=>b.lines.map(l=>({...l,reference:l.reference||l.entryId,producerName:b.producerName}))):preview?.calculations??[]).map((line,i)=><tr key={i}><td>{line.accountName}<br/>{line.policyNumber}<br/>{line.producerName}</td><td>{line.receivedOn}<br/>{line.reference}</td><td>{line.source==='ADJUSTMENT'?<><strong>Approved adjustment</strong>{line.explanation&&<p>{line.explanation}</p>}{line.evidence&&<p>Evidence: {line.evidence}</p>}</>:<>{money(line.agencyCents)}{line.shareBps!==undefined?' × '+line.shareBps/100+'% share':''} × {line.producerBps/100}%</>}</td><td>{money(line.amountCents)}</td></tr>)}</tbody></Table></div></details></section>}
    {cycle?.status==='OPEN'&&<section className="card monthly-approval"><h3>One approval for this payroll</h3><p>Post the reviewed receipts and preserve this payroll report together. Held receipts stay unresolved. Submission and employee payment are recorded separately.</p><Button variant="primary" disabled={!ready||!!dialog} onClick={()=>{baseline.current=preview;setAcceptedToken(preview!.token);void run(()=>action('approveCommissionRun',{id:cycle.id,token:preview!.token,closeToday,confirmed:true}),'Payroll approved. Download the report and record submission after sending it.');}}>Approve {money(preview?.totalCents??0)} & prepare payroll report</Button></section>}
    {approved&&<section id="commission-handoff" className="card"><h3>{cycle!.status==='PAID'?'Payment recorded':'Approved; ready for payroll handoff'}</h3><p>Revision {cycle!.revision} stays fixed. Downloading does not submit payroll or confirm payment.</p><div className="monthly-actions"><Button onClick={()=>void run(download,'Payroll report package downloaded.')}>Download payroll report package</Button>{!cycle!.submittedOn&&<Button variant="primary" onClick={()=>setDialog({kind:'event',eventKind:'SUBMISSION'})}>Record actual submission</Button>}{paid<cycle!.totalCents&&<Button onClick={()=>setDialog({kind:'event',eventKind:'PAYMENT'})}>Record employee payment</Button>}<Button onClick={()=>{setError('');setDialog({kind:cycle!.submittedOn?'source-run':'calendar'});}}>{cycle!.submittedOn?'Add a supplemental run':'Review a replacement revision'}</Button></div></section>}
    <details className="card"><summary>Activity & evidence</summary>{workspace.events.length?workspace.events.map(e=><p key={e.id}>{e.eventType==='SUBMISSION'?'Submitted':e.eventType==='PAYMENT'?'Employee payment':e.eventType==='HOLD_RELEASE'?'Payroll hold released':'Event type needs review'} {e.occurredOn} · {e.eventType!=='HOLD_RELEASE'&&<>{money(e.amountCents)} · </>}{e.reference} · revision {e.revision}</p>):<p>No submission or payment events recorded for this run.</p>}<p>Report emails: {workspace.payroll.settings?.enabled?'enabled':'disabled'}</p></details>
    <p className="monthly-next" role="status">{!cycle?'Next: choose a saved payroll run.':approved?cycle.status==='PAID'?'Completed. Held items remain available for a later run.':!cycle.submittedOn?'Next: download and submit the report through your payroll process, then record the actual submission.':'Next: record employee payment once supported by actual payment evidence.':ready?'Next: review the employee calculations and approve payroll.':'Next: resolve or explicitly hold the items above; unchanged facts need no repeat confirmation.'}</p>
    </fieldset></div>
    {dialog?.kind==='statement'&&<RecordInspector title="Statements & payments · this payroll workspace" onClose={closeDialog} className="monthly-modal modal-form"><CommissionWorkflowContext.Provider value={embedded}><CommissionIntake monthly data={props.data} refreshLedger={refresh} renderPolicySetup={props.renderPolicySetup} onAccessDenied={props.denied}/></CommissionWorkflowContext.Provider></RecordInspector>}
    {dialog?.kind==='calendar'&&<RecordInspector title="Saved payroll schedule & history" onClose={closeDialog} className="monthly-modal modal-form"><CommissionWorkflowContext.Provider value={embedded}><CommissionPayroll owner refreshLedger={refresh} onAccessDenied={props.denied}/></CommissionWorkflowContext.Provider></RecordInspector>}
    {dialog?.kind==='release-hold'&&cycle&&<RecordInspector title="Review payroll hold" onClose={closeDialog} className="modal-form"><ReleaseHoldForm cycle={cycle} workspace={workspace} busy={busy} error={error} save={(reason,submissionDate)=>run(async()=>{const report=workspace.payroll.reports?.find(r=>r.cycleId===cycle.id&&r.revision===cycle.revision);await action('resolvePayrollHold',{id:cycle.id,version:cycle.version,reportHash:report?.contentHash,reason,confirmed:true,...(submissionDate?{submissionDate,submissionDateConfirmed:true}:{})});setDialog(null);},'Payroll hold released. The original report and submission history are preserved.')}/></RecordInspector>}
    {dialog?.kind==='source-run'&&<RecordInspector title="Create payroll from selected receipts" onClose={closeDialog} className="modal-form"><SourceRunForm cycle={cycle} busy={busy} error={error} denied={props.denied} save={input=>run(async()=>{const result=await action('createCommissionSourceRun',{...input,confirmed:true});setSelected(result.id);setDialog(null);},'Receipt selection saved. Review the calculated payroll before approving.')}/></RecordInspector>}
    {dialog?.kind==='hold'&&cycle&&<RecordInspector title="Hold this receipt outside payroll" onClose={closeDialog} className="modal-form">{error&&<p role="alert">{error}</p>}<HoldForm reference={dialog.item.reference} save={reason=>run(async()=>{await action('holdCommissionRunItem',{id:cycle.id,version:workspace.runState?.version??0,kind:dialog.item.kind,itemId:dialog.item.id,sourceVersion:dialog.item.version,reason});setDialog(null);},'Held receipt remains open for a later run.')}/></RecordInspector>}
    {dialog?.kind==='event'&&cycle&&<RecordInspector title={dialog.eventKind==='SUBMISSION'?'Record actual payroll submission':'Record actual employee payment'} onClose={closeDialog} className="modal-form"><EventForm denied={props.denied} kind={dialog.eventKind} workspace={workspace} cycle={cycle} busy={busy} serverError={error} save={input=>run(async()=>{await action('recordCommissionRunEvent',{...input,id:cycle.id,version:cycle.version,kind:dialog.eventKind,confirmed:true});setDialog(null);},'Actual event recorded against this report revision.')}/></RecordInspector>}
    </div>
  </section>;
}


function RecordInspector({title,onClose,children}:{title:string;onClose:()=>void;children:ReactNode;className?:string}){
  const ref=useRef<HTMLElement>(null),trigger=useRef(document.activeElement as HTMLElement|null);
  useEffect(()=>{ref.current?.focus();ref.current?.scrollIntoView?.({block:'start'});return()=>trigger.current?.focus();},[]);
  return <aside ref={ref} tabIndex={-1} role="region" aria-label={title} className="crm-record-inspector card"><div className="crm-inspector-heading"><h3>{title}</h3><Button onClick={onClose}>Back to payroll</Button></div>{children}</aside>;
}

function GroupReview({group,workspace,data,run,renderPolicySetup,openStatement}:Props&{group:CommissionRunWorkspace['groups'][number];workspace:CommissionRunWorkspace;run:(work:()=>Promise<unknown>,message:string)=>Promise<void>;openStatement:(id:string)=>void}) {
  const refs=group.rows.map(ref=>{const source=workspace.sources.find(s=>s.intake.id===ref.intakeId)!;return {source,row:source.rows.find(r=>r.id===ref.rowId)!};}),first=refs[0];
  const exact=exactPolicyMatches(first.row,group.carrierId,data.policies);
  const [policyId,setPolicy]=useState(first.row.policyId||first.row.suggestedPolicyId||(exact.length===1?exact[0].id:''));
  const [decision,setDecision]=useState(''),[note,setNote]=useState(first.row.suggestedNote||first.row.note),[setup,setSetup]=useState(false);
  const [evidence,setEvidence]=useState(first.source.intake.reference);
  const originalPolicy=first.row.policyId||first.row.suggestedPolicyId||(exact.length===1?exact[0].id:'');
  const dirty=policyId!==originalPolicy||!!decision||note!==(first.row.suggestedNote||first.row.note)||evidence!==first.source.intake.reference;
  useCommissionUnsavedChanges(dirty);
  const policy=data.policies.find(p=>p.id===policyId);
  const prior=refs.find(({row})=>row.previousPolicyFact)?.row.previousPolicyFact;
  const factChanges=prior&&policy?changedPolicyFacts(prior,policy):[];
  const flagged=refs.filter(({row})=>row.importIssue);
  return <section className="card monthly-decision"><h4>{policy?.accountName||first.row.policyNumber||'Missing policy number'} · {refs.length} affected {refs.length===1?'row':'rows'}</h4><p>Review related source rows together. The saved account and policy details carry forward.</p><div className="commission-scroll"><Table><thead><tr><th>Source</th><th>Policy / term</th><th>Agency commission</th></tr></thead><tbody>{refs.map(({source,row})=><tr key={source.intake.id+row.id}><td><Button variant="link" onClick={()=>openStatement(source.intake.id)}>{source.intake.reference}</Button><br/>{row.lineRef}</td><td>{row.policyNumber} · {row.effectiveDate||'Term not supplied'}</td><td>{row.agencyCents===undefined?'Needs review':money(row.agencyCents)}</td></tr>)}</tbody></Table></div>
    {flagged.length>0&&<div role="alert" className="alert warning"><p>Resolve import warnings in the statement editor before confirming this group. Check the original values and save the corrected rows.</p>{flagged.map(({source,row})=><p key={source.intake.id+row.id}>{row.lineRef}: {row.importIssue} <Button onClick={()=>openStatement(source.intake.id)}>Review source warning</Button></p>)}</div>}
    <p>Choose the eligibility decision once. If tracking is missing, the policy confirmation below also applies this decision to the related rows.</p>
    <div className="form-grid"><label className="field">Policy and term<Select value={policyId} onChange={e=>setPolicy(e.target.value)}><option value="">Choose policy…</option>{data.policies.filter(p=>p.carrierId===group.carrierId).map(p=><option key={p.id} value={p.id}>{p.accountName} · {p.policyNumber} · {p.effectiveDate} · {p.producerName}</option>)}</Select></label><label className="field">Employee eligibility<Select value={decision} onChange={e=>setDecision(e.target.value)}><option value="">Choose a review decision…</option><option value="ELIGIBLE">Eligible under saved agreement</option><option value="INELIGIBLE">Agency receipt; no employee commission</option></Select></label></div>
    {policy&&<p className="monthly-carried">{policy.producerName} · saved {policy.producerBps/100}% rate · {policy.agreement} · {policy.transaction==='NEW'?'New business':'Renewal'}. Original account history and shared attribution are retained.</p>}
    {factChanges.length>0&&<section className="monthly-change" aria-label="Changed saved policy facts"><h4>Saved facts changed — review once for these rows</h4><Table><thead><tr><th>Fact</th><th>Previously confirmed</th><th>Current CRM value</th></tr></thead><tbody>{factChanges.map(f=><tr key={f.label}><th>{f.label}</th><td>{f.before}</td><td>{f.after}</td></tr>)}</tbody></Table><p>Confirm the current facts using the supporting record below to recalculate these rows. Earlier evidence and approved payroll stay in history. If a saved CRM value is incorrect, correct its source record before accepting; hold the affected receipt below while it is investigated.</p></section>}
    {dirty&&<Button onClick={()=>{setPolicy(first.row.policyId||first.row.suggestedPolicyId||(exact.length===1?exact[0].id:''));setDecision('');setNote(first.row.suggestedNote||first.row.note);setEvidence(first.source.intake.reference);}}>Restore my review selections</Button>}
    <CommissionReferenceField label="Supporting source record" value={evidence} change={setEvidence} references={[...new Set(refs.map(r=>r.source.intake.reference)),policy?.agreement]} scope={policy?{entityType:'ACCOUNT',entityId:policy.accountId,policyId:policy.id}:undefined}/>
    <label className="field">Explanation of a number difference or ineligible receipt<Input value={note} onChange={e=>setNote(e.target.value)}/></label>
    <div className="monthly-actions"><Button variant="primary" disabled={!policy||!decision||!evidence.trim()||refs.length>20||flagged.length>0} onClick={()=>void run(()=>action('reviewCommissionRowGroup',{carrierId:group.carrierId,key:group.key,rowsToken:group.token,policyId,policyVersion:policy!.version,reviewStatus:decision,note:note||evidence,evidence,confirmed:true}),'Related rows saved together. Saved facts can be reused for this policy term.')}>{factChanges.length?'Accept changed facts & recalculate':'Confirm match & eligibility for '+refs.length+(refs.length===1?' row':' rows')}</Button><Button disabled={!setup&&(!decision||!evidence.trim())} onClick={()=>setSetup(!setup)}>{setup?'Close policy setup':'Complete missing facts & confirm these rows'}</Button></div>
    {setup&&renderPolicySetup(first.row.policyNumber,group.carrierId,id=>{setPolicy(id);void run(async()=>{const latest=await commissionWorkspaceApi.overview();const chosen=latest.policies.find(p=>p.id===id);if(!chosen)throw new Error('Tracking saved. Refresh to confirm these source rows.');await action('reviewCommissionRowGroup',{carrierId:group.carrierId,key:group.key,rowsToken:group.token,policyId:id,policyVersion:chosen.version,reviewStatus:decision,note:note||evidence,evidence,confirmed:true});setSetup(false);},'Policy facts and related source rows confirmed.');})}
  </section>;
}

function SourceRunForm({cycle,busy,error,denied,save}:{cycle?:PayrollCycle;busy:boolean;error:string;denied:(error:unknown)=>void;save:(input:SourceRunInput)=>Promise<void>}) {
  const defaults=cycle??suggestPayrollDates(payrollDay().slice(0,7));
  const [dates,setDates]=useState({cutoff:defaults.cutoff,reviewOn:defaults.reviewOn,hrDueOn:defaults.hrDueOn,processingOn:defaults.processingOn,payDate:defaults.payDate});
  const [selected,setSelected]=useState<Record<string,CommissionRunReceiptChoice>>({}),[reason,setReason]=useState('Supplemental commission payroll');
  const [pages,setPages]=useState<(string|undefined)[]>([undefined]);
  const cursor=pages.at(-1);
  const resource=useAsyncResource(async()=>{
    try{return await action('commissionRunReceiptChoices',cursor?{cursor}:{});}
    catch(e){if(isAuthorizationError(e))denied(e);throw e;}
  },[cursor],{clearDataOnError:()=>true});
  const receipts=resource.data?.choices??[],chosen=Object.values(selected),loading=resource.loading||resource.refreshing;
  const unavailable=!!(loading||resource.error||resource.refreshError||!resource.loaded);
  useCommissionUnsavedChanges(chosen.length>0,{busy});
  const remove=(id:string)=>setSelected(old=>{const next={...old};delete next[id];return next;});
  return <form onSubmit={e=>{e.preventDefault();if(!unavailable)void save({...dates,reason,settlementIds:chosen.map(r=>r.id)});}}>
    <p>Select the actual receipts for this run. Saved policy reviews and employee agreements carry forward. Unposted receipts are posted with the final payroll approval.</p>
    {error&&<p role="alert">{error}</p>}
    <label className="field">Run name / reason<Input required value={reason} onChange={e=>setReason(e.target.value)}/></label>
    {(resource.error||resource.refreshError)&&<p role="alert">{resource.error||resource.refreshError} <Button type="button" onClick={()=>void resource.refetch()}>Retry receipt choices</Button></p>}
    {loading&&<p role="status">Loading receipt choices…</p>}
    {!unavailable&&!receipts.length&&<p>No unpaid receipts on this page. {resource.data?.cursor?'Continue to the next page to check more receipts.':'Add a statement and its actual payment if needed.'}</p>}
    {receipts.map(r=><label className="monthly-confirm" key={r.id}><Input type="checkbox" checked={!!selected[r.id]} disabled={busy||unavailable||r.receivedOn>dates.cutoff||(!selected[r.id]&&chosen.length>=50)} onChange={e=>e.target.checked?setSelected(old=>({...old,[r.id]:r})):remove(r.id)}/>{r.statementReference} · {r.reference} · {money(r.totalCents)} · received {r.receivedOn}{r.receivedOn>dates.cutoff?' · after cutoff':''}</label>)}
    <div className="monthly-actions"><Button type="button" disabled={busy||loading||pages.length===1} onClick={()=>setPages(old=>old.slice(0,-1))}>Previous receipt page</Button><span>Receipt page {pages.length}</span><Button type="button" disabled={busy||unavailable||!resource.data?.cursor} onClick={()=>setPages(old=>[...old,resource.data!.cursor])}>Next receipt page</Button></div>
    {!!chosen.length&&<section aria-label="Selected receipts"><h4>{chosen.length} selected receipts</h4>{chosen.map(r=><p key={r.id}>{r.statementReference} · {r.reference} · {money(r.totalCents)} <Button type="button" disabled={busy} onClick={()=>remove(r.id)}>Remove {r.reference}</Button></p>)}</section>}
    <p>Payroll dates are carried from {cycle?'the selected run':'the saved monthly schedule'}. Review them for this payment.</p>
    <div className="form-grid">{([['cutoff','Receipts through'],['reviewOn','Review date'],['hrDueOn','Payroll handoff date'],['processingOn','Processing date'],['payDate','Pay date']] as const).map(([key,label])=><label className="field" key={key}>{label}<Input type="date" required value={dates[key]} onChange={e=>{setDates(old=>({...old,[key]:e.target.value}));if(key==='cutoff')setSelected({});}}/></label>)}</div>
    <Button type="submit" variant="primary" disabled={busy||unavailable||!chosen.length||!reason.trim()}>Review payroll for selected receipts</Button>
  </form>;
}

function HoldForm({reference,save}:{reference:string;save:(reason:string)=>Promise<void>}) {
  const [reason,setReason]=useState('Awaiting the carrier statement'),[saving,setSaving]=useState(false);
  useCommissionUnsavedChanges(reason !== 'Awaiting the carrier statement',{busy:saving});
  return <form onSubmit={e=>{e.preventDefault();setSaving(true);void save(reason).finally(()=>setSaving(false));}}><p>{reference} will remain unresolved and visible in the report’s held-items section.</p><label className="field">Reason<Input value={reason} required onChange={e=>setReason(e.target.value)}/></label><Button type="submit" variant="primary" disabled={saving}>Hold this receipt for later</Button></form>;
}

function ReleaseHoldForm({cycle,workspace,busy,error,save}:{cycle:PayrollCycle;workspace:CommissionRunWorkspace;busy:boolean;error:string;save:(reason:string,submissionDate?:string)=>Promise<void>}) {
  const [reason,setReason]=useState(''),[confirmed,setConfirmed]=useState(false),[date,setDate]=useState('');
  const report=workspace.payroll.reports?.find(r=>r.cycleId===cycle.id&&r.revision===cycle.revision);
  const delivery=workspace.payroll.deliveries.find(d=>d.id===`${cycle.id}:${cycle.revision}:PAYROLL`&&d.status==='SENT'&&d.reportType==='PAYROLL'&&d.cycleId===cycle.id&&d.cycleRevision===cycle.revision&&d.reportHash===report?.contentHash);
  const needsDate=!cycle.submittedOn&&!!delivery&&!payrollSentDay(delivery);
  useCommissionUnsavedChanges(!!reason||confirmed||!!date,{busy});
  return <form onSubmit={e=>{e.preventDefault();void save(reason,needsDate?date:undefined);}}><p>{cycle.reviewRequired}</p><p>Confirm that the underlying reviews are resolved and HR should pay this unchanged report. The system checks current eligibility and every approved amount. A changed report stays on hold and requires a supplemental correction with HR.</p>{error&&<p role="alert">{error}</p>}
    {needsDate&&<><p>This report was emailed, but its original sent timestamp is unavailable. Confirm the date from the sent message here; submission and hold release will be saved together.</p><label className="field">Actual report sent date<Input type="date" value={date} max={payrollDay()} required onChange={e=>{setDate(e.target.value);setConfirmed(false);}}/></label></>}
    <CommissionReferenceField label="Resolution and HR confirmation evidence" value={reason} change={setReason}/><label className="monthly-confirm"><Input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> I resolved the review and confirmed with HR that this unchanged report should be paid.{needsDate?' I also verified the actual sent date against the original message.':''}</label><Button type="submit" variant="primary" disabled={busy||!confirmed||!reason.trim()||(needsDate&&!date)}>Confirm resolution and release hold</Button></form>;
}

function EventForm({kind,workspace,cycle,busy,save,serverError,denied}:{kind:'SUBMISSION'|'PAYMENT';workspace:CommissionRunWorkspace;cycle:PayrollCycle;busy:boolean;serverError:string;save:(input:PayrollEventInput)=>Promise<void>;denied:(e:unknown)=>void}) {
  const batches=workspace.payroll.batches.filter(b=>cycle.batchIds.includes(b.id)&&batchPaidCents(b)<b.totalCents);
  const [batchId,setBatch]=useState(batches.length===1?batches[0].id:'');
  const [date,setDate]=useState(''),[reference,setReference]=useState(''),[amount,setAmount]=useState(''),[error,setError]=useState(''),[deliveryId,setDelivery]=useState('');
  useCommissionUnsavedChanges(!!date||!!reference||!!amount||!!deliveryId,{busy});
  const report=workspace.payroll.reports?.find(r=>r.cycleId===cycle.id&&r.revision===cycle.revision);
  const batch=batches.find(b=>b.id===batchId);
  const deliveries=workspace.payroll.deliveries.filter(d=>kind==='SUBMISSION'&&d.status==='SENT'&&d.reportType==='PAYROLL'&&d.cycleId===cycle.id&&d.cycleRevision===cycle.revision&&d.reportHash===report?.contentHash);
  const delivery=deliveries.find(d=>d.id===deliveryId);
  const [manual,setManual]=useState(false);
  useEffect(()=>{
    if(deliveries.length===1){setDelivery(deliveries[0].id);setDate(payrollSentDay(deliveries[0])??'');setReference('CRM sent payroll report: '+deliveries[0].id);}
  },[cycle.id,cycle.revision,report?.contentHash]);
  let amountIssue='';
  if(kind==='PAYMENT'&&amount)try{const cents=decimal(amount);if(cents<=0||batch&&cents>batch.totalCents-batchPaidCents(batch))amountIssue='Enter a positive payment within the employee’s remaining approved amount.';}catch(e){amountIssue=e instanceof Error?e.message:'Enter a valid amount.';}
  if(kind==='PAYMENT'&&!manual)return <><p>Report {cycle.id} · revision {cycle.revision} · {money(cycle.totalCents)}</p>{serverError&&<p role="alert">{serverError}</p>}<CommissionPaymentConfirmation key={cycle.id+':'+cycle.revision} cycle={cycle} reportHash={report?.contentHash} evidence={workspace.paymentEvidence??[]} busy={busy} save={save} denied={denied}/><Button disabled={busy} onClick={()=>setManual(true)}>Enter an external confirmation manually</Button></>;
  return <form onSubmit={e=>{e.preventDefault();setError('');try{void save({reportHash:report?.contentHash,occurredOn:date,reference,...(delivery?{deliveryId:delivery.id,deliveryVersion:delivery.version}:{}),...(kind==='PAYMENT'?{batchId,amountCents:decimal(amount)}:{})});}catch(error){setError(error instanceof Error?error.message:'Enter a valid amount.');}}}><p>Report {cycle.id} · revision {cycle.revision} · {money(cycle.totalCents)}. This records an event that already happened.</p><p className="small muted">The planned date and unpaid balance are not evidence of an actual event. Enter the date from the confirmation once.</p>
    {(error||amountIssue||serverError)&&<p role="alert">{error||amountIssue||serverError}</p>}
    {!!deliveries.length&&<label className="field">Existing submission evidence<Select value={deliveryId} onChange={e=>{setDelivery(e.target.value);const d=deliveries.find(d=>d.id===e.target.value);setDate(d?payrollSentDay(d)??'':'');setReference(d?'CRM sent payroll report: '+d.id:'');}}><option value="">External payroll submission</option>{deliveries.map(d=><option key={d.id} value={d.id}>{d.subject} · {payrollSentDay(d)?'sent '+payrollSentDay(d):'confirm actual sent date'}</option>)}</Select></label>}
    {delivery&&!payrollSentDay(delivery)&&<p>The original sent timestamp is unavailable. Confirm the actual submission date from the sent message; later delivery updates are not the submission date.</p>}
    {kind==='PAYMENT'&&<><label className="field">Employee<Select required value={batchId} onChange={e=>{setBatch(e.target.value);setAmount('');}}><option value="">Choose employee…</option>{batches.map(b=><option key={b.id} value={b.id}>{b.producerName} · {money(b.totalCents-batchPaidCents(b))} unpaid</option>)}</Select></label><label className="field">Amount actually paid ($)<Input required inputMode="decimal" value={amount} onChange={e=>setAmount(e.target.value)}/></label>{batch&&<p>Remaining approved amount: {money(batch.totalCents-batchPaidCents(batch))}</p>}</>}
    <label className="field">Actual {kind==='SUBMISSION'?'submission':'payment'} date<Input required type="date" disabled={!!delivery&&!!payrollSentDay(delivery)} max={payrollDay()} value={date} onChange={e=>setDate(e.target.value)}/></label>
    {!delivery&&<CommissionReferenceField label={kind==='SUBMISSION'?'Payroll submission confirmation reference':'Employee payment confirmation reference'} value={reference} change={setReference}/>}
    <Button type="submit" variant="primary" disabled={busy||!report||!date||!reference.trim()||!!amountIssue||(kind==='PAYMENT'&&(!batchId||!amount))}>Confirm actual {kind==='SUBMISSION'?'submission':'employee payment'}</Button>
  </form>;
}
