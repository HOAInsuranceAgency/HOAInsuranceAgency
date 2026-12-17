import { carrierCandidates } from '../../../shared/commissionAutomation';
import CommissionDepositAllocation from './CommissionDepositAllocation';
import { formatUsdCents as money } from "../../../shared/money";
import { useEffect,useRef,useState,type FormEvent } from 'react';
import { depositRemainingCents,type CommissionDeposit } from '../../../shared/commissionDeposits';
import { importedMoney } from '../../../shared/commissionImport';
import type { IntakeWorkspace } from '../../../shared/commissionIntake';
import type { CommissionOverview } from '../../../shared/commissions';
import { useEditProtection,useCommissionUnsavedChanges as useUnsavedChanges } from '../lib/commissionEditProtection';
import { commissionWorkflowAction as commissionAction } from '../lib/commissions';
import { displayCommissionAmount } from '../lib/commissionSourceGuidance';
import { useCommissionWorkflow } from '../lib/commissionWorkflow';
import { Button } from './ui/Button';
import { Input } from './ui/Input';
import { Select } from './ui/Select';
import { Textarea } from './ui/Textarea';


const empty = {payor:'',carrierId:'',reference:'',receivedOn:'',amount:'',evidence:''};
export default function CommissionDeposits({workspace,carriers,aliases,refresh,onError,openStatement,hideCreate}:{aliases?:CommissionOverview['carrierAliases'];hideCreate?:boolean;workspace:IntakeWorkspace;carriers:CommissionOverview['carriers'];refresh:()=>Promise<void>;onError:(e:unknown)=>void;openStatement:(id:string)=>void}) {
  const {target,remember}=useCommissionWorkflow();
  const {requestLeave}=useEditProtection();
  const [selected,setSelected]=useState(target.depositId ?? '');
  const [form,setForm]=useState(empty), [confirmed,setConfirmed]=useState(false), [focused,setFocused]=useState(false);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
  const lock=useRef(false), panel=useRef<HTMLElement>(null);
  useEffect(()=>{ if(target.depositId) {setSelected(target.depositId);panel.current?.scrollIntoView?.({block:'start'});}else if(hideCreate)setSelected(''); },[target.depositId]);
  const choose=(id:string)=>requestLeave(()=>{setSelected(id);setError('');setConfirmed(false);remember?.({depositId:id});});
  const {markClean}=useUnsavedChanges(selected==='new' && Object.values(form).some(Boolean),{busy,onDiscard:()=>{setForm(empty);setConfirmed(false);}});
  const run=async(work:()=>Promise<void>)=>{if(lock.current)return;lock.current=true;setBusy(true);setError('');try{await work();}catch(e){setError(e instanceof Error?e.message:'Deposit action failed.');onError(e);}finally{lock.current=false;setBusy(false);}};
  const set=(key:keyof typeof empty,value:string)=>{setForm({...form,[key]:value});setConfirmed(false);};
  const suggested=carrierCandidates(form.payor,carriers,aliases);
  const save=(e:FormEvent)=>{e.preventDefault();void run(async()=>{
    const totalCents=importedMoney(form.amount); if(totalCents===undefined || totalCents<=0)throw new Error('Enter a positive deposit amount with at most two decimal places.');
    const result=await commissionAction<{depositId:string}>('recordUnmatchedDeposit',{...form,totalCents,confirmed});
    markClean();setForm(empty);setConfirmed(false);setSelected(result.depositId);remember?.({depositId:result.depositId});setMessage('Deposit saved. Next, match its remittance below. No employee earnings have been created.');await refresh();
  });};
  const deposits=workspace.deposits;
  if(!deposits) return <p role="status">Deposit records could not be loaded. Refresh commissions to try again.</p>;
  const pending=deposits.filter(d=>d.status==='AWAITING_REMITTANCE').sort((a,b)=>a.receivedOn.localeCompare(b.receivedOn));
  const active=deposits.find(d=>d.id===selected);
  return <section className="card commission-deposits" ref={panel} aria-label="Deposits awaiting remittance">
    <div className="commission-section-heading"><div><h3>Deposit arrived first?</h3><p>Save the bank receipt once. Match its statement when the remittance arrives.</p></div>{!hideCreate&&<Button variant="secondary" onClick={()=>choose('new')}>Log carrier deposit</Button>}</div>
    {error && <p role="alert" className="error-text">{error}</p>}{message && <p role="status">{message}</p>}
    {selected==='new' && <form onSubmit={save}><fieldset disabled={busy}><h4>Record the bank deposit</h4><div className="commission-form-grid">
      <label className="field">Payor shown by bank<Input required maxLength={200} value={form.payor} onChange={e=>set('payor',e.target.value)}/></label>
      <label className="field">Carrier, if known<Select value={form.carrierId} onChange={e=>set('carrierId',e.target.value)}><option value="">Unknown — review later</option>{carriers.map(c=><option value={c.id} key={c.id}>{c.name}</option>)}</Select></label>
      {!form.carrierId && suggested.length===1 && <Button type="button" variant="secondary" onClick={()=>set('carrierId',suggested[0].id)}>Use {suggested[0].name} from bank description</Button>}
      {!form.carrierId && suggested.length>1 && <p className="small">More than one carrier matches the payor. Check the remittance.</p>}
      <label className="field">Unique bank reference<Input required maxLength={200} value={form.reference} onChange={e=>set('reference',e.target.value)}/></label>
      <label className="field">Actual deposit date<Input required type="date" value={form.receivedOn} onChange={e=>set('receivedOn',e.target.value)}/></label>
      <label className="field">Deposit amount<Input required inputMode="decimal" value={focused?form.amount:displayCommissionAmount(form.amount)} onFocus={()=>setFocused(true)} onBlur={()=>setFocused(false)} onChange={e=>set('amount',e.target.value)}/></label>
      <label className="field">Bank receipt evidence<Textarea required maxLength={2000} value={form.evidence} onChange={e=>set('evidence',e.target.value)} placeholder="Bank entry, ACH trace or evidence reference"/></label>
    </div><p>No statement file or policy match is required yet. The deposit stays in review until you match it to the statement.</p>
    <label className="commission-ack"><Input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> I checked the actual bank deposit date, amount, reference and evidence.</label>
    <div className="form-actions"><Button variant="primary" disabled={busy||!confirmed}>{busy?'Saving…':'Save deposit for matching'}</Button><Button type="button" variant="secondary" disabled={busy} onClick={()=>choose('')}>Cancel</Button></div></fieldset></form>}
    {selected!=='new' && <><p><strong>{pending.length} deposit{pending.length===1?'':'s'} awaiting remittance</strong></p>{pending.map(d=><div className="intake-queue-item" key={d.id}><div><strong>{d.payor} · {money(d.status==='AWAITING_REMITTANCE'?depositRemainingCents(d):d.totalCents)}</strong><span className="small muted">{d.receivedOn} · {d.reference} · Awaiting remittance</span></div><Button variant="secondary" onClick={()=>choose(d.id)}>Review deposit</Button></div>)}</>}
    {active && <DepositReview suggestedCarriers={active.carrierId?[]:carrierCandidates(active.payor,carriers,aliases).map(c=>c.id)} key={active.id+':'+active.version} deposit={active} workspace={workspace} busy={busy} run={run} refresh={refresh} openStatement={openStatement}/>}
    {!!deposits.some(d=>d.status!=='AWAITING_REMITTANCE'||d.allocations?.length) && <details><summary>Saved deposit history</summary>{deposits.filter(d=>d.status!=='AWAITING_REMITTANCE'||d.allocations?.length).map(d=><div key={d.id}><p>{d.payor} · {d.receivedOn} · {money(d.totalCents)} total · {d.reference} · {d.status==='LINKED'?'Fully linked':d.status==='VOID'?'Voided':d.status==='AWAITING_REMITTANCE'?money(depositRemainingCents(d))+' remaining':money(depositRemainingCents(d))+' remainder: no employee commission'} {d.resolutionReason && <span>— {d.resolutionReason}</span>} {d.intakeId && <Button variant="secondary" onClick={()=>requestLeave(()=>openStatement(d.intakeId!))}>Open linked statement</Button>}</p>{d.allocations?.map(a=><p key={a.settlementId}>{money(a.amountCents)} · {a.voided?'Voided portion':'Linked portion'} <Button variant="secondary" onClick={()=>requestLeave(()=>openStatement(a.intakeId))}>Open {workspace.intakes.find(i=>i.id===a.intakeId)?.filename||'linked statement'}</Button></p>)}</div>)}</details>}
  </section>;
}
function DepositReview({deposit:d,workspace,busy,run,refresh,openStatement: _openStatement,suggestedCarriers}:{suggestedCarriers:string[];deposit:CommissionDeposit;workspace:IntakeWorkspace;busy:boolean;run:(work:()=>Promise<void>)=>Promise<void>;refresh:()=>Promise<void>;openStatement:(id:string)=>void}) {
  const [resolution,setResolution]=useState(''),[reason,setReason]=useState(''),[resolveConfirmed,setResolveConfirmed]=useState(false);
  const {markClean}=useUnsavedChanges(!!reason||!!resolution,{busy,onDiscard:()=>{setResolution('');setReason('');setResolveConfirmed(false);}});
  if(d.status!=='AWAITING_REMITTANCE')return null;
  return <fieldset disabled={busy} className="deposit-review"><h4>Next: confirm the remittance match</h4><p><strong>{d.payor} · {money(d.status==='AWAITING_REMITTANCE'?depositRemainingCents(d):d.totalCents)}</strong> · {d.receivedOn} · {d.reference}</p><p>Saved evidence: {d.evidence}</p>
    <p>The saved receipt details carry forward unchanged. A suggested amount match alone does not prove these records belong together.</p>
    <CommissionDepositAllocation suggestedCarriers={suggestedCarriers} key={d.id+":"+d.version} deposit={d} workspace={workspace} busy={busy} run={run} refresh={refresh}/>
    <details><summary>Resolve remaining amount or correct an entry</summary><p>Any no-commission resolution applies to the unmatched remainder of {money(depositRemainingCents(d))}. Linked statement portions retain their own review decisions.</p><label className="field">Resolution<Select value={resolution} onChange={e=>{setResolution(e.target.value);setResolveConfirmed(false);}}><option value="">Choose a resolution</option><option value="NO_EMPLOYEE_COMMISSION">Confirmed: remainder has no employee commission</option><option value="VOID" disabled={d.allocations?.some(a=>!a.voided)}>Void an incorrect deposit entry</option></Select></label>
      <label className="field">Reason and supporting evidence<Textarea maxLength={2000} value={reason} onChange={e=>{setReason(e.target.value);setResolveConfirmed(false);}}/></label>
      <label className="commission-ack"><Input type="checkbox" checked={resolveConfirmed} onChange={e=>setResolveConfirmed(e.target.checked)}/> I confirm this resolution and its supporting evidence.</label>
      <Button variant="secondary" disabled={busy||!resolveConfirmed||!resolution||!reason.trim()} onClick={()=>void run(async()=>{await commissionAction('resolveUnmatchedDeposit',{id:d.id,version:d.version,status:resolution,reason,confirmed:resolveConfirmed});markClean();await refresh();})}>Save deposit resolution</Button>
    </details></fieldset>;
}
