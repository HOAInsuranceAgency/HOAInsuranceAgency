import {createHash} from 'node:crypto';
import {GetObjectCommand} from '@aws-sdk/client-s3';
import {fileClient} from '../crm-access/file-signing';
import {readPaymentConfirmation,type CommissionPaymentEvidence} from '../../../../shared/commissionPaymentEvidence';
import {day,required,batchPaidCents,sum,type CommissionBatch} from '../../../../shared/commissions';
import {cycleBatches,payrollDay,recordedPayrollPayment,type PayrollCycle} from '../../../../shared/commissionPayroll';
import {readReport} from './report-history';
import {change,condition,assertPaymentReady} from './payroll';
import * as store from './store';
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const paymentEvidenceKind=(id:string)=>'PAYROLL_PAYMENT_EVIDENCE#'+id;
export async function savePaymentEvidence(actor:string,input:store.Data) {
  const id=required(input.id,'a payroll run'),cycle=await store.get<PayrollCycle>('PAYROLL_CYCLE',id);
  if(!cycle||!['APPROVED','PAID'].includes(cycle.status)||cycle.version!==input.version)throw new Error('Use the current approved payroll revision.');
  const report=await readReport(id,cycle.revision);
  if(!report||report.contentHash!==input.reportHash)throw new Error('The approved report changed.');
  const source=required(input.source,'the original confirmation file');
  if(!/^statements\/[a-f0-9-]{36}$/.test(source))throw new Error('Attach the original confirmation through the private upload.');
  const file=await fileClient().send(new GetObjectCommand({Bucket:process.env.COMMISSION_BUCKET,Key:source}));
  if(!file.Body||!file.ContentLength||file.ContentLength>1_000_000)throw new Error('Use a CSV confirmation up to 1 MB.');
  const text=await file.Body.transformToString(),evidenceId=hash(text),claim=await store.get<CommissionPaymentEvidence>('PAYROLL_EVIDENCE_SOURCE',evidenceId);
  if(claim){if(claim.cycleId!==id||claim.reportHash!==report.contentHash)throw new Error('This confirmation already belongs to another report.');return {ok:true,evidence:claim};}
  const batches=cycleBatches(cycle,await store.getMany<CommissionBatch>(cycle.batchIds.map(id=>({kind:'BATCH',id}))));
  const evidence:CommissionPaymentEvidence={id:evidenceId,version:1,cycleId:id,revision:cycle.revision,reportHash:report.contentHash,source,
    filename:required(input.filename,'the confirmation name',250),items:readPaymentConfirmation(text,batches,payrollDay())};
  await store.commit([change(paymentEvidenceKind(id),evidence),change('PAYROLL_EVIDENCE_SOURCE',evidence)],actor,[condition('PAYROLL_CYCLE',cycle)]);
  return {ok:true,evidence};
}
export async function recordEvidencePayments(actor:string,input:store.Data) {
  const id=required(input.id,'a payroll run'),cycle=await store.get<PayrollCycle>('PAYROLL_CYCLE',id);
  const evidence=await store.get<CommissionPaymentEvidence>(paymentEvidenceKind(id),required(input.evidenceId,'a saved confirmation'));
  if(!cycle||!['APPROVED','PAID'].includes(cycle.status)||!evidence||evidence.version!==input.evidenceVersion||cycle.revision!==evidence.revision||evidence.reportHash!==input.reportHash||input.confirmed!==true)throw new Error('Review the saved confirmation and exact approved revision.');
  const report=await readReport(id,cycle.revision);
  if(!report||report.contentHash!==evidence.reportHash)throw new Error('The report changed.');
  const batches=cycleBatches(cycle,await store.getMany<CommissionBatch>(cycle.batchIds.map(id=>({kind:'BATCH',id}))));
  const writes:store.Change[]=[],updated=new Map<string,CommissionBatch>();
  for(const item of evidence.items){
    const batch=batches.find(b=>b.id===item.batchId);
    if(!batch||day(item.occurredOn)>payrollDay())throw new Error('This payment no longer matches an employee or actual date.');
    const eventId=hash(['PAYMENT',batch.id,item.reference.trim().toLowerCase()]);
    if(recordedPayrollPayment(batch,item.occurredOn,item.reference,item.amountCents))continue;
    if(await store.get('PAYROLL_EVENT_REFERENCE',eventId))throw new Error('This reference already records another payment.');
    if(item.amountCents>batch.totalCents-batchPaidCents(batch))throw new Error('The confirmation exceeds an employee’s unpaid amount.');
    const record={id:eventId,cycleId:id,revision:cycle.revision,reportHash:report.contentHash,eventType:'PAYMENT',occurredOn:item.occurredOn,reference:item.reference,amountCents:item.amountCents,batchId:batch.id,recordedAt:new Date().toISOString(),recordedBy:actor,evidenceId:evidence.id};
    const payments=[...(batch.payments??[]),{id:eventId,amountCents:item.amountCents,paidOn:item.occurredOn,reference:item.reference,recordedAt:record.recordedAt,recordedBy:actor}];
    const paid=sum(payments.map(p=>p.amountCents))===batch.totalCents;
    const next={...batch,payments,...(paid?{status:'PAID' as const,actualPaidOn:payments.map(p=>p.paidOn).sort().at(-1),reference:item.reference}:{})};
    updated.set(batch.id,next);writes.push(change('BATCH',next,batch),change('PAYROLL_EVENT#'+id,record),change('PAYROLL_EVENT_REFERENCE',record));
  }
  if(!writes.length)return {ok:true,alreadyRecorded:true};
  if(cycle.version!==input.version)throw new Error('Payroll changed. Review the remaining amounts.');
  assertPaymentReady(cycle,batches);
  const complete=batches.every(b=>batchPaidCents(updated.get(b.id)??b)===b.totalCents);
  writes.push(change('PAYROLL_CYCLE',{...cycle,...(complete?{status:'PAID',paidOn:batches.flatMap(b=>(updated.get(b.id)??b).payments??[]).map(p=>p.paidOn).sort().at(-1),paymentReference:'See employee payment evidence'}:{})},cycle));
  await store.commit(writes,actor,[condition(paymentEvidenceKind(id),evidence)]);
  return {ok:true,recordedCount:updated.size,skippedCount:evidence.items.length-updated.size};
}
