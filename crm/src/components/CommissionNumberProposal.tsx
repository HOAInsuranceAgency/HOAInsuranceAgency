import { useRef,useState } from 'react';
import type { HandoffView } from '../../../shared/policyHandoff';
import type { NumberTarget } from '../../../shared/commissionLinking';
import { commissionWorkflowAction, reviewPolicyNumber } from '../lib/commissions';
import { communicationRequest } from '../lib/communications';
import { carrierPolicyNumber } from '../lib/commissionPolicySearch';
import { useCommissionUnsavedChanges } from '../lib/commissionEditProtection';
import { Button } from './ui/Button';
import { Input } from './ui/Input';

type Context={accountId:string;carrierId:string;effectiveDate:string;updatedAt:string;policyNumber?:string;commissionSnapshotId?:string};
type Review={context:Context;handoff?:HandoffView;approve?:boolean};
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
    const result=await communicationRequest('policyHandoffs',{accountId});
    const handoff=result.handoffs.find(h=>h.policyId===policyId);
    if(!handoff && context.commissionSnapshotId!==policyId) throw new Error('Finish tracking this policy before updating its number.');
    const change=handoff?.policyNumberChange;
    if(change?.status==='PENDING'){
      if(change.proposedNumber!==number || change.policyVersion!==context.updatedAt)
        throw new Error('A different or older proposal is pending. Review the policy handoff first.');
      if(!result.canApprovePolicyNumber){setMessage('This number is awaiting an authorized review.');return;}
      setReview({context,handoff,approve:true});
    }else{
      const reviewer=handoff?.tasks.find(t=>t.id==='policyReview');
      if(handoff && !result.administrator && result.actorId!==handoff.ownerId &&
          result.actorId!==reviewer?.ownerId && !reviewer?.backupIds.includes(result.actorId??''))
        throw new Error('The servicing owner, reviewer or administrator can propose this number in the policy handoff.');
      setReview({context,handoff});
    }
  });
  const submit=()=>run(async()=>{
    if(!review||!verified||!evidence.trim())return;
    const {handoff,context,approve}=review;
    const proof='Statement '+reference+' · '+evidence.trim();
    if(handoff && approve && handoff.policyNumberChange){
      await reviewPolicyNumber({accountId,policyId,version:handoff.version,requestId:handoff.policyNumberChange.id,decision:'APPROVE',evidence:proof});
    }else if(handoff){
      await communicationRequest('updatePolicyHandoff',{accountId,policyId,version:handoff.version,
        action:'PROPOSE_POLICY_NUMBER',missingNumberVersion:context.updatedAt,policyNumber:number,evidence:proof},true);
    }else{
      await commissionWorkflowAction('updatePolicyNumber',{id:policyId,accountId,policyNumber:number,
        version:policy.version,policyUpdatedAt:context.updatedAt,missingOnly:true,evidence:proof});
    }
    markClean();reset();
    setMessage(handoff&&!approve?'Submitted for policy review. The number is unchanged until approved.':'Policy number synchronized. Review the refreshed match.');
    await refresh();
  });
  return <div className="commission-suggestion">
    <strong>Missing CRM number · {number}</strong>
    {!review?<Button type="button" disabled={busy} variant="secondary" onClick={()=>void start()}>Review missing policy number</Button>:
      <fieldset disabled={busy}>
        <p>{policy.accountName} · {policy.effectiveDate} · {reference}</p>
        {review.approve&&<p>Pending proposal · {review.handoff?.policyNumberChange?.evidence}</p>}
        <label className="field">Issued policy or carrier confirmation reference
          <Input value={evidence} maxLength={1400} onChange={e=>{setEvidence(e.target.value);setVerified(false);}}/>
        </label>
        <label><input type="checkbox" checked={verified} onChange={e=>setVerified(e.target.checked)}/> I verified this number and term with the carrier.</label>
        <div><Button type="button" variant="primary" disabled={!verified||!evidence.trim()} onClick={()=>void submit()}>
          {review.approve?'Approve & synchronize number':review.handoff?'Submit number for review':'Update linked policy number'}
        </Button><Button type="button" variant="link" onClick={reset}>Cancel</Button></div>
      </fieldset>}
    {message&&<p role="status">{message}</p>}
    {error&&<p role="alert">{error}</p>}
  </div>;
}
