import { appendEntry, ratio, type CommissionPolicy } from '../../../shared/commissions';
import { termBeforeAssignment, type IntakeRow, type IntakeSettlement } from '../../../shared/commissionIntake';
import { formatUsdCents as money } from '../../../shared/money';

export function CommissionAgreementSummary({policy}: {policy: CommissionPolicy}) {
  const {assignment, eligibility, receiptsFrom} = policy;
  return <div className="commission-agreement-summary">
    <strong>{policy.producerName} · {policy.producerBps/100}% saved rate · {policy.transaction==='NEW'?'New business':'Renewal'}</strong>
    <span>{policy.agreement}</span>
    {assignment && <span>{assignment.planName} · From {assignment.from}{assignment.to && ' through '+assignment.to}</span>}
    {termBeforeAssignment(policy) && <span className="commission-earlier-term">
      The policy starts {policy.effectiveDate}, before this assignment. Explain any exception for this receipt. The plan dates stay unchanged.
    </span>}
    {eligibility && <span>Account first bound {eligibility.accountFirstBoundOn} · Required from {eligibility.accountBoundFrom}
      {!eligibility.eligible && !policy.allocations?.length && ' · Outside the agreement cutoff'}</span>}
    {receiptsFrom && <span>Eligible receipts start {receiptsFrom}.</span>}
    {!!policy.allocations?.length && <span>Check shared earnings in payroll review.</span>}
  </div>;
}

function impact(row: IntakeRow, policy: CommissionPolicy, payments: IntakeSettlement[], rowTotal: number, otherLines: boolean) {
  if (row.transactionType!=='RECEIPT') return 'Review the adjustment against the original transaction.';
  if (row.reviewStatus==='INELIGIBLE') return 'Agency only · $0.00 employee earnings';
  const amount = row.agencyCents;
  if (!amount || amount<0) return 'Check the agency commission.';
  if (row.postedCents) return 'See payment history for posted earnings.';
  if (policy.allocations?.length || otherLines) return 'Review earnings across the full allocation in payroll.';
  if (policy.eligibility?.eligible===false) return 'The saved account cutoff prevents employee commission.';
  const receipts = payments.filter(s=>s.status!=='VOID');
  if (!receipts.length) {
    if (policy.entries.length) return 'Awaiting payment · Payroll will calculate the remaining earnings.';
    return 'Awaiting payment · '+money(ratio(amount,policy.producerBps,10000))+' if eligible and paid in full.';
  }
  if (receipts.length!==1 || receipts[0].status!=='RECORDED' || receipts[0].totalCents!==rowTotal)
    return 'Check the payment allocation for the actual earnings.';
  if (policy.receiptsFrom && receipts[0].receivedOn<policy.receiptsFrom) return 'Payment precedes the agreement receipt cutoff.';
  try {
    const preview = appendEntry(policy,{policyId:policy.id,lineRef:row.lineRef,kind:'RECEIPT',agencyCents:amount,
      eligible:true,reviewStatus:'ELIGIBLE',eligibilityNote:'Preview only'},
      {id:row.intakeId,receivedOn:receipts[0].receivedOn},row.id);
    return (row.reviewStatus==='PENDING'?'If eligible · ':'Estimated earnings · ')+money(preview.entries.at(-1)!.producerCents);
  } catch { return 'Check the source details before calculating earnings.'; }
}

export function RowEligibilityImpact({row,policy,payments,rowTotal,otherLines,reference,edited,blocked}:{
  row:IntakeRow;policy:CommissionPolicy;payments:IntakeSettlement[];rowTotal:number;
  otherLines:boolean;reference:string;edited:boolean;blocked:boolean;
}) {
  return <div className="commission-receipt-impact">
    <strong>{blocked?'Resolve the source issues before calculating earnings.':impact(row,policy,payments,rowTotal,otherLines)}</strong>
    <span>Supporting record · {edited ? reference : row.reviewEvidence || reference}</span>
    {!edited && row.reviewedBy && <span>Reviewed by {row.reviewedBy}{row.reviewedAt && ' · '+row.reviewedAt.slice(0,10)}</span>}
  </div>;
}
