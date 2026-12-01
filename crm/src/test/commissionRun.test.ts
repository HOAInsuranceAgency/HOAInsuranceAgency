import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { commissionPolicy } from './commissionFixtures';
import { intakeRowsKind, intakeSummary, type StatementIntake, type IntakeRow, type IntakeSettlement } from '../../../shared/commissionIntake';
import { suggestPayrollDates, type PayrollCycle, type PayrollReport } from '../../../shared/commissionPayroll';
import type { CommissionRunWorkspace } from '../../../shared/commissionRun';
import { rowDecisionKey, policyFactKey, currentRun, changedRunAmounts } from '../../../shared/commissionRun';
import { STATEMENT_INDEX_STATE, statementIndexWrites } from '../../amplify/functions/commissions/statement-index';
import type { Change, Transaction } from '../../amplify/functions/commissions/store';
const h=vi.hoisted(()=>({get:vi.fn(),getMany:vi.fn(),list:vi.fn(),page:vi.fn(),commit:vi.fn(),approved:vi.fn(),fail:false,beforeCommit:undefined as undefined|(()=>void)}));
vi.mock('../../amplify/functions/commissions/store',()=>({get:h.get,getMany:h.getMany,list:h.list,page:h.page,commit:h.commit,approvedPayrollCycles:h.approved,table:()=> 'ledger'}));
vi.mock('../../amplify/functions/commissions/reports',()=>({commissionReportFiles:async()=>[{filename:'fictional.pdf',contentType:'application/pdf',content:new Uint8Array([1,2,3])}]}));
import { commissionRunAction } from '../../amplify/functions/commissions/run';
import { payrollAction } from '../../amplify/functions/commissions/payroll';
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
it('prepares real source allocations without writing or requiring a second allocation step',async()=>{const w=await workspace();expect(w.preview).toMatchObject({totalCents:2400,pendingCount:1,issues:[]});expect(h.commit).not.toHaveBeenCalled();});
it('posts two statements sharing a policy and freezes one payroll in one atomic commit',async()=>{source('second',[10000]);await approve();expect(h.commit).toHaveBeenCalledTimes(1);expect(get('POLICY','p').entries).toHaveLength(3);expect(get('PAYROLL_CYCLE','2026-11')).toMatchObject({status:'APPROVED',totalCents:4000});expect(list('PAYROLL_REPORT')).toHaveLength(1);expect(get('INTAKE_SETTLEMENT','receipt-second').status).toBe('POSTED');});
it('retries the same approval without duplicate earnings or reports',async()=>{const w=await approve();await call('approveCommissionRun',{id:'2026-11',token:w.preview!.token,confirmed:true});expect(h.commit).toHaveBeenCalledTimes(1);expect(get('POLICY','p').entries).toHaveLength(2);});
it('does not post any financial records if the combined transaction fails',async()=>{const w=await workspace();h.fail=true;await expect(call('approveCommissionRun',{id:'2026-11',token:w.preview!.token,confirmed:true})).rejects.toThrow('transaction failure');expect(get('POLICY','p').entries).toEqual([]);expect(get('INTAKE_SETTLEMENT','receipt-source').status).toBe('RECORDED');expect(list('PAYROLL_REPORT')).toEqual([]);});
it('rejects equal-total stale policy evidence',async()=>{const w=await workspace();seed('POLICY',{...get('POLICY','p'),version:2,agreement:'New signed agreement'});await expect(call('approveCommissionRun',{id:'2026-11',token:w.preview!.token,confirmed:true})).rejects.toThrow('information changed');expect(h.commit).not.toHaveBeenCalled();});
it('guards held receipts against edits racing the final transaction',async()=>{seed('COMMISSION_DEPOSIT',{id:'deposit',version:1,status:'AWAITING_REMITTANCE',reference:'Unmatched',receivedOn:'2026-11-10',totalCents:8500,evidence:'Fictional check'});await call('holdCommissionRunItem',{id:'2026-11',version:0,kind:'deposit',itemId:'deposit',sourceVersion:1,reason:'Awaiting remittance'});const w=await workspace();h.beforeCommit=()=>seed('COMMISSION_DEPOSIT',{...get('COMMISSION_DEPOSIT','deposit'),version:2});await expect(call('approveCommissionRun',{id:'2026-11',token:w.preview!.token,confirmed:true})).rejects.toThrow('Transaction conflict');expect(get('POLICY','p').entries).toEqual([]);});
it('keeps an unmatched receipt blocked until explicitly held, retaining it in the immutable report',async()=>{seed('COMMISSION_DEPOSIT',{id:'deposit',version:1,status:'AWAITING_REMITTANCE',reference:'Unmatched',receivedOn:'2026-11-10',totalCents:8500,evidence:'Fictional check'});expect((await workspace()).preview!.issues.length).toBeGreaterThan(0);await call('holdCommissionRunItem',{id:'2026-11',version:0,kind:'deposit',itemId:'deposit',sourceVersion:1,reason:'Awaiting remittance'});await approve();expect(get('PAYROLL_REPORT','2026-11:1').cycle.heldItems).toEqual([expect.objectContaining({amountCents:8500,reason:'Awaiting remittance'})]);expect(get('COMMISSION_DEPOSIT','deposit').status).toBe('AWAITING_REMITTANCE');});
it('does not move later receipts into the selected payroll cutoff',async()=>{source('later',[100000]);seed('INTAKE_SETTLEMENT',{...get('INTAKE_SETTLEMENT','receipt-later'),receivedOn:'2026-11-25'});await approve();expect(get('PAYROLL_CYCLE','2026-11').totalCents).toBe(2400);expect(get('INTAKE_SETTLEMENT','receipt-later').status).toBe('RECORDED');});
it('requires explicit closure for a same-day cutoff and fences later receipts',async()=>{const c={...cycle(),cutoff:'2026-12-01'};seed('PAYROLL_CYCLE',c);expect((await workspace()).preview!.issues.some(i=>i.message.includes('cutoff'))).toBe(true);const w=await call('commissionRunWorkspace',{id:c.id,closeToday:true}) as CommissionRunWorkspace;expect(w.preview!.issues).toEqual([]);await call('approveCommissionRun',{id:c.id,token:w.preview!.token,closeToday:true,confirmed:true});expect(get('PAYROLL_CYCLE',c.id).cutoffClosedAt).toBeDefined();});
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
  expect((await workspace()).preview!.issues.some(i=>i.message.includes('No employee earnings'))).toBe(true);
});
it('fences receipts arriving after the workspace source discovery',async()=>{
  const w=await workspace();h.beforeCommit=()=>seed('PAYROLL_STATE',{id:'reconciliation',version:1});
  await expect(call('approveCommissionRun',{id:'2026-11',token:w.preview!.token,confirmed:true})).rejects.toThrow('Transaction conflict');
  expect(get('POLICY','p').entries).toEqual([]);
});
it('reuses only sent evidence from the current report and rejects another revision',async()=>{
  await approve();const c=get('PAYROLL_CYCLE','2026-11'),report=get('PAYROLL_REPORT','2026-11:1');
  const d={id:'sent',version:2,cycleId:c.id,cycleRevision:1,reportType:'PAYROLL',status:'SENT',reportHash:report.contentHash,createdAt:'2026-11-24T14:00:00Z',updatedAt:'2026-11-25T14:00:00Z'};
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
