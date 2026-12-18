import { batchPaidCents, ratio, sum, type CommissionPolicy, type CommissionBatch } from './commissions';
import type { IntakeRow, IntakeSettlement, ReviewField, StatementIntake } from './commissionIntake';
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
export type ReferenceConflict = { reference: string } & (
  { intakeId: string; rowId: string } | { statementId: string }
);
export interface RunSource {
  intake: StatementIntake; rows: (IntakeRow & {suggestedPolicyId?: string; suggestedNote?: string; reusedDecision?:string; previousPolicyFact?:string})[]; settlements: IntakeSettlement[];
}
export interface RunCalculation {
  entryId?: string; earningId?: string; intakeId?: string; settlementId?: string;
  revenueKind?: CommissionBatch['lines'][number]['revenueKind'];
  source?: 'SHARED_RECEIPT' | 'ADJUSTMENT'; explanation?: string; evidence?: string;
  policyId: string; policyNumber: string; accountName: string; reference: string;
  receivedOn: string; producerId: string; producerName: string;
  agencyCents: number; producerBps: number; shareBps?: number; amountCents: number;
}
export interface CommissionRunPreview {
  token: string; cycleId: string; totalCents: number; agencyCents: number;
  employees: { id: string; name: string; amountCents: number }[];
  calculations: RunCalculation[];
  /** Includes agency-only portions of mixed payments before allocations are posted. */
  agencyOnlyByReceipt?: {settlementId:string; amountCents:number}[];
  issues: { message: string; action?: 'schedule' | 'calendar' | 'correction' | 'selection' | 'runs';
    adjustmentId?: string; intakeId?: string; settlementId?: string; depositId?: string;
    rowId?: string; rowVersion?: number; field?: ReviewField; conflict?: ReferenceConflict }[];
  held: RunHold[]; pendingCount: number;
}

/** Cross-check the displayed employee report, including signed adjustments and splits. */
export function payrollCalculationIssue(preview: CommissionRunPreview) {
  const amounts = new Map<string,number>();
  for (const line of preview.calculations)
    amounts.set(line.producerId, (amounts.get(line.producerId) ?? 0) + line.amountCents);
  const seen=new Set<string>();
  let report=0;
  for (const employee of preview.employees) {
    if (seen.has(employee.id) || (amounts.get(employee.id)??0)!==employee.amountCents)
      return employee.name+' has a difference between the calculation lines and the employee report.';
    seen.add(employee.id);
    report+=employee.amountCents;
  }
  if (report!==preview.totalCents || [...amounts.keys()].some(id=>!seen.has(id)))
    return 'The calculation lines and employee report do not reconcile to the payroll total.';
}

export function statementCalculationLines(id: string, preview: CommissionRunPreview | undefined, links: PayrollWorkspace['sourceLinks']) {
  return (preview?.calculations??[]).filter(line=>line.intakeId===id||(!line.intakeId&&links?.some(
    link=>link.intakeId===id && line.policyId===link.policyId && line.entryId===link.entryId)));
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

/** Include the imported insured when available so a decision stays with that account. */
export const rowDecisionKey = (carrierId: string, row: Pick<IntakeRow, 'policyNumber' | 'effectiveDate' | 'sourceDetails'>) =>
  JSON.stringify([carrierId, row.policyNumber.trim().toUpperCase(), row.effectiveDate,
    ...(row.sourceDetails?.insured ? [row.sourceDetails.insured.toUpperCase().trim()] : [])]);
export const policyFactKey = (policy: CommissionPolicy) =>
  JSON.stringify([policy.id, policy.carrierId, policy.effectiveDate, policy.expirationDate, policy.producerId, policy.producerBps,policy.agreement,policy.planVersion,policy.assignment,policy.eligibility,policy.accountClassification,policy.transaction,policy.accountId,policy.boundAt,policy.allocations,...(policy.ownerWritten ? [policy.ownerWritten.at] : [])]);

export function changedPolicyFacts(previous:string,policy:CommissionPolicy) {
  const before:unknown[]=JSON.parse(previous),after:unknown[]=JSON.parse(policyFactKey(policy));
  const labels=['Policy','Carrier','Effective date','Expiration date','Employee','Employee rate','Agreement','Plan version','Assignment','Eligibility','Account classification','Transaction','Account','Original policy bind date','Shared production','Owner-written term'];
  const readable=(value:unknown):string=>value==null?'Not saved':Array.isArray(value)?value.map(readable).join('; '):typeof value==='object'?Object.entries(value).filter(([key])=>!['id','version'].includes(key)).map(([key,v])=>key.replace(/([A-Z])/g,' $1')+': '+(/Bps$/.test(key)?Number(v)/100+'%':readable(v))).join('; '):String(value);
  const display=(value:unknown,index:number)=>value==null?'Not saved':index===5?String(Number(value)/100)+'%':readable(value);
  return labels.flatMap((label,index)=>JSON.stringify(before[index])===JSON.stringify(after[index])?[]:[{label,before:display(before[index],index),after:display(after[index],index)}]);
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
    const includedEntries=lines.some(line=>'intakeId' in line && line.intakeId===source.intake.id) || links.some(l=>l.intakeId===source.intake.id&&lines.some(r=>r.policyId===l.policyId&&('entryId' in r?r.entryId:undefined)===l.entryId));
    const receipts=source.settlements.filter(r=>r.status!=='VOID');
    const scoped=receipts.filter(r=>cycle&&r.receivedOn<=cycle.cutoff&&(cycle.sourceSettlementIds?cycle.sourceSettlementIds.includes(r.id):!cycle.selectedEarningKeys||r.status==='POSTED'));
    const unheld=scoped.filter(r=>!workspace.runState?.holds.some(h=>h.kind==='settlement'&&h.id===r.id));
    const pending=cycle?.status==='OPEN'&&unheld.some(r=>['RECORDED','POSTING'].includes(r.status));
    const included=!!cycle&&(includedEntries||!!pending);
    const reason=included?'Included in this payroll':!receipts.length?'Awaiting actual payment':!cycle?'Choose a payroll run':scoped.length&&!unheld.length?'Held for a later run':receipts.every(r=>r.receivedOn>cycle.cutoff)?'Received after this cutoff':'Outside this run’s employee/receipt selection or already paid';
    return {...source,included,reason};
  });
}

/** Count each in-scope carrier payment once. A posted receipt belongs here only
 * if one of its entries contributes to this run. Other historical payments on
 * the same statement must never increase the current receipt total. */
export function runReceiptSummary(workspace: CommissionRunWorkspace, cycle: PayrollCycle) {
  const preview=workspace.preview;
  if (cycle.status!=='OPEN' || !preview || preview.cycleId!==cycle.id) return;
  const lines=preview.calculations.filter(line=>line.source!=='ADJUSTMENT');
  const postedIds=new Set(lines.map(line=>line.settlementId).filter(Boolean));
  const linkedStatements=new Set((workspace.payroll.sourceLinks??[]).filter(link=>
    lines.some(line=>line.policyId===link.policyId && line.entryId===link.entryId)
  ).map(link=>link.statementId));
  const held=new Set(preview.held.filter(h=>h.kind==='settlement').map(h=>h.id));
  const blocked=new Set(preview.issues.map(issue=>issue.settlementId).filter(Boolean));
  const proposed=new Map(preview.agencyOnlyByReceipt?.map(a=>[a.settlementId,a.amountCents]));
  const payments=new Map<string,{id:string;intakeId:string;totalCents:number;blocked:boolean;agencyOnlyCents:number}>();
  for (const source of workspace.sources) {
    const active=source.rows.filter(row=>!row.deleted);
    for (const receipt of source.settlements) {
      if(receipt.status==='VOID'||receipt.receivedOn>cycle.cutoff||held.has(receipt.id)) continue;
      if(cycle.sourceSettlementIds && !cycle.sourceSettlementIds.includes(receipt.id)) continue;
      const posted=postedIds.has(receipt.id)||receipt.statementIds.some(id=>linkedStatements.has(id));
      if(receipt.status==='POSTED' ? !posted : cycle.selectedEarningKeys && !cycle.sourceSettlementIds) continue;
      const isBlocked=blocked.has(receipt.id);
      let agencyOnlyCents=0;
      if (!isBlocked && proposed.has(receipt.id)) {
        agencyOnlyCents=proposed.get(receipt.id)!;
      } else if(!isBlocked && receipt.allocations?.length) {
        agencyOnlyCents=sum(receipt.allocations.filter(a=>active.some(row=>row.id===a.rowId&&row.reviewStatus==='INELIGIBLE')).map(a=>a.amountCents));
      } else if(!isBlocked && active.length && active.every(row=>row.reviewStatus==='INELIGIBLE')) {
        agencyOnlyCents=receipt.totalCents;
      }
      payments.set(receipt.id,{id:receipt.id,intakeId:source.intake.id,totalCents:receipt.totalCents,blocked:isBlocked,agencyOnlyCents});
    }
  }
  const receipts=[...payments.values()];
  return {
    receipts,
    statementCount:new Set(receipts.map(r=>r.intakeId)).size,
    totalCents:sum(receipts.map(r=>r.totalCents)),
    blockedCents:sum(receipts.filter(r=>r.blocked).map(r=>r.totalCents)),
    agencyOnlyCents:sum(receipts.map(r=>r.agencyOnlyCents)),
  };
}

/** Only compare rounding when the saved amounts really are ordinary
 * same-rate line calculations. Never reinterpret adjustments, installment
 * penny carry, split attribution or overrides as a rounding difference. */
export function runRoundingComparison(lines: RunCalculation[]) {
  if(lines.length<2) return;
  const {producerBps,producerId}=lines[0];
  if(!producerBps || lines.some(line=>line.source || line.shareBps!==undefined ||
    line.producerId!==producerId || line.producerBps!==producerBps || line.agencyCents<=0 ||
    ratio(line.agencyCents,producerBps,10000)!==line.amountCents)) return;
  const agencyCents=runAgencyCents(lines);
  if(agencyCents!==sum(lines.map(line=>line.agencyCents))) return;
  const once=ratio(agencyCents,producerBps,10000);
  const total=sum(lines.map(line=>line.amountCents));
  if(once===total) return;
  return {total,once,difference:total-once,producerBps,count:lines.length};
}

type RoundingLine=Pick<RunCalculation,'policyId'|'policyNumber'|'producerId'|'producerBps'|'source'|'revenueKind'|'shareBps'|'agencyCents'|'amountCents'|'entryId'>;

// Explain an observed carry only when the saved group reconciles at its exact
// policy rate. Leave the posted line values and payroll calculations unchanged.
export function policyRounding(lines:RoundingLine[]) {
  const groups=new Map<string,RoundingLine[]>();
  for(const line of lines) {
    if(line.source || line.shareBps!==undefined || !line.producerBps) continue;
    const key=JSON.stringify([line.policyId,line.producerId,line.producerBps,line.revenueKind??'CARRIER_COMMISSION']);
    if(!groups.has(key)) groups.set(key,[]);
    groups.get(key)!.push(line);
  }
  return [...groups].flatMap(([key,rows])=>{
    if(rows.length<2 || rows.some(r=>r.agencyCents<=0 || !r.entryId) ||
      new Set(rows.map(r=>r.entryId)).size!==rows.length) return [];
    const {producerBps,policyNumber}=rows[0];
    const agency=sum(rows.map(r=>r.agencyCents));
    const amounts=rows.map(r=>r.amountCents);
    const total=sum(amounts);
    const rounded=rows.map(r=>ratio(r.agencyCents,producerBps,10000));
    const separate=sum(rounded);
    if(total===separate || total!==ratio(agency,producerBps,10000) ||
      rounded.some((amount,i)=>Math.abs(amount-amounts[i])>1)) return [];
    return [{key,policyNumber,rate:producerBps/100,agency,total,amounts,separate}];
  });
}
