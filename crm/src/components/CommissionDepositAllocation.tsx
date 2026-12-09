import {useRef,useState} from 'react';
import {depositSuggestions,depositRemainingCents,type CommissionDeposit} from '../../../shared/commissionDeposits';
import type {IntakeWorkspace} from '../../../shared/commissionIntake';
import {sum} from '../../../shared/commissions';
import {importedMoney} from '../../../shared/commissionImport';
import {displayCommissionAmount} from '../lib/commissionSourceGuidance';
import {formatUsdCents as money} from '../../../shared/money';
import {commissionWorkflowAction as action} from '../lib/commissions';
import {useCommissionUnsavedChanges} from '../lib/commissionEditProtection';
import {Input} from './ui/Input';
import {Button} from './ui/Button';
export default function CommissionDepositAllocation({deposit,workspace,busy,run,refresh}:{deposit:CommissionDeposit;workspace:IntakeWorkspace;busy:boolean;run:(work:()=>Promise<void>)=>Promise<void>;refresh:()=>Promise<void>}) {
  const choices=depositSuggestions(deposit,workspace.intakes,workspace.settlements,workspace.receiptTotals);
  const exact=choices.filter(c=>c.exact),remaining=depositRemainingCents(deposit);
  const [amounts,setAmounts]=useState<Record<string,string>>(()=>exact.length===1?{[exact[0].intake.id]:(remaining/100).toFixed(2)}:{});
  const request=useRef(crypto.randomUUID());
  const [focused,setFocused]=useState('');
  const {markClean}=useCommissionUnsavedChanges(Object.values(amounts).some(Boolean),{busy});
  let error='',total=0,allocations:{intakeId:string;version:number;amountCents:number}[]=[];
  try {
    allocations=choices.filter(c=>amounts[c.intake.id]).map(c=>({intakeId:c.intake.id,version:c.intake.version,amountCents:importedMoney(amounts[c.intake.id])})).filter(a=>a.amountCents!==0);
    total=sum(allocations.map(a=>a.amountCents));
    if(allocations.some(a=>a.amountCents<0||a.amountCents>choices.find(c=>c.intake.id===a.intakeId)!.balance!))error='Keep each portion within the statement’s unpaid balance.';
    if(total>remaining)error='The proposed portions exceed this receipt.';
    if(allocations.length>8)error='Allocate up to eight statements at a time; the remainder stays available.';
  }catch{error='Enter valid dollar amounts.';}
  return <section><h4>Confirm one receipt’s statement breakdown</h4><p>{deposit.reference} · received {deposit.receivedOn} · original {money(deposit.totalCents)} · remaining {money(remaining)}</p><p>Evidence: {deposit.evidence}. Confirm against the remittance; an amount match alone is only a suggestion.</p>
    {!choices.length&&<p>Add the missing statements, then return here. The bank receipt stays saved.</p>}
    {choices.map(c=><div className="form-grid" key={c.intake.id}><label className="field">{c.intake.carrierName} · {c.intake.reference} · {money(c.balance!)} unpaid<Input inputMode="decimal" disabled={busy} value={focused===c.intake.id?amounts[c.intake.id]??'':displayCommissionAmount(amounts[c.intake.id]??'')} onFocus={()=>setFocused(c.intake.id)} onBlur={()=>setFocused('')} placeholder="$0.00" onChange={e=>{request.current=crypto.randomUUID();setAmounts(old=>({...old,[c.intake.id]:e.target.value}));}}/></label><Button disabled={busy} onClick={()=>{request.current=crypto.randomUUID();setAmounts(old=>({...old,[c.intake.id]:(Math.min(c.balance!,Math.max(0,remaining-total+(allocations.find(a=>a.intakeId===c.intake.id)?.amountCents??0)))/100).toFixed(2)}));}}>Use remaining balance</Button></div>)}
    <p>Proposed {money(total)} · stays unmatched {money(remaining-total)}. This records one receipt, never another bank payment.</p>{error&&<p role="alert">{error}</p>}
    <Button variant="primary" disabled={busy||!!error||!allocations.length} onClick={()=>void run(async()=>{await action('matchCommissionDeposit',{id:deposit.id,version:deposit.version,requestId:request.current,allocations,confirmed:true});markClean();await refresh();})}>Confirm remittance breakdown & use saved receipt</Button>
  </section>;
}
