import {useRef,useState} from 'react';
import type {CommissionOverview} from '../../../shared/commissions';
import {payrollDay} from '../../../shared/commissionPayroll';
import {isAuthorizationError} from '../../../shared/authorizationError';
import {attachCommissionStatement} from '../lib/commissionStatementAttachment';
import {commissionWorkflowAction as action} from '../lib/commissions';
import {useCommissionUnsavedChanges} from '../lib/commissionEditProtection';
import type {StatementIntake,IntakeRow,CarrierImportTemplate} from '../../../shared/commissionIntake';
import {carrierCandidates} from '../../../shared/commissionAutomation';
import {inspectStatement} from '../lib/commissionStatementDetails';
import {repeatedReferences} from '../lib/commissionReview';
import {importedMoney,parseStatementCsv} from '../../../shared/commissionImport';
import {prepareSavedStatementFormat} from '../lib/commissionSourceGuidance';
import {readCommissionWorkbook} from '../lib/commissionWorkbook';
import {Button} from './ui/Button';
import {Input} from './ui/Input';
import {Select} from './ui/Select';

type FileRow={
  id:string; file:File; carrierId:string; reference:string; date:string;
  statementDate:string; period:string; total:string; checking:boolean; notice?:string;
  source?:string; intakeId?:string; duplicate?:boolean; error?:string; prepared?:boolean;
};
export function suggestStatementCarrier(name:string,carriers:CommissionOverview['carriers'],aliases?:CommissionOverview['carrierAliases']) {
  const matches=carrierCandidates(name,carriers,aliases);
  return matches.length===1?matches[0].id:'';
}
export default function CommissionBatchIntake({carriers,aliases,policies=[],templates=[],saved,cancel,onError}:{carriers:CommissionOverview['carriers'];aliases?:CommissionOverview['carrierAliases'];policies?:CommissionOverview['policies'];templates?:CarrierImportTemplate[];saved:(id:string,groupIds?:string[])=>Promise<void>;cancel:()=>void;onError:(e:unknown)=>void}) {
  const [rows,setRows]=useState<FileRow[]>([]),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
  const active=useRef(false);
  useCommissionUnsavedChanges(rows.some(r=>!r.intakeId),{busy});
  const patch=(id:string,value:Partial<FileRow>)=>setRows(old=>old.map(r=>r.id===id?{...r,...value}:r));
  const addFiles=(files:File[])=>{
    const added:FileRow[]=files.map(file=>({
      id:crypto.randomUUID(),file,carrierId:suggestStatementCarrier(file.name,carriers,aliases),
      reference:file.name.replace(/\.[^.]+$/,''),date:payrollDay(),period:'',statementDate:'',total:'',
      checking:/\.(csv|xlsx|pdf)$/i.test(file.name) && typeof file.arrayBuffer==='function',
    }));
    setRows(old=>[...old,...added]);
    // Read sequentially so a batch of PDFs does not allocate a worker per file.
    void (async()=>{
      for(const row of added.filter(r=>r.checking)){
        try {
          const info=await inspectStatement(row.file,carriers,aliases);
          const found=[info.carrierId && 'carrier',info.reference && 'reference',info.statementDate && 'date',
            info.statementPeriod && 'period',info.totalCents!=null && 'printed total'].filter(Boolean);
          patch(row.id,{checking:false,carrierId:info.carrierId??'',reference:info.reference??row.reference,
            statementDate:info.statementDate??'',period:info.statementPeriod??'',
            total:info.totalCents==null?'':(info.totalCents/100).toFixed(2),
            notice:[found.length?'Check suggested '+found.join(', ')+'.':'Check the original or complete missing fields later.',
              info.conflicts.length?'Check conflicting or unclear '+info.conflicts.join(', ')+'.':''].join(' ')});
        } catch {
          patch(row.id,{checking:false,notice:'Could not read the headings here. Check the file details and use the source preview after saving.'});
        }
      }
    })();
  };
  const prepare=async()=>{
    if(active.current||rows.some(r=>r.checking))return;active.current=true;setBusy(true);setMessage('');
    let failures=0;
    try {
      for(const row of rows.filter(r=>!r.prepared)) {
        if(!row.carrierId||!row.reference.trim()||!row.date){patch(row.id,{error:'Choose the carrier, reference and received date.'});failures++;continue;}
        try {
          if(row.file.size>10_000_000)throw new Error('Use a source file up to 10 MB.');
          const totalCents=row.total.trim()?importedMoney(row.total):undefined;
          const source=row.source??(await attachCommissionStatement(row.file)).key;patch(row.id,{source,error:undefined});
          const result=row.intakeId?{intakeId:row.intakeId,duplicate:row.duplicate}:await action<{intakeId?:string;duplicate?:boolean}>('saveStatementIntake',{id:row.id,version:0,carrierId:row.carrierId,reference:row.reference,documentReceivedOn:row.date,source,filename:row.file.name,...(row.statementDate?{statementDate:row.statementDate}:{}),...(row.period.trim()?{statementPeriod:row.period.trim()}:{}),...(totalCents===undefined?{}:{totalCents})});
          const intakeId=result.intakeId??row.id;patch(row.id,{intakeId,duplicate:result.duplicate});
          // Start background preparation, never approve extracted values or post money here.
          if(!result.duplicate){
            const detail=await action<{intake:StatementIntake;rows:IntakeRow[]}>('getStatementIntake',{id:intakeId});
            if(/\.(csv|xlsx)$/i.test(row.file.name)){
              if(templates.some(t=>t.carrierId===row.carrierId)&&!detail.rows.length){
                const tables=/\.csv$/i.test(row.file.name)?[{rows:parseStatementCsv(await row.file.text())}]:readCommissionWorkbook(new Uint8Array(await row.file.arrayBuffer()));
                const proposed=prepareSavedStatementFormat(tables,templates,intakeId,row.carrierId,policies);
                // A small saved-format file is prepared atomically. Larger files
                // use the resumable statement editor instead of partial batch writes.
                if(proposed?.length&&proposed.length<=20&&!repeatedReferences(proposed).length&&proposed.every(r=>r.summaryLabel||r.lineRef.trim()))await action('saveIntakeRows',{id:intakeId,version:detail.intake.version,rows:proposed,confirmed:false,extractionReviewed:false});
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
  const preparedIds=[...new Set(rows.filter(r=>!r.duplicate && r.intakeId && !r.error).map(r=>r.intakeId!))];
  const complete=rows.length>0 && rows.every(row=>row.prepared);
  return <section className="card intake-editor batch-intake">
    <div className="batch-file-picker">
      <div><h3>Add statements together</h3>
        <p>Check each file and its arrival date. Confirm carrier payments separately.</p>
        <small>PDF, CSV, Excel, PNG or JPEG · up to 10 MB per file</small>
      </div>
      <label className="field">Statement files<Input className="ui-input--upload" type="file" multiple accept=".pdf,.csv,.xlsx,.png,.jpg,.jpeg" disabled={busy}
        onChange={e=>{addFiles(Array.from(e.target.files??[]));e.target.value='';}}/></label>
    </div>
    {rows.length>0 && <div className="batch-progress">
      <strong>{rows.length} {rows.length===1?'statement':'statements'}</strong>
      <span role="status">{rows.filter(row=>row.prepared).length} of {rows.length} prepared</span>
      {preparedIds.length>1 && rows.every(r=>r.intakeId) &&
        <Button variant="primary" disabled={busy} onClick={()=>void saved(preparedIds[0],preparedIds)}>Review {preparedIds.length} new statements in sequence</Button>}
    </div>}
    {rows.map(row=><div className="batch-file" key={row.id}>
      <div className="batch-file-title"><strong>{row.file.name}</strong>
        {!row.intakeId&&<Button variant="link" disabled={busy} onClick={()=>setRows(old=>old.filter(r=>r.id!==row.id))}>Remove file</Button>}
      </div>
      {!row.intakeId?<fieldset disabled={busy||row.checking}>
      <p className="small muted" role="status">{row.checking?'Reading statement details…':row.notice||'Review these details. Scanned files are read after saving.'}</p>
      <div className="form-grid">
      <label className="field">Carrier<Select aria-label={'Carrier for '+row.file.name} value={row.carrierId} disabled={busy} onChange={e=>patch(row.id,{carrierId:e.target.value})}><option value="">Choose carrier after checking source</option>{carriers.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</Select></label>
      <label className="field">Statement reference<Input value={row.reference} disabled={busy} onChange={e=>patch(row.id,{reference:e.target.value})}/></label>
      <label className="field">Statement received on<Input type="date" value={row.date} max={payrollDay()} disabled={busy} onChange={e=>patch(row.id,{date:e.target.value})}/></label>
      <label className="field">Statement period<Input placeholder="Month or date range" maxLength={100} value={row.period} onChange={e=>patch(row.id,{period:e.target.value})}/></label>
      <label className="field">Statement date<Input type="date" value={row.statementDate} onChange={e=>patch(row.id,{statementDate:e.target.value})}/></label>
      <label className="field">Printed agency commission ($)<Input inputMode="decimal" placeholder="Enter now or at review" value={row.total} onChange={e=>patch(row.id,{total:e.target.value})}/></label>
      </div>
    </fieldset>:<p>{row.duplicate?'Already added — prior review and payments are preserved.':row.prepared?'Saved. Source preparation is ready or processing.':busy&&!row.error?'Saved. Preparing source rows…':'Saved. Preparation needs a retry.'}</p>}
    {row.error&&<p role="alert">{row.error}</p>}{row.intakeId&&<Button disabled={busy||rows.some(r=>!r.intakeId)} onClick={()=>void saved(row.intakeId!)}>{row.duplicate?'Continue existing review':'Review prepared statement'}</Button>}
    </div>)}
    {message&&<p role="status">{message}</p>}
    {!busy&&rows.some(r=>r.intakeId)&&rows.some(r=>!r.intakeId)&&<p>Save or remove the remaining files before opening a statement. Your queued files stay here.</p>}
    <div className="intake-actions">
      <Button disabled={busy} onClick={cancel}>Back to payroll workspace</Button>
      {!complete&&<Button variant="primary" disabled={busy||!rows.length||rows.some(r=>r.checking)} onClick={()=>void prepare()}>{busy?'Preparing statements…':'Confirm file details & prepare statements'}</Button>}
    </div>
  </section>;
}
