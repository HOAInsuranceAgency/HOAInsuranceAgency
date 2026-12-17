import { useRef, useState } from 'react';
import type { StatementIntake } from '../../../shared/commissionIntake';
import { depositRemainingCents, type CommissionDeposit } from '../../../shared/commissionDeposits';
import { carrierCandidates } from '../../../shared/commissionAutomation';
import type { CommissionOverview } from '../../../shared/commissions';
import { importedMoney } from '../../../shared/commissionImport';
import { formatUsdCents as money } from '../../../shared/money';
import { commissionWorkflowAction } from '../lib/commissions';
import { useCommissionUnsavedChanges } from '../lib/commissionEditProtection';
import { Button } from './ui/Button';
import { Input } from './ui/Input';
import { Select } from './ui/Select';

export function savedDepositOptions(deposits:CommissionDeposit[], carrierId:string, balance:number,
  data:Pick<CommissionOverview,'carriers'|'carrierAliases'>) {
  return deposits.flatMap(d=>{
    const remaining=depositRemainingCents(d);
    if(d.status!=='AWAITING_REMITTANCE' || remaining<=0 || balance<=0 || (d.carrierId && d.carrierId!==carrierId)) return [];
    const candidates=carrierCandidates(d.payor,data.carriers,data.carrierAliases);
    const payor=candidates.length===1 && candidates[0].id===carrierId;
    const exact=remaining===balance;
    if(!d.carrierId && !payor && (!exact || candidates.length)) return [];
    const reason=[d.carrierId?'Same carrier':payor?'Payor name matches':'Verify carrier',exact?'exact balance':'partial allocation'].join(' · ');
    return [{d,reason,remaining,rank:(exact?4:0)+(d.carrierId?2:payor?1:0)}];
  }).sort((a,b)=>b.rank-a.rank || a.d.receivedOn.localeCompare(b.d.receivedOn));
}
type Option=ReturnType<typeof savedDepositOptions>[number];
type Props={
  options:Option[]; intake:StatementIntake; balance:number; cutoff?:string; disabled:boolean;
  run:(work:()=>Promise<void>)=>Promise<boolean>; refresh:()=>Promise<void>;
};
export function CommissionDepositMatch(props:Props) {
  const {options,intake,balance,disabled}=props;
  const [choice,setChoice]=useState('');
  const option=choice?options.find(o=>o.d.id===choice):options.length===1?options[0]:undefined;
  return <fieldset className="commission-suggestion" disabled={disabled}>
    <legend>Match a saved deposit</legend>
    {options.length>1&&<label className="field">Available deposits
      <Select value={choice} onChange={e=>setChoice(e.target.value)}>
        <option value="">Choose a deposit to review…</option>
        {options.map(({d,remaining,reason})=><option key={d.id} value={d.id}>{d.payor} · {d.reference} · {d.receivedOn} · {money(remaining)} · {reason}</option>)}
      </Select></label>}
    {option && <Portion key={[intake.version,option.d.id,option.d.version,balance,option.remaining].join(':')} {...props} option={option}/>}
  </fieldset>;
}

function Portion({intake,balance,cutoff,option,run,refresh}:Props & {option:Option}) {
  const {d,remaining,reason}=option;
  const max=Math.min(balance,remaining);
  const [amount,setAmount]=useState((max/100).toFixed(2)),[verified,setVerified]=useState(false);
  const request=useRef<{amount:number;id:string}>();
  const [busy,setBusy]=useState(false);
  const {markClean}=useCommissionUnsavedChanges(verified || amount!==(max/100).toFixed(2),{busy});
  let cents=0;
  try {cents=importedMoney(amount);} catch { /* show the amount limit below */ }
  const valid=cents>0 && cents<=max;
  const submit=()=>run(async()=>{
    if(!verified||!valid) return;
    if(!request.current || request.current.amount!==cents) request.current={amount:cents,id:crypto.randomUUID()};
    setBusy(true);
    try {
      await commissionWorkflowAction('matchCommissionDeposit',{id:d.id,version:d.version,requestId:request.current.id,
        allocations:[{intakeId:intake.id,version:intake.version,amountCents:cents}],confirmed:true});
      markClean();await refresh();
    } finally {setBusy(false);}
  });
  return <>
    <strong>{d.payor} · {money(remaining)} available</strong>
    <p>{reason} · Received {d.receivedOn} · {d.reference}</p>
    <p>Saved evidence · {d.evidence}</p>
    {cutoff&&d.receivedOn>cutoff&&<p>After the {cutoff} cutoff. This payment belongs in a later payroll.</p>}
    <label className="field">Apply to this statement ($)
      <Input inputMode="decimal" value={amount} onChange={e=>{setAmount(e.target.value);setVerified(false);}}/>
    </label>
    {valid?<p>After matching · {money(remaining-cents)} left on deposit · {money(balance-cents)} left on statement</p>
      :<p role="alert">Enter a positive amount up to {money(max)}.</p>}
    <label><input type="checkbox" checked={verified} onChange={e=>setVerified(e.target.checked)}/> I verified the receipt and this portion against the {intake.carrierName} remittance.</label>
    <div><Button type="button" variant="primary" disabled={busy||!valid||!verified} onClick={()=>void submit()}>Link saved deposit</Button></div>
  </>;
}
