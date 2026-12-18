import type { IntakeRow, IntakeSettlement, StatementIntake } from '../../../shared/commissionIntake';
import { batchPaidCents, sum, type CommissionOverview } from '../../../shared/commissions';
import { receiptEarningId, type CommissionEarning } from '../../../shared/commissionExceptions';
import { statementReceiptBalance } from '../../../shared/commissionDeposits';

// Only explicit agency-only receipt decisions can take the standalone route.
// An empty payroll preview can also mean that eligible rows are blocked.
export function isAgencyOnlyStatement({intake,rows}:{intake:StatementIntake;rows:IntakeRow[]}) {
  const active=rows.filter(r=>!r.deleted);
  return intake.status==='OPEN' && !intake.needsReview && !intake.unmatched &&
    intake.rowCount>0 && active.length===intake.rowCount && intake.totalCents===intake.rowTotalCents &&
    active.every(r=>r.transactionType==='RECEIPT' && r.reviewStatus==='INELIGIBLE' &&
      !!r.policyId && !!r.note.trim() && (r.agencyCents??0)>0);
}

// The inbox includes pending receipts and an authoritative total that also
// accounts for posted rows. Statement detail includes the full receipt history.
export function statementProgress(source: StatementIntake, settlements: IntakeSettlement[], recordedCents?: number) {
  const receipts = settlements.filter(s => s.intakeId === source.id && s.status !== 'VOID');
  const pending = receipts.filter(s => s.status === 'RECORDED' || s.status === 'POSTING')
    .sort((a,b) => a.receivedOn.localeCompare(b.receivedOn));
  const received = !!receipts.length || !!source.postedCents || !!recordedCents;
  const review = !source.rowCount || !!source.needsReview || !!source.unmatched ||
    source.totalCents === undefined || source.totalCents !== source.rowTotalCents;
  const complete = source.rowCount > 0 && source.completedRows === source.rowCount && !pending.length;
  const balance = recordedCents===undefined && receipts.some(s=>!Number.isSafeInteger(s.totalCents)) ? undefined :
    statementReceiptBalance(source, receipts, recordedCents ?? (!receipts.length ? source.postedCents : undefined));
  const partial = received && balance !== undefined && balance > 0;
  const bankPending = !received && !!source.pendingBankActivity;
  const phase = source.status === 'VOID' ? 'Voided' : complete ? 'Posted' :
    pending.length ? 'Settlement needs review' : review ? 'Needs matching / review' : 'Awaiting payment';
  const label = phase === 'Voided' || phase === 'Posted' ? phase :
    review ? (received ? 'Payment recorded · check rows' : 'Needs matching / review') :
    partial ? 'Partial payment' : bankPending ? 'Bank activity pending' :
    pending.length ? 'Payment recorded · review payroll' : phase;
  const step = complete ? 4 : !source.rowCount ? 0 : review ? 1 : pending.length ? 3 : 2;
  const priority = phase==='Settlement needs review' ? 0 : phase==='Needs matching / review' ? 1 : phase==='Awaiting payment' ? 2 : 3;
  return {priority, phase, label, review, complete, received, bankPending, partial, balance, pending, step};
}

// Group review ends at payment preparation. Payroll sign-off is a later action.
export function statementPrepared(source:StatementIntake, settlements:IntakeSettlement[], received?:number) {
  if(source.status==='VOID') return true;
  const state=statementProgress(source,settlements,received);
  if(state.complete) return true;
  if(state.review || state.balance!==0 || !state.pending.length) return false;
  if(state.pending.length===1 && state.pending[0].status==='RECORDED' &&
    state.pending[0].totalCents===source.totalCents && source.totalCents>0 && !source.postedCents) return true;
  return state.pending.every(s=>s.status==='POSTING' && !!s.review && !!s.allocations.length &&
    s.allocations.reduce((a,p)=>a+p.amountCents,0)===s.totalCents);
}

export function statementRowCounts(rows: IntakeRow[]) {
  const active=rows.filter(row=>!row.deleted).length;
  const excluded=rows.length-active;
  return active+(active===1?' transaction row':' transaction rows')+(excluded?' · '+excluded+' excluded':'');
}

// Only follow explicit replacement links. A separate bonus or recovery on
// the same policy does not replace a receipt, even for the same employee.
function currentShare(earnings: Map<string,CommissionEarning>, policyId:string, entryId:string,
  producerId:string, id:string, allocationId?:string):CommissionEarning | undefined {
  const visited=new Set<string>();
  let previous:string | undefined;
  while(!visited.has(id)) {
    visited.add(id);
    const row=earnings.get(id);
    if(!row || row.policyId!==policyId || row.entryId!==entryId || row.producerId!==producerId) return;
    if(!previous && allocationId) {
      if(row.source!=='SHARED_RECEIPT' || row.allocationId!==allocationId) return;
      if(row.status==='EXCLUDED' && !row.amountCents && !row.supersededBy) return row;
    } else if(row.source!=='ADJUSTMENT' || row.originalEarningId!==previous) return;
    if(row.status==='PAYABLE' && !row.supersededBy) return row;
    if(row.status!=='SUPERSEDED' || !row.supersededBy) return;
    previous=id;
    id=row.supersededBy;
  }
}

// Posting the carrier deposit does not prove that an employee was paid.
// Require the entire statement and every linked earning, including splits.
export function paidStatement(detail:{intake:StatementIntake;settlements:IntakeSettlement[]}, data:CommissionOverview) {
  const {intake,settlements}=detail;
  const receipts=settlements.filter(s=>s.intakeId===intake.id && s.status!=='VOID');
  if(intake.status==='VOID' || !statementProgress(intake,receipts).complete || !receipts.length ||
    receipts.some(s=>s.status!=='POSTED'||!s.statementIds.length)) return;
  const ids=new Set(receipts.flatMap(s=>s.statementIds));
  const entries=data.policies.flatMap(p=>p.entries.filter(e=>ids.has(e.statementId)).map(e=>({policy:p,entry:e})));
  if(!entries.length || entries.some(({entry:e})=>e.kind!=='RECEIPT'||e.excludedByCase) ||
    sum(entries.map(({entry:e})=>e.agencyCents))!==intake.totalCents ||
    new Set(entries.map(({entry:e})=>e.statementId)).size!==ids.size) return;
  const batches=new Map(data.batches.map(b=>[b.id,b]));
  const earnings=new Map((data.earnings??[]).map(e=>[e.id,e]));
  const dates=new Set<string>();
  let cents=0;
  for(const {policy,entry} of entries) {
    if(!entry.eligible) continue;
    const policyId=policy.id;
    const shares=entry.allocationId
      ? policy.allocations?.find(a=>a.id===entry.allocationId)?.participants.map(({producerId})=>
          ({producerId,id:receiptEarningId(policyId,entry.id,producerId)}))
      : [{producerId:policy.producerId,id:entry.supersededBy}];
    if(!shares?.length) return;
    for(const {producerId,id} of shares) {
      const row=id ? currentShare(earnings,policyId,entry.id,producerId,id,entry.allocationId) : undefined;
      if(id && !row) return;
      const amount=row ? row.amountCents : entry.producerCents;
      if(!amount) continue;
      const batchId=row ? row.batchId : entry.batchId;
      const batch=batchId && batches.get(batchId);
      if(!batch || batch.status!=='PAID' || batchPaidCents(batch)!==batch.totalCents ||
        (row && batch.producerId!==producerId) ||
        !batch.lines.some(l=>l.policyId===policyId && l.entryId===entry.id && l.earningId===row?.id && l.amountCents===amount)) return;
      cents+=amount;
      if(batch.actualPaidOn) dates.add(batch.actualPaidOn);
    }
  }
  if(cents>0) return {cents,dates:[...dates].sort()};
}
