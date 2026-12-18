import { useRef, useState } from 'react';
import { checkedAliases, carrierCandidates } from '../../../../shared/commissionAutomation';
import type { CommissionOverview } from '../../../../shared/commissions';
import { useCommissionUnsavedChanges } from '../../lib/commissionEditProtection';
import { commissionWorkflowAction } from '../../lib/commissions';
import { Button } from '../../components/ui/Button';
import { Textarea } from '../../components/ui/Textarea';

export function CarrierNames({id,data,refresh}:{id:string;data:CommissionOverview;refresh:()=>Promise<void>}) {
  const record=data.carrierAliases?.find(a=>a.id===id);
  const initial=record?.names.join('\n')??'';
  const [draft,setDraft]=useState<{text:string;version:number}>();
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const lock=useRef(false);
  const reset=()=>{setDraft(undefined);setError('');};
  const dirty=!!draft && draft.text!==initial;
  const {markClean}=useCommissionUnsavedChanges(dirty,{busy,onDiscard:reset});
  const save=async()=>{
    if(lock.current || !draft) return;
    lock.current=true;setBusy(true);setError('');
    try {
      const names=checkedAliases(draft.text.split('\n').map(s=>s.trim()).filter(Boolean));
      const other=data.carriers.filter(c=>c.id!==id);
      if(names.some(name=>carrierCandidates(name,other,data.carrierAliases).length))
        throw new Error('Another carrier already uses one of these names. Choose a more specific name.');
      await commissionWorkflowAction('saveCarrierAliases',{carrierId:id,version:draft.version,names});
      markClean();reset();await refresh();
    } catch(e) {setError(e instanceof Error?e.message:'Could not save alternate names.');}
    finally {lock.current=false;setBusy(false);}
  };
  return <>
    {initial&&<span className="commission-row-note">{record!.names.join(' · ')}</span>}
    {draft?<fieldset disabled={busy}>
      <label className="field">Alternate names and bank descriptions
        <Textarea value={draft.text} onChange={e=>setDraft({...draft,text:e.target.value})}/>
      </label>
      <p className="small muted">One distinctive name per line. Used for statement and deposit suggestions only.</p>
      <Button type="button" disabled={!dirty} onClick={()=>void save()}>Save names</Button>
      <Button type="button" variant="link" onClick={reset}>Cancel</Button>
      {error&&<p role="alert">{error}</p>}
    </fieldset>:<Button type="button" variant="link" onClick={()=>setDraft({text:initial,version:record?.version??0})}>Alternate names</Button>}
  </>;
}
