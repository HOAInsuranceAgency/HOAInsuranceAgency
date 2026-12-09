import { batchPaidCents, sum, type CommissionPolicy, type CommissionBatch } from './commissions';
import type { IntakeRow, IntakeSettlement, StatementIntake } from './commissionIntake';
import type { CommissionDeposit } from './commissionDeposits';
import type { PayrollCycle, PayrollWorkspace } from './commissionPayroll';

export interface RunHold {
  kind: 'settlement' | 'deposit'; id: string; sourceVersion: number;
  reference: string; receivedOn: string; amountCents: number; reason: string;
  heldAt: string; heldBy: string;
}
export interface CommissionRunState {
  id: string; version: number; holds: RunHold[];
}
export interface RunSource {
  intake: StatementIntake; rows: (IntakeRow & {suggestedPolicyId?: string; suggestedNote?: string; reusedDecision?:string; previousPolicyFact?:string})[]; settlements: IntakeSettlement[];
}
export interface RunCalculation {
  entryId?: string; earningId?: string;
  source?: 'SHARED_RECEIPT' | 'ADJUSTMENT'; explanation?: string; evidence?: string;
  policyId: string; policyNumber: string; accountName: string; reference: string;
  receivedOn: string; producerId: string; producerName: string;
  agencyCents: number; producerBps: number; shareBps?: number; amountCents: number;
}
export interface CommissionRunPreview {
  token: string; cycleId: string; totalCents: number; agencyCents: number;
  employees: { id: string; name: string; amountCents: number }[];
  calculations: RunCalculation[];
  issues: { message: string; intakeId?: string; settlementId?: string; depositId?: string }[];
  held: RunHold[]; pendingCount: number;
}

/** Shared employee allocations represent one agency receipt. Compensation-only
 * adjustments must never replace that receipt's amount in the deduplicated total. */
export function runAgencyCents(rows: Pick<RunCalculation, 'policyId' | 'entryId' | 'agencyCents' | 'source'>[]) {
  return sum([...new Map(rows.filter(row => row.source !== 'ADJUSTMENT').map(row => [row.policyId+'|'+row.entryId,row.agencyCents])).values()]);
}
export interface PayrollEvent {
  id: string; version: number; cycleId: string; revision: number; reportHash: string;
  eventType: 'SUBMISSION' | 'PAYMENT' | 'HOLD_RELEASE' | 'UNKNOWN'; occurredOn: string; reference: string;
  amountCents: number; batchId?: string; recordedAt: string; recordedBy: string;
}

/** Old ledger writes used kind for both the partition and event type. Only
 * recover a type when persisted evidence proves it; never guess payment. */
export function normalizePayrollEvent(event: PayrollEvent & {kind?: string}, cycle?: PayrollCycle): PayrollEvent {
  const eventType = event.eventType ?? (event.kind === 'SUBMISSION' || event.kind === 'PAYMENT' ? event.kind :
    event.batchId ? 'PAYMENT' :
    cycle?.submittedOn === event.occurredOn && cycle.submissionReference === event.reference && cycle.submissionReportHash === event.reportHash ? 'SUBMISSION' : 'UNKNOWN');
  return {...event, eventType};
}

/** Calendar payments predate run events. Surface their original evidence once. */
export function payrollHistoryEvents(events: PayrollEvent[], batches: CommissionBatch[], cycle: PayrollCycle, reportHash = '') {
  const result = events.map(event => normalizePayrollEvent(event, cycle));
  for (const batch of batches.filter(b => cycle.batchIds.includes(b.id))) {
    for (const payment of batch.payments ?? []) {
      if (result.some(e => e.eventType === 'PAYMENT' && e.batchId === batch.id && (e.id === payment.id || e.id === 'batch:'+batch.id+':'+payment.id))) continue;
      result.push({id:'batch:'+batch.id+':'+payment.id,version:batch.version,cycleId:cycle.id,revision:cycle.revision,reportHash,eventType:'PAYMENT',batchId:batch.id,occurredOn:payment.paidOn,reference:payment.reference,amountCents:payment.amountCents,recordedAt:payment.recordedAt,recordedBy:payment.recordedBy});
    }
    if (batch.status === 'PAID' && !batch.payments && !result.some(e => e.eventType === 'PAYMENT' && e.batchId === batch.id)) {
      // Legacy aggregates do not establish who recorded payment or when; leave those facts unknown.
      result.push({id:'batch:'+batch.id+':legacy',version:batch.version,cycleId:cycle.id,revision:cycle.revision,reportHash,eventType:'PAYMENT',batchId:batch.id,occurredOn:batch.actualPaidOn??cycle.paidOn??'',reference:batch.reference??'Legacy calendar payment; reference unavailable',amountCents:batchPaidCents(batch),recordedAt:'',recordedBy:''});
    }
  }
  return result.sort((a,b)=>(a.recordedAt||a.occurredOn).localeCompare(b.recordedAt||b.occurredOn)||a.id.localeCompare(b.id));
}
export interface CommissionRunWorkspace {
  paymentEvidence?: import('./commissionPaymentEvidence').CommissionPaymentEvidence[];
  payroll: PayrollWorkspace; sources: RunSource[]; deposits: CommissionDeposit[];
  runState?: CommissionRunState; preview?: CommissionRunPreview; events: PayrollEvent[];
  groups: {key:string;carrierId:string;token:string;rows:{intakeId:string;rowId:string}[]}[];
}

export interface CommissionRunReceiptChoice {
  id: string; intakeId: string; statementReference: string; reference: string;
  receivedOn: string; totalCents: number; status: IntakeSettlement['status'];
}
export interface CommissionRunReceiptPage {
  choices: CommissionRunReceiptChoice[]; cursor?: string;
}

/** Exact carrier + source number + policy term: an alias never crosses carriers or terms. */
export const rowDecisionKey = (carrierId: string, row: Pick<IntakeRow, 'policyNumber' | 'effectiveDate'>) =>
  JSON.stringify([carrierId, row.policyNumber.trim().toUpperCase(), row.effectiveDate]);
export const policyFactKey = (policy: CommissionPolicy) =>
  JSON.stringify([policy.id, policy.carrierId, policy.effectiveDate, policy.expirationDate, policy.producerId, policy.producerBps,policy.agreement,policy.planVersion,policy.assignment,policy.eligibility,policy.accountClassification,policy.transaction,policy.accountId,policy.boundAt,policy.allocations]);

export function changedPolicyFacts(previous:string,policy:CommissionPolicy) {
  const before:unknown[]=JSON.parse(previous),after:unknown[]=JSON.parse(policyFactKey(policy));
  const labels=['Policy','Carrier','Effective date','Expiration date','Employee','Employee rate','Agreement','Plan version','Assignment','Eligibility','Account classification','Transaction','Account','Original policy bind date','Shared production'];
  const readable=(value:unknown):string=>value==null?'Not saved':Array.isArray(value)?value.map(readable).join('; '):typeof value==='object'?Object.entries(value).filter(([key])=>!['id','version'].includes(key)).map(([key,v])=>key.replace(/([A-Z])/g,' $1')+': '+(/Bps$/.test(key)?Number(v)/100+'%':readable(v))).join('; '):String(value);
  const display=(value:unknown,index:number)=>value==null?'Not saved':index===5?String(Number(value)/100)+'%':readable(value);
  return labels.flatMap((label,index)=>JSON.stringify(before[index])===JSON.stringify(after[index])?[]:[{label,before:display(before[index],index),after:display(after[index],index)}]);
}

/** Largest-remainder proposal conserves cents and cannot exceed a source row. */
export function proposePartialAllocations(rows:{rowId:string;amountCents:number}[],total:number) {
  const available=sum(rows.map(r=>r.amountCents));
  if(!Number.isSafeInteger(total)||total<=0||total>=available||rows.some(r=>!Number.isSafeInteger(r.amountCents)||r.amountCents<=0))throw new Error('A partial proposal needs positive source balances and a smaller actual receipt.');
  const proposed=rows.map(row=>{const scaled=BigInt(row.amountCents)*BigInt(total);return {...row,amountCents:Number(scaled/BigInt(available)),remainder:scaled%BigInt(available)};});
  let remaining=total-sum(proposed.map(r=>r.amountCents));
  for(const row of [...proposed].sort((a,b)=>a.remainder===b.remainder?a.rowId.localeCompare(b.rowId):a.remainder>b.remainder?-1:1))if(remaining-->0)row.amountCents++;
  return proposed.filter(r=>r.amountCents>0).map(({rowId,amountCents})=>({rowId,amountCents}));
}

export function changedRunAmounts(previous: CommissionRunPreview, next: CommissionRunPreview) {
  const ids = new Set([...previous.employees, ...next.employees].map(e => e.id));
  return [...ids].map(id => ({ id, name: next.employees.find(e => e.id === id)?.name ?? previous.employees.find(e => e.id === id)!.name,
    before: previous.employees.find(e => e.id === id)?.amountCents ?? 0,
    after: next.employees.find(e => e.id === id)?.amountCents ?? 0,
  })).filter(e => e.before !== e.after);
}

export function currentRun(cycles: PayrollCycle[], selected?: string) {
  if (selected) return cycles.find(c => c.id === selected && c.status !== 'CANCELLED');
  const open = cycles.filter(c => c.status === 'OPEN');
  return open.length === 1 ? open[0] : undefined;
}

/** Explain coverage from source links and this run's receipts, not the global inbox. */
export function runSourceCoverage(workspace:CommissionRunWorkspace, cycle?:PayrollCycle) {
  const lines=cycle?.status==='OPEN'?workspace.preview?.calculations??[]:workspace.payroll.batches.filter(b=>cycle?.batchIds.includes(b.id)).flatMap(b=>b.lines);
  const links=workspace.payroll.sourceLinks??[];
  return workspace.sources.map(source=>{
    const includedEntries=links.some(l=>l.intakeId===source.intake.id&&lines.some(r=>r.policyId===l.policyId&&('entryId' in r?r.entryId:undefined)===l.entryId));
    const receipts=source.settlements.filter(r=>r.status!=='VOID');
    const scoped=receipts.filter(r=>cycle&&r.receivedOn<=cycle.cutoff&&(cycle.sourceSettlementIds?cycle.sourceSettlementIds.includes(r.id):!cycle.selectedEarningKeys||r.status==='POSTED'));
    const unheld=scoped.filter(r=>!workspace.runState?.holds.some(h=>h.kind==='settlement'&&h.id===r.id));
    const pending=cycle?.status==='OPEN'&&unheld.some(r=>['RECORDED','POSTING'].includes(r.status));
    const included=!!cycle&&(includedEntries||!!pending);
    const reason=included?'Included in this payroll':!receipts.length?'Awaiting actual payment':!cycle?'Choose a payroll run':scoped.length&&!unheld.length?'Held for a later run':receipts.every(r=>r.receivedOn>cycle.cutoff)?'Received after this cutoff':'Outside this run’s employee/receipt selection or already paid';
    return {...source,included,reason};
  });
}
