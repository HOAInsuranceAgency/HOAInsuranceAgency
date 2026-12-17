import type {StatementReview} from '../lib/commissionProcessing';
import {formatUsdCents as money} from '../../../shared/money';
import {Button} from './ui/Button';

export function CommissionReviewSummary({plan,printed,mapping,disabled,confirm,focus}:{
  plan:StatementReview; printed?:number; mapping?:string[]; disabled:boolean;
  confirm:()=>void; focus?:()=>void;
}) {
  if(!plan.changed.length) return null;
  const ownerCount=plan.routine.filter(item=>item.policy.ownerWritten).length;
  const action=mapping?'Confirm mapping & review':!plan.routine.length?'Confirm exclusions':
    plan.exclusions.length?'Confirm routine rows & exclusions':'Confirm routine rows';
  return <section className="intake-review-summary" aria-label="Proposed statement review">
    <h4>Statement review</h4>
    {mapping && <p>{mapping.join(' · ')}</p>}
    <div className="intake-review-metrics">
      <div><strong>{plan.matched} {plan.matched===1?'policy match':'policy matches'}</strong>
        <span>{plan.routine.length} ready for group review{plan.routine.length?' · '+money(plan.agency):''}</span></div>
      <div><strong>{plan.routine.length?money(plan.earnings):'Pending review'}</strong>
        <span>{plan.routine.length?'Estimated earnings on routine rows at full payment':'Confirm eligibility to calculate earnings'}</span></div>
      <div><strong>{plan.exclusions.length} proposed {plan.exclusions.length===1?'exclusion':'exclusions'}</strong><span>{plan.exceptions.length} {plan.exceptions.length===1?'row':'rows'} left to review</span></div>
    </div>
    {!!ownerCount && <p><strong>Owner-written · agency only</strong> · {ownerCount} {ownerCount===1?'receipt':'receipts'} with $0 employee commission</p>}
    <p><strong>{plan.exclusions.length?'After exclusions':'Source total'} {money(plan.total)}</strong> · {printed===undefined?'Add the printed total to compare.':'Printed total '+money(printed)}
      {plan.reconciled?' · Balanced':' · Check amounts before confirming together.'}</p>
    <details><summary>Check matches, rates and exclusions</summary>
      <ul>{plan.routine.map(({row,policy,earnings})=><li key={row.id}>
        {policy.accountName} · {row.policyNumber} · {row.effectiveDate} · {row.lineRef} · {money(row.agencyCents!)} · {policy.ownerWritten?
          'Owner-written · agency only':policy.producerName+' · '+policy.producerBps/100+'%'} · {money(earnings)}
      </li>)}
      {plan.exclusions.map(row=><li key={row.id}>Row {row.sourceRow??row.id} · {row.summaryLabel} · {row.exclusion?.label}
        {row.agencyCents!==undefined?' · '+money(row.agencyCents):''}</li>)}</ul>
    </details>
    {plan.reconciled && <><p>{mapping?'Confirm the mapped columns and proposed decisions together. ':''}{plan.exceptions.length?'Exceptions stay pending. ':''}Verify the actual payment separately.</p>
      <div className="intake-actions">
        <Button type="button" disabled={disabled} variant="primary" onClick={confirm}>
          {action}
        </Button>
        {focus && !!plan.exceptions.length && <Button type="button" variant="secondary" onClick={focus}>Review exceptions only</Button>}
      </div></>}
  </section>;
}
