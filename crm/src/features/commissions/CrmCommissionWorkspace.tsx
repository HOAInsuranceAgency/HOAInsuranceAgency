import { useEffect, useRef, useState, type ReactNode } from 'react';
import { isAgencyOnlyStatement, statementRowCounts } from '../../lib/commissionStatementProgress';
import { chooseEligibility, eligibilityChoice, ownerChoice } from '../../lib/commissionReview';
import { zipSync } from 'fflate';
import { appendEntry, batchPaidCents, decimal, type CommissionOverview } from '../../../../shared/commissions';
import { CommissionAgreementSummary } from '../../components/CommissionEligibility';
import { exactPolicyMatches, rowIssues, rowProblems, termBeforeAssignment, earlyTermReason } from '../../../../shared/commissionIntake';
import {statementReceiptBalance,depositRemainingCents} from '../../../../shared/commissionDeposits';
import { payrollDay, payrollSentDay, suggestPayrollDates, type PayrollCycle } from '../../../../shared/commissionPayroll';
import StatementPayrollImpact from './StatementPayrollImpact';
import PayrollBreakdown, { PolicyRounding } from './PayrollBreakdown';
import { payrollCalculationIssue, statementCalculationLines, changedRunAmounts, changedPolicyFacts, currentRun, runSourceCoverage, runAgencyCents, runReceiptSummary, runRoundingComparison, type CommissionRunPreview, type CommissionRunWorkspace, type CommissionRunReceiptChoice, type RunHold } from '../../../../shared/commissionRun';
import { formatUsdCents as money } from '../../../../shared/money';
import { isAuthorizationError } from '../../../../shared/authorizationError';
import { workspaceAction as action, type SourceRunInput, type PayrollEventInput } from '../../lib/commissionWorkspaceApi';
import { CommissionWorkflowContext, useCommissionWorkflow, useCommissionPreference, type CommissionDestination } from '../../lib/commissionWorkflow';
import { useAsyncResource } from '../../lib/useAsyncResource';
import { useEditProtection, useCommissionUnsavedChanges } from '../../lib/commissionEditProtection';
import CommissionIntake, {type PolicySetup} from '../../components/CommissionIntake';
import Modal from '../../components/Modal';
import CommissionReferenceComparison from './CommissionReferenceComparison';
import {displayPolicyNumber} from '../../lib/commissionPolicySearch';
import {travelersEvidence} from '../../../../shared/commissionSource';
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
import { CommissionNavigation } from './CommissionNavigation';
import CommissionSetupQueue from './CommissionSetupQueue';

type Props = {data:CommissionOverview;stale?:boolean;refresh:()=>Promise<void>;denied:(error:unknown)=>void;renderPolicySetup:PolicySetup};
type Dialog = {kind:'statement';target:CommissionDestination}|{kind:'calendar';cycleId?:string}|{kind:'history'}|{kind:'source-run'}|{kind:'release-hold'}|{kind:'hold';item:{kind:RunHold['kind'];id:string;version:number;reference:string}}|{kind:'event';eventKind:'SUBMISSION'|'PAYMENT'};
export default function CrmCommissionWorkspace(props:Props) {
  const workflow=useCommissionWorkflow(), {requestLeave}=useEditProtection();
  const returning=useRef(workflow.target.tab==='run' ? workflow.target : undefined);
  const [selected,setSelected]=useCommissionPreference('monthly-run',returning.current?.cycleId??'',!!returning.current?.cycleId);
  const [closeToday,setCloseToday]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
  const [dialog,setDialog]=useState<Dialog|null>(null),[requestedPhase,setPhase]=useState<'prepare'|'review'|'finish'|null>(null);
  const baseline=useRef<CommissionRunPreview>();
  const [acceptedToken,setAcceptedToken]=useState('');
  const saving=useRef(false);
  // Keep navigation separate from private drafts. Only resume an explicitly
  // opened statement, in this user's saved run, after access has been checked.
  const [recent,rememberStatement]=useCommissionPreference<{id:string;cycleId?:string}|null>('recent-intake',null);
  const activeStatement=dialog?.kind==='statement'?dialog.target:undefined;
  useEffect(()=>{
    if(activeStatement?.intakeId) rememberStatement({id:activeStatement.intakeId,cycleId:activeStatement.cycleId});
  },[activeStatement?.intakeId,activeStatement?.cycleId]);
  const resource=useAsyncResource(async()=>{
    try{return await action('commissionRunWorkspace',{...(selected?{id:selected}:{}),closeToday});}
    catch(e){if(isAuthorizationError(e))props.denied(e);throw e;}
  },[selected,closeToday],{live:{topics:['OWNER'],protectEdits:true}});
  const workspace=resource.data,cycle=workspace?currentRun(workspace.payroll.cycles,selected):undefined,preview=workspace?.preview;
  useEffect(()=>setPhase(null),[cycle?.status]);
  useEffect(()=>{setMessage('');setError('');},[selected]);
  useEffect(()=>{if(dialog){setMessage('');setError('');}},[dialog?.kind]);
  useEffect(()=>{if(workspace&&!selected){const only=currentRun(workspace.payroll.cycles);if(only)setSelected(only.id);}},[workspace,selected]);
  useEffect(()=>{baseline.current=undefined;setAcceptedToken('');setCloseToday(false);setPhase(null);},[selected]);
  useEffect(()=>{if(preview&&!baseline.current){baseline.current=preview;setAcceptedToken(preview.token);}},[preview]);
  const changed=!!preview&&!!baseline.current&&preview.token!==acceptedToken;
  const differences=changed?changedRunAmounts(baseline.current!,preview!):[];
  const readError=resource.error||resource.refreshError;
  const refresh=async()=>{await props.refresh();await resource.refetch();};
  const run=async(work:()=>Promise<unknown>,success:string)=>{
    if(saving.current)return;
    if(resource.loading||readError){setError('Wait for payroll to finish refreshing or retry the failed refresh before saving.');return;}
    saving.current=true;setBusy(true);setError('');setMessage('');
    try{const result=await work();await refresh();setMessage(typeof result==='string'?result:success);}
    catch(e){if(isAuthorizationError(e))props.denied(e);setError(e instanceof Error?e.message:'Could not complete this action. Refresh and try again.');await resource.refetch();}
    finally{saving.current=false;setBusy(false);}
  };
  const closeDialog=()=>requestLeave(()=>setDialog(null));
  const switchPhase=(next:NonNullable<typeof requestedPhase>)=>requestLeave(()=>setPhase(next));
  const openStatement=(id?:string,intakeStep?:number,intakeRow?:CommissionDestination['intakeRow'])=>{
    // Rebuild links from the current server response. No account data or issue
    // text is stored in the browser, and a resolved issue cannot reopen an edit.
    if(id && intakeStep===undefined && preview?.cycleId===cycle?.id) {
      const issue=preview?.issues.find(i=>i.intakeId===id && i.rowId && i.field);
      const row=workspace?.sources.find(s=>s.intake.id===id)?.rows.find(r=>r.id===issue?.rowId);
      if(issue?.field && row && !row.deleted && row.version===issue.rowVersion) {
        intakeStep=1;
        intakeRow={id:row.id,version:row.version,field:issue.field};
      }
    }
    setDialog({kind:'statement',target:{tab:'statements',intakeId:id??'',newIntake:!id,cycleId:cycle?.id,intakeStep,intakeRow}});
  };
  useEffect(()=>{
    const back=returning.current;
    if (!back || !workspace || resource.loading || (!selected && cycle)) return;
    returning.current=undefined;
    if (back.openHistory) { setDialog({kind:'history'}); return; }
    if (back.newIntake) { openStatement(); return; }
    if (!back.payrollPhase && back.intakeId) {
      openStatement(back.intakeId,back.intakeStep);
      return;
    }
    if (!back.payrollPhase) return;
    if (cycle?.id===back.cycleId) {
      if (back.payrollPhase && (back.payrollPhase!=='finish' || (cycle && cycle.status!=='OPEN'))) setPhase(back.payrollPhase);
      if (back.intakeId) {
        openStatement(back.intakeId,back.intakeStep);
        return;
      }
    }
    const frame=window.requestAnimationFrame(()=>{
      const origin=back.decisionRowId && document.getElementById('commission-decision-'+back.decisionRowId);
      const element=origin||document.getElementById('commission-'+(back.originTab||'settings')+'-link');
      element?.focus({preventScroll:true});
      element?.scrollIntoView?.({block:origin?'start':'center'});
    });
    return ()=>window.cancelAnimationFrame(frame);
  },[workspace,selected,cycle?.id,resource.loading]);
  // The first read discovers the only open run. Its controls would disappear
  // immediately when selecting it triggers the scoped payroll calculation.
  if(!workspace || (!selected && cycle))return <section className="monthly-commissions"><p role={resource.error?'alert':'status'}>{resource.error||'Preparing your commission workspace…'}</p>{resource.error&&<div className="monthly-actions"><Button onClick={()=>void resource.refetch()}>Retry workspace</Button>{selected&&<Button onClick={()=>requestLeave(()=>{setSelected('');setDialog({kind:'history'});})}>Choose another payroll</Button>}<Button variant="link" onClick={()=>workflow.navigate({tab:'settings'})}>Commission settings</Button></div>}</section>;
  const batches=workspace.payroll.batches.filter(b=>cycle?.batchIds.includes(b.id));
  const paid=batches.reduce((n,b)=>n+batchPaidCents(b),0);
  const approved=!!cycle&&cycle.status!=='OPEN';
  const coverage=runSourceCoverage(workspace,cycle);
  const summary=cycle&&runReceiptSummary(workspace,cycle);
  const rounding=preview&&runRoundingComparison(preview.calculations);
  const groups=approved?[]:workspace.groups.filter(group=>group.rows.some(ref=>{const source=coverage.find(s=>s.intake.id===ref.intakeId)!;const row=source.rows.find(r=>r.id===ref.rowId)!;return source.included&&rowIssues(row,source.intake.carrierId,props.data.policies,source.rows).length>0;}));
  const scopeReceipts=workspace.sources.flatMap(s=>s.settlements.filter(r=>r.status!=='VOID'&&(!cycle||r.receivedOn<=cycle.cutoff&&(cycle.sourceSettlementIds?cycle.sourceSettlementIds.includes(r.id):!cycle.selectedEarningKeys||r.status==='POSTED'))).map(r=>({...r,intake:s.intake})));
  const unresolvedDeposits=workspace.deposits.filter(d=>d.status==='AWAITING_REMITTANCE');
  const holds=workspace.runState?.holds??[];
  const blocked=cycle?.status==='OPEN'?scopeReceipts.filter(s=>preview?.issues.some(i=>i.settlementId===s.id)
    && !holds.some(h=>h.kind==='settlement'&&h.id===s.id) && (s.status==='RECORDED'||s.status==='POSTING')):[];
  const standalone=coverage.filter(s=>s.included && isAgencyOnlyStatement(s) &&
    !blocked.some(r=>r.intake.id===s.intake.id) && summary?.receipts.some(r=>
      r.intakeId===s.intake.id && !r.blocked && r.totalCents>0 && r.agencyOnlyCents===r.totalCents &&
      s.settlements.some(payment=>payment.id===r.id && (payment.status==='RECORDED'||payment.status==='POSTING'))));
  const agencyOnlyRun=!!standalone.length && !preview?.calculations.length &&
    summary?.receipts.every(receipt=>standalone.some(s=>s.intake.id===receipt.intakeId));
  const otherIssues=preview?.issues.filter(issue=>!(agencyOnlyRun && issue.action==='runs') &&
    !blocked.some(receipt=>issue.settlementId===receipt.id))??[];
  const pending=scopeReceipts.filter(s=>['RECORDED','POSTING'].includes(s.status));
  const difference=preview && !approved ? payrollCalculationIssue(preview) : undefined;
  const empty = !!cycle && cycle.status==='OPEN' && preview?.cycleId===cycle.id &&
    !preview.calculations.length && !preview.employees.length && !preview.totalCents && !preview.agencyCents &&
    !preview.pendingCount && !preview.held.length && !holds.length && !pending.length && !groups.length &&
    !cycle.batchIds.length && !cycle.preview?.entryCount && !summary?.receipts.length &&
    !unresolvedDeposits.some(d=>d.receivedOn<=cycle.cutoff) && preview.issues.every(i=>i.action==='runs'||i.action==='schedule');
  const ready=!!cycle&&!!preview&&preview.cycleId===cycle.id&&!!preview.calculations.length&&!difference&&!preview.issues.length&&!groups.length;
  const status=!cycle?'Choose a payroll run':cycle.status==='PAID'?'Completed':cycle.reviewRequired?'On hold':
    approved?(cycle.submittedOn?'Submitted · awaiting payment':'Approved'):empty?'Empty · open':ready?'Ready for approval':'Preparing';
  const phase=approved?(requestedPhase??'finish'):(requestedPhase==='finish'?null:requestedPhase)??(ready?'review':'prepare');
  const included=coverage.filter(s=>s.included),outside=coverage.filter(s=>!s.included);
  const followUp = coverage.flatMap(source=>{
    if (source.intake.status!=='OPEN') return [];
    const receipts=source.settlements.filter(s=>s.status!=='VOID');
    const balance=statementReceiptBalance(source.intake,receipts);
    if (receipts.length && (balance===undefined || balance<=0)) return [];
    const label=receipts.length?'Partial payment':source.intake.pendingBankActivity?'Bank activity pending':'Awaiting payment';
    return [{source,label,balance}];
  });
  const followUpIds=new Set(followUp.map(item=>item.source.intake.id));
  const otherOutside=outside.filter(s=>!followUpIds.has(s.intake.id));
  const dateLabel=(day?:string)=>day?new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'}).format(new Date(day+'T12:00:00Z')):'Not selected';
  const available = workspace.payroll.cycles.filter(c=>c.status==='OPEN').sort((a,b)=>a.payDate.localeCompare(b.payDate));
  const title=cycle?new Intl.DateTimeFormat('en-US',{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(cycle.payDate+'T12:00:00Z'))+' payroll':'Commission payroll';
  const nextTitle=!cycle?'Check payroll history and the calendar':approved?cycle.status==='PAID'?'This payroll is complete':cycle.reviewRequired?'Resolve the payroll hold':!cycle.submittedOn?'Send the approved report to payroll':'Record payment when it is confirmed':phase==='review'?'Review the employee amounts':!included.length?'Add the statements for this payroll':groups.length?'Resolve the remaining policy decisions':!ready?'Finish the remaining receipt checks':'Your statements are ready for review';
  const settings=(settingsSection?:CommissionDestination['settingsSection'],decisionRowId?:string,intakeStep?:number)=>
    workflow.navigate({tab:'settings',settingsSection,decisionRowId,cycleId:cycle?.id,payrollPhase:phase,originTab:'settings',
      intakeId:activeStatement?.intakeId,intakeStep:intakeStep??activeStatement?.intakeStep});
  const goToSection=(next:CommissionDestination)=>{
    if (next.tab==='run') { closeDialog(); return; }
    if (next.tab==='settings') { settings(next.settingsSection); return; }
    workflow.navigate({...next,originTab:next.tab,cycleId:cycle?.id,payrollPhase:phase,
      intakeId:activeStatement?.intakeId,intakeStep:activeStatement?.intakeStep});
  };
  const historyOpen=dialog?.kind==='history'||dialog?.kind==='calendar';
  const wideInspector=dialog?.kind==='statement'||historyOpen;
  const embedded={
    ...workflow,
    receiptCutoff:cycle?.status==='OPEN'?cycle.cutoff:undefined,
    target:dialog?.kind==='statement'?dialog.target:
      {tab:'payroll',cycleId:dialog?.kind==='calendar' ? dialog.cycleId??cycle?.id : cycle?.id},
    navigate:(next:CommissionDestination)=>{
      if(next.tab==='settings')settings(next.settingsSection,undefined,next.intakeStep);
      else if(next.tab==='payroll')requestLeave(()=>{setDialog(null);if(next.cycleId)setSelected(next.cycleId);});
      else if(next.tab==='queue'||(next.tab==='statements'&&!next.intakeId))goToSection(next);
      else if(next.tab==='statements')requestLeave(()=>setDialog({kind:'statement',target:{...next,cycleId:next.cycleId??cycle?.id}}));
      else workflow.navigate(next);
    },
    remember:(patch:Partial<CommissionDestination>)=>setDialog(old=>{
      // Inspecting a historical revision must not switch the working payroll.
      if (old?.kind==='calendar' && patch.cycleId) return {...old,cycleId:patch.cycleId};
      if (old?.kind==='statement') return {...old,target:{...old.target,...patch,cycleId:cycle?.id}};
      return old;
    }),
  };
  const download=async()=>{
    const result=await action('downloadPayrollCycle',{id:cycle!.id,...(cycle!.status==='PAID'?{historicalConfirmed:true}:{})});
    const files=Object.fromEntries(result.files.map(f=>[f.filename,Uint8Array.from(atob(f.content),c=>c.charCodeAt(0))]));
    const url=URL.createObjectURL(new Blob([zipSync(files)],{type:'application/zip'}));
    const a=document.createElement('a');a.href=url;a.download='Commission-'+cycle!.id+'-revision-'+cycle!.revision+'.zip';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  };
  return <section className="monthly-commissions" aria-label="Monthly commission workspace" data-crm-workspace="authoritative">
    <header className="lead-workspace-header crm-payroll-header">
      <div className="lead-workspace-title crm-payroll-title"><div><p className="lead-workspace-eyebrow">Commission workspace</p>
        <h1 id="commission-page-heading" tabIndex={-1}>{historyOpen?'Payroll history':title}</h1>
        {!wideInspector&&cycle?.reason&&<p className="crm-run-description" title={cycle.reason}>{cycle.reason}</p>}
      </div><div className="monthly-actions">
        {!dialog && cycle && workspace.payroll.cycles.some(other=>other.id!==cycle.id&&other.status!=='CANCELLED') &&
          <Button variant="link" disabled={busy} onClick={()=>setDialog({kind:'history'})}>Switch payroll</Button>}

        {!dialog&&<>
        {!approved&&recent?.id&&recent.cycleId===cycle?.id&&workspace.sources.some(s=>s.intake.id===recent.id)&&
          <Button disabled={busy||!!dialog} onClick={()=>openStatement(recent.id)}>Resume statement</Button>}
        {!approved&&<Button variant="primary" disabled={busy} onClick={()=>openStatement()}>Receive statement</Button>}</>}</div></div>
      {historyOpen?<p className="commission-active-context">Check prior payments, revisions and canceled runs. Your working payroll stays selected while you inspect a record.</p>:
        dialog?.kind==='statement'?<p className="commission-active-context">
        {cycle?.status==='OPEN'?'Receipts through '+dateLabel(cycle.cutoff)+' · Payday '+dateLabel(cycle.payDate):
          'You can record a statement now and review it in an open payroll later.'}
      </p>:<><dl className={'crm-payroll-facts'+(summary?' has-receipts':'')}>
        <div><dt>Status</dt><dd><span className="badge blue">{status}</span></dd></div>
        <div><dt>Payday</dt><dd>{dateLabel(cycle?.payDate)}</dd></div>
        <div><dt>Receipts through</dt><dd>{dateLabel(cycle?.cutoff)}</dd></div>
        {summary&&<div><dt>Carrier payments in scope</dt><dd>{money(summary.totalCents)}</dd></div>}
        <div><dt>Receipts used for payroll</dt><dd>{money(preview?.agencyCents??runAgencyCents(batches.flatMap(b=>b.lines)))}</dd></div>
        <div><dt>Employee earnings</dt><dd>{money(approved?cycle!.totalCents:preview?.totalCents??0)}</dd></div>
        <div><dt>Receipts held out</dt><dd>{holds.length}</dd></div>
      </dl>
      {summary&&summary.receipts.length>0&&<div className="crm-receipt-summary" aria-label="Receipt breakdown" role="group">
        <span>{summary.receipts.length} {summary.receipts.length===1?'payment':'payments'} across {summary.statementCount} {summary.statementCount===1?'statement':'statements'}</span>
        {!!summary.blockedCents&&<strong>Needs review · {money(summary.blockedCents)}</strong>}
        {!!summary.agencyOnlyCents&&<span>Agency only · {money(summary.agencyOnlyCents)}</span>}
        <span>Held and later payments stay outside this run.</span>
      </div>}
      {summary&&preview&&!dialog&&<PayrollBreakdown key={preview.cycleId} workspace={workspace} preview={preview} summary={summary}/>}
      </>}
    </header>
    <div className="commission-workspace-frame">
      <CommissionNavigation current={historyOpen?'history':dialog?.kind==='statement'?'statement':dialog?'editor':'run'}
        go={goToSection} history={()=>requestLeave(()=>setDialog({kind:'history'}))}
        historyDisabled={!!dialog&&dialog.kind!=='calendar'} reviewingHistory={dialog?.kind==='calendar'} busy={busy} backToPayroll={wideInspector}/>
    <div className="commission-workspace-panel">
      {!dialog && <nav className="monthly-steps" aria-label="Payroll progress">
        {(['prepare','review','finish'] as const).map((step,i)=><Button key={step} variant="step" className="ui-button--phase" disabled={busy||(step==='finish'&&!approved)}
          aria-label={(i+1)+' '+(step==='prepare'?'Prepare':step==='review'?'Review':'Finish')} aria-current={phase===step?'step':undefined}
          onClick={()=>switchPhase(step)}><span className="crm-phase-number" aria-hidden="true">{i+1}</span>{step==='prepare'?'Prepare':step==='review'?'Review':'Finish'}</Button>)}
      </nav>}
    {!dialog && !!props.data.pendingSetups?.length && <CommissionSetupQueue data={props.data} items={props.data.pendingSetups}
      refresh={refresh} stale={!!props.stale||!!readError}/>}
    {readError&&<div className="commission-notice" role="alert">
      Payroll updates paused. {readError} <Button disabled={resource.loading} onClick={()=>void resource.refetch()}>Retry payroll refresh</Button>
    </div>}
    {difference && <p className="commission-notice" role="alert">{difference} Approval is paused. <Button disabled={resource.loading} onClick={()=>void resource.refetch()}>Refresh calculations</Button></p>}
    {!dialog&&error&&<p role="alert" className="error-text">{error}</p>}{!dialog&&message&&<p role="status">{message}</p>}
    <div className={"crm-workspace-body"+(dialog?" has-inspector":"")+(wideInspector?" has-wide-inspector":"")}><div className="monthly-run-content" hidden={wideInspector}><fieldset disabled={busy||!!dialog||resource.loading||!!readError}>
    {!!blocked.length&&<section className="card commission-blocked" aria-label="Receipts needing attention">
      <h2>{blocked.length} {blocked.length===1?'receipt needs':'receipts need'} attention · {money(blocked.reduce((n,s)=>n+s.totalCents,0))}</h2>
      <p>These payments are recorded. Resolve the issues below to recalculate earnings with the existing payments.</p>
      {blocked.map(receipt=>{
        const issue=preview?.issues.find(i=>i.settlementId===receipt.id);
        const row=workspace.sources.find(s=>s.intake.id===receipt.intake.id)?.rows.find(r=>r.id===issue?.rowId);
        const policy=props.data.policies.find(p=>p.id===row?.policyId);
        const target=row&&issue?.field&&row.version===issue.rowVersion?{id:row.id,version:row.version,field:issue.field}:undefined;
        const decision=target?.field==='eligibility' && phase==='prepare' &&
          groups.find(group=>group.rows.some(ref=>ref.intakeId===receipt.intake.id && ref.rowId===target.id));
        return <div className="monthly-source" key={receipt.id}>
          <div><strong>{receipt.intake.carrierName} · {money(receipt.totalCents)}</strong>
            <p>{receipt.intake.reference} · Received {dateLabel(receipt.receivedOn)}</p>
            {row&&<p>{policy?.accountName||row.policyNumber} {row.sourceRow?'· Row '+row.sourceRow:''} {row.agencyCents!==undefined?'· '+money(row.agencyCents):''}</p>}
            <p>{issue?.message}</p>
            {row && issue?.conflict && <CommissionReferenceComparison key={JSON.stringify([row.id,row.version,issue.conflict])}
              intake={receipt.intake} row={row} conflict={issue.conflict} data={props.data} sources={workspace.sources}
              open={id=>openStatement(id)} denied={props.denied}/>}
          </div>
          <div className="monthly-actions">
            {decision ? <Button variant="primary" onClick={()=>{
              const field=document.getElementById('commission-eligibility-'+encodeURIComponent(decision.key));
              field?.focus({preventScroll:true});
              field?.scrollIntoView?.({block:'center'});
            }}>Choose employee eligibility</Button> :
              <Button variant="primary" onClick={()=>openStatement(receipt.intake.id,target||issue?.rowId?1:undefined,target)}>Review blocked receipt</Button>}
            {phase==='prepare'&&<Button variant="link" onClick={()=>{setError('');setDialog({kind:'hold',item:{kind:'settlement',...receipt}});}}>Hold affected receipt</Button>}
          </div>
        </div>;
      })}
    </section>}
    {cycle?.reviewRequired&&<section className="card" role="alert"><h2>Payroll review hold</h2><p>{cycle.reviewRequired}</p><p>Resolve the underlying issue first. A submitted report can continue only if the saved employee amounts remain unchanged and HR confirms it should still be paid.</p><Button onClick={()=>{setError('');setDialog({kind:'release-hold'});}}>Review and release payroll hold</Button></section>}
    {!cycle&&available.length>0&&<section className="card crm-next-action" aria-label="Open payrolls">
      <p className="lead-workspace-eyebrow">NEXT ACTION</p>
      <h2>Choose a saved payroll</h2>
      <p>Choose by payday and receipt cutoff. You can log a statement above while you wait for payment.</p>
      {available.map(c=><div className="commission-run-choice" key={c.id}>
        <div><strong>{c.cycleType==='OFF_CYCLE'?'Supplemental':'Monthly'} · Payday {dateLabel(c.payDate)}</strong>
          <p>Receipts through {dateLabel(c.cutoff)}</p>
          <small>{c.reason||c.id} · Revision {c.revision}</small>
        </div>
        <Button disabled={busy} onClick={()=>requestLeave(()=>setSelected(c.id))} aria-label={'Open payroll for '+dateLabel(c.payDate)+' · '+(c.reason||c.id)}>Open payroll</Button>
      </div>)}
      <p className="small muted">Opening a payroll only loads its saved records. Use History to verify earlier payments or review an unused run.</p>
    </section>}
    {empty&&phase==='prepare'&&<section className="card crm-next-action" aria-label="Empty payroll">
      <h2>This payroll is still open</h2>
      <p>No receipts or earnings are included. Leave it open for expected payments, or check prior payments in History before canceling an unused month.</p>
      <Button onClick={()=>setDialog({kind:'calendar'})}>Review unused payroll</Button>
    </section>}
    {!approved && phase==='prepare' && agencyOnlyRun && <section className="card crm-next-action">
      <h2>Finish agency-only receipts</h2>
      <p>Review each payment below to post it with $0.00 employee earnings. No employee payroll is needed for these receipts.</p>
    </section>}
    {!empty&&!agencyOnlyRun&&!approved&&phase==='prepare'&&!blocked.length&&!groups.length&&!otherIssues.length&&!difference&&
      (!!cycle || !available.length)&&
      <section className="card crm-next-action" aria-labelledby="commission-next-action">
        <p className="lead-workspace-eyebrow">NEXT ACTION</p><h2 id="commission-next-action">{nextTitle}</h2>
        {!cycle?<><p>There is no open payroll. You can receive a statement now. Check saved and paid runs before preparing a new month.</p>
          <Button variant="primary" onClick={()=>setDialog({kind:'history'})}>Review payroll history</Button></>:
          !included.length?<p>Use Receive statement above to upload a file, or return to an outstanding payment below.</p>:
          ready?<Button variant="primary" onClick={()=>switchPhase('review')}>Review employee amounts</Button>:
          <p>Check the receipts below before continuing.</p>}
      </section>}
    {!approved&&phase==='prepare'&&groups.length>0&&<section className="crm-decisions" aria-label="Policy decisions"><h2>Needs your decision <span className="small muted">({groups.length})</span></h2>{groups.map(group=><GroupReview key={group.key+group.token} group={group} workspace={workspace} {...props} run={run} openStatement={openStatement} settings={settings}/>)}</section>}
    {phase==='prepare'&&!approved&&otherIssues.some(issue=>!empty||issue.action!=='runs')&&<section className="card monthly-change">
      <h2>Finish these items before approval</h2>
      {otherIssues.filter(issue=>!empty||issue.action!=='runs').map((issue,i)=><div className="monthly-source" key={i}>
        <p>{issue.message}</p>
        {issue.intakeId&&<Button onClick={()=>openStatement(issue.intakeId)}>Resolve here</Button>}
        {issue.action==='schedule'&&<Button onClick={()=>settings('commission-payroll-schedules')}>View payroll schedule</Button>}
        {issue.action==='calendar'&&<Button onClick={()=>void run(()=>action('initializePayrollCalendar',{}),'Payroll calendar is ready.')}>Prepare monthly calendar</Button>}
        {issue.action==='runs'&&<Button onClick={()=>setDialog({kind:'history'})}>Review saved runs</Button>}
        {issue.action==='selection'&&<Button onClick={()=>setDialog({kind:'source-run'})}>Choose receipts</Button>}
        {issue.action==='correction'&&<Button onClick={()=>workflow.navigate({tab:'exceptions',adjustmentId:issue.adjustmentId})}>Review correction</Button>}
        {issue.settlementId&&pending.some(s=>s.id===issue.settlementId)&&<Button onClick={()=>{
          const s=pending.find(s=>s.id===issue.settlementId)!;setDialog({kind:'hold',item:{kind:'settlement',...s}});
        }}>Hold affected receipt</Button>}
      </div>)}
    </section>}
    {phase==='prepare'&&cycle?.status==='OPEN'&&cycle.cutoff===payrollDay()&&<label className="monthly-confirm"><Input type="checkbox" checked={closeToday} onChange={e=>setCloseToday(e.target.checked)}/> Close today’s reviewed receipt scope for this run. Later receipts require a new review.</label>}
    {phase==='prepare'&&<section className="card monthly-coverage"><div className="crm-section-heading"><h2>Statements & receipts</h2><span className="small muted">{included.length?included.length+' in scope':'0 included'}</span></div>{included.length?included.map(source=>{
      const lines=statementCalculationLines(source.intake.id,preview,workspace.payroll.sourceLinks);
      const needsCheck=blocked.some(r=>r.intake.id===source.intake.id);
      const activeRows=source.rows.filter(r=>!r.deleted);
      const agencyOnly=activeRows.length>0&&activeRows.every(r=>r.reviewStatus==='INELIGIBLE');
      const canPostSeparately=!approved && standalone.includes(source);
      return <div className="monthly-source" key={source.intake.id}><div><strong>{source.intake.carrierName}</strong><p>{source.intake.reference}</p>
        <span className="small muted">{source.intake.statementDate?'Dated '+dateLabel(source.intake.statementDate)+' · ':''}Arrived {dateLabel(source.intake.documentReceivedOn)}</span>
        {!approved&&<div className="commission-source-status">
          {needsCheck&&<strong className="error-text">Receipt blocked · Review required</strong>}
          {lines.length>0?<span>In payroll · {money(runAgencyCents(lines))} agency · <strong>{money(lines.reduce((n,l)=>n+l.amountCents,0))} employee earnings</strong></span>
            :agencyOnly?<span>Agency only · $0.00 employee earnings</span>:!needsCheck&&<span>Payment recorded · No calculated employee earnings yet</span>}
        </div>}
        <span className="small muted">{!source.rows.length ? 'Check column mapping and import rows' :
          statementRowCounts(source.rows)+' · '+(approved?'Included in approved payroll':source.intake.needsReview?source.intake.needsReview+' need review':'Review complete')}</span></div><div className="crm-source-amount"><span className="small muted">Statement total</span><strong>{source.intake.totalCents===undefined?'Total needs review':money(source.intake.totalCents)}</strong>{source.settlements.filter(r=>r.status!=='VOID').map(r=><span className="small muted" key={r.id}>Received {dateLabel(r.receivedOn)} · {money(r.totalCents)}</span>)}</div><Button onClick={()=>openStatement(source.intake.id,canPostSeparately?3:undefined)}>{approved?'View statement':canPostSeparately?'Review agency-only receipt':'Review statement'}</Button></div>;}):<div className="crm-empty-state"><strong>No statements included yet</strong><p>Upload the statements you received. Previously imported files reopen their existing review.</p></div>}{!approved&&cycle&&<details className="crm-secondary-options"><summary>Choose specific receipts instead</summary><p>Use this for a supplemental or off-cycle payroll.</p><Button onClick={()=>{setError('');setDialog({kind:'source-run'});}}>Create a run from selected receipts</Button></details>}</section>}
    {!approved && followUp.length>0 && <section className="card monthly-coverage" aria-label="Carrier payment follow-up">
      <div className="crm-section-heading"><h2>Carrier payment follow-up</h2><span className="small muted">{followUp.length} outstanding</span></div>
      {followUp.map(({source,label,balance})=><div key={source.intake.id} className="monthly-source">
        <div><strong>{source.intake.carrierName}</strong><p>{source.intake.reference}</p>
          <span className="small muted">{label} · {source.intake.needsReview ? source.intake.needsReview+(source.intake.needsReview===1?' row needs review':' rows need review') : 'Verify the actual receipt before entering payment'}</span>
        </div>
        <div className="crm-source-amount"><span className="small muted">Outstanding</span>
          <strong>{balance===undefined?'Check total':money(balance)}</strong></div>
        <Button onClick={()=>openStatement(source.intake.id,2)}>{label==='Bank activity pending'?'Check bank activity':'Review carrier payment'}</Button>
      </div>)}
    </section>}
    {phase==='prepare' && !!otherOutside.length && <details className="card commission-outside">
      <summary>Outside this payroll ({otherOutside.length} {otherOutside.length===1?'statement':'statements'}) · {otherOutside.filter(s=>!s.settlements.some(r=>r.status!=='VOID')).length} awaiting payment</summary>
      {otherOutside.map(s=>{
        const later=s.settlements.filter(r=>r.status!=='VOID'&&cycle&&r.receivedOn>cycle.cutoff);
        return <div className="monthly-source" key={s.intake.id}><div><p>{s.intake.reference}</p>{s.reason}
          {later.map(r=>{
            const next=workspace.payroll.cycles.filter(c=>c.status==='OPEN'&&c.cycleType!=='OFF_CYCLE'&&!c.sourceSettlementIds&&!c.selectedEarningKeys&&
              !c.producerIds?.length && c.cutoff>=r.receivedOn).sort((a,b)=>a.cutoff.localeCompare(b.cutoff))[0];
            return <p key={r.id} className="small muted">Received {dateLabel(r.receivedOn)} · {money(r.totalCents)} · {next ?
              'Next open monthly payroll '+dateLabel(next.payDate)+' · Cutoff '+dateLabel(next.cutoff) :
              'Review in the next open payroll with a cutoff on or after '+dateLabel(r.receivedOn)+'.'}</p>;
          })}
        </div><Button onClick={()=>openStatement(s.intake.id)}>Review outside statement</Button></div>;
      })}
    </details>}
    {changed&&<section className="card monthly-change" aria-live="polite"><h2>Review changes before continuing</h2><p>Source records changed since this review began. Earlier approved reports stay unchanged.</p>{differences.length?differences.map(d=><p key={d.id}>{d.name}: {money(d.before)} → <strong>{money(d.after)}</strong> ({money(d.after-d.before)} difference)</p>):<p>The source details or versions changed; the employee total remains {money(preview!.totalCents)}.</p>}<p>Your final payroll confirmation includes these updated records.</p></section>}
    {phase==='prepare'&&unresolvedDeposits.length>0&&<section className="card"><h2>Payments awaiting a statement</h2>{unresolvedDeposits.map(d=><div className="monthly-source" key={d.id}><p>{d.reference} · {money(depositRemainingCents(d))} · {d.receivedOn}{cycle&&d.receivedOn>cycle.cutoff?' · Later than this cutoff':''}</p><Button onClick={()=>goToSection({tab:'statements',depositId:d.id})}>Match payment</Button>{cycle?.status==='OPEN'&&d.receivedOn<=cycle.cutoff&&!holds.some(h=>h.kind==='deposit'&&h.id===d.id)&&<Button onClick={()=>setDialog({kind:'hold',item:{kind:'deposit',...d}})}>Hold for later</Button>}</div>)}</section>}
    {(phase==='prepare'||phase==='review')&&!!holds.length&&<section className="card"><h2>Held outside this payroll</h2>{holds.map(h=><div className="monthly-source" key={h.kind+h.id}><p><strong>{h.reference} · {money(h.amountCents)}</strong><br/>{h.reason}. Source review remains open.</p>{!approved&&<Button onClick={()=>void run(()=>action('holdCommissionRunItem',{id:cycle!.id,version:workspace.runState!.version,kind:h.kind,itemId:h.id,release:true}),'Receipt returned to review.')}>Return to review</Button>}</div>)}</section>}
    {approved&&phase==='finish'&&<section id="commission-handoff" className="card"><p className="lead-workspace-eyebrow">{cycle!.status==='PAID'?'COMPLETED':'NEXT ACTION'}</p><h2>{nextTitle}</h2><p>{money(paid)} paid · {money(Math.max(0,cycle!.totalCents-paid))} remaining{cycle!.submittedOn?' · Submitted '+dateLabel(cycle!.submittedOn):''}</p><p>Revision {cycle!.revision} stays fixed. Downloading does not submit payroll or confirm payment.</p><div className="monthly-actions"><Button onClick={()=>void run(download,'Payroll report package downloaded.')}>Download payroll report package</Button>{!cycle!.submittedOn&&<Button variant="primary" disabled={!!cycle!.reviewRequired} onClick={()=>setDialog({kind:'event',eventKind:'SUBMISSION'})}>Record actual submission</Button>}{paid<cycle!.totalCents&&<Button disabled={!!cycle!.reviewRequired} onClick={()=>setDialog({kind:'event',eventKind:'PAYMENT'})}>Record employee payment</Button>}</div></section>}
    {phase==='review'&&summary&&summary.receipts.length>0&&preview&&<section className="card crm-statement-totals" aria-label="Statement breakdown">
      <h2>Statement breakdown</h2>
      <div className="commission-scroll"><Table className="commission-list-table" aria-label="Payments and earnings by statement">
        <thead><tr><th>Statement</th><th>Payment</th><th>Used for payroll</th><th>Employee earnings</th></tr></thead>
        <tbody>{included.map(source=>{
          const id=source.intake.id;
          const receipts=summary.receipts.filter(r=>r.intakeId===id);
          const lines=statementCalculationLines(id,preview,workspace.payroll.sourceLinks);
          const only=receipts.reduce((n,r)=>n+r.agencyOnlyCents,0);
          const problem=receipts.some(r=>r.blocked);
          const employee=lines.reduce((n,l)=>n+l.amountCents,0);
          const ownerOnly=only!==0&&receipts.every(r=>r.agencyOnlyCents===r.totalCents);
          return <tr key={id}>
            <td><Button variant="link" className="ui-button--inline" onClick={()=>openStatement(id)}>{source.intake.carrierName}</Button>
              <small>{source.intake.reference}</small>
              {problem&&<small className="error-text">Payment needs review</small>}
              {only!==0&&<small>Agency only · {money(only)}</small>}
            </td>
            <td data-label="Payment">{receipts.length?money(receipts.reduce((n,r)=>n+r.totalCents,0)):'—'}</td>
            <td data-label="Used for payroll">{money(runAgencyCents(lines))}</td>
            <td data-label="Employee earnings"><strong>{money(employee)}</strong>
              {lines.length>0&&<small>{[...new Set(lines.map(l=>l.producerName))].join(', ')} · {lines.length} {lines.length===1?'line':'lines'}</small>}
              {ownerOnly&&!lines.length&&<small>No employee commission</small>}
            </td>
          </tr>;
        })}</tbody>
      </Table></div>
      <p className="small muted">Payments include recorded receipts in this run. Payroll uses eligible lines. Adjustments and other earnings appear in the employee calculation below.</p>
      {rounding&&<p className="crm-rounding" role="note">
        Rounding {rounding.count} lines separately gives <strong>{money(rounding.total)}</strong>. Applying {rounding.producerBps/100}% once to the total would give {money(rounding.once)}, a {money(Math.abs(rounding.difference))} difference.
      </p>}
    </section>}
    {(phase==='review'||phase==='finish')&&<section className="card crm-employee-review">{!approved&&<><p className="lead-workspace-eyebrow">NEXT ACTION</p><h2>Review the employee amounts</h2><p>Saved terms and reviewed receipts are included. Approve once when the amounts are correct.</p>{!ready&&<Button onClick={()=>switchPhase('prepare')}>Resolve remaining items</Button>}</>}<h3>{approved?'Approved employee amounts':'Proposed employee amounts'}</h3><div className="commission-scroll"><Table className="commission-list-table" aria-label="Employee commission amounts"><thead><tr><th>Employee</th><th>Commission</th>{approved&&<><th>Paid</th><th>Remaining</th></>}</tr></thead><tbody>{(approved?batches.map(b=>({id:b.producerId,name:b.producerName,amountCents:b.totalCents,paid:batchPaidCents(b)})):(preview?.employees??[]).map(e=>({...e,paid:0}))).map(e=><tr key={e.id}><td>{e.name}</td><td data-label="Commission">{money(e.amountCents)}</td>{approved&&<><td data-label="Paid">{money(e.paid)}</td><td data-label="Remaining">{money(e.amountCents-e.paid)}</td></>}</tr>)}</tbody></Table></div>
      <PolicyRounding lines={approved?batches.flatMap(b=>b.lines.map(line=>({...line,producerId:b.producerId}))):preview?.calculations??[]}/>
      <details><summary>Policy-by-policy calculation</summary><div className="commission-scroll"><Table className="commission-list-table"><thead><tr><th>Account / policy</th><th>Actual receipt</th><th>Calculation</th><th>Employee commission</th></tr></thead><tbody>{(approved?batches.flatMap(b=>b.lines.map(l=>({...l,reference:l.reference||l.entryId,producerName:b.producerName}))):preview?.calculations??[]).map((line,i)=><tr key={i}><td>{line.accountName}<br/>{line.policyNumber}<br/>{line.producerName}</td><td data-label="Actual receipt">{line.receivedOn}<br/>{line.reference}</td><td data-label="Calculation">{line.source==='ADJUSTMENT'?<><strong>Approved adjustment</strong>{line.explanation&&<p>{line.explanation}</p>}{line.evidence&&<p>Evidence: {line.evidence}</p>}</>:<>{money(line.agencyCents)}{line.shareBps!==undefined?' × '+line.shareBps/100+'% share':''} × {line.producerBps/100}%</>}</td><td data-label="Employee commission">{money(line.amountCents)}</td></tr>)}</tbody></Table></div></details>{phase==='review'&&cycle?.status==='OPEN'&&<div className="crm-approval-footer"><h3>One approval for this payroll</h3><p>Post the reviewed receipts and preserve this payroll report together. Held receipts stay unresolved. Submission and employee payment are recorded separately.</p><Button variant="primary" disabled={!ready||!!dialog} onClick={()=>{baseline.current=preview;setAcceptedToken(preview!.token);void run(()=>action('approveCommissionRun',{id:cycle.id,token:preview!.token,closeToday,confirmed:true}),'Payroll approved. Download the report and record submission after sending it.');}}>Approve {money(preview?.totalCents??0)} & prepare payroll report</Button></div>}</section>}


    </fieldset></div>
    {!dialog&&<aside className="crm-payroll-context" aria-label="Payroll context"><section className="card"><h2>Linked records</h2><p>Open a source without losing your place.</p>{included.slice(0,5).map(source=><div className="crm-context-link" key={source.intake.id}><Button variant="link" onClick={()=>openStatement(source.intake.id)}>{source.intake.carrierName} statement</Button><span>{source.intake.totalCents===undefined?'Total needs review':money(source.intake.totalCents)}</span></div>)}<Button variant="link" onClick={()=>goToSection({tab:'ledger'})}>Open commission ledger</Button></section><section className="card"><div className="crm-section-heading"><h2>Recent activity</h2><Button variant="link" onClick={()=>setDialog({kind:'history'})}>View all</Button></div>{workspace.events.length?workspace.events.slice(-3).reverse().map(e=><div className="crm-activity" key={e.id}><strong>{e.eventType==='SUBMISSION'?'Payroll submitted':e.eventType==='PAYMENT'?'Employee payment recorded':e.eventType==='HOLD_RELEASE'?'Payroll hold released':'Payroll event'}</strong><p>{dateLabel(e.occurredOn)}{e.eventType!=='HOLD_RELEASE'?' · '+money(e.amountCents):''}</p></div>):<p className="small muted">{approved?'Approved payroll amounts are saved.':'Saved CRM records are ready. Submission and payment events will appear here.'}</p>}</section><details className="card crm-safeguards"><summary>Approval & report delivery</summary><p>Approval, submission and actual payment each require confirmation.</p><p className="small">Report emails {workspace.payroll.settings?.enabled?'enabled':'disabled'}</p></details></aside>}
    {dialog?.kind==='history'&&<RecordInspector title="Payroll history & linked records" onClose={closeDialog} compact>
      {(error||resource.refreshError)&&<p role="alert" className="error-text">{error||resource.refreshError}</p>}
      <div className="commission-section-heading"><div><h2>Saved payrolls</h2>
        <p>Choose a payroll run to switch months. Use Inspect record below to check a prior payment and keep your working payroll selected.</p>
      </div></div>
      <label className="field">Payroll run
        <Select disabled={busy} value={selected} onChange={e=>{
          const id=e.target.value;
          if(id) requestLeave(()=>{setSelected(id);setDialog(null);});
        }}>
          <option value="">Choose a saved run…</option>
          {workspace.payroll.cycles.filter(c=>c.status!=='CANCELLED').map(c=><option key={c.id} value={c.id}>
            {dateLabel(c.payDate)} · {c.cycleType==='OFF_CYCLE'?'Supplemental':'Monthly'} · {c.status==='PAID'?'Paid':c.status==='OPEN'?'Open':c.submittedOn?'Submitted':'Approved'}{c.reason?' · '+c.reason:''}
          </option>)}
        </Select>
      </label>
      {cycle&&<p className="small muted">Working payroll · {dateLabel(cycle.payDate)} · Revision {cycle.revision} · {status}</p>}
      <div className="monthly-actions"><Button onClick={()=>settings('commission-payroll-schedules')}>Payroll schedules</Button><Button onClick={()=>setDialog({kind:'calendar'})}>Review schedule & history</Button>{(!workspace.payroll.cycles.length||!workspace.payroll.settings)&&<Button onClick={()=>void run(()=>action('initializePayrollCalendar',{}),'Payroll calendar is ready.')}>Prepare monthly calendar</Button>}{(!cycle||cycle.status==='OPEN')&&<Button onClick={()=>setDialog({kind:'source-run'})}>Create a run from selected receipts</Button>}</div>{approved&&<div className="monthly-actions"><Button onClick={()=>{setError('');setDialog({kind:cycle!.submittedOn?'source-run':'calendar'});}}>{cycle!.submittedOn?'Add a supplemental run':'Review a replacement revision'}</Button></div>}
      <details className="commission-past-runs" open><summary>Past and canceled payrolls</summary>
      {!workspace.payroll.cycles.some(c=>c.status!=='OPEN')&&<p className="small muted">No approved, paid or canceled runs yet.</p>}
      {workspace.payroll.cycles.filter(c=>c.status!=='OPEN').sort((a,b)=>b.payDate.localeCompare(a.payDate)).map(c=>
        <div className="commission-run-choice" key={c.id}>
          <div id={'commission-run-summary-'+c.id}><strong>{dateLabel(c.payDate)} · {c.status==='CANCELLED'?'Canceled':c.status==='PAID'?'Paid':c.submittedOn?'Submitted':'Approved'} · {money(c.totalCents)}</strong>
            <p>{c.cycleType==='OFF_CYCLE'?'Supplemental':'Monthly'} · {c.reason||c.id} · Revision {c.revision}</p>
            <small>{c.status==='CANCELLED'?c.cancellationReason||'Removed from active payroll':
              c.status==='PAID'&&c.paidOn?'Paid '+dateLabel(c.paidOn):c.submittedOn?'Submitted '+dateLabel(c.submittedOn):'Receipts through '+dateLabel(c.cutoff)}</small>
          </div>
          <Button aria-describedby={'commission-run-summary-'+c.id} onClick={()=>setDialog({kind:'calendar',cycleId:c.id})}>Inspect record</Button>
        </div>)}
      <p className="small muted">A prior statement can be paid in a later payroll. Check the payment date and supporting records before starting another run.</p>
    </details><h3>Activity & evidence</h3>{workspace.events.length?workspace.events.map(e=><p key={e.id}>{e.eventType==='SUBMISSION'?'Submitted':e.eventType==='PAYMENT'?'Employee payment':e.eventType==='HOLD_RELEASE'?'Payroll hold released':'Event type needs review'} {dateLabel(e.occurredOn)} · {e.reference} · revision {e.revision}</p>):<p>No submission or payment events recorded for this run.</p>}</RecordInspector>}
    {dialog?.kind==='statement'&&<RecordInspector title="Statements & payments · this payroll workspace" onClose={closeDialog} compact>
      <CommissionWorkflowContext.Provider value={embedded}>
        <CommissionIntake monthly data={props.data} refreshLedger={refresh} renderPolicySetup={props.renderPolicySetup} onAccessDenied={props.denied}
          renderPayrollImpact={(intake,goToRows)=>{
            if (!cycle || approved || preview?.cycleId!==cycle.id) return null;
            const source=coverage.find(s=>s.intake.id===intake.id);
            const next=coverage.find(s=>s.intake.id!==intake.id && s.included &&
              (s.intake.needsReview || preview.issues.some(i=>i.intakeId===s.intake.id))) ??
              followUp.find(item=>item.source.intake.id!==intake.id)?.source;
            return <StatementPayrollImpact intake={intake} preview={preview} workspace={workspace}
              baseline={baseline.current} outsideReason={source?.included?undefined:source?.reason} next={next?.intake}
              stale={!!readError||!!difference||resource.loading} refresh={resource.refetch}
              open={id=>requestLeave(()=>{openStatement(id);if (id===intake.id) goToRows();})}/>;
          }}/>
      </CommissionWorkflowContext.Provider>
    </RecordInspector>}
    {dialog?.kind==='calendar'&&<RecordInspector title="Saved payroll schedule & history" onClose={closeDialog} compact><CommissionWorkflowContext.Provider value={embedded}><CommissionPayroll owner refreshLedger={refresh} onAccessDenied={props.denied}/></CommissionWorkflowContext.Provider></RecordInspector>}
    {dialog?.kind==='release-hold'&&cycle&&<RecordInspector title="Review payroll hold" onClose={closeDialog} className="modal-form"><ReleaseHoldForm cycle={cycle} workspace={workspace} busy={busy||resource.loading||!!readError} error={error} save={(reason,submissionDate)=>run(async()=>{const report=workspace.payroll.reports?.find(r=>r.cycleId===cycle.id&&r.revision===cycle.revision);await action('resolvePayrollHold',{id:cycle.id,version:cycle.version,reportHash:report?.contentHash,reason,confirmed:true,...(submissionDate?{submissionDate,submissionDateConfirmed:true}:{})});setDialog(null);},'Payroll hold released. The original report and submission history are preserved.')}/></RecordInspector>}
    {dialog?.kind==='source-run'&&<RecordInspector title="Create payroll from selected receipts" onClose={closeDialog} className="modal-form"><SourceRunForm cycle={cycle} busy={busy||resource.loading||!!readError} error={error} denied={props.denied} save={input=>run(async()=>{const result=await action('createCommissionSourceRun',{...input,confirmed:true});setSelected(result.id);setDialog(null);},'Receipt selection saved. Review the calculated payroll before approving.')}/></RecordInspector>}
    {dialog?.kind==='hold'&&cycle&&<RecordInspector title="Hold this receipt outside payroll" onClose={closeDialog} className="modal-form">{error&&<p role="alert">{error}</p>}<fieldset disabled={busy||resource.loading||!!readError}><HoldForm reference={dialog.item.reference} save={reason=>run(async()=>{await action('holdCommissionRunItem',{id:cycle.id,version:workspace.runState?.version??0,kind:dialog.item.kind,itemId:dialog.item.id,sourceVersion:dialog.item.version,reason});setDialog(null);},'Held receipt remains open for a later run.')}/></fieldset></RecordInspector>}
    {dialog?.kind==='event'&&cycle&&<RecordInspector title={dialog.eventKind==='SUBMISSION'?'Record actual payroll submission':'Record actual employee payment'} onClose={closeDialog} className="modal-form"><EventForm key={JSON.stringify([cycle.id,cycle.revision,dialog.eventKind])} refresh={refresh} denied={props.denied} kind={dialog.eventKind} workspace={workspace} cycle={cycle} busy={busy||resource.loading||!!readError} serverError={error} save={input=>run(async()=>{const result=await action('recordCommissionRunEvent',{...input,id:cycle.id,version:cycle.version,kind:dialog.eventKind,confirmed:true});
        setDialog(null);
        if(result.alreadyRecorded) return dialog.eventKind==='PAYMENT'
          ? 'Payment already recorded. No additional payment was added.'
          : 'Submission already recorded. No new submission was added.';
        if(result.skippedCount) return result.recordedCount+' new payment(s) recorded. '+result.skippedCount+' already recorded and skipped.';
      },dialog.eventKind==='PAYMENT'?'Employee payment recorded.':'Payroll submission recorded.')}/></RecordInspector>}
    </div>
    </div></div>
  </section>;
}


function RecordInspector({title,onClose,children,compact}:{title:string;onClose:()=>void;children:ReactNode;compact?:boolean;className?:string}){
  const ref=useRef<HTMLElement>(null),trigger=useRef(document.activeElement as HTMLElement|null);
  useEffect(()=>{
    const panel=ref.current;
    panel?.focus({preventScroll:true});
    const start=compact ? panel?.closest('.monthly-commissions') : panel;
    start?.scrollIntoView?.({block:'start'});
    return ()=>trigger.current?.focus();
  },[compact]);
  return <aside ref={ref} tabIndex={-1} role="region" aria-label={title} className={'crm-record-inspector card'+(compact?' commission-focused-record':'')}>
    {!compact&&<div className="crm-inspector-heading"><h2>{title}</h2><Button onClick={onClose}>Back to payroll</Button></div>}
    {children}
  </aside>;
}

function GroupReview({group,workspace,data,run,renderPolicySetup,openStatement,refresh,settings}:Props&{settings:(section:CommissionDestination['settingsSection'],rowId:string)=>void;group:CommissionRunWorkspace['groups'][number];workspace:CommissionRunWorkspace;run:(work:()=>Promise<unknown>,message:string)=>Promise<void>;openStatement:(id:string,step?:number,row?:CommissionDestination['intakeRow'])=>void}) {
  const refs=group.rows.map(ref=>{const source=workspace.sources.find(s=>s.intake.id===ref.intakeId)!;return {source,row:source.rows.find(r=>r.id===ref.rowId)!};}),first=refs[0];
  const exact=exactPolicyMatches(first.row,group.carrierId,data.policies);
  const [policyId,setPolicy]=useState(first.row.policyId||first.row.suggestedPolicyId||(exact.length===1?exact[0].id:''));
  const ownerTerm=(id:string)=>!!data.policies.find(p=>p.id===id)?.ownerWritten &&
    refs.every(({row})=>row.transactionType==='RECEIPT'&&!row.postedCents);
  const proposedOwner=ownerTerm(policyId);
  const initialNote=first.row.suggestedNote||first.row.note;
  const [decision,setDecision]=useState(proposedOwner?'INELIGIBLE':''),[note,setNote]=useState(
    proposedOwner?chooseEligibility(ownerChoice,initialNote).note:initialNote),[setup,setSetup]=useState(false);
  const [evidence,setEvidence]=useState(first.source.intake.reference);
  const originalPolicy=first.row.policyId||first.row.suggestedPolicyId||(exact.length===1?exact[0].id:'');
  // A matching policy can arrive on focus after setup in another tab.
  const policyTouched=useRef(false);
  const selectTerm = (id:string) => {
    policyTouched.current=true;
    if (id!==policyId) {
      setPolicy(id);
      setDecision(ownerTerm(id)?'INELIGIBLE':'');
      setNote(chooseEligibility(ownerTerm(id)?ownerChoice:'',note).note);
    }
    setSetup(false);
  };
  useEffect(()=>{
    if(!policyTouched.current && !decision && !policyId && originalPolicy) {
      setPolicy(originalPolicy);
      if(ownerTerm(originalPolicy) && note===initialNote) {
        setDecision('INELIGIBLE');
        setNote(chooseEligibility(ownerChoice,initialNote).note);
      }
    }
  },[originalPolicy,decision,policyId]);
  const dirty=policyId!==originalPolicy||decision!==(proposedOwner?'INELIGIBLE':'')||
    note!==(proposedOwner?chooseEligibility(ownerChoice,initialNote).note:initialNote)||evidence!==first.source.intake.reference;
  useCommissionUnsavedChanges(dirty);
  const policy=data.policies.find(p=>p.id===policyId);
  const agencyOnly=decision==='INELIGIBLE';
  const early=!!policy && termBeforeAssignment(policy) && first.row.transactionType==='RECEIPT';
  const needsReason=early && decision==='ELIGIBLE';
  const separate=needsReason && refs.length>1;
  const groupAmount=refs.reduce((total,{row})=>total+(row.agencyCents??0),0);
  const prior=refs.find(({row})=>row.previousPolicyFact)?.row.previousPolicyFact;
  const factChanges=prior&&policy?changedPolicyFacts(prior,policy):[];
  const flagged=refs.filter(({row})=>row.importIssue);
  // Validate the selected term against every source before confirming a group.
  const issues = policy ? refs.flatMap(({source,row}) => {
    if(row.importIssue) return [];
    const selected = {...row,policyId,businessTypeReview:undefined,reviewStatus:agencyOnly?'INELIGIBLE' as const:'ELIGIBLE' as const,note};
    return rowProblems(selected,group.carrierId,data.policies,source.rows).map(({field,message})=>({source,row,field,problem:message}));
  }) : [];
  // Use the same cumulative rounding as posting. Partial receipts, shared
  // attribution and reversals require the detailed payroll calculation.
  const estimatedEarnings=(()=>{
    if(!policy||agencyOnly||issues.length||flagged.length||policy.allocations?.length) return;
    let current=policy;
    const amounts:number[]=[];
    for(const {source,row} of refs) {
      const payments=source.settlements.filter(s=>s.status!=='VOID');
      if(row.transactionType!=='RECEIPT'||!row.agencyCents||payments.length!==1||
        payments[0].status!=='RECORDED'||payments[0].totalCents!==source.intake.rowTotalCents) return;
      try {
        current=appendEntry(current,{policyId:policy.id,lineRef:row.lineRef,kind:'RECEIPT',agencyCents:row.agencyCents,
          eligible:true,reviewStatus:'ELIGIBLE',eligibilityNote:'Estimate for review'},
          {receivedOn:payments[0].receivedOn,id:source.intake.id},row.id);
        amounts.push(current.entries.at(-1)!.producerCents);
      } catch { return; }
    }
    return amounts;
  })();
  // Row numbers repeat across statements. The server group identifies the complete decision.
  const decisionId=encodeURIComponent(group.key);
  return <section id={'commission-decision-'+decisionId} tabIndex={-1} className="card monthly-decision"><h3>{policy?.accountName||first.row.sourceDetails?.insured||first.row.policyNumber||'Missing policy number'} · {refs.length} affected {refs.length===1?'row':'rows'}</h3><p>Review related source rows together. The saved account and policy details carry forward.</p><div className="commission-scroll"><Table className="commission-list-table"><thead><tr><th>Source</th><th>Policy / term</th><th>Agency commission</th><th>Employee estimate</th></tr></thead><tbody>{refs.map(({source,row},index)=><tr key={source.intake.id+row.id}><td><Button variant="link" onClick={()=>openStatement(source.intake.id)}>{source.intake.reference}</Button><br/>{row.lineRef}</td><td data-label="Policy / term">{row.policyNumber} · {row.effectiveDate||'Term not supplied'}
      {row.sourceDetails?.invoiceDate && <div className="small muted">Invoice date · {row.sourceDetails.invoiceDate}</div>}
      <div className="small muted">{travelersEvidence(row,group.carrierId,data.policies)?.message}</div></td><td data-label="Agency commission">{row.agencyCents===undefined?'Needs review':money(row.agencyCents)}</td>
      <td data-label="Employee estimate">{agencyOnly?'$0.00':estimatedEarnings ? money(estimatedEarnings[index]) : 'Pending review'}</td></tr>)}</tbody></Table></div>
    {flagged.length>0&&<div role="alert" className="alert warning"><p>Resolve import warnings in the statement editor before confirming this group. Check the original values and save the corrected rows.</p>{flagged.map(({source,row})=><p key={source.intake.id+row.id}>{row.lineRef}: {row.importIssue} <Button onClick={()=>openStatement(source.intake.id,1,{id:row.id,version:row.version,field:'policy'})}>Review source warning</Button></p>)}</div>}
    <p>{proposedOwner?'Owner-written term. Confirm the proposed agency-only treatment for these receipts.':policy?'Choose employee eligibility for this receipt. This decision applies to the rows above.':'Match a policy term or complete its tracking, then choose eligibility for these rows.'}</p>
    <div className="form-grid"><label className="field">Policy and term<Select value={policyId} onChange={e=>selectTerm(e.target.value)}><option value="">Choose policy…</option>{data.policies.filter(p=>p.carrierId===group.carrierId).map(p=><option key={p.id} value={p.id}>{p.accountName} · {displayPolicyNumber(p.policyNumber,p.id)} · {p.effectiveDate} · {p.producerName}</option>)}</Select></label><label className="field">Employee eligibility<Select id={'commission-eligibility-'+decisionId} value={eligibilityChoice(decision,note)} onChange={e=>{
        const next=chooseEligibility(e.target.value,note);
        setDecision(next.reviewStatus);setNote(next.note);
      }}><option value="">Choose a review decision…</option><option value="ELIGIBLE" disabled={proposedOwner}>Eligible under saved agreement</option>{refs.every(({row})=>row.transactionType==='RECEIPT')&&<option value={ownerChoice}>Owner-written — agency only</option>}<option value="INELIGIBLE">Agency receipt, no employee commission</option></Select></label></div>
    <div className="monthly-actions">
      <Button variant="secondary" type="button" onClick={()=>setSetup(true)}>Find in CRM / add tracking</Button>
      {!policy&&<Button variant="link" type="button" onClick={()=>void refresh()}>Refresh linked policies</Button>}
      {!policy&&<Button variant="link" type="button" onClick={()=>settings('commission-existing-policies',decisionId)}>Review policy tracking</Button>}
    </div>
    {agencyOnly&&<p className="commission-decision-impact" role="status">
      <strong>Agency only · {money(groupAmount)} · $0.00 employee earnings</strong>
      {policy?' '+policy.producerName+' will receive no commission on these rows. The saved policy assignment stays unchanged.':''}
    </p>}
    {policy&&<div className="monthly-carried">
      {estimatedEarnings && <strong>{decision?'Estimated earnings':'If eligible'} · {policy.producerName} · {money(estimatedEarnings.reduce((a,b)=>a+b,0))}</strong>}
      <CommissionAgreementSummary policy={policy}/>
      <Button type="button" variant="link" onClick={()=>settings('commission-plan-assignments',decisionId)}>Review employee assignment</Button>
      {!agencyOnly && !estimatedEarnings && <span className="small">Payroll review calculates earnings after the source and payment checks.</span>}
    </div>}
    {factChanges.length>0&&<section className="monthly-change" aria-label="Changed saved policy facts"><h4>Saved facts changed — review once for these rows</h4><Table><thead><tr><th>Fact</th><th>Previously confirmed</th><th>Current CRM value</th></tr></thead><tbody>{factChanges.map(f=><tr key={f.label}><th>{f.label}</th><td>{f.before}</td><td>{f.after}</td></tr>)}</tbody></Table><p>Confirm the current facts using the supporting record below to recalculate these rows. Earlier evidence and approved payroll stay in history. If a saved CRM value is incorrect, correct its source record before accepting; hold the affected receipt below while it is investigated.</p></section>}
    {dirty&&<Button onClick={()=>{setPolicy(first.row.policyId||first.row.suggestedPolicyId||(exact.length===1?exact[0].id:''));setDecision('');setNote(first.row.suggestedNote||first.row.note);setEvidence(first.source.intake.reference);}}>Restore my review selections</Button>}
    <CommissionReferenceField label="Supporting source record" value={evidence} change={setEvidence} references={[...new Set(refs.map(r=>r.source.intake.reference)),policy?.agreement]} scope={policy?{entityType:'ACCOUNT',entityId:policy.accountId,policyId:policy.id}:undefined}/>
    <label className="field">{needsReason?'Reason for including this earlier policy term':'Explanation of a number difference or ineligible receipt'}
      <Input value={note} onChange={e=>setNote(e.target.value)} aria-invalid={needsReason&&!note.trim()}/></label>
    {needsReason&&!note.trim()&&<p className="small error-text">{earlyTermReason}</p>}
    {separate && <p className="commission-notice">Review each earlier term on its own statement.
      {refs.map(({source,row})=><Button key={source.intake.id+row.id} variant="link" onClick={()=>openStatement(source.intake.id,1,{id:row.id,version:row.version,field:'note'})}>Review {row.lineRef}</Button>)}
    </p>}
    {!!issues.length&&<div className="commission-notice" role="alert">
      {issues.map(({source,row,field,problem})=><p key={source.intake.id+row.id+problem}>
        {row.lineRef||row.policyNumber||'Source row'} · {problem}{' '}
        <Button variant="link" type="button" onClick={()=>openStatement(source.intake.id,1,{id:row.id,version:row.version,field})}>Check source row</Button>
      </p>)}
    </div>}
    <div className="monthly-actions"><Button variant="primary" disabled={!!issues.length||!policy||!decision||!evidence.trim()||((agencyOnly||needsReason)&&!note.trim())||separate||refs.length>20||flagged.length>0} onClick={()=>void run(()=>action('reviewCommissionRowGroup',{carrierId:group.carrierId,key:group.key,rowsToken:group.token,policyId,policyVersion:policy!.version,reviewStatus:decision,note:note||evidence,evidence,confirmed:true}),early||agencyOnly?'Receipt decision saved. The policy assignment stays unchanged.':'Related rows saved together. Saved facts can be reused for this policy term.')}>{factChanges.length?'Accept changed facts & recalculate':'Confirm match & eligibility for '+refs.length+(refs.length===1?' row':' rows')}</Button></div>
    {setup&&<Modal title="Find in CRM / add tracking" className="commission-policy-dialog" closeLabel="Close policy setup" onClose={()=>setSetup(false)}>
      <p className="commission-modal-context"><strong>{first.source.intake.carrierName} · {first.row.policyNumber || 'Policy number pending'}</strong>
        {' · '}{first.row.effectiveDate||'Term not supplied'} · {refs.length} {refs.length===1?'row':'rows'} · {money(groupAmount)}
        {first.row.sourceDetails?.insured && ' · '+first.row.sourceDetails.insured}</p>
      {renderPolicySetup(first.row.policyNumber,group.carrierId,selectTerm,{insured:first.row.sourceDetails?.insured,effectiveDate:first.row.effectiveDate})}
    </Modal>}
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
  const late=chosen.filter(r=>r.receivedOn>dates.cutoff);
  const canReview=!busy&&!unavailable&&!!dates.cutoff&&!!chosen.length&&!late.length&&!!reason.trim();
  useCommissionUnsavedChanges(chosen.length>0,{busy});
  const remove=(id:string)=>setSelected(old=>{const next={...old};delete next[id];return next;});
  return <form onSubmit={e=>{e.preventDefault();if(canReview)void save({...dates,reason,settlementIds:chosen.map(r=>r.id)});}}>
    <p>Select the actual receipts for this run. Saved policy reviews and employee agreements carry forward. Unposted receipts are posted with the final payroll approval.</p>
    {error&&<p role="alert">{error}</p>}
    <label className="field">Run name / reason<Input required value={reason} onChange={e=>setReason(e.target.value)}/></label>
    {(resource.error||resource.refreshError)&&<p role="alert">{resource.error||resource.refreshError} <Button type="button" onClick={()=>void resource.refetch()}>Retry receipt choices</Button></p>}
    {loading&&<p role="status">Loading receipt choices…</p>}
    {!unavailable&&!receipts.length&&<p>No unpaid receipts on this page. {resource.data?.cursor?'Continue to the next page to check more receipts.':'Add a statement and its actual payment if needed.'}</p>}
    {receipts.map(r=><label className="monthly-confirm" key={r.id}><Input type="checkbox" checked={!!selected[r.id]} disabled={busy||unavailable||(!selected[r.id]&&(r.receivedOn>dates.cutoff||chosen.length>=50))} onChange={e=>e.target.checked?setSelected(old=>({...old,[r.id]:r})):remove(r.id)}/>{r.statementReference} · {r.reference} · {money(r.totalCents)} · received {r.receivedOn}{r.receivedOn>dates.cutoff?' · after cutoff':''}</label>)}
    <div className="monthly-actions"><Button type="button" disabled={busy||loading||pages.length===1} onClick={()=>setPages(old=>old.slice(0,-1))}>Previous receipt page</Button><span>Receipt page {pages.length}</span><Button type="button" disabled={busy||unavailable||!resource.data?.cursor} onClick={()=>setPages(old=>[...old,resource.data!.cursor])}>Next receipt page</Button></div>
    {!!chosen.length&&<section aria-label="Selected receipts"><h4>{chosen.length} selected receipts</h4>{chosen.map(r=><p key={r.id}>{r.statementReference} · {r.reference} · {money(r.totalCents)}{dates.cutoff&&r.receivedOn>dates.cutoff&&<strong className="error-text"> · Received {r.receivedOn} after cutoff</strong>} <Button type="button" disabled={busy} onClick={()=>remove(r.id)}>Remove {r.reference}</Button></p>)}</section>}
    <p>Payroll dates are carried from {cycle?'the selected run':'the saved monthly schedule'}. Review them for this payment.</p>
    <div className="form-grid">{([['cutoff','Receipts through'],['reviewOn','Review date'],['hrDueOn','Payroll handoff date'],['processingOn','Processing date'],['payDate','Pay date']] as const).map(([key,label])=><label className="field" key={key}>{label}<Input type="date" required value={dates[key]} onChange={e=>{const value=e.currentTarget.value;setDates(old=>({...old,[key]:value}));}}/></label>)}</div>
    {!!dates.cutoff&&!!late.length&&<p role="alert" className="commission-notice">{late.length} selected {late.length===1?'receipt falls':'receipts fall'} after the cutoff. Remove the flagged receipts or change the cutoff to continue.</p>}
    <Button type="submit" variant="primary" disabled={!canReview}>Review payroll for selected receipts</Button>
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

function EventForm({kind,workspace,cycle,busy,save,serverError,denied,refresh}:{kind:'SUBMISSION'|'PAYMENT';workspace:CommissionRunWorkspace;cycle:PayrollCycle;busy:boolean;serverError:string;refresh:()=>Promise<void>;save:(input:PayrollEventInput)=>Promise<void>;denied:(e:unknown)=>void}) {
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
  if(!report?.contentHash)return <div role="alert"><p>The saved report for this payroll revision is unavailable. Refresh payroll data before recording submission or payment.</p>{serverError&&<p>{serverError}</p>}<Button disabled={busy} onClick={()=>void refresh()}>Refresh payroll data</Button></div>;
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
