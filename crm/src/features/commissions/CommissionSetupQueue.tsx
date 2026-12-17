import {displayPolicyNumber} from '../../lib/commissionPolicySearch';
import {useState} from 'react';
import {checkPendingSetup} from '../../../../shared/commissionSetup';
import type {CommissionOverview,PendingPolicySetup} from '../../../../shared/commissions';
import {formatUsdCents} from '../../../../shared/money';
import {commissionWorkflowAction} from '../../lib/commissions';
import {useLiveUpdateBlock} from '../../lib/useLiveUpdates';
import {Button} from '../../components/ui/Button';
import {Input} from '../../components/ui/Input';
import Modal from '../../components/Modal';

export default function CommissionSetupQueue({items,data,refresh,stale}:{
  data?:CommissionOverview;
  items: PendingPolicySetup[]; refresh:()=>Promise<void>; stale:boolean;
}){
  const [policy,setPolicy]=useState<PendingPolicySetup>();
  const [rate,setRate]=useState('');
  const [busy,setBusy]=useState(false);
  const [showAll,setShowAll]=useState(false);
  const [error,setError]=useState('');
  useLiveUpdateBlock(!!policy);
  const [checked,setChecked]=useState<ReturnType<typeof checkPendingSetup>>();
  const [crm,setCrm]=useState<{updatedAt:string;agencyRate?:number|null}>();
  const [checking,setChecking]=useState(false);
  const current=policy && items.find(p=>p.id===policy.id);
  const changed=!!checked && (!current || JSON.stringify(checked.versions)!==JSON.stringify(checkPendingSetup(current,data)?.versions));
  const blocked=changed||checking||!!checked?.blockers.length||!!checked&&!crm;
  const review=async(item:PendingPolicySetup)=>{
    const check=checkPendingSetup(item,data);
    setRate(item.agencyRateUnits==null?'':String(item.agencyRateUnits/10000));
    setChecked(check);setError('');setCrm(undefined);setPolicy(item);
    if(!check || check.blockers.length)return;
    setChecking(true);
    try {
      const source=await commissionWorkflowAction<{updatedAt:string;agencyRate?:number|null;carrierId:string;accountId:string;
        effectiveDate:string;expirationDate:string;premium:number;commissionSnapshotId?:string}>('policyIntakeContext',{policyId:item.id});
      if(!source.updatedAt || source.commissionSnapshotId || source.accountId!==item.accountId || source.carrierId!==item.carrierId ||
         source.effectiveDate!==item.effectiveDate || source.expirationDate!==item.expirationDate ||
         Math.round(source.premium*100)!==item.premiumCents || (item.agencyRateUnits!=null && source.agencyRate!=null &&
         Math.round(source.agencyRate*10000)!==item.agencyRateUnits))
        throw new Error('The policy differs from its original binding. Check the CRM record before saving.');
      if(item.agencyRateUnits==null && source.agencyRate!=null) setRate(String(source.agencyRate));
      setCrm(source);
    }catch(e){setError(e instanceof Error?e.message:'Could not recheck this policy. Reopen setup to try again.');}
    finally{setChecking(false);}
  };
  const valid=/^\d{1,3}(?:\.\d{1,4})?$/.test(rate)&&Number(rate)<=100;
  async function save(){
    if (!policy||busy||!valid||stale||blocked)return;
    setBusy(true);setError('');
    try{
      // Use the same owner-only operation and terms validation as existing policy setup.
      await commissionWorkflowAction('adoptPolicy',{
        ...(checked && crm ? {setupVersions:checked.versions,policyUpdatedAt:crm.updatedAt}:{}),
        policyId:policy.id, producerId:policy.producerId, transaction:policy.transaction,
        boundOn:policy.boundOn, effectiveDate:policy.effectiveDate, expirationDate:policy.expirationDate,
        premium:(policy.premiumCents/100).toFixed(2), agencyRate:rate,
        evidence:'Reviewed original binding and producer assignment · '+policy.policyNumber+' · '+policy.id,
      });
      setPolicy(undefined);
      await refresh();
    }catch(e){setError(e instanceof Error?e.message:'Could not save commission setup.');}
    finally{setBusy(false);}
  }
  return <details className="card commission-setup-queue" open>
    <summary>Commission setup due · {items.length}</summary>
    {(showAll?items:items.slice(0,3)).map(item=><div key={item.id} className="commission-setup-row">
      <div><strong>{displayPolicyNumber(item.policyNumber,item.id)}</strong> · {item.accountName}</div>
      <span>{item.producerName||'Producer on file'} · {formatUsdCents(item.premiumCents)}</span>
      {data&&<span className="commission-row-note">{checkPendingSetup(item,data)?.label}</span>}
      <Button variant="secondary" disabled={checking||busy||stale} onClick={()=>void review(item)}>Review setup</Button>
    </div>)}
    {items.length>3&&<Button type="button" variant="link" onClick={()=>setShowAll(!showAll)}>
      {showAll?'Show fewer policies':'Show all '+items.length+' policies needing setup'}
    </Button>}
    {policy&&<Modal title={'Commission setup · '+displayPolicyNumber(policy.policyNumber,policy.id)} className="modal-form commission-setup-dialog" onClose={()=>{if(!busy&&!checking)setPolicy(undefined);}}>
      <h3>{policy.accountName}</h3>
      <p>{policy.producerName||policy.producerId} · {policy.transaction==='NEW'?'New business':'Renewal'} · Bound {policy.boundOn}</p>
      <p>{policy.effectiveDate} to {policy.expirationDate} · {formatUsdCents(policy.premiumCents)} premium</p>
      {checked?.facts.map(fact=><p className="small" key={fact}>{fact}</p>)}
      {(checked?.blockers??policy.issues).map((issue,i)=><p className="small muted" key={i}>{issue}</p>)}
      {checking&&<p role="status">Checking the linked CRM policy…</p>}
      {changed&&<p role="alert">Setup changed during review. Reopen it to check the latest terms.</p>}
      {policy.agencyRateUnits==null && crm?.agencyRate!=null && <p className="small">Agency rate from the linked CRM policy</p>}
      <label className="field">Agency commission (%)
        <Input value={rate} inputMode="decimal" disabled={busy||blocked||policy.agencyRateUnits!=null||crm?.agencyRate!=null}
          onChange={e=>setRate(e.target.value)} aria-invalid={!!rate&&!valid}/>
      </label>
      {rate&&!valid&&<p role="alert">Enter 0 to 100 with up to four decimal places.</p>}
      <p className="small muted">Check the producer, policy and rate against the carrier terms. Saving links this setup to the policy. Payroll approval remains separate.</p>
      {(stale||error)&&<p className="error-text" role="alert">{stale?'Reload the commission records before saving.':error}</p>}
      <div className="form-actions">
        <Button disabled={!valid||busy||stale||blocked} variant="primary" onClick={()=>void save()}>{busy?'Saving…':'Save reviewed terms'}</Button>
        <Button disabled={busy||checking} variant="secondary" onClick={()=>setPolicy(undefined)}>Cancel</Button>
      </div>
    </Modal>}
  </details>;
}
