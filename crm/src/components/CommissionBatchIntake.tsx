import {useRef,useState} from 'react';
import type {CommissionOverview} from '../../../shared/commissions';
import {payrollDay} from '../../../shared/commissionPayroll';
import {isAuthorizationError} from '../../../shared/authorizationError';
import {attachCommissionStatement} from '../lib/commissionStatementAttachment';
import {commissionWorkflowAction as action} from '../lib/commissions';
import {useCommissionUnsavedChanges} from '../lib/commissionEditProtection';
import type {StatementIntake,IntakeRow,CarrierImportTemplate} from '../../../shared/commissionIntake';
import {parseStatementCsv} from '../../../shared/commissionImport';
import {prepareSavedStatementFormat} from '../lib/commissionSourceGuidance';
import {readCommissionWorkbook} from '../lib/commissionWorkbook';
import {Button} from './ui/Button';
import {Input} from './ui/Input';
import {Select} from './ui/Select';

type FileRow={id:string;file:File;carrierId:string;reference:string;date:string;source?:string;intakeId?:string;duplicate?:boolean;error?:string;prepared?:boolean};
export function suggestStatementCarrier(name:string,carriers:CommissionOverview['carriers']) {
  const normalized=name.toLowerCase().replace(/[^a-z0-9]+/g,' ');
  const matches=carriers.filter(c=>c.name.length>=4&&normalized.includes(c.name.toLowerCase().replace(/[^a-z0-9]+/g,' ')));
  return matches.length===1?matches[0].id:'';
}
export default function CommissionBatchIntake({carriers,policies=[],templates=[],saved,cancel,onError}:{carriers:CommissionOverview['carriers'];policies?:CommissionOverview['policies'];templates?:CarrierImportTemplate[];saved:(id:string)=>Promise<void>;cancel:()=>void;onError:(e:unknown)=>void}) {
  const [rows,setRows]=useState<FileRow[]>([]),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
  const active=useRef(false);
  useCommissionUnsavedChanges(rows.some(r=>!r.intakeId),{busy});
  const patch=(id:string,value:Partial<FileRow>)=>setRows(old=>old.map(r=>r.id===id?{...r,...value}:r));
  const prepare=async()=>{
    if(active.current)return;active.current=true;setBusy(true);setMessage('');
    let failures=0;
    try {
      for(const row of rows.filter(r=>!r.prepared)) {
        if(!row.carrierId||!row.reference.trim()||!row.date){patch(row.id,{error:'Choose the carrier, reference and received date.'});failures++;continue;}
        try {
          if(row.file.size>10_000_000)throw new Error('Use a source file up to 10 MB.');
          const source=row.source??(await attachCommissionStatement(row.file)).key;patch(row.id,{source,error:undefined});
          const result=row.intakeId?{intakeId:row.intakeId,duplicate:row.duplicate}:await action<{intakeId?:string;duplicate?:boolean}>('saveStatementIntake',{id:row.id,version:0,carrierId:row.carrierId,reference:row.reference,documentReceivedOn:row.date,source,filename:row.file.name});
          const intakeId=result.intakeId??row.id;patch(row.id,{intakeId,duplicate:result.duplicate});
          // Start background preparation, never approve extracted values or post money here.
          if(!result.duplicate){
            const detail=await action<{intake:StatementIntake;rows:IntakeRow[]}>('getStatementIntake',{id:intakeId});
            if(/\.(csv|xlsx)$/i.test(row.file.name)){
              const template=templates.find(t=>t.carrierId===row.carrierId);
              if(template&&!detail.rows.length){
                const tables=/\.csv$/i.test(row.file.name)?[{rows:parseStatementCsv(await row.file.text())}]:readCommissionWorkbook(new Uint8Array(await row.file.arrayBuffer()));
                const proposed=prepareSavedStatementFormat(tables,template,intakeId,row.carrierId,policies);
                // A small saved-format file is prepared atomically. Larger files
                // use the resumable statement editor instead of partial batch writes.
                if(proposed?.length&&proposed.length<=20)await action('saveIntakeRows',{id:intakeId,version:detail.intake.version,rows:proposed,confirmed:false,extractionReviewed:false});
              }
            }else await action('extractIntakeDocument',{id:intakeId,version:detail.intake.version});
          }
          patch(row.id,{prepared:true});
        } catch(error) {
          patch(row.id,{error:error instanceof Error?error.message:'Could not prepare this file.'});failures++;
          if(isAuthorizationError(error)){onError(error);break;}
        }
      }
      setMessage(failures?'Saved files are preserved. Correct or retry only the files with an issue.':'Statements saved together. Review prepared sources below; no financial posting has occurred.');
    } finally {active.current=false;setBusy(false);}
  };
  return <section className="card intake-editor"><h3>Add statements together</h3><p>Select this month’s files once. Check suggested carriers and actual arrival dates; existing statements reopen without duplicating work.</p>
    <label className="field">Statement files<Input type="file" multiple accept=".pdf,.csv,.xlsx,.png,.jpg,.jpeg" disabled={busy} onChange={e=>{const files=Array.from(e.target.files??[]);setRows(old=>[...old,...files.map(file=>({id:crypto.randomUUID(),file,carrierId:suggestStatementCarrier(file.name,carriers),reference:file.name.replace(/\.[^.]+$/,''),date:payrollDay()}))]);e.target.value='';}}/></label>
    {rows.map(row=><div className="card" key={row.id}><strong>{row.file.name}</strong>{!row.intakeId?<div className="form-grid">
      <label className="field">Carrier for {row.file.name}<Select value={row.carrierId} disabled={busy} onChange={e=>patch(row.id,{carrierId:e.target.value})}><option value="">Choose carrier after checking source</option>{carriers.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</Select></label>
      <label className="field">Statement reference<Input value={row.reference} disabled={busy} onChange={e=>patch(row.id,{reference:e.target.value})}/></label>
      <label className="field">Statement received on<Input type="date" value={row.date} max={payrollDay()} disabled={busy} onChange={e=>patch(row.id,{date:e.target.value})}/></label>
    </div>:<p>{row.duplicate?'Already added — prior review and payments are preserved.':row.prepared?'Saved; source preparation is ready or processing.':'Saved; preparation needs a retry.'}</p>}
    {row.error&&<p role="alert">{row.error}</p>}{row.intakeId&&<Button disabled={busy||rows.some(r=>!r.intakeId)} onClick={()=>void saved(row.intakeId!)}>{row.duplicate?'Continue existing review':'Review prepared statement'}</Button>}
    {!row.intakeId&&<Button disabled={busy} onClick={()=>setRows(old=>old.filter(r=>r.id!==row.id))}>Remove file</Button>}</div>)}
    {message&&<p role="status">{message}</p>}{rows.some(r=>r.intakeId)&&rows.some(r=>!r.intakeId)&&<p>Save or remove the remaining files before opening a statement. Your queued files stay here.</p>}<div className="intake-actions"><Button variant="primary" disabled={busy||!rows.some(r=>!r.prepared)} onClick={()=>void prepare()}>{busy?'Preparing statements…':'Confirm file details & prepare statements'}</Button><Button disabled={busy} onClick={cancel}>Back to payroll workspace</Button></div>
  </section>;
}
