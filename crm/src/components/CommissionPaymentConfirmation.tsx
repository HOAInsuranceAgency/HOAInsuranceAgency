import {useRef,useState} from 'react';
import type {CommissionPaymentEvidence} from '../../../shared/commissionPaymentEvidence';
import type {PayrollCycle} from '../../../shared/commissionPayroll';
import {formatUsdCents as money} from '../../../shared/money';
import {commissionWorkflowAction as action} from '../lib/commissions';
import {attachCommissionStatement} from '../lib/commissionStatementAttachment';
import {useCommissionUnsavedChanges} from '../lib/commissionEditProtection';
import {Button} from './ui/Button';
import {Input} from './ui/Input';
import {Select} from './ui/Select';

export default function CommissionPaymentConfirmation({cycle,reportHash,evidence,busy,save,denied}:{cycle:PayrollCycle;reportHash?:string;evidence:CommissionPaymentEvidence[];busy:boolean;save:(input:object)=>Promise<void>;denied:(e:unknown)=>void}) {
  const [records,setRecords]=useState(evidence.filter(e=>e.cycleId===cycle.id&&e.revision===cycle.revision&&e.reportHash===reportHash));
  const [selected,setSelected]=useState(records.length===1?records[0].id:'');
  const [uploading,setUploading]=useState(false),[error,setError]=useState('');
  const lock=useRef(false),chosen=records.find(e=>e.id===selected);
  useCommissionUnsavedChanges(false,{busy:uploading||busy});
  async function upload(file:File) {
    if(lock.current||!reportHash)return;
    lock.current=true;setUploading(true);setError('');
    try {
      if(!/\.csv$/i.test(file.name)||file.size>1_000_000)throw new Error('Use a CSV payment confirmation up to 1 MB.');
      const {key}=await attachCommissionStatement(file);
      const result=await action<{evidence:CommissionPaymentEvidence}>('saveCommissionPaymentEvidence',{id:cycle.id,version:cycle.version,reportHash,source:key,filename:file.name});
      setRecords(old=>[...old.filter(e=>e.id!==result.evidence.id),result.evidence]);setSelected(result.evidence.id);
    } catch(e){setError(e instanceof Error?e.message:'Could not read this confirmation.');denied(e);}
    finally{lock.current=false;setUploading(false);}
  }
  return <section aria-label="Saved actual payment evidence"><fieldset disabled={busy||uploading||!reportHash}>
    <p>Choose a saved confirmation or attach the payroll provider’s actual payment confirmation. Dates, amounts and references carry forward for your review.</p>
    <label className="field">Saved payment confirmation<Select value={selected} onChange={e=>setSelected(e.target.value)}><option value="">Choose confirmation…</option>{records.map(e=><option key={e.id} value={e.id}>{e.filename} · {e.items.length} employees · revision {e.revision}</option>)}</Select></label>
    <label className="field">Add actual payment confirmation (CSV)<Input type="file" accept=".csv" onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)void upload(file);}}/></label>
    <p className="small muted">Columns: Employee, Payment date (YYYY-MM-DD), Amount, Reference. Employee must exactly match the approved report. Up to 20 employees per confirmation. Uploading preserves evidence; it does not record payment.</p>
    {uploading&&<p role="status">Reading the actual confirmation…</p>}{error&&<p role="alert">{error}</p>}
    {chosen&&<><ul>{chosen.items.map(item=><li key={item.batchId}><strong>{item.producerName}: {money(item.amountCents)}</strong> · paid {item.occurredOn} · {item.reference}</li>)}</ul><p>Already recorded identical payments are recognized and will not be counted twice. Changed or excessive amounts require review.</p><Button variant="primary" type="button" onClick={()=>void save({reportHash,evidenceId:chosen.id,evidenceVersion:chosen.version})}>Confirm these actual employee payments</Button></>}
  </fieldset></section>;
}
