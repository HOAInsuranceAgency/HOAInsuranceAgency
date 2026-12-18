import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { decodeApiRecord } from '../../../shared/apiResponse';
import { commissionPolicy } from './commissionFixtures';
import { intakeRowsKind, intakeSummary, type StatementIntake, type IntakeRow, type IntakeSettlement } from '../../../shared/commissionIntake';
import { suggestPayrollDates, payrollRowKey, type PayrollCycle, type PayrollReport } from '../../../shared/commissionPayroll';
import type { CommissionRunWorkspace, CommissionRunReceiptPage } from '../../../shared/commissionRun';
import { receiptEarningId } from '../../../shared/commissionExceptions';
import { paidStatement } from '../lib/commissionStatementProgress';
import { policyRounding, rowDecisionKey, policyFactKey, currentRun, changedRunAmounts, runReceiptSummary, runRoundingComparison } from '../../../shared/commissionRun';
import { STATEMENT_INDEX_STATE, statementIndexWrites } from '../../amplify/functions/commissions/statement-index';
import type { Change, Transaction } from '../../amplify/functions/commissions/store';
const h=vi.hoisted(()=>({get:vi.fn(),getMany:vi.fn(),list:vi.fn(),page:vi.fn(),commit:vi.fn(),approved:vi.fn(),file:vi.fn(),fail:false,beforeCommit:undefined as undefined|(()=>void)}));
vi.mock('../../amplify/functions/crm-access/file-signing',()=>({fileClient:()=>({send:h.file})}));
vi.mock('../../amplify/functions/commissions/store',()=>({get:h.get,getMany:h.getMany,list:h.list,page:h.page,commit:h.commit,approvedPayrollCycles:h.approved,table:()=> 'ledger'}));
vi.mock('../../amplify/functions/commissions/reports',()=>({commissionReportFiles:async()=>[{filename:'fictional.pdf',contentType:'application/pdf',content:new Uint8Array([1,2,3])}]}));
import { commissionRunAction } from '../../amplify/functions/commissions/run';
import { payrollAction } from '../../amplify/functions/commissions/payroll';
import { intakeAction } from '../../amplify/functions/commissions/intake';
const records=new Map<string,any>();
const key=(kind:string,id:string)=>JSON.stringify([kind,id]);
const get=(kind:string,id:string)=>structuredClone(records.get(key(kind,id)));
const list=(kind:string)=>[...records].filter(([k])=>JSON.parse(k)[0]===kind).map(([,v])=>structuredClone(v));
function seed(kind:string,value:any){records.set(key(kind,value.id),structuredClone(value));for(const w of statementIndexWrites('ledger',{kind,value})){if(w.Put)records.set(key(String(w.Put.Item!.kind),String(w.Put.Item!.id)),structuredClone(w.Put.Item));if(w.Delete)records.delete(key(String(w.Delete.Key!.kind),String(w.Delete.Key!.id)));}}
const cycle=():PayrollCycle=>({version:1,revision:1,...suggestPayrollDates('2026-11'),status:'OPEN',batchIds:[],totalCents:0});
function source(id='source', amounts=[10000,5000], options:Partial<IntakeRow>={}) {
  for(const k of records.keys()) if(JSON.parse(k)[0]===intakeRowsKind(id)) records.delete(k);
  const rows:IntakeRow[]=amounts.map((agencyCents,i)=>({id:'row'+i,version:1,intakeId:id,policyNumber:'POL-1',effectiveDate:'2026-01-01',policyId:'p',lineRef:id+'-transaction-'+i,agencyCents,transactionType:'RECEIPT',reviewStatus:'ELIGIBLE',note:'Reviewed source',postedCents:0,...options}));
  const intake:StatementIntake={id,version:1,carrierId:'c',carrierName:'Fictional carrier',reference:id,source:'statements/source-'+id,filename:'fictional.csv',fileHash:id,documentReceivedOn:'2026-11-09',totalCents:amounts.reduce((n,v)=>n+v,0),createdAt:'2026-11-09T12:00:00Z',createdBy:'owner',status:'OPEN',...intakeSummary(rows,'c',[commissionPolicy()])};
  seed('STATEMENT_INTAKE',intake);for(const row of rows)seed(intakeRowsKind(id),row);
  const settlement:IntakeSettlement={id:'receipt-'+id,version:1,intakeId:id,carrierId:'c',reference:'Bank-'+id,receivedOn:'2026-11-09',totalCents:intake.totalCents!,settlementType:'DEPOSIT',evidence:'Fictional remittance',status:'RECORDED',allocations:[],postedRows:[],statementIds:[],createdAt:intake.createdAt,createdBy:'owner'};
  seed('INTAKE_SETTLEMENT',settlement);return {intake,rows,settlement};
}
const call=(operation:string,input:Record<string,unknown>={},owner=true)=>commissionRunAction({},'owner',owner,operation,input);
const workspace=()=>call('commissionRunWorkspace',{id:'2026-11'}) as Promise<CommissionRunWorkspace>;
const approve=async()=>{const w=await workspace();expect(w.preview!.issues).toEqual([]);await call('approveCommissionRun',{id:'2026-11',token:w.preview!.token,confirmed:true});return w;};
it('keeps the historical five-line payroll at $536.80 through the authoritative approval handler',async()=>{
  const amounts=[147389,40140,21313,143907,143907],rates=[1000,2000,1000,1000,1000];
  const first=source('source',amounts.slice(0,3)),second=source('second',amounts.slice(3));
  [...first.rows,...second.rows].forEach((row,index)=>{
    const policy={...commissionPolicy(),id:'historical-'+index,policyNumber:'TEST-'+index,producerBps:rates[index]};
    seed('POLICY',policy);seed(intakeRowsKind(row.intakeId),{...row,policyId:policy.id,policyNumber:policy.policyNumber});
  });
  const preview=(await workspace()).preview!;
  expect(preview.issues).toEqual([]);
  expect(preview.totalCents).toBe(53680);
  expect(preview.calculations.map(r=>r.amountCents).sort((a,b)=>a-b)).toEqual([2131,8028,14391,14391,14739]);
  expect(list('BATCH')).toHaveLength(0);
  await call('approveCommissionRun',{id:'2026-11',token:preview.token,confirmed:true});
  expect(list('BATCH').reduce((sum,b)=>sum+b.totalCents,0)).toBe(53680);
  expect(get('PAYROLL_CYCLE','2026-11')).toMatchObject({status:'APPROVED',totalCents:53680});
  expect(get('PAYROLL_SETTINGS','payroll').enabled).toBe(false);
  expect(list('PAYROLL_DELIVERY')).toEqual([]);
});
beforeEach(()=>{
  vi.useFakeTimers();vi.setSystemTime(new Date('2026-12-01T16:00:00Z'));vi.clearAllMocks();records.clear();h.fail=false;h.beforeCommit=undefined;
  h.get.mockImplementation(async(k,id)=>get(k,id));h.getMany.mockImplementation(async refs=>refs.map((r:any)=>get(r.kind,r.id)).filter(Boolean));h.list.mockImplementation(async k=>list(k));h.page.mockImplementation(async k=>({items:list(k)}));h.approved.mockImplementation(async()=>list('PAYROLL_CYCLE').filter(c=>c.status==='APPROVED'));
  h.commit.mockImplementation(async(changes:Change[],_actor:string,extras:Transaction=[])=>{
    h.beforeCommit?.();h.beforeCommit=undefined;if(h.fail)throw new Error('Simulated transaction failure');
    const keys=new Set<string>();
    for(const c of changes){const k=key(c.kind,c.value.id);if(keys.has(k))throw new Error('Duplicate transaction key');keys.add(k);const old=get(c.kind,c.value.id);if(c.previous?old?.version!==c.previous.version:!!old)throw new Error('Transaction conflict');}
    for(const e of extras){const c=e.ConditionCheck!;const k=key(String(c.Key!.kind),String(c.Key!.id));if(keys.has(k))throw new Error('Duplicate condition/write key');keys.add(k);const old=records.get(k);if(c.ConditionExpression==='attribute_not_exists(id)'?!!old:old?.version!==c.ExpressionAttributeValues?.[':v'])throw new Error('Transaction conflict');}
    for(const c of changes)seed(c.kind,{...c.value,kind:c.kind,version:Number(c.previous?.version??0)+1});
  });
  seed('INDEX_STATE',{id:STATEMENT_INDEX_STATE,version:1});seed('POLICY',commissionPolicy());seed('PAYROLL_CYCLE',cycle());seed('PAYROLL_SETTINGS',{id:'payroll',version:1,enabled:false,hrRecipient:'hr@example.invalid',reviewRecipient:'owner@example.invalid'});source();
});
afterEach(()=>vi.useRealTimers());
it('keeps an uploaded actual confirmation bound to its exact report without recording payment',async()=>{
  await approve();const c=get('PAYROLL_CYCLE','2026-11'),report=get('PAYROLL_REPORT','2026-11:1');
  const text='Employee,Payment date,Amount,Reference\nAvery,2026-11-27,24.00,Actual payment';
  h.file.mockResolvedValue({ContentLength:text.length,Body:{transformToString:async()=>text}});
  const input={id:c.id,version:c.version,reportHash:report.contentHash,source:'statements/11111111-1111-1111-1111-111111111111',filename:'Actual confirmation.csv'};
  const first=await call('saveCommissionPaymentEvidence',input) as any;
  expect(first.evidence.items[0]).toMatchObject({occurredOn:'2026-11-27',amountCents:2400});
  expect(get('BATCH',c.batchIds[0]).payments).toBeUndefined();
  expect(await call('saveCommissionPaymentEvidence',input)).toMatchObject({evidence:{id:first.evidence.id}});
  expect(list('PAYROLL_PAYMENT_EVIDENCE#'+c.id)).toHaveLength(1);
  await expect(call('saveCommissionPaymentEvidence',{...input,reportHash:'other'})).rejects.toThrow('report changed');
  await expect(call('saveCommissionPaymentEvidence',input,false)).rejects.toThrow('active Owner');
});

async function savedDecision() {
  const row=get(intakeRowsKind('source'),'row0');
  seed('COMMISSION_ROW_DECISION',{id:'reviewed',version:1,key:rowDecisionKey('c',row),policyId:'p',policyFact:policyFactKey(commissionPolicy()),reviewStatus:'ELIGIBLE',note:'Verified original',evidence:'Source agreement'});
}
it('reuses an unchanged human decision only as a proposal until final approval',async()=>{
  source('source',[10000],{reviewStatus:'PENDING',policyId:''});await savedDecision();
  const w=await workspace();
  expect(w.sources[0].rows[0]).toMatchObject({reviewStatus:'ELIGIBLE',reusedDecision:'reviewed',policyId:'p'});
  expect(get(intakeRowsKind('source'),'row0').reviewStatus).toBe('PENDING');expect(list('BATCH')).toHaveLength(0);
  await call('approveCommissionRun',{id:'2026-11',token:w.preview!.token,confirmed:true});
  expect(get(intakeRowsKind('source'),'row0')).toMatchObject({reviewStatus:'ELIGIBLE',postedCents:10000});
});
it('reopens previously reviewed unposted rows when a saved policy fact changes',async()=>{
  await savedDecision();seed('POLICY',{...commissionPolicy(),version:2,agreement:'Revised agreement'});
  const w=await workspace();
  expect(w.sources[0].rows[0]).toMatchObject({reviewStatus:'PENDING',previousPolicyFact:policyFactKey(commissionPolicy())});
  expect(w.preview!.issues.length).toBeGreaterThan(0);expect(list('BATCH')).toHaveLength(0);
});
it.each([{importIssue:'Review extracted amount'},{summaryLabel:'TOTAL'},{transactionType:'REVERSAL'},{effectiveDate:'2027-01-01'}])('does not reuse a routine review across an exception %j',async patch=>{
  source('source',[10000],{reviewStatus:'PENDING',...patch} as Partial<IntakeRow>);await savedDecision();
  expect((await workspace()).sources[0].rows[0].reviewStatus).toBe('PENDING');
});
it('rejects a changed saved decision after the final approval preview',async()=>{
  source('source',[10000],{reviewStatus:'PENDING'});await savedDecision();const w=await workspace();
  seed('COMMISSION_ROW_DECISION',{...get('COMMISSION_ROW_DECISION','reviewed'),version:2,note:'Changed evidence'});
  await expect(call('approveCommissionRun',{id:'2026-11',token:w.preview!.token,confirmed:true})).rejects.toThrow();
  expect(list('BATCH')).toHaveLength(0);
});
it('records confirmation payments once across the calendar and monthly screens',async()=>{
  await approve();const c=get('PAYROLL_CYCLE','2026-11'),report=get('PAYROLL_REPORT','2026-11:1'),batch=get('BATCH',c.batchIds[0]);
  seed('PAYROLL_PAYMENT_EVIDENCE#'+c.id,{id:'confirmation',version:1,cycleId:c.id,revision:1,reportHash:report.contentHash,items:[{batchId:batch.id,occurredOn:'2026-11-27',reference:'Payroll actual 1',amountCents:batch.totalCents}]});
  const input={id:c.id,version:c.version,kind:'PAYMENT',reportHash:report.contentHash,evidenceId:'confirmation',evidenceVersion:1,confirmed:true};
  expect(await call('recordCommissionRunEvent',input)).toMatchObject({recordedCount:1,skippedCount:0});
  expect(await call('recordCommissionRunEvent',input)).toMatchObject({alreadyRecorded:true});
  const paid=get('PAYROLL_CYCLE',c.id);
  await payrollAction({},'owner',true,'confirmPayrollEmployee',{id:c.id,version:paid.version,batchId:batch.id,amountCents:batch.totalCents,paidOn:'2026-11-27',paymentReference:'Payroll actual 1',confirmed:true});
  expect(get('BATCH',batch.id).payments).toHaveLength(1);expect(get('PAYROLL_CYCLE',c.id).status).toBe('PAID');
});
it('rejects stale-revision, excessive and held confirmation payments before writing',async()=>{
  await approve();const c=get('PAYROLL_CYCLE','2026-11'),report=get('PAYROLL_REPORT','2026-11:1'),batch=get('BATCH',c.batchIds[0]);
  const evidence={id:'confirmation',version:1,cycleId:c.id,revision:1,reportHash:report.contentHash,items:[{batchId:batch.id,occurredOn:'2026-11-27',reference:'Payroll actual 1',amountCents:batch.totalCents}]};
  const input={id:c.id,version:c.version,kind:'PAYMENT',reportHash:report.contentHash,evidenceId:evidence.id,evidenceVersion:1,confirmed:true};
  for(const patch of [{revision:2},{items:[{...evidence.items[0],amountCents:batch.totalCents+1}]}]){
    seed('PAYROLL_PAYMENT_EVIDENCE#'+c.id,{...evidence,...patch});
    await expect(call('recordCommissionRunEvent',input)).rejects.toThrow();expect(get('BATCH',batch.id).payments).toBeUndefined();
  }
  seed('PAYROLL_PAYMENT_EVIDENCE#'+c.id,evidence);seed('PAYROLL_CYCLE',{...c,reviewRequired:'Unresolved policy review'});
  await expect(call('recordCommissionRunEvent',input)).rejects.toThrow('Unresolved');expect(get('BATCH',batch.id).payments).toBeUndefined();
});

async function submittedHold() {
  await approve();const c=get('PAYROLL_CYCLE','2026-11'),report=get('PAYROLL_REPORT','2026-11:1');
  await call('recordCommissionRunEvent',{id:c.id,version:c.version,reportHash:report.contentHash,kind:'SUBMISSION',occurredOn:'2026-11-25',reference:'Submitted report',confirmed:true});
  const held={...get('PAYROLL_CYCLE',c.id),reviewRequired:'Resolve policy review'};seed('PAYROLL_CYCLE',held);
  return {id:c.id,version:held.version,reportHash:report.contentHash,reason:'Resolved documentation; HR confirmed unchanged amounts',confirmed:true};
}
it('checks the implied remaining amount before treating partial evidence as a retry',async()=>{
  source('source',[125000]);await approve();const c=get('PAYROLL_CYCLE','2026-11');
  const partial={id:c.id,version:c.version,batchId:c.batchIds[0],paymentId:'part',amountCents:5000,paidOn:'2026-11-27',paymentReference:'First payment',confirmed:true};
  await payrollAction({},'owner',true,'confirmPayrollEmployee',partial);
  const remaining={...partial,version:get('PAYROLL_CYCLE',c.id).version,paymentId:undefined,amountCents:undefined};
  await expect(payrollAction({},'owner',true,'confirmPayrollEmployee',remaining)).rejects.toThrow('different payment');
  expect(get('BATCH',c.batchIds[0]).payments).toHaveLength(1);
  await payrollAction({},'owner',true,'confirmPayrollEmployee',{...remaining,paymentReference:'Remaining balance'});
  expect(get('BATCH',c.batchIds[0]).payments.map((p:any)=>p.amountCents)).toEqual([5000,15000]);
  await payrollAction({},'owner',true,'confirmPayrollEmployee',{...remaining,paymentReference:'Remaining balance'});
  expect(get('BATCH',c.batchIds[0]).payments).toHaveLength(2);
});
it('records verified email submission atomically when releasing its payroll hold',async()=>{
  await approve();const c=get('PAYROLL_CYCLE','2026-11'),report=get('PAYROLL_REPORT','2026-11:1');
  seed('PAYROLL_CYCLE',{...c,reviewRequired:'Documentation review'});
  const delivery={id:c.id+':1:PAYROLL',version:1,cycleId:c.id,cycleRevision:1,reportType:'PAYROLL',status:'SENT',reportHash:report.contentHash,sentAt:'2026-11-25T14:00:00Z',updatedAt:'2026-11-30T14:00:00Z'};
  seed('PAYROLL_DELIVERY',delivery);
  await payrollAction({},'owner',true,'resolvePayrollHold',{id:c.id,version:c.version,reportHash:report.contentHash,reason:'Resolved; HR confirmed unchanged report',confirmed:true});
  const next=get('PAYROLL_CYCLE',c.id),reference='CRM sent payroll report: '+delivery.id;
  expect(next).toMatchObject({submittedOn:'2026-11-25',submissionReference:reference,submissionReportHash:report.contentHash});
  expect(next.reviewRequired).toBeUndefined();
  expect(list('PAYROLL_EVENT#'+c.id).map(e=>e.eventType).sort()).toEqual(['HOLD_RELEASE','SUBMISSION']);
  expect(list('PAYROLL_EVENT_REFERENCE')).toEqual([expect.objectContaining({eventType:'SUBMISSION',occurredOn:'2026-11-25',reference})]);
  await call('recordCommissionRunEvent',{id:c.id,version:next.version,reportHash:report.contentHash,kind:'SUBMISSION',deliveryId:delivery.id,deliveryVersion:1,confirmed:true});
  expect(list('PAYROLL_EVENT#'+c.id)).toHaveLength(2);
  await expect(payrollAction({},'owner',true,'reopenPayrollCycle',{id:c.id,version:next.version,reason:'Replace report',hrHeld:true})).rejects.toThrow('submitted');
});
it('shows an aggregate-only legacy calendar payment once without creating audit facts',async()=>{
  await approve();const c=get('PAYROLL_CYCLE','2026-11'),batch=get('BATCH',c.batchIds[0]);
  seed('BATCH',{...batch,status:'PAID',actualPaidOn:'2026-11-27',reference:'Legacy check'});
  seed('PAYROLL_CYCLE',{...c,status:'PAID',paidOn:'2026-11-27'});
  h.commit.mockClear();const events=(await workspace()).events.filter(e=>e.eventType==='PAYMENT');
  expect(events).toEqual([expect.objectContaining({batchId:batch.id,amountCents:batch.totalCents,occurredOn:'2026-11-27',reference:'Legacy check',recordedAt:'',recordedBy:''})]);
  expect(h.commit).not.toHaveBeenCalled();
  seed('PAYROLL_EVENT#'+c.id,{...events[0],id:'saved-payment'});
  expect((await workspace()).events.filter(e=>e.eventType==='PAYMENT')).toHaveLength(1);
});
it.each(['missing sent date','future sent date','changed revision','changed delivery','failed save'])('retains an emailed hold and submission history for %s',async problem=>{
  await approve();const c=get('PAYROLL_CYCLE','2026-11'),report=get('PAYROLL_REPORT','2026-11:1');
  const held={...c,reviewRequired:'Documentation review'};seed('PAYROLL_CYCLE',held);
  const delivery={id:c.id+':1:PAYROLL',version:1,cycleId:c.id,cycleRevision:problem==='changed revision'?2:1,reportType:'PAYROLL',status:'SENT',reportHash:report.contentHash,sentAt:problem==='missing sent date'?undefined:problem==='future sent date'?'2026-12-02T14:00:00Z':'2026-11-25T14:00:00Z'};
  seed('PAYROLL_DELIVERY',delivery);
  if(problem==='changed delivery')h.beforeCommit=()=>seed('PAYROLL_DELIVERY',{...delivery,version:2});
  if(problem==='failed save')h.fail=true;
  await expect(payrollAction({},'owner',true,'resolvePayrollHold',{id:c.id,version:c.version,reportHash:report.contentHash,reason:'HR confirmed unchanged report',confirmed:true})).rejects.toThrow();
  expect(get('PAYROLL_CYCLE',c.id)).toMatchObject(held);
  expect(get('PAYROLL_CYCLE',c.id).submittedOn).toBeUndefined();
  expect(list('PAYROLL_EVENT#'+c.id)).toEqual([]);expect(list('PAYROLL_EVENT_REFERENCE')).toEqual([]);
});
it('releases a legacy emailed hold using an explicitly confirmed actual sent date in the same save',async()=>{
  await approve();const c=get('PAYROLL_CYCLE','2026-11'),report=get('PAYROLL_REPORT','2026-11:1');
  seed('PAYROLL_CYCLE',{...c,reviewRequired:'Documentation review'});
  seed('PAYROLL_DELIVERY',{id:c.id+':1:PAYROLL',version:1,cycleId:c.id,cycleRevision:1,reportType:'PAYROLL',status:'SENT',reportHash:report.contentHash,updatedAt:'2026-11-30T14:00:00Z'});
  const input={id:c.id,version:c.version,reportHash:report.contentHash,reason:'Reviewed original sent message and HR confirmed unchanged report',confirmed:true,submissionDate:'2026-11-25'};
  await expect(payrollAction({},'owner',true,'resolvePayrollHold',input)).rejects.toThrow();
  for(const submissionDate of ['2026-02-30','2026-12-02'])await expect(payrollAction({},'owner',true,'resolvePayrollHold',{...input,submissionDate,submissionDateConfirmed:true})).rejects.toThrow();
  await payrollAction({},'owner',true,'resolvePayrollHold',{...input,submissionDateConfirmed:true});
  const next=get('PAYROLL_CYCLE',c.id);expect(next.submittedOn).toBe('2026-11-25');expect(next.reviewRequired).toBeUndefined();
  expect(list('PAYROLL_EVENT#'+c.id).map(e=>e.eventType).sort()).toEqual(['HOLD_RELEASE','SUBMISSION']);
  expect(get('PAYROLL_DELIVERY',c.id+':1:PAYROLL').sentAt).toBeUndefined();
  await call('recordCommissionRunEvent',{id:c.id,version:next.version,reportHash:report.contentHash,kind:'PAYMENT',batchId:c.batchIds[0],amountCents:2400,occurredOn:'2026-11-27',reference:'Payroll paid after hold release',confirmed:true});
  expect(get('PAYROLL_CYCLE',c.id).status).toBe('PAID');
});
it.each(['open review','changed amount','changed employee','stale version','changed report','unconfirmed','missing evidence','non-owner'])('keeps the submitted hold for %s',async problem=>{
  const input=await submittedHold(),p=get('POLICY','p');
  if(problem==='open review')seed('POLICY',{...p,reviewHolds:[{id:'hold',status:'OPEN',category:'DOCUMENTATION',note:'Missing evidence',dueOn:'2026-11-01'}]});
  if(problem==='changed amount')seed('POLICY',{...p,entries:p.entries.map((e:any)=>({...e,producerCents:e.producerCents+100}))});
  if(problem==='changed employee')seed('POLICY',{...p,producerId:'different'});
  if(problem==='stale version')input.version--;
  if(problem==='changed report')input.reportHash='changed';
  if(problem==='unconfirmed')input.confirmed=false;
  if(problem==='missing evidence')input.reason='';
  h.commit.mockClear();
  await expect(payrollAction({},'owner',problem!=='non-owner','resolvePayrollHold',input)).rejects.toThrow();
  expect(h.commit).not.toHaveBeenCalled();expect(get('PAYROLL_CYCLE',input.id).reviewRequired).toBeDefined();
});
it('retains a hold if financial reviews change while the resolution is being saved',async()=>{
  const input=await submittedHold(),before=get('PAYROLL_CYCLE',input.id),state=get('PAYROLL_STATE','reconciliation');
  h.beforeCommit=()=>seed('PAYROLL_STATE',{...state,version:state.version+1});
  await expect(payrollAction({},'owner',true,'resolvePayrollHold',input)).rejects.toThrow('Transaction conflict');
  expect(get('PAYROLL_CYCLE',input.id)).toEqual(before);expect(list('PAYROLL_HOLD_RESOLUTION')).toEqual([]);
});
it('requires an actual sent date for legacy deliveries instead of guessing from feedback time',async()=>{
  await approve();const c=get('PAYROLL_CYCLE','2026-11'),report=get('PAYROLL_REPORT','2026-11:1');
  seed('PAYROLL_DELIVERY',{id:'legacy',version:3,cycleId:c.id,cycleRevision:1,reportType:'PAYROLL',status:'SENT',reportHash:report.contentHash,createdAt:'2026-11-24T14:00:00Z',updatedAt:'2026-11-30T14:00:00Z'});
  const input={id:c.id,version:c.version,reportHash:report.contentHash,kind:'SUBMISSION',deliveryId:'legacy',deliveryVersion:3,confirmed:true};
  await expect(call('recordCommissionRunEvent',input)).rejects.toThrow();
  await call('recordCommissionRunEvent',{...input,occurredOn:'2026-11-25'});
  expect(get('PAYROLL_CYCLE',c.id).submittedOn).toBe('2026-11-25');
});
it('rejects changed facts for existing calendar evidence and prevents a whole-cycle duplicate',async()=>{
  source('source',[125000]);await approve();const c=get('PAYROLL_CYCLE','2026-11'),report=get('PAYROLL_REPORT','2026-11:1');
  const calendar={id:c.id,version:c.version,batchId:c.batchIds[0],paymentId:'old-calendar-id',amountCents:10000,paidOn:'2026-11-27',paymentReference:'Bank check',confirmed:true};
  await payrollAction({},'owner',true,'confirmPayrollEmployee',calendar);
  const input={id:c.id,version:get('PAYROLL_CYCLE',c.id).version,reportHash:report.contentHash,kind:'PAYMENT',batchId:c.batchIds[0],amountCents:5000,occurredOn:'2026-11-27',reference:'BANK CHECK',confirmed:true};
  await expect(call('recordCommissionRunEvent',input)).rejects.toThrow('different payment');
  await expect(payrollAction({},'owner',true,'confirmPayrollCycle',{...calendar,version:input.version})).rejects.toThrow('already recorded');
  await call('recordCommissionRunEvent',{...input,reference:'Second check',amountCents:10000});
  expect(get('PAYROLL_CYCLE',c.id).status).toBe('PAID');
});
it('retries a concurrent calendar payment without adding a monthly duplicate',async()=>{
  source('source',[125000]);await approve();const c=get('PAYROLL_CYCLE','2026-11'),report=get('PAYROLL_REPORT','2026-11:1'),batch=get('BATCH',c.batchIds[0]);
  const input={id:c.id,version:c.version,reportHash:report.contentHash,kind:'PAYMENT',batchId:batch.id,amountCents:10000,occurredOn:'2026-11-27',reference:'Concurrent check',confirmed:true};
  h.beforeCommit=()=>{seed('BATCH',{...batch,version:batch.version+1,payments:[{id:'calendar',amountCents:10000,paidOn:input.occurredOn,reference:input.reference,recordedAt:'2026-11-27T15:00:00Z',recordedBy:'owner'}]});seed('PAYROLL_CYCLE',{...c,version:c.version+1});};
  await expect(call('recordCommissionRunEvent',input)).rejects.toThrow('Transaction conflict');
  await call('recordCommissionRunEvent',input);
  expect(get('BATCH',batch.id).payments).toHaveLength(1);
});
it('does not hide separate pre-existing payment records that reused the same evidence',async()=>{
  source('source',[125000]);await approve();const c=get('PAYROLL_CYCLE','2026-11'),batch=get('BATCH',c.batchIds[0]);
  const p={amountCents:10000,paidOn:'2026-11-27',reference:'Legacy check',recordedAt:'2026-11-27T15:00:00Z',recordedBy:'owner'};
  seed('BATCH',{...batch,status:'PAID',actualPaidOn:p.paidOn,payments:[{...p,id:'calendar'},{...p,id:'monthly'}]});
  seed('PAYROLL_CYCLE',{...c,status:'PAID',paidOn:p.paidOn});
  expect((await workspace()).events.filter(e=>e.eventType==='PAYMENT')).toHaveLength(2);
});
it('allows one payroll confirmation reference for different employees without duplicating either payment',async()=>{
  seed('POLICY',{...commissionPolicy(),id:'p2',policyNumber:'POL-2',producerId:'other',producerName:'Morgan'});
  source('second',[10000],{policyId:'p2',policyNumber:'POL-2'});await approve();
  const c=get('PAYROLL_CYCLE','2026-11'),report=get('PAYROLL_REPORT','2026-11:1');
  expect(c.batchIds).toHaveLength(2);
  for(const id of c.batchIds){const b=get('BATCH',id);const input={id:c.id,version:get('PAYROLL_CYCLE',c.id).version,reportHash:report.contentHash,kind:'PAYMENT',batchId:id,amountCents:b.totalCents,occurredOn:'2026-11-27',reference:'Payroll confirmation 42',confirmed:true};await call('recordCommissionRunEvent',input);await call('recordCommissionRunEvent',input);expect(get('BATCH',id).payments).toHaveLength(1);}
  expect(get('PAYROLL_CYCLE',c.id).status).toBe('PAID');
});

it.each(['calendar-first','monthly-first'])('does not count the same 100-dollar payment twice across screens: %s',async order=>{
  source('source',[125000]);await approve();
  const c=get('PAYROLL_CYCLE','2026-11'),report=get('PAYROLL_REPORT','2026-11:1'),batchId=c.batchIds[0];
  const calendar=()=>payrollAction({},'owner',true,'confirmPayrollEmployee',{id:c.id,version:get('PAYROLL_CYCLE',c.id).version,batchId,paymentId:'calendar-payment',amountCents:10000,paidOn:'2026-11-27',paymentReference:'Check 100',confirmed:true});
  const monthly=()=>call('recordCommissionRunEvent',{id:c.id,version:get('PAYROLL_CYCLE',c.id).version,reportHash:report.contentHash,kind:'PAYMENT',batchId,amountCents:10000,occurredOn:'2026-11-27',reference:' check 100 ',confirmed:true});
  if(order==='calendar-first'){await calendar();await monthly();}else{await monthly();await calendar();}
  expect(get('BATCH',batchId).payments).toHaveLength(1);
  expect(get('BATCH',batchId).payments[0].amountCents).toBe(10000);
  expect(get('PAYROLL_CYCLE',c.id).status).toBe('APPROVED');
  expect((await workspace()).events.filter(e=>e.eventType==='PAYMENT')).toHaveLength(1);
});

it('releases a resolved submitted payroll hold with Owner evidence while retaining the frozen report',async()=>{
  await approve();const c=get('PAYROLL_CYCLE','2026-11'),report=get('PAYROLL_REPORT','2026-11:1');
  await call('recordCommissionRunEvent',{id:c.id,version:c.version,reportHash:report.contentHash,kind:'SUBMISSION',occurredOn:'2026-11-25',reference:'Submitted report',confirmed:true});
  const submitted={...get('PAYROLL_CYCLE',c.id),reviewRequired:'Policy documentation needs review'};seed('PAYROLL_CYCLE',submitted);
  await payrollAction({},'owner',true,'resolvePayrollHold',{id:c.id,version:submitted.version,reportHash:report.contentHash,reason:'Documentation resolved; HR confirmed the unchanged report',confirmed:true});
  expect(get('PAYROLL_CYCLE',c.id)).toMatchObject({submittedOn:'2026-11-25',revision:1});
  expect(get('PAYROLL_CYCLE',c.id).reviewRequired).toBeUndefined();
  expect(list('PAYROLL_HOLD_RESOLUTION')).toEqual([expect.objectContaining({cycleId:c.id,reportHash:report.contentHash,previousHold:submitted.reviewRequired,by:'owner'})]);
  expect(get('PAYROLL_REPORT',report.id)).toEqual(report);
  await call('recordCommissionRunEvent',{id:c.id,version:get('PAYROLL_CYCLE',c.id).version,reportHash:report.contentHash,kind:'PAYMENT',batchId:c.batchIds[0],amountCents:2400,occurredOn:'2026-11-27',reference:'Payroll paid',confirmed:true});
  expect(get('PAYROLL_CYCLE',c.id).status).toBe('PAID');
});

it('uses the immutable sent date after later email feedback updates',async()=>{
  await approve();const c=get('PAYROLL_CYCLE','2026-11'),report=get('PAYROLL_REPORT','2026-11:1');
  seed('PAYROLL_DELIVERY',{id:'sent',version:3,cycleId:c.id,cycleRevision:1,reportType:'PAYROLL',status:'SENT',reportHash:report.contentHash,sentAt:'2026-11-25T14:00:00Z',createdAt:'2026-11-24T14:00:00Z',updatedAt:'2026-11-30T14:00:00Z'});
  await call('recordCommissionRunEvent',{id:c.id,version:c.version,reportHash:report.contentHash,kind:'SUBMISSION',deliveryId:'sent',deliveryVersion:3,confirmed:true});
  expect(get('PAYROLL_CYCLE',c.id).submittedOn).toBe('2026-11-25');
});
it('prepares real source allocations without writing or requiring a second allocation step',async()=>{const w=await workspace();expect(w.preview).toMatchObject({totalCents:2400,pendingCount:1,issues:[]});expect(h.commit).not.toHaveBeenCalled();});
it('posts two statements sharing a policy and freezes one payroll in one atomic commit',async()=>{source('second',[10000]);await approve();expect(h.commit).toHaveBeenCalledTimes(1);expect(get('POLICY','p').entries).toHaveLength(3);expect(get('PAYROLL_CYCLE','2026-11')).toMatchObject({status:'APPROVED',totalCents:4000});expect(list('PAYROLL_REPORT')).toHaveLength(1);expect(get('INTAKE_SETTLEMENT','receipt-second').status).toBe('POSTED');});
it('retries the same approval without duplicate earnings or reports',async()=>{const w=await approve();await call('approveCommissionRun',{id:'2026-11',token:w.preview!.token,confirmed:true});expect(h.commit).toHaveBeenCalledTimes(1);expect(get('POLICY','p').entries).toHaveLength(2);});
it('does not post any financial records if the combined transaction fails',async()=>{const w=await workspace();h.fail=true;await expect(call('approveCommissionRun',{id:'2026-11',token:w.preview!.token,confirmed:true})).rejects.toThrow('transaction failure');expect(get('POLICY','p').entries).toEqual([]);expect(get('INTAKE_SETTLEMENT','receipt-source').status).toBe('RECORDED');expect(list('PAYROLL_REPORT')).toEqual([]);});
it('rejects equal-total stale policy evidence',async()=>{const w=await workspace();seed('POLICY',{...get('POLICY','p'),version:2,agreement:'New signed agreement'});await expect(call('approveCommissionRun',{id:'2026-11',token:w.preview!.token,confirmed:true})).rejects.toThrow('information changed');expect(h.commit).not.toHaveBeenCalled();});
it('guards held receipts against edits racing the final transaction',async()=>{seed('COMMISSION_DEPOSIT',{id:'deposit',version:1,status:'AWAITING_REMITTANCE',reference:'Unmatched',receivedOn:'2026-11-10',totalCents:8500,evidence:'Fictional check'});await call('holdCommissionRunItem',{id:'2026-11',version:0,kind:'deposit',itemId:'deposit',sourceVersion:1,reason:'Awaiting remittance'});const w=await workspace();h.beforeCommit=()=>seed('COMMISSION_DEPOSIT',{...get('COMMISSION_DEPOSIT','deposit'),version:2});await expect(call('approveCommissionRun',{id:'2026-11',token:w.preview!.token,confirmed:true})).rejects.toThrow('Transaction conflict');expect(get('POLICY','p').entries).toEqual([]);});
it('keeps an unmatched receipt blocked until explicitly held, retaining it in the immutable report',async()=>{seed('COMMISSION_DEPOSIT',{id:'deposit',version:1,status:'AWAITING_REMITTANCE',reference:'Unmatched',receivedOn:'2026-11-10',totalCents:8500,evidence:'Fictional check'});expect((await workspace()).preview!.issues.length).toBeGreaterThan(0);await call('holdCommissionRunItem',{id:'2026-11',version:0,kind:'deposit',itemId:'deposit',sourceVersion:1,reason:'Awaiting remittance'});await approve();expect(get('PAYROLL_REPORT','2026-11:1').cycle.heldItems).toEqual([expect.objectContaining({amountCents:8500,reason:'Awaiting remittance'})]);expect(get('COMMISSION_DEPOSIT','deposit').status).toBe('AWAITING_REMITTANCE');});
it('does not move later receipts into the selected payroll cutoff',async()=>{source('later',[100000]);seed('INTAKE_SETTLEMENT',{...get('INTAKE_SETTLEMENT','receipt-later'),receivedOn:'2026-11-25'});await approve();expect(get('PAYROLL_CYCLE','2026-11').totalCents).toBe(2400);expect(get('INTAKE_SETTLEMENT','receipt-later').status).toBe('RECORDED');});
it('requires explicit closure for a same-day cutoff and fences later receipts',async()=>{const c={...cycle(),cutoff:'2026-12-01'};seed('PAYROLL_CYCLE',c);expect((await workspace()).preview!.issues.some(i=>i.action==='schedule'&&i.message.includes('cutoff'))).toBe(true);const w=await call('commissionRunWorkspace',{id:c.id,closeToday:true}) as CommissionRunWorkspace;expect(w.preview!.issues).toEqual([]);await call('approveCommissionRun',{id:c.id,token:w.preview!.token,closeToday:true,confirmed:true});expect(get('PAYROLL_CYCLE',c.id).cutoffClosedAt).toBeDefined();});
it('prevents a group decision from overriding a renewal conflict or reusing an earlier rate decision',async()=>{
  const first=source('source',[10000],{reviewStatus:'PENDING'});
  const g=(await workspace()).groups[0];
  const evidence={carrierId:'c',policyId:'p',policyVersion:1,reviewStatus:'ELIGIBLE',note:'Checked',evidence:'Original',confirmed:true};
  await call('reviewCommissionRowGroup',{...evidence,key:g.key,rowsToken:g.token});
  const duplicate=source('second',[10000],{reviewStatus:'PENDING',raw:['POL-1','second-transaction-0','100.00','2026-01-01','RENEWAL']});
  const w=await workspace();
  expect(w.preview!.issues.some(issue=>issue.message.includes('renewal'))).toBe(true);
  expect(w.preview!.calculations.map(c=>c.intakeId)).toEqual([first.intake.id]);
  const pending=w.groups.find(group=>group.rows.some(ref=>ref.intakeId===duplicate.intake.id))!;
  await expect(call('reviewCommissionRowGroup',{...evidence,key:pending.key,rowsToken:pending.token})).rejects.toThrow(/individual statement row/);
  await expect(call('approveCommissionRun',{id:'2026-11',token:w.preview!.token,confirmed:true})).rejects.toThrow(/renewal/);
  expect(get(intakeRowsKind(duplicate.intake.id),'row0').reviewStatus).toBe('PENDING');
  expect(list('BATCH')).toHaveLength(0);
});

it('updates matching rows across statements in one confirmed group and saves a scoped alias',async()=>{source('second',[10000],{policyId:'',policyNumber:'SHORT-1',reviewStatus:'PENDING'});const first=source('source',[10000],{policyId:'',policyNumber:'SHORT-1',reviewStatus:'PENDING'});const w=await workspace(),g=w.groups.find(g=>g.key===rowDecisionKey('c',first.rows[0]))!;await call('reviewCommissionRowGroup',{carrierId:'c',key:g.key,rowsToken:g.token,policyId:'p',policyVersion:1,reviewStatus:'ELIGIBLE',note:'Confirmed carrier shortened policy number',evidence:'Original policy',confirmed:true});expect(h.commit).toHaveBeenCalledTimes(1);expect(get(intakeRowsKind('source'),'row0').policyId).toBe('p');expect(get(intakeRowsKind('second'),'row0').reviewStatus).toBe('ELIGIBLE');source('future',[12000],{policyId:'',policyNumber:'SHORT-1',reviewStatus:'PENDING'});expect((await workspace()).sources.find(s=>s.intake.id==='future')!.rows[0].suggestedPolicyId).toBe('p');});
it('keeps an alias applicable after receipts post but invalidates it for a changed agreement',()=>{const p=commissionPolicy();expect(policyFactKey(p)).toBe(policyFactKey({...p,version:9,entries:[{} as any]}));expect(policyFactKey(p)).not.toBe(policyFactKey({...p,agreement:'Revised agreement'}));});
it('rejects a changed or unconfirmed row group before saving any rows',async()=>{const s=source('source',[10000],{reviewStatus:'PENDING'}),w=await workspace(),g=w.groups[0];await expect(call('reviewCommissionRowGroup',{carrierId:'c',key:g.key,rowsToken:g.token,policyId:'p',policyVersion:1,reviewStatus:'ELIGIBLE',evidence:'Source'})).rejects.toThrow('Confirm');seed(intakeRowsKind(s.intake.id),{...s.rows[0],version:2});await expect(call('reviewCommissionRowGroup',{carrierId:'c',key:g.key,rowsToken:g.token,policyId:'p',policyVersion:1,reviewStatus:'ELIGIBLE',evidence:'Source',confirmed:true})).rejects.toThrow('changed');expect(h.commit).not.toHaveBeenCalled();});
it('records actual submission and payment separately using the fixed report, never the planned date',async()=>{await approve();const c=get('PAYROLL_CYCLE','2026-11'),report=get('PAYROLL_REPORT','2026-11:1') as PayrollReport;const base={id:c.id,version:c.version,reportHash:report.contentHash,confirmed:true};await call('recordCommissionRunEvent',{...base,kind:'SUBMISSION',occurredOn:'2026-11-25',reference:'Fictional upload confirmation'});expect(get('PAYROLL_CYCLE',c.id)).toMatchObject({status:'APPROVED',submittedOn:'2026-11-25'});const input={...base,version:get('PAYROLL_CYCLE',c.id).version,kind:'PAYMENT',batchId:c.batchIds[0],amountCents:2400,occurredOn:'2026-11-30',reference:'Fictional bank payroll confirmation'};await call('recordCommissionRunEvent',input);await call('recordCommissionRunEvent',input);expect(get('PAYROLL_CYCLE',c.id)).toMatchObject({status:'PAID',paidOn:'2026-11-30',payDate:'2026-11-27'});expect(list('PAYROLL_EVENT#'+c.id)).toHaveLength(2);expect(get('PAYROLL_REPORT',report.id).contentHash).toBe(report.contentHash);});
it('rejects payment evidence reused for another amount and future actual dates',async()=>{await approve();const c=get('PAYROLL_CYCLE','2026-11'),report=get('PAYROLL_REPORT','2026-11:1'),input={id:c.id,version:c.version,reportHash:report.contentHash,confirmed:true,kind:'PAYMENT',batchId:c.batchIds[0],amountCents:1200,occurredOn:'2026-11-30',reference:'Check-1'};await call('recordCommissionRunEvent',input);await expect(call('recordCommissionRunEvent',{...input,amountCents:500})).rejects.toThrow('different event');await expect(call('recordCommissionRunEvent',{...input,reference:'Check-2',occurredOn:'2027-01-01'})).rejects.toThrow('after it occurs');});
it('forbids replacing a submitted report and leaves supplements available',async()=>{await approve();const c=get('PAYROLL_CYCLE','2026-11'),report=get('PAYROLL_REPORT','2026-11:1');await call('recordCommissionRunEvent',{id:c.id,version:c.version,reportHash:report.contentHash,confirmed:true,kind:'SUBMISSION',occurredOn:'2026-11-25',reference:'Sent to payroll'});await expect(payrollAction({},'owner',true,'reopenPayrollCycle',{id:c.id,version:get('PAYROLL_CYCLE',c.id).version,reason:'Late statement'})).rejects.toThrow('supplemental');});
it('does not choose between multiple open runs',()=>{expect(currentRun([cycle(),{...cycle(),id:'2026-12'}])).toBeUndefined();expect(currentRun([cycle(),{...cycle(),id:'2026-12'}],'2026-12')?.id).toBe('2026-12');});
it('shows per-employee changes and keeps unchanged employees out of the differences',async()=>{const old=(await workspace()).preview!;seed('POLICY',{...get('POLICY','p'),producerBps:2000,version:2});const next=(await workspace()).preview!;expect(changedRunAmounts(old,next)).toEqual([{id:'producer',name:'Avery',before:2400,after:3000}]);});
it('denies every monthly operation to a non-Owner',async()=>{for(const op of ['commissionRunWorkspace','approveCommissionRun','reviewCommissionRowGroup','holdCommissionRunItem','recordCommissionRunEvent'])await expect(call(op,{},false)).rejects.toThrow('active Owner');expect(h.commit).not.toHaveBeenCalled();});
it('rejects duplicate source references across two unposted statements',async()=>{
  source('second',[10000],{lineRef:'source-transaction-0'});
  const w=await workspace();expect(w.preview!.issues.some(i=>i.message.includes('more than one statement'))).toBe(true);
  await expect(call('approveCommissionRun',{id:'2026-11',token:w.preview!.token,confirmed:true})).rejects.toThrow('duplicate');
  expect(h.commit).not.toHaveBeenCalled();
});
it('never allocates the same source balance to two unallocated receipts',async()=>{
  const s=source('source',[10000]);seed('INTAKE_SETTLEMENT',{...s.settlement,id:'receipt-source-2',reference:'Second receipt'});
  expect((await workspace()).preview!.issues.length).toBeGreaterThan(0);expect(h.commit).not.toHaveBeenCalled();
});
it('requires explicit policy portions for a partial receipt before any posting or approval',async()=>{
  const s=source('source',[10000,5000]);seed('INTAKE_SETTLEMENT',{...s.settlement,totalCents:5000});
  const w=await workspace();expect(w.preview!.issues.some(i=>i.message.includes('which policy rows'))).toBe(true);
  await expect(call('approveCommissionRun',{id:'2026-11',token:w.preview!.token,confirmed:true})).rejects.toThrow(/partial receipt/);
  expect(h.commit).not.toHaveBeenCalled();expect(list('BATCH')).toHaveLength(0);expect(get('POLICY','p').entries).toEqual([]);
});
it('applies an explicitly allocated partial receipt to its actual policy rate',async()=>{
  const s=source('source',[10000,5000]);seed('POLICY',{...commissionPolicy(),id:'p2',policyNumber:'POL-2',producerBps:2000});seed(intakeRowsKind('source'),{...s.rows[1],policyId:'p2',policyNumber:'POL-2'});
  seed('INTAKE_SETTLEMENT',{...s.settlement,totalCents:5000,allocations:[{rowId:'row1',amountCents:5000}]});
  const w=await approve();expect(w.preview!.totalCents).toBe(1000);expect(get(intakeRowsKind('source'),'row0').postedCents).toBe(0);expect(get(intakeRowsKind('source'),'row1').postedCents).toBe(5000);
});
it('uses a saved partial allocation and proposes only the remaining balance',async()=>{
  const s=source('source',[10000]);
  seed('INTAKE_SETTLEMENT',{...s.settlement,totalCents:4000,allocations:[{rowId:'row0',amountCents:4000}]});
  seed('INTAKE_SETTLEMENT',{...s.settlement,id:'receipt-source-2',reference:'Second receipt',totalCents:6000});
  await approve();expect(get(intakeRowsKind('source'),'row0').postedCents).toBe(10000);
  expect(get('PAYROLL_CYCLE','2026-11').totalCents).toBe(1600);
});
it('cannot approve when every receipt has been held',async()=>{
  const s=get('INTAKE_SETTLEMENT','receipt-source');
  await call('holdCommissionRunItem',{id:'2026-11',version:0,kind:'settlement',itemId:s.id,sourceVersion:s.version,reason:'Awaiting confirmation'});
  expect((await workspace()).preview!.issues.some(i=>i.action==='runs'&&i.message.includes('No employee earnings'))).toBe(true);
});
it('fences receipts arriving after the workspace source discovery',async()=>{
  const w=await workspace();h.beforeCommit=()=>seed('PAYROLL_STATE',{id:'reconciliation',version:1});
  await expect(call('approveCommissionRun',{id:'2026-11',token:w.preview!.token,confirmed:true})).rejects.toThrow('Transaction conflict');
  expect(get('POLICY','p').entries).toEqual([]);
});
it('reuses only sent evidence from the current report and rejects another revision',async()=>{
  await approve();const c=get('PAYROLL_CYCLE','2026-11'),report=get('PAYROLL_REPORT','2026-11:1');
  const d={id:'sent',version:2,cycleId:c.id,cycleRevision:1,reportType:'PAYROLL',status:'SENT',reportHash:report.contentHash,sentAt:'2026-11-25T14:00:00Z',createdAt:'2026-11-24T14:00:00Z',updatedAt:'2026-11-25T14:00:00Z'};
  seed('PAYROLL_DELIVERY',d);
  const input={id:c.id,version:c.version,kind:'SUBMISSION',reportHash:report.contentHash,deliveryId:d.id,deliveryVersion:2,confirmed:true};
  seed('PAYROLL_DELIVERY',{...d,cycleRevision:2});
  await expect(call('recordCommissionRunEvent',input)).rejects.toThrow('exact revision');
  seed('PAYROLL_DELIVERY',d);await call('recordCommissionRunEvent',input);
  expect(get('PAYROLL_CYCLE',c.id).submittedOn).toBe('2026-11-25');
});
it('does not reuse a short-number alias when the later source has no policy term',async()=>{
  const s=source('source',[10000],{policyId:'',policyNumber:'SHORT',effectiveDate:'',reviewStatus:'PENDING'});
  const g=(await workspace()).groups.find(g=>g.key===rowDecisionKey('c',s.rows[0]))!;
  await call('reviewCommissionRowGroup',{carrierId:'c',key:g.key,rowsToken:g.token,policyId:'p',policyVersion:1,reviewStatus:'ELIGIBLE',note:'Reviewed original policy term',evidence:'Original',confirmed:true});
  source('future',[10000],{policyId:'',policyNumber:'SHORT',effectiveDate:'',reviewStatus:'PENDING'});
  expect((await workspace()).sources.find(s=>s.intake.id==='future')!.rows[0].suggestedPolicyId).toBeUndefined();
});

it('flags a run that exceeds the atomic approval limit before offering approval',async()=>{source('source',Array(30).fill(10000));const w=await workspace();expect(w.preview!.issues.some(i=>i.message.includes('too many unposted'))).toBe(true);expect(h.commit).not.toHaveBeenCalled();});

it('accepts unchanged financial records in a different storage response order and freezes adjustment evidence',async()=>{
  for(const [id,amountCents] of [['a',400],['b',500]] as const){
    seed('ADJUSTMENT',{id,version:1,policyId:'p',producerId:'producer',adjustmentType:'ADDITIONAL',originalCents:0,correctedCents:amountCents,amountCents,effectiveOn:'2026-11-10',reason:'Fictional correction '+id,evidence:'Confirmed source '+id,status:'APPROVED'});
    seed('EARNING',{id:'adjustment:'+id,version:1,producerId:'producer',producerName:'Avery',policyId:'p',policyNumber:'POL-1',accountName:'Cedar HOA',transaction:'NEW',entryId:id,receivedOn:'2026-11-10',agencyCents:0,producerBps:0,amountCents,adjustmentId:id,source:'ADJUSTMENT',status:'PAYABLE'});
  }
  const a=await workspace();
  h.getMany.mockImplementation(async refs=>refs.map((r:any)=>get(r.kind,r.id)).filter(Boolean).reverse());
  h.list.mockImplementation(async k=>list(k).reverse());
  const b=await workspace();
  expect(b.preview!.token).toBe(a.preview!.token);
  await call('approveCommissionRun',{id:'2026-11',token:a.preview!.token,confirmed:true});
  expect(list('BATCH')[0].lines.find((l:any)=>l.earningId==='adjustment:a')).toMatchObject({source:'ADJUSTMENT',explanation:'Fictional correction a',evidence:'Confirmed source a'});
});
it('keeps submission and payment types after storage replaces the partition kind, including legacy history',async()=>{
  await approve();
  const c=get('PAYROLL_CYCLE','2026-11'),r=get('PAYROLL_REPORT','2026-11:1');
  await call('recordCommissionRunEvent',{id:c.id,version:c.version,kind:'SUBMISSION',occurredOn:'2026-11-23',reference:'Fictional upload',reportHash:r.contentHash,confirmed:true});
  const event=list('PAYROLL_EVENT#'+c.id)[0];
  expect(event.kind).toBe('PAYROLL_EVENT#'+c.id);
  expect((await workspace()).events[0].eventType).toBe('SUBMISSION');
  delete event.eventType;seed('PAYROLL_EVENT#'+c.id,event);
  seed('PAYROLL_EVENT#'+c.id,{...event,id:'unknown',reference:'Unrelated legacy record'});
  expect((await workspace()).events.find(e=>e.id===event.id)?.eventType).toBe('SUBMISSION');
  expect((await workspace()).events.find(e=>e.id==='unknown')?.eventType).toBe('UNKNOWN');
});
it('creates a receipt-scoped run before posting and approves only its selected receipts',async()=>{
  source('other',[100000]);
  seed('COMMISSION_DEPOSIT',{id:'unrelated',version:1,status:'AWAITING_REMITTANCE',reference:'Other payment',receivedOn:'2026-11-09',totalCents:8500,evidence:'Other'});
  const result=await call('createCommissionSourceRun',{...suggestPayrollDates('2026-11'),id:undefined,reason:'Fictional selected receipts',settlementIds:['receipt-source'],confirmed:true}) as {id:string};
  expect(get('INTAKE_SETTLEMENT','receipt-source').status).toBe('RECORDED');
  const w=await call('commissionRunWorkspace',{id:result.id}) as CommissionRunWorkspace;
  expect(w.preview).toMatchObject({totalCents:2400,pendingCount:1,issues:[]});
  await expect(payrollAction({},'owner',true,'approvePayrollCycle',{id:result.id,version:1,confirmed:true})).rejects.toThrow();
  await call('approveCommissionRun',{id:result.id,token:w.preview!.token,confirmed:true});
  expect(get('PAYROLL_CYCLE',result.id)).toMatchObject({totalCents:2400,status:'APPROVED'});
  expect(get('INTAKE_SETTLEMENT','receipt-source').status).toBe('POSTED');
  expect(get('INTAKE_SETTLEMENT','receipt-other').status).toBe('RECORDED');
  expect(get('COMMISSION_DEPOSIT','unrelated').status).toBe('AWAITING_REMITTANCE');
  expect((await call('commissionRunWorkspace',{id:result.id}) as CommissionRunWorkspace).sources.some(s=>s.intake.id==='source')).toBe(true);
  await expect(call('createCommissionSourceRun',{...suggestPayrollDates('2026-11'),id:undefined,reason:'Duplicate',settlementIds:['receipt-source'],confirmed:true})).rejects.toThrow('no unpaid');
});
it('rejects a selected receipt voided after review and keeps all sources unposted',async()=>{
  const result=await call('createCommissionSourceRun',{...suggestPayrollDates('2026-11'),id:undefined,reason:'Fictional',settlementIds:['receipt-source'],confirmed:true}) as {id:string};
  const w=await call('commissionRunWorkspace',{id:result.id}) as CommissionRunWorkspace;
  seed('INTAKE_SETTLEMENT',{...get('INTAKE_SETTLEMENT','receipt-source'),version:2,status:'VOID'});
  await expect(call('approveCommissionRun',{id:result.id,token:w.preview!.token,confirmed:true})).rejects.toThrow('changed');
  expect(get('POLICY','p').entries).toEqual([]);
});
it('uses the same token inputs when a fully posted statement has unpaid earnings',async()=>{
  await approve();
  const p=get('POLICY','p');seed('POLICY',{...p,entries:p.entries.map((e:any)=>({...e,batchId:undefined}))});
  for(const b of list('BATCH'))records.delete(key('BATCH',b.id));
  for(const r of list('PAYROLL_REPORT'))records.delete(key('PAYROLL_REPORT',r.id));
  seed('PAYROLL_CYCLE',{...cycle(),revision:2});
  const w=await workspace();expect(w.sources.some(s=>s.intake.id==='source')).toBe(true);
  expect(w.preview!.issues).toEqual([]);
  await call('approveCommissionRun',{id:'2026-11',token:w.preview!.token,confirmed:true});
  expect(get('PAYROLL_CYCLE','2026-11').totalCents).toBe(2400);
});

it('recalculates every employee from selected receipts after a policy attribution correction',async()=>{
  seed('POLICY',{...commissionPolicy(),id:'p2',policyNumber:'POL-2'});
  source('second',[10000],{policyId:'p2',policyNumber:'POL-2'});
  const {id}=await call('createCommissionSourceRun',{...suggestPayrollDates('2026-11'),reason:'Selected receipts',settlementIds:['receipt-source','receipt-second'],confirmed:true}) as {id:string};
  const before=await call('commissionRunWorkspace',{id}) as CommissionRunWorkspace;
  seed('POLICY',{...get('POLICY','p2'),version:2,producerId:'corrected',producerName:'Morgan'});
  await expect(call('approveCommissionRun',{id,token:before.preview!.token,confirmed:true})).rejects.toThrow('changed');
  const after=await call('commissionRunWorkspace',{id}) as CommissionRunWorkspace;
  expect(after.preview!.issues).toEqual([]);
  expect(after.preview!.employees).toEqual(expect.arrayContaining([
    expect.objectContaining({id:'producer',amountCents:2400}),
    expect.objectContaining({id:'corrected',amountCents:1600}),
  ]));
  await call('approveCommissionRun',{id,token:after.preview!.token,confirmed:true});
  expect(get('PAYROLL_CYCLE',id)).toMatchObject({totalCents:4000,producerIds:['corrected','producer']});
});

it('keeps the receipt selection when replacing an unpaid, unsubmitted approval',async()=>{
  const {id}=await call('createCommissionSourceRun',{...suggestPayrollDates('2026-11'),reason:'Selected receipt',settlementIds:['receipt-source'],confirmed:true}) as {id:string};
  const before=await call('commissionRunWorkspace',{id}) as CommissionRunWorkspace;
  await call('approveCommissionRun',{id,token:before.preview!.token,confirmed:true});
  const approved=get('PAYROLL_CYCLE',id);
  await payrollAction({},'owner',true,'reopenPayrollCycle',{id,version:approved.version,reason:'Review replacement'});
  expect(get('PAYROLL_CYCLE',id)).toMatchObject({revision:2,sourceSettlementIds:['receipt-source']});
  expect(get('PAYROLL_CYCLE',id).selectedEarningKeys).toBeUndefined();
  source('outside',[100000]);
  const replacement=await call('commissionRunWorkspace',{id}) as CommissionRunWorkspace;
  expect(replacement.preview).toMatchObject({totalCents:2400,pendingCount:0,issues:[]});
  await call('approveCommissionRun',{id,token:replacement.preview!.token,confirmed:true});
  expect(get('INTAKE_SETTLEMENT','receipt-outside').status).toBe('RECORDED');
});

it('uses allocated receipt rows without requiring matches for unrelated unpaid statement rows',async()=>{
  const s=source();
  seed(intakeRowsKind('source'),{...s.rows[1],policyId:'',reviewStatus:'PENDING'});
  seed('INTAKE_SETTLEMENT',{...s.settlement,totalCents:10000,allocations:[{rowId:'row0',amountCents:10000}]});
  const {id}=await call('createCommissionSourceRun',{...suggestPayrollDates('2026-11'),reason:'Partial receipt',settlementIds:['receipt-source'],confirmed:true}) as {id:string};
  const w=await call('commissionRunWorkspace',{id}) as CommissionRunWorkspace;
  expect(w.preview).toMatchObject({totalCents:1600,issues:[]});
  await call('approveCommissionRun',{id,token:w.preview!.token,confirmed:true});
  expect(get(intakeRowsKind('source'),'row1')).toMatchObject({postedCents:0,reviewStatus:'PENDING',policyId:''});
});

it('keeps a submitted report payable when a later receipt is posted in a supplement',async()=>{
  await approve();
  const c=get('PAYROLL_CYCLE','2026-11'),report=get('PAYROLL_REPORT','2026-11:1');
  await call('recordCommissionRunEvent',{id:c.id,version:c.version,kind:'SUBMISSION',occurredOn:'2026-11-23',reference:'Fictional submission',reportHash:report.contentHash,confirmed:true});
  source('later-arrival',[10000]);
  const {id}=await call('createCommissionSourceRun',{...suggestPayrollDates('2026-11'),reason:'Late carrier receipt',settlementIds:['receipt-later-arrival'],confirmed:true}) as {id:string};
  const supplement=await call('commissionRunWorkspace',{id}) as CommissionRunWorkspace;
  await call('approveCommissionRun',{id,token:supplement.preview!.token,confirmed:true});
  const submitted=get('PAYROLL_CYCLE',c.id);
  expect(submitted.reviewRequired).toBeUndefined();
  await call('recordCommissionRunEvent',{id:c.id,version:submitted.version,kind:'PAYMENT',batchId:c.batchIds[0],amountCents:2400,occurredOn:'2026-11-27',reference:'Fictional payment',reportHash:report.contentHash,confirmed:true});
  expect(get('PAYROLL_CYCLE',c.id).status).toBe('PAID');
  expect(get('PAYROLL_REPORT',report.id).contentHash).toBe(report.contentHash);
});

// Closed historical statements must not consume the active-work limit for a selected run.
function historicalSource(id:string, receivedOn='2026-11-09', policyId='p') {
  const s=source(id,[10000],{policyId,postedCents:10000});
  seed('INTAKE_SETTLEMENT',{...s.settlement,status:'POSTED',receivedOn,allocations:[{rowId:'row0',amountCents:10000}],postedRows:['row0'],statementIds:['statement-'+id]});
  const p=get('POLICY',policyId);
  seed('POLICY',{...p,entries:[...p.entries,{id:'entry-'+id,kind:'RECEIPT',receivedOn,statementId:'statement-'+id,lineRef:id,agencyCents:10000,producerCents:1600,eligible:true,eligibilityNote:'Reviewed source'}]});
  return s;
}
it.each(['receipt','earning','producer','cutoff'] as const)('scopes historical source links for a %s-selected run',async scope=>{
  const s=source();seed('INTAKE_SETTLEMENT',{...s.settlement,status:'VOID'});seed('STATEMENT_INTAKE',{...s.intake,status:'CANCELLED'});
  seed('POLICY',{...commissionPolicy(),id:'other-policy',producerId:'other',producerName:'Morgan'});
  historicalSource('selected');
  for(let i=0;i<101;i++)historicalSource('unrelated-'+i,scope==='cutoff'?'2026-11-25':'2026-11-09',scope==='producer'?'other-policy':'p');
  seed('PAYROLL_CYCLE',{...cycle(),...(scope==='receipt'?{sourceSettlementIds:['receipt-selected']}:scope==='earning'?{selectedEarningKeys:[payrollRowKey({policyId:'p',entryId:'entry-selected'})]}:scope==='producer'?{producerIds:['producer']}:{})});
  const w=await workspace();
  expect(w.sources.map(s=>s.intake.id)).toEqual(['selected']);
  expect(w.preview).toMatchObject({agencyCents:10000,totalCents:1600,issues:[]});
  await call('approveCommissionRun',{id:'2026-11',token:w.preview!.token,confirmed:true});
  expect(get('PAYROLL_CYCLE','2026-11').totalCents).toBe(1600);
});
it('keeps receipt totals when an additional compensation adjustment references the same entry',async()=>{
  const s=source();seed('INTAKE_SETTLEMENT',{...s.settlement,status:'VOID'});seed('STATEMENT_INTAKE',{...s.intake,status:'CANCELLED'});
  historicalSource('selected');
  seed('ADJUSTMENT',{id:'extra',version:1,policyId:'p',producerId:'producer',adjustmentType:'ADDITIONAL',originalCents:0,correctedCents:400,amountCents:400,effectiveOn:'2026-11-10',reason:'Approved additional compensation',evidence:'Confirmed record',status:'APPROVED'});
  const p=get('POLICY','p');seed('POLICY',{...p,entries:p.entries.map((e:any)=>({...e,id:'0-receipt'}))});
  seed('EARNING',{id:'adjustment:extra',version:1,producerId:'producer',producerName:'Avery',policyId:'p',policyNumber:'POL-1',accountName:'Cedar HOA',transaction:'NEW',entryId:'0-receipt',receivedOn:'2026-11-10',agencyCents:0,producerBps:0,amountCents:400,adjustmentId:'extra',source:'ADJUSTMENT',status:'PAYABLE'});
  const w=await workspace();expect(w.preview).toMatchObject({agencyCents:10000,totalCents:2000,issues:[]});
  expect(w.preview!.calculations).toHaveLength(2);
});
it('preserves invalid extracted dates and blocks group confirmation before any writes',async()=>{
  const s=source('source',[10000],{effectiveDate:'',importIssue:'Invalid effective date: 02/30/26',reviewStatus:'PENDING'});
  const g=(await workspace()).groups.find(g=>g.key===rowDecisionKey('c',s.rows[0]))!;
  await expect(call('reviewCommissionRowGroup',{carrierId:'c',key:g.key,rowsToken:g.token,policyId:'p',policyVersion:1,reviewStatus:'ELIGIBLE',evidence:'Original PDF',confirmed:true})).rejects.toThrow('Resolve import warnings in the statement editor');
  expect(h.commit).not.toHaveBeenCalled();
  expect(get(intakeRowsKind('source'),'row0')).toMatchObject({effectiveDate:'',importIssue:'Invalid effective date: 02/30/26',reviewStatus:'PENDING'});
});
it('allows the remaining payment on a partially paid held run without changing its report',async()=>{
  await approve();const c=get('PAYROLL_CYCLE','2026-11'),report=get('PAYROLL_REPORT','2026-11:1');
  const input={id:c.id,version:c.version,reportHash:report.contentHash,confirmed:true,kind:'PAYMENT',batchId:c.batchIds[0],amountCents:1200,occurredOn:'2026-11-30',reference:'First partial payment'};
  await call('recordCommissionRunEvent',input);
  const held={...get('PAYROLL_CYCLE',c.id),reviewRequired:'A later policy review requires a supplement',version:4};seed('PAYROLL_CYCLE',held);
  await expect(call('recordCommissionRunEvent',{...input,version:held.version,kind:'SUBMISSION',batchId:undefined,reference:'Held submission'})).rejects.toThrow('outstanding reviews');
  await call('recordCommissionRunEvent',{...input,version:held.version,reference:'Remaining payment'});
  expect(get('PAYROLL_CYCLE',c.id)).toMatchObject({status:'PAID',reviewRequired:held.reviewRequired});
  expect(get('BATCH',c.batchIds[0]).payments).toHaveLength(2);
  expect(get('PAYROLL_REPORT',report.id)).toEqual(report);
});
it('still blocks the first payment when an unpaid run requires review',async()=>{
  await approve();const c=get('PAYROLL_CYCLE','2026-11'),report=get('PAYROLL_REPORT','2026-11:1');
  seed('PAYROLL_CYCLE',{...c,reviewRequired:'Resolve the outstanding policy review'});h.commit.mockClear();
  await expect(call('recordCommissionRunEvent',{id:c.id,version:c.version,reportHash:report.contentHash,confirmed:true,kind:'PAYMENT',batchId:c.batchIds[0],amountCents:2400,occurredOn:'2026-11-30',reference:'First payment'})).rejects.toThrow('outstanding policy review');
  expect(h.commit).not.toHaveBeenCalled();expect(list('PAYROLL_EVENT#'+c.id)).toEqual([]);
});
it('batches source transaction claims and preserves stale-claim guards',async()=>{
  const transactionKey=createHash('sha256').update('c|source-transaction-0').digest('hex');
  seed('INTAKE_TRANSACTION',{id:transactionKey,version:1,intakeId:'source',rowId:'row0'});
  const w=await workspace();expect(w.preview!.issues).toEqual([]);
  expect(h.get.mock.calls.some(([kind])=>['INTAKE_TRANSACTION','CARRIER_TRANSACTION'].includes(kind))).toBe(false);
  for(const kind of ['INTAKE_TRANSACTION','CARRIER_TRANSACTION'])expect(h.getMany.mock.calls.filter(([refs])=>refs.some((r:any)=>r.kind===kind))).toEqual([[expect.arrayContaining([expect.objectContaining({kind,id:transactionKey})])]]);
  h.beforeCommit=()=>seed('INTAKE_TRANSACTION',{id:transactionKey,version:2,intakeId:'source',rowId:'row0'});
  await expect(call('approveCommissionRun',{id:'2026-11',token:w.preview!.token,confirmed:true})).rejects.toThrow('Transaction conflict');
  expect(get('POLICY','p').entries).toEqual([]);
});
it.each(['INTAKE_TRANSACTION','CARRIER_TRANSACTION'])('rejects a conflicting batched %s claim',async kind=>{
  const id=createHash('sha256').update('c|source-transaction-0').digest('hex');
  seed(kind,{id,version:1,intakeId:'other',rowId:'another'});
  expect((await workspace()).preview!.issues.some(i=>i.message.includes('already associated'))).toBe(true);
  expect(h.commit).not.toHaveBeenCalled();
});
it('loads independent statement partitions with bounded concurrency and batches settlement hydration',async()=>{
  for(let i=0;i<11;i++)source('more-'+i,[10000]);
  let active=0,peak=0;
  h.list.mockImplementation(async kind=>{
    if(!kind.startsWith('INTAKE_ROWS#')&&!kind.startsWith('INTAKE_SETTLEMENTS#'))return list(kind);
    active++;peak=Math.max(peak,active);await Promise.resolve();active--;return list(kind);
  });
  const w=await workspace();expect(w.sources).toHaveLength(12);expect(peak).toBeGreaterThan(1);expect(peak).toBeLessThanOrEqual(10);
  const hydrations=h.getMany.mock.calls.filter(([refs])=>refs.length&&refs.every((r:any)=>r.kind==='INTAKE_SETTLEMENT'));
  // Two active-index readers and one batched hydration for all statement histories.
  expect(hydrations).toHaveLength(3);expect(hydrations.every(([refs])=>refs.length===12)).toBe(true);
});
it('fails closed when a batched authoritative settlement is missing or belongs to another statement',async()=>{
  seed('INTAKE_SETTLEMENTS#source',{id:'missing'});
  await expect(workspace()).rejects.toThrow('lookup records are incomplete');
  records.delete(key('INTAKE_SETTLEMENTS#source','missing'));
  seed('INTAKE_SETTLEMENTS#source',{id:'receipt-other'});
  seed('INTAKE_SETTLEMENT',{...get('INTAKE_SETTLEMENT','receipt-source'),id:'receipt-other',intakeId:'other',status:'POSTED'});
  await expect(workspace()).rejects.toThrow('references require repair');
});

it('browses posted unpaid receipts independently of approval scope in bounded pages',async()=>{
  for(let i=0;i<103;i++)historicalSource('history-'+String(i).padStart(3,'0'));
  h.page.mockImplementation(async(kind,cursor,limit)=>{
    const all=list(kind).sort((a,b)=>a.id.localeCompare(b.id)),start=Number(cursor??0),items=all.slice(start,start+limit);
    return {items,...(start+limit<all.length?{cursor:String(start+limit)}:{})};
  });
  const seen:string[]=[];let cursor:string|undefined;
  do {
    h.getMany.mockClear();
    const result=await call('commissionRunReceiptChoices',cursor?{cursor}:{}) as CommissionRunReceiptPage;
    expect(result.choices.length).toBeLessThanOrEqual(25);
    expect(h.getMany.mock.calls.filter(([refs])=>refs.some((r:any)=>r.kind==='STATEMENT_INTAKE')).every(([refs])=>refs.length<=25)).toBe(true);
    seen.push(...result.choices.map(r=>r.id));cursor=result.cursor;
  } while(cursor);
  expect(new Set(seen).size).toBe(104);expect(seen).toContain('receipt-history-102');
  expect(h.page.mock.calls.every(([kind,,limit])=>kind==='INTAKE_SETTLEMENT'&&limit===25)).toBe(true);
  expect(h.list.mock.calls.some(([kind])=>['POLICY','STATEMENT_INTAKE','INTAKE_SETTLEMENT','BATCH','PAYROLL_CYCLE','EARNING'].includes(kind))).toBe(false);
  expect(h.commit).not.toHaveBeenCalled();
  seed('PAYROLL_CYCLE',{...cycle(),id:'2026-12'});
  expect((await call('commissionRunWorkspace') as CommissionRunWorkspace).sources.map(s=>s.intake.id)).toEqual(['source']);
  const result=await call('createCommissionSourceRun',{...suggestPayrollDates('2026-11'),reason:'Selected historical receipt',settlementIds:['receipt-history-102'],confirmed:true}) as {id:string};
  expect(get('PAYROLL_CYCLE',result.id).sourceSettlementIds).toEqual(['receipt-history-102']);
});
it('keeps paging past fully reserved or void receipts without treating an empty page as the end',async()=>{
  historicalSource('reserved');historicalSource('later-unpaid');
  const p=get('POLICY','p');seed('POLICY',{...p,entries:p.entries.map((e:any)=>e.id==='entry-reserved'?{...e,batchId:'reserved-batch'}:e)});
  h.page.mockImplementation(async(_kind,cursor)=>cursor?{items:[get('INTAKE_SETTLEMENT','receipt-later-unpaid')]}:{items:[get('INTAKE_SETTLEMENT','receipt-reserved'),{...get('INTAKE_SETTLEMENT','receipt-source'),status:'VOID'}],cursor:'next'});
  expect(await call('commissionRunReceiptChoices')).toEqual({ok:true,choices:[],cursor:'next'});
  expect(await call('commissionRunReceiptChoices',{cursor:'next'})).toMatchObject({choices:[{id:'receipt-later-unpaid',statementReference:'later-unpaid'}]});
});
it('offers a shared receipt while any employee portion is unpaid and removes it when all portions are reserved',async()=>{
  historicalSource('shared');
  const p=get('POLICY','p'),entry=p.entries[0];
  seed('POLICY',{...p,entries:[{...entry,allocationId:'split'}],allocations:[{id:'split',participants:[{producerId:'producer'},{producerId:'other'}]}]});
  for(const producerId of ['producer','other'])seed('EARNING',{id:receiptEarningId('p',entry.id,producerId),version:1,policyId:'p',entryId:entry.id,producerId,producerName:producerId,policyNumber:'POL-1',accountName:'Cedar HOA',transaction:'NEW',receivedOn:'2026-11-09',agencyCents:10000,producerBps:1600,amountCents:800,source:'SHARED_RECEIPT',status:'PAYABLE',...(producerId==='producer'?{batchId:'reserved'}:{})});
  h.page.mockResolvedValue({items:[get('INTAKE_SETTLEMENT','receipt-shared')]});
  expect((await call('commissionRunReceiptChoices') as CommissionRunReceiptPage).choices.map(r=>r.id)).toEqual(['receipt-shared']);
  const id=receiptEarningId('p',entry.id,'other');seed('EARNING',{...get('EARNING',id),batchId:'reserved-other'});
  expect((await call('commissionRunReceiptChoices') as CommissionRunReceiptPage).choices).toEqual([]);
});
it('rejects unauthorized receipt browsing and incomplete authoritative page records',async()=>{
  await expect(call('commissionRunReceiptChoices',{},false)).rejects.toThrow('active Owner');expect(h.page).not.toHaveBeenCalled();
  historicalSource('posted');h.page.mockResolvedValue({items:[get('INTAKE_SETTLEMENT','receipt-posted')]});
  records.delete(key('POLICY','p'));
  await expect(call('commissionRunReceiptChoices')).rejects.toThrow('policy is missing');
  records.delete(key('STATEMENT_INTAKE','posted'));
  await expect(call('commissionRunReceiptChoices')).rejects.toThrow('missing its statement');
  expect(h.commit).not.toHaveBeenCalled();
});

it('keeps a fresh statement row confirmation after an older group decision and allocation',async()=>{
  source('source',[10000]);await savedDecision();
  const policy={...commissionPolicy(),version:2,agreement:'Revised documented agreement'};seed('POLICY',policy);
  expect((await workspace()).sources[0].rows[0].reviewStatus).toBe('PENDING');
  const old=get(intakeRowsKind('source'),'row0');
  await intakeAction({},'owner','saveIntakeRows',{id:'source',version:1,confirmed:true,rows:[{...old,reviewedPolicyFact:'forged'}]});
  expect(get(intakeRowsKind('source'),'row0').reviewedPolicyFact).toBe(policyFactKey(policy));
  const receipt=get('INTAKE_SETTLEMENT','receipt-source');seed('INTAKE_SETTLEMENT',{...receipt,allocations:[{rowId:old.id,amountCents:10000}]});
  expect((await workspace()).sources[0].rows[0].reviewStatus).toBe('ELIGIBLE');
  expect((await workspace()).preview!.issues).toEqual([]);
  seed('POLICY',{...policy,version:3,agreement:'Another changed agreement'});
  expect((await workspace()).sources[0].rows[0]).toMatchObject({reviewStatus:'PENDING',previousPolicyFact:policyFactKey(policy)});
});
it('reconfirms already allocated rows through financial review without changing their allocation',async()=>{
  source('source',[10000]);await savedDecision();
  const oldPolicy=commissionPolicy();
  seed(intakeRowsKind('source'),{...get(intakeRowsKind('source'),'row0'),reviewedPolicyFact:policyFactKey(oldPolicy)});
  const policy={...oldPolicy,version:2,agreement:'Reviewed replacement agreement'};seed('POLICY',policy);
  const s=get('INTAKE_SETTLEMENT','receipt-source'),allocations=[{rowId:'row0',amountCents:10000}];
  seed('INTAKE_SETTLEMENT',{...s,allocations});
  const input={id:'source',settlementId:s.id,version:s.version,allocations};
  const preview=await intakeAction({},'owner','previewIntakeSettlement',input) as any;
  expect((await workspace()).sources[0].rows[0].reviewStatus).toBe('PENDING');
  await intakeAction({},'owner','allocateIntakeSettlement',{...input,previewToken:preview.token,confirmed:true});
  expect(get('INTAKE_SETTLEMENT',s.id).allocations).toEqual(allocations);
  expect((await workspace()).sources[0].rows[0].reviewStatus).toBe('ELIGIBLE');
  expect(list('EARNING')).toEqual([]);expect(list('BATCH')).toEqual([]);
  seed('POLICY',{...policy,version:3,producerBps:1500});
  expect((await workspace()).sources[0].rows[0].reviewStatus).toBe('PENDING');
});
it('stores current policy facts for every explicitly reviewed group row',async()=>{
  const s=source('source',[10000],{reviewStatus:'PENDING'}),w=await workspace(),g=w.groups[0];
  await call('reviewCommissionRowGroup',{carrierId:'c',key:g.key,rowsToken:g.token,policyId:'p',policyVersion:1,reviewStatus:'ELIGIBLE',evidence:'Verified original',confirmed:true});
  expect(get(intakeRowsKind(s.intake.id),'row0').reviewedPolicyFact).toBe(policyFactKey(commissionPolicy()));
});

it('rejects a policy edit racing an explicit row confirmation without partial writes',async()=>{
  source('source',[10000]);
  const before=get(intakeRowsKind('source'),'row0');
  h.beforeCommit=()=>seed('POLICY',{...commissionPolicy(),version:2,producerBps:1500});
  await expect(intakeAction({},'owner','saveIntakeRows',{id:'source',version:1,confirmed:true,rows:[before]})).rejects.toThrow('Transaction conflict');
  expect(get(intakeRowsKind('source'),'row0')).toEqual(before);
});

it('returns receipt pages accepted by the CRM response decoder',async()=>{
  const populated=await call('commissionRunReceiptChoices');
  expect(decodeApiRecord({data:JSON.stringify(populated)},{fallback:'Commission request failed.'})).toMatchObject({ok:true,choices:[expect.objectContaining({id:'receipt-source'})]});
  h.page.mockResolvedValue({items:[],cursor:'next'});
  const empty=await call('commissionRunReceiptChoices');
  expect(decodeApiRecord({data:JSON.stringify(empty)},{fallback:'Commission request failed.'})).toEqual({ok:true,choices:[],cursor:'next'});
});

it('excludes the seven already-paid November lines on every December recalculation',async()=>{
  // Seven fictional receipts test that a recorded payment stays closed across later runs.
  seed('POLICY',{...commissionPolicy(),producerBps:1000});
  source('source',[70000,70000,70000,70000,70000,76500,76500]);
  const reviewed=await approve();
  expect(reviewed.preview!.totalCents).toBe(50300);
  expect(reviewed.preview!.calculations).toHaveLength(7);
  const run=get('PAYROLL_CYCLE','2026-11');
  const report=get('PAYROLL_REPORT','2026-11:1') as PayrollReport;
  const base={id:run.id,reportHash:report.contentHash,confirmed:true};
  await call('recordCommissionRunEvent',{...base,version:run.version,kind:'SUBMISSION',occurredOn:'2026-11-23',reference:'Historical submission'});
  const payment={...base,version:get('PAYROLL_CYCLE',run.id).version,kind:'PAYMENT',batchId:run.batchIds[0],amountCents:50300,occurredOn:'2026-11-27',reference:'Historical confirmation'};
  await call('recordCommissionRunEvent',payment);
  await call('recordCommissionRunEvent',payment);
  expect(get('PAYROLL_CYCLE',run.id).status).toBe('PAID');
  expect(list('PAYROLL_EVENT#'+run.id)).toHaveLength(2);
  for(const month of ['2026-10','2026-11']) seed('PAYROLL_CYCLE',{...cycle(),...suggestPayrollDates(month),id:'unused-'+month,status:'CANCELLED'});
  seed('PAYROLL_CYCLE',{...cycle(),...suggestPayrollDates('2026-12')});
  vi.setSystemTime(new Date('2026-12-21T15:00:00Z'));
  const december=()=>call('commissionRunWorkspace',{id:'2026-12'}) as Promise<CommissionRunWorkspace>;
  const opened=await december();
  expect(currentRun(opened.payroll.cycles)?.id).toBe('2026-12');
  expect(opened.preview).toMatchObject({calculations:[],totalCents:0});
  source('fresh',[10000]);
  for(const preview of [(await december()).preview!, (await december()).preview!]) {
    expect(preview).toMatchObject({totalCents:1000,issues:[]});
    expect(preview.calculations.map(line=>line.intakeId)).toEqual(['fresh']);
    expect(runReceiptSummary(await december(),currentRun(opened.payroll.cycles)!)).toMatchObject({totalCents:10000,agencyOnlyCents:0});
  }
  expect(get('PAYROLL_REPORT',report.id)).toEqual(report);
  expect(list('BATCH')).toHaveLength(1);
  expect(list('PAYROLL_DELIVERY')).toEqual([]);
});

it('keeps the owner receipt and its evidence while a 20% policy pays no employee commission on that receipt',async()=>{
  const policy={...commissionPolicy(),id:'owner-policy',policyNumber:'DEMO-OWNER',producerBps:2000};
  seed('POLICY',policy);
  const owner=source('agency-only',[71240],{policyNumber:policy.policyNumber,policyId:policy.id,reviewStatus:'PENDING',note:''});
  const group=(await workspace()).groups.find(g=>g.rows.some(r=>r.intakeId===owner.intake.id))!;
  await call('reviewCommissionRowGroup',{carrierId:'c',key:group.key,rowsToken:group.token,policyId:policy.id,policyVersion:policy.version,
    reviewStatus:'INELIGIBLE',note:'Owner-written business. No employee commission.',evidence:'Original statement',confirmed:true});
  const reviewed=await approve();
  expect(reviewed.preview!.totalCents).toBe(2400); // Only the unrelated, ordinary $150 receipt at 16%.
  expect(reviewed.preview!.calculations.every(line=>line.intakeId==='source')).toBe(true);
  expect(get('INTAKE_SETTLEMENT',owner.settlement.id)).toMatchObject({status:'POSTED',totalCents:71240,evidence:owner.settlement.evidence});
  expect(get('POLICY',policy.id)).toMatchObject({producerId:policy.producerId,producerBps:2000,entries:[{agencyCents:71240,producerCents:0,eligible:false}]});
  expect(list('BATCH')).toHaveLength(1);
  expect(list('PAYROLL_DELIVERY')).toEqual([]);
});

it('reconciles five statements, the receipt cutoff and line-level rounding without a second deposit',async()=>{
  // Synthetic sources use the walkthrough's amounts with separate policies and no client data.
  seed('PAYROLL_CYCLE',{...cycle(),...suggestPayrollDates('2026-12')});
  vi.setSystemTime(new Date('2026-12-21T15:00:00Z'));
  const inputs=[
    source('source',[4306,13149,36234]),
    source('second',[21386]),
    source('third',[51231,36218,543296]),
    source('fourth',[83915]),
    source('owner',[71240],{reviewStatus:'INELIGIBLE',note:'Owner-written business. No employee commission.'}),
  ];
  for(const {intake,rows,settlement} of inputs) {
    for (const row of rows) {
      const policyId=intake.id+'-'+row.id,policyNumber='TEST-'+policyId;
      seed('POLICY',{...commissionPolicy(),id:policyId,policyNumber,accountId:policyId,producerBps:intake.id==='owner'?2000:1000});
      seed(intakeRowsKind(intake.id),{...row,policyId,policyNumber});
    }
    seed('INTAKE_SETTLEMENT',{...settlement,receivedOn:intake.id==='fourth'?'2026-11-25':'2026-12-16'});
  }
  const third=inputs[2].settlement;
  const december=()=>call('commissionRunWorkspace',{id:'2026-12'}) as Promise<CommissionRunWorkspace>;
  seed('INTAKE_SETTLEMENT',{...third,receivedOn:'2026-12-21'});
  const later=await december();
  expect(later.payroll.cycles.find(c=>c.id==='2026-12')?.cutoff).toBe('2026-12-18');
  expect(later.preview).toMatchObject({agencyCents:158990,totalCents:15900,issues:[]});
  seed('INTAKE_SETTLEMENT',{...third,receivedOn:'2026-12-18'});
  const current=await december(), preview=current.preview!;
  const active=current.payroll.cycles.find(c=>c.id==='2026-12')!;
  expect(runReceiptSummary(later,active)).toMatchObject({totalCents:230230,blockedCents:0,agencyOnlyCents:71240});
  expect(runReceiptSummary(current,active)).toMatchObject({totalCents:860975,blockedCents:0,agencyOnlyCents:71240});
  expect(runRoundingComparison(preview.calculations)).toEqual({total:78975,once:78974,difference:1,producerBps:1000,count:8});
  expect(runRoundingComparison([...preview.calculations,{...preview.calculations[0],source:'ADJUSTMENT'}])).toBeUndefined();
  expect(preview).toMatchObject({agencyCents:789735,totalCents:78975,issues:[]});
  expect(preview.calculations).toHaveLength(8);
  expect(inputs.map(entry=>preview.calculations.filter(line=>line.intakeId===entry.intake.id)
    .reduce((total,line)=>total+line.amountCents,0))).toEqual([5369,2139,63075,8392,0]);
  expect(preview.totalCents-Math.round(preview.agencyCents/10)).toBe(1);
  await call('approveCommissionRun',{id:'2026-12',token:preview.token,confirmed:true});
  expect(list('INTAKE_SETTLEMENT')).toHaveLength(5);
  expect(list('INTAKE_SETTLEMENT').filter(r=>r.status==='POSTED').reduce((n,r)=>n+r.totalCents,0)).toBe(860975);
  expect(list('BATCH').map(b=>b.totalCents)).toEqual([78975]);
  expect(list('PAYROLL_DELIVERY')).toEqual([]);
});

it('identifies the source row that reuses a previously claimed reference and recalculates after correction',async()=>{
  const details=source('correctable',[51231,36218,543296]);
  const row=details.rows[1];
  const claimId=createHash('sha256').update('c|'+row.lineRef.toLowerCase()).digest('hex');
  seed('INTAKE_TRANSACTION',{id:claimId,version:1,intakeId:'prior',rowId:'prior-line'});
  const blockedWorkspace=await workspace(),blocked=blockedWorkspace.preview!;
  expect(runReceiptSummary(blockedWorkspace,cycle())).toMatchObject({totalCents:645745,blockedCents:630745,agencyOnlyCents:0});
  expect(blocked.issues).toContainEqual(expect.objectContaining({intakeId:'correctable',settlementId:'receipt-correctable',rowId:row.id,field:'reference',
    conflict:{intakeId:'prior',rowId:'prior-line',reference:row.lineRef}}));
  expect(blocked.agencyCents).toBe(15000);
  expect(h.commit).not.toHaveBeenCalled();
  await intakeAction({},'owner','saveIntakeRows',{id:'correctable',version:1,confirmed:true,rows:[{...row,lineRef:'verified-corrected-reference'}]});
  const corrected=(await workspace()).preview!;
  expect(corrected.issues).toEqual([]);
  expect(corrected.agencyCents).toBe(15000+630745);
  expect(get('INTAKE_SETTLEMENT',details.settlement.id)).toEqual(details.settlement);
  expect(get('INTAKE_TRANSACTION',claimId).intakeId).toBe('prior');
});

it('leaves previously reviewed owner and employee receipts alone when a new row needs a decision',async()=>{
  const owner=source('owner-only',[71240],{reviewStatus:'INELIGIBLE',note:'Owner-written business. No employee commission.'});
  const pending=source('pending',[10000],{reviewStatus:'PENDING',note:''});
  const original=get(intakeRowsKind('source'),'row0');
  const group=(await workspace()).groups.find(g=>g.key===rowDecisionKey('c',pending.rows[0]))!;
  expect(group.rows).toEqual([{intakeId:'pending',rowId:'row0'}]);
  await call('reviewCommissionRowGroup',{carrierId:'c',key:group.key,rowsToken:group.token,policyId:'p',policyVersion:1,
    reviewStatus:'ELIGIBLE',evidence:'Original statement',confirmed:true});
  expect(get(intakeRowsKind('owner-only'),'row0')).toEqual(owner.rows[0]);
  expect(get(intakeRowsKind('source'),'row0')).toEqual(original);
  expect(get(intakeRowsKind('pending'),'row0').reviewStatus).toBe('ELIGIBLE');
  const next=await workspace();
  expect(next.preview!.totalCents).toBe(4000);
  expect(next.groups).toHaveLength(0);
});
it.each(['CARRIER_TRANSACTION','INTAKE_TRANSACTION'])('checks existing %s reference claims on group confirmation',async kind=>{
  source('pending',[10000],{reviewStatus:'PENDING',note:''});
  const group=(await workspace()).groups.find(g=>g.rows.some(r=>r.intakeId==='pending'))!;
  seed(kind,{id:createHash('sha256').update('c|pending-transaction-0').digest('hex'),intakeId:'earlier',rowId:'another',version:1});
  await expect(call('reviewCommissionRowGroup',{carrierId:'c',key:group.key,rowsToken:group.token,policyId:'p',policyVersion:1,
    reviewStatus:'ELIGIBLE',evidence:'Original statement',confirmed:true})).rejects.toThrow(/pending-transaction-0.*already linked/);
  expect(h.commit).not.toHaveBeenCalled();
  expect(get(intakeRowsKind('pending'),'row0').reviewStatus).toBe('PENDING');
});

it('explains the agency-only portion of a mixed receipt before allocation is saved',async()=>{
  const mixed=source('source',[10000,71240]);
  seed(intakeRowsKind('source'),{...mixed.rows[1],reviewStatus:'INELIGIBLE',note:'Owner-written business. No employee commission.'});
  const w=await workspace();
  expect(w.preview).toMatchObject({agencyCents:10000,totalCents:1600,issues:[]});
  expect(runReceiptSummary(w,cycle())).toMatchObject({totalCents:81240,agencyOnlyCents:71240,blockedCents:0});
  expect(get('INTAKE_SETTLEMENT',mixed.settlement.id).allocations).toEqual([]);
});

it('blocks a receipt when a carrier ID is reused under a new reference in the monthly run',async()=>{
  source('second',[21386],{lineRef:'corrected',sourceDetails:{transactionId:'source-transaction-0'}});
  const w=await workspace();
  expect(w.preview!.issues).toContainEqual(expect.objectContaining({field:'reference',rowId:'row0'}));
  await expect(call('approveCommissionRun',{id:'2026-11',token:w.preview!.token,confirmed:true})).rejects.toThrow('duplicate');
  expect(h.commit).not.toHaveBeenCalled();
});
it('reserves the original transaction ID even after monthly approval with an edited reference',async()=>{
  source('second',[21386],{lineRef:'TX-EDIT',sourceDetails:{transactionId:'TX-OLD'}});
  await approve();
  for(const id of ['tx-edit','tx-old'])expect(get('INTAKE_TRANSACTION',createHash('sha256').update('c|'+id).digest('hex'))).toMatchObject({intakeId:'second',rowId:'row0'});
});
it('separates decision groups for different insureds with the same number and term',async()=>{
  source('first-insured',[10000],{policyId:'',reviewStatus:'PENDING',sourceDetails:{insured:'Oak Ridge'}});
  source('second-insured',[10000],{policyId:'',reviewStatus:'PENDING',sourceDetails:{insured:'Pine Hill'}});
  expect((await workspace()).groups.map(group=>group.rows.length)).toEqual([1,1]);
});

it('links the original statement when a renamed carrier ID conflicts with an earlier reconciliation',async()=>{
  source('later',[9000],{lineRef:'local-reference',sourceDetails:{transactionId:'REAL-1'}});
  seed('CARRIER_TRANSACTION',{id:createHash('sha256').update('c|real-1').digest('hex'),version:1,statementId:'original-statement'});
  const w=await workspace();
  expect(w.preview!.issues).toContainEqual(expect.objectContaining({rowId:'row0',field:'reference',
    conflict:{reference:'REAL-1',statementId:'original-statement'}}));
  expect(h.commit).not.toHaveBeenCalled();
});

it('records the earlier term once with evidence and reviewer, and never carries the exception to the next receipt',async()=>{
  const policy={...commissionPolicy(),effectiveDate:'2026-07-20',producerBps:1000,
    assignment:{id:'one',planId:'plan',planVersion:1,planName:'New business',planReference:'Signed plan',from:'2026-10-05'}};
  seed('POLICY',policy);
  const pending={effectiveDate:policy.effectiveDate,reviewStatus:'PENDING' as const,note:''};
  const first=source('source',[51231],pending);
  const group=(await workspace()).groups[0];
  const input={carrierId:'c',key:group.key,rowsToken:group.token,policyId:'p',policyVersion:1,
    reviewStatus:'ELIGIBLE',evidence:'Signed direction for this receipt',confirmed:true};
  await expect(call('reviewCommissionRowGroup',input)).rejects.toThrow('earlier policy start');
  const note='Earlier policy start accepted for this one receipt';
  await call('reviewCommissionRowGroup',{...input,note});
  expect(get(intakeRowsKind('source'),'row0')).toMatchObject({
    reviewedBy:'owner',reviewedAt:expect.any(String),reviewEvidence:input.evidence,note,reviewStatus:'ELIGIBLE'});
  const reviewed=await workspace();
  expect(reviewed.groups).toHaveLength(0);
  expect(reviewed.preview!.totalCents).toBe(5123);
  expect(get('POLICY','p').assignment.from).toBe('2026-10-05');
  expect(list('COMMISSION_ROW_DECISION')).toHaveLength(0);
  seed('COMMISSION_ROW_DECISION',{id:'legacy',version:1,key:rowDecisionKey('c',first.rows[0]),policyId:'p',
    policyFact:policyFactKey(policy),reviewStatus:'ELIGIBLE',note,evidence:input.evidence});
  source('later',[20000],pending);
  const next=await workspace();
  expect(next.groups[0].rows).toEqual([{intakeId:'later',rowId:'row0'}]);
  expect(next.sources.find(s=>s.intake.id==='later')!.rows[0]).toMatchObject({reviewStatus:'PENDING',note:''});
});
it('does not group rows pinned to different tracked policies or without a term',async()=>{
  source('source',[10000],{reviewStatus:'PENDING'});
  seed('POLICY',{...commissionPolicy(),id:'second',accountId:'elsewhere'});
  source('different',[10000],{reviewStatus:'PENDING',policyId:'second'});
  source('incomplete',[10000,5000],{reviewStatus:'PENDING',effectiveDate:''});
  const groups=(await workspace()).groups;
  expect(groups).toHaveLength(4);
  expect(groups.every(g=>g.rows.length===1)).toBe(true);
});

it('replays the two-line staging payroll, duplicate $4 and remaining $7.91 without reopening a paid statement',async()=>{
  seed('POLICY',{...commissionPolicy(),producerBps:1000});
  source('source',[8405,3505]);
  const {preview}=await approve();
  expect(preview).toMatchObject({agencyCents:11910,totalCents:1191});
  expect(policyRounding(preview!.calculations)).toMatchObject([{total:1191,agency:11910,separate:1192}]);
  expect(policyRounding(preview!.calculations.map((l,i)=>({...l,policyId:'p-'+i})))).toEqual([]);
  const run=get('PAYROLL_CYCLE','2026-11');
  const report=get('PAYROLL_REPORT','2026-11:1');
  const base={id:run.id,reportHash:report.contentHash,confirmed:true};
  await call('recordCommissionRunEvent',{...base,version:run.version,kind:'SUBMISSION',occurredOn:'2026-11-25',reference:'Test handoff'});
  const payment={...base,version:get('PAYROLL_CYCLE',run.id).version,kind:'PAYMENT',batchId:run.batchIds[0],
    occurredOn:'2026-11-27',reference:'Test partial',amountCents:400};
  const status=()=>paidStatement({intake:get('STATEMENT_INTAKE','source'),settlements:list('INTAKE_SETTLEMENT')},
    {policies:list('POLICY'),batches:list('BATCH'),plans:[],statements:[],carriers:[]});
  expect(status()).toBeUndefined();
  await call('recordCommissionRunEvent',payment);
  expect(await call('recordCommissionRunEvent',{...payment,version:get('PAYROLL_CYCLE',run.id).version})).toMatchObject({alreadyRecorded:true});
  expect(status()).toBeUndefined();
  expect(get('BATCH',run.batchIds[0]).payments).toHaveLength(1);
  await call('recordCommissionRunEvent',{...payment,version:get('PAYROLL_CYCLE',run.id).version,reference:'Test balance',amountCents:791});
  expect(status()).toEqual({cents:1191,dates:['2026-11-27']});
  expect(get('PAYROLL_CYCLE',run.id).status).toBe('PAID');
  expect(get('BATCH',run.batchIds[0]).payments).toHaveLength(2);
  expect(list('PAYROLL_DELIVERY')).toEqual([]);
});

it('keeps a split statement open until every corrected share has been paid',()=>{
  historicalSource('shared');
  const policy=get('POLICY','p'),entry=policy.entries[0];
  const participants=[{producerId:'producer'},{producerId:'other'}];
  seed('POLICY',{...policy,entries:[{...entry,allocationId:'split'}],allocations:[{id:'split',participants}]});
  const status=()=>paidStatement({intake:get('STATEMENT_INTAKE','shared'),settlements:list('INTAKE_SETTLEMENT')},
    {policies:list('POLICY'),batches:list('BATCH'),earnings:list('EARNING'),plans:[],statements:[],carriers:[]});
  const original=(producerId:string)=>({id:receiptEarningId('p',entry.id,producerId),policyId:'p',entryId:entry.id,
    producerId,allocationId:'split',source:'SHARED_RECEIPT',status:'PAYABLE',amountCents:800});
  const first={...original('producer'),batchId:'first'};
  const other={...original('other'),status:'SUPERSEDED',supersededBy:'adjustment:one'};
  seed('EARNING',first);
  seed('BATCH',{id:'first',producerId:'producer',status:'PAID',totalCents:800,actualPaidOn:'2026-11-20',
    lines:[{entryId:entry.id,policyId:'p',earningId:first.id,amountCents:800}]});
  expect(status()).toBeUndefined(); // Missing participant.
  seed('EARNING',other);
  expect(status()).toBeUndefined(); // Missing replacement.
  const corrected={id:'adjustment:one',policyId:'p',entryId:entry.id,producerId:'other',
    originalEarningId:other.id,source:'ADJUSTMENT',status:'PAYABLE',amountCents:600};
  seed('EARNING',corrected);
  expect(status()).toBeUndefined();
  seed('EARNING',{...corrected,status:'SUPERSEDED',supersededBy:'adjustment:two'});
  const finalShare={...corrected,id:'adjustment:two',originalEarningId:corrected.id,amountCents:700,batchId:'second'};
  seed('EARNING',finalShare);
  const batch={id:'second',producerId:'other',status:'PAID',totalCents:700,actualPaidOn:'2026-11-27',
    lines:[{entryId:entry.id,policyId:'p',earningId:finalShare.id,amountCents:700}]};
  seed('BATCH',{...batch,status:'APPROVED',paidCents:300});
  expect(status()).toBeUndefined();
  seed('BATCH',batch);
  expect(status()).toEqual({cents:1500,dates:['2026-11-20','2026-11-27']});
  seed('EARNING',{...finalShare,originalEarningId:'unrelated'});
  expect(status()).toBeUndefined();
  seed('EARNING',{...finalShare,status:'SUPERSEDED',supersededBy:corrected.id});
  expect(status()).toBeUndefined();
});

it('tracks the replacement of a single unpaid receipt without counting an unrelated adjustment',()=>{
  historicalSource('solo');
  const policy=get('POLICY','p'),entry=policy.entries[0];
  const replacement={id:'adjustment:solo',policyId:'p',entryId:entry.id,producerId:policy.producerId,
    source:'ADJUSTMENT',status:'PAYABLE',amountCents:1200,batchId:'corrected'};
  seed('POLICY',{...policy,entries:[{...entry,supersededBy:replacement.id}]});
  const status=()=>paidStatement({intake:get('STATEMENT_INTAKE','solo'),settlements:list('INTAKE_SETTLEMENT')},
    {policies:list('POLICY'),batches:list('BATCH'),earnings:list('EARNING'),plans:[],statements:[],carriers:[]});
  seed('EARNING',{...replacement,id:'adjustment:unrelated',amountCents:400});
  expect(status()).toBeUndefined();
  seed('EARNING',replacement);
  expect(status()).toBeUndefined();
  seed('BATCH',{id:'corrected',producerId:policy.producerId,status:'PAID',totalCents:1200,actualPaidOn:'2026-11-27',
    lines:[{entryId:entry.id,policyId:'p',earningId:replacement.id,amountCents:1200}]});
  expect(status()).toEqual({cents:1200,dates:['2026-11-27']});
});
