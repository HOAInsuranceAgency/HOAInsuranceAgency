import { useRef,useState } from 'react';
import type { NumberTarget } from '../../../shared/commissionLinking';
import { commissionWorkflowAction } from '../lib/commissions';
import { carrierPolicyNumber } from '../lib/commissionPolicySearch';
import { useCommissionUnsavedChanges } from '../lib/commissionEditProtection';
import { Button } from './ui/Button';
import { Input } from './ui/Input';

type Context={accountId:string;carrierId:string;effectiveDate:string;updatedAt:string;policyNumber?:string;commissionSnapshotId?:string};
type Review={context:Context};
export function CommissionNumberProposal({policy,number,reference,refresh,onError}:{
  policy:NumberTarget;number:string;reference:string;refresh:()=>Promise<void>;onError:(e:unknown)=>void;
}) {
  const [review,setReview]=useState<Review>(),[busy,setBusy]=useState(false);
  const [error,setError]=useState(''),[message,setMessage]=useState(''),[verified,setVerified]=useState(false);
  const [evidence,setEvidence]=useState('');
  const flight=useRef(false);
  const reset=()=>{setReview(undefined);setEvidence('');setVerified(false);setError('');};
  const {markClean}=useCommissionUnsavedChanges(verified||!!evidence,{busy,onDiscard:reset});
  const {id:policyId,accountId}=policy;
  const run=async(work:()=>Promise<void>)=>{
    if(flight.current)return;
    flight.current=true;setBusy(true);setError('');setMessage('');
    try {await work();}
    catch(e){setError(e instanceof Error?e.message:'Could not verify this policy.');onError(e);}
    finally {flight.current=false;setBusy(false);}
  };
  const start=()=>run(async()=>{
    const context=await commissionWorkflowAction<Context>('policyIntakeContext',{policyId});
    if(!context.updatedAt || context.accountId!==accountId || context.carrierId!==policy.carrierId ||
       context.effectiveDate!==policy.effectiveDate || carrierPolicyNumber(context.policyNumber,policyId)){
      await refresh();
      throw new Error('The CRM policy has changed or already has a number. Review the current term.');
    }
    if(context.commissionSnapshotId!==policyId) throw new Error('Finish tracking this policy before updating its number.');
    setReview({context});
  });
  const submit=()=>run(async()=>{
    if(!review||!verified||!evidence.trim())return;
    const {context}=review;
    const proof='Statement '+reference+' · '+evidence.trim();
    await commissionWorkflowAction('updatePolicyNumber',{id:policyId,accountId,policyNumber:number,
      version:policy.version,policyUpdatedAt:context.updatedAt,missingOnly:true,evidence:proof});
    markClean();reset();
    setMessage('Policy number synchronized. Review the refreshed match.');
    await refresh();
  });
  return <div className="commission-suggestion">
    <strong>Missing CRM number · {number}</strong>
    {!review?<Button type="button" disabled={busy} variant="secondary" onClick={()=>void start()}>Review missing policy number</Button>:
      <fieldset disabled={busy}>
        <p>{policy.accountName} · {policy.effectiveDate} · {reference}</p>
        <label className="field">Issued policy or carrier confirmation reference
          <Input value={evidence} maxLength={1400} onChange={e=>{setEvidence(e.target.value);setVerified(false);}}/>
        </label>
        <label><Input type="checkbox" checked={verified} onChange={e=>setVerified(e.target.checked)}/> I verified this number and term with the carrier.</label>
        <div><Button type="button" variant="primary" disabled={!verified||!evidence.trim()} onClick={()=>void submit()}>
          Update linked policy number
        </Button><Button type="button" variant="link" onClick={reset}>Cancel</Button></div>
      </fieldset>}
    {message&&<p role="status">{message}</p>}
    {error&&<p role="alert">{error}</p>}
  </div>;
}
