import {useState} from 'react';
import type {CommissionPolicy} from '../../../shared/commissions';
import {commissionWorkflowAction} from '../lib/commissions';
import {Button} from './ui/Button';
import {Input} from './ui/Input';

export function CommissionTermWriter({policy, refresh, disabled=false}:{
  policy:CommissionPolicy; refresh:()=>Promise<void>; disabled?:boolean;
}) {
  const [reason,setReason]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const owner=!!policy.ownerWritten;
  const blocked=policy.allocations?.length || policy.reviewHolds?.some(h=>h.status==='OPEN') || (owner && !policy.planVersion);
  async function changeDesignation() {
    if(busy || disabled || blocked || !reason.trim()) return;
    setError('');setBusy(true);
    try {
      await commissionWorkflowAction('setTermOwnerWritten',{policyId:policy.id,version:policy.version,
        ownerWritten:!owner,confirmed:true,reason:reason.trim()});
      setReason('');
      await refresh();
    } catch(e) {setError(e instanceof Error?e.message:'Could not update the term. Reopen it to check the saved designation.');}
    finally { setBusy(false); }
  }
  return <details className="commission-term-writer">
    <summary>{owner?'Owner-written · agency only':'Original writer & owner-written settings'}</summary>
    <p>Original writer · {policy.originalWriter?.name || policy.producerName} · {policy.policyNumber} · {policy.effectiveDate}</p>
    {owner && <p>{policy.ownerWritten?.reason}</p>}
    <p className="small">Applies to carrier receipts for this term only. Posted entries and renewal terms stay unchanged.</p>
    {blocked ? <p className="small">{owner && !policy.planVersion?'An employee agreement is required to change this term.':'Check shared production and open review items first.'}</p> :
      <><label className="field">Reason for changing this term<Input disabled={disabled||busy} maxLength={1000}
        onKeyDown={event=>{if(event.key==='Enter') event.preventDefault();}}
        value={reason} onChange={e=>setReason(e.target.value)}/></label>
      {disabled && <p className="small">Save the row edits first.</p>}
      <Button type="button" variant="secondary" disabled={disabled||busy||!reason.trim()} onClick={()=>void changeDesignation()}>
        {owner?'Restore saved employee terms':'Confirm owner-written for this term'}</Button></>}
    {error && <p role="alert">{error}</p>}
  </details>;
}
