import {useState} from 'react';
import type {PendingPolicySetup} from '../../../../shared/commissions';
import {formatUsdCents} from '../../../../shared/money';
import {commissionWorkflowAction} from '../../lib/commissions';
import {useLiveUpdateBlock} from '../../lib/useLiveUpdates';
import {Button} from '../../components/ui/Button';
import {Input} from '../../components/ui/Input';
import Modal from '../../components/Modal';

export default function CommissionSetupQueue({items,refresh,stale}:{
  items: PendingPolicySetup[]; refresh:()=>Promise<void>; stale:boolean;
}){
  const [policy,setPolicy]=useState<PendingPolicySetup>();
  const [rate,setRate]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  useLiveUpdateBlock(!!policy);
  const valid=/^\d{1,3}(?:\.\d{1,4})?$/.test(rate)&&Number(rate)<=100;
  async function save(){
    if (!policy||busy||!valid||stale)return;
    setBusy(true);setError('');
    try{
      // Use the same owner-only operation and terms validation as existing policy setup.
      await commissionWorkflowAction('adoptPolicy',{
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
    {items.map(item=><div key={item.id} className="commission-setup-row">
      <div><strong>{item.policyNumber}</strong> · {item.accountName}</div>
      <span>{item.producerName||'Producer on file'} · {formatUsdCents(item.premiumCents)}</span>
      <Button variant="secondary" disabled={busy||stale} onClick={()=>{
        setRate(item.agencyRateUnits==null?'':String(item.agencyRateUnits/10000));
        setError('');setPolicy(item);
      }}>Review setup</Button>
    </div>)}
    {policy&&<Modal title={'Commission setup · '+policy.policyNumber} className="modal-form commission-setup-dialog" onClose={()=>{if(!busy)setPolicy(undefined);}}>
      <h3>{policy.accountName}</h3>
      <p>{policy.producerName||policy.producerId} · {policy.transaction==='NEW'?'New business':'Renewal'} · Bound {policy.boundOn}</p>
      <p>{policy.effectiveDate} to {policy.expirationDate} · {formatUsdCents(policy.premiumCents)} premium</p>
      {policy.issues.map((issue,i)=><p className="small muted" key={i}>{issue}</p>)}
      <label className="field">Agency commission (%)
        <Input value={rate} inputMode="decimal" disabled={busy||policy.agencyRateUnits!=null}
          onChange={e=>setRate(e.target.value)} aria-invalid={!!rate&&!valid}/>
      </label>
      {rate&&!valid&&<p role="alert">Enter 0 to 100 with up to four decimal places.</p>}
      <p className="small muted">Check the producer, policy and rate against the carrier terms. Saving links this setup to the policy. Payroll approval remains separate.</p>
      {(stale||error)&&<p className="error-text" role="alert">{stale?'Reload the commission records before saving.':error}</p>}
      <div className="form-actions">
        <Button disabled={!valid||busy||stale} variant="primary" onClick={()=>void save()}>{busy?'Saving…':'Save reviewed terms'}</Button>
        <Button disabled={busy} variant="secondary" onClick={()=>setPolicy(undefined)}>Cancel</Button>
      </div>
    </Modal>}
  </details>;
}
