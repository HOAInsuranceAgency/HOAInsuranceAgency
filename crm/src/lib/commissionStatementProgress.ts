import type { IntakeRow, IntakeSettlement, StatementIntake } from '../../../shared/commissionIntake';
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
