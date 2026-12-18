import {formatUsdCents as money} from '../../../../shared/money';
import {policyRounding, runAgencyCents, type CommissionRunPreview, type CommissionRunWorkspace, type runReceiptSummary} from '../../../../shared/commissionRun';
import {Table} from '../../components/ui/Table';

export function PolicyRounding({lines}:{lines:Parameters<typeof policyRounding>[0]}) {
  return <>{policyRounding(lines).map(group=><p className="crm-rounding" role="note" key={group.key}>
    <strong>{group.policyNumber} · Cumulative rounding</strong> — {group.rate}% of {money(group.agency)} is {money(group.total)}.
    {' '}Payroll rounds the policy total and subtracts commission already earned on earlier receipts.
    {' '}{group.amounts.map(amount=>money(amount)).join(' + ')} = {money(group.total)}. Rounding each receipt separately would give {money(group.separate)}.
  </p>)}</>;
}

type Summary=NonNullable<ReturnType<typeof runReceiptSummary>>;

export default function PayrollBreakdown({workspace,summary,preview}:{
  workspace:CommissionRunWorkspace;summary:Summary;preview:CommissionRunPreview;
}) {
  const {calculations}=preview;
  const sources=new Map(workspace.sources.map(s=>[s.intake.id,s]));
  const links=new Map(workspace.payroll.sourceLinks?.map(l=>[JSON.stringify([l.policyId,l.entryId]),l.statementId]));
  const settlements=new Map<string,string>();
  const items=summary.receipts.map(r=>{
    const source=sources.get(r.intakeId)!;
    const payment=source.settlements.find(s=>s.id===r.id)!;
    for(const id of payment.statementIds) settlements.set(id,r.id);
    return {...r,statement:source.intake.reference,payment};
  });
  const byReceipt=new Map(items.map(item=>[item.id,[] as typeof calculations]));
  const other:typeof calculations=[];
  for(const line of calculations) {
    const statementId=links.get(JSON.stringify([line.policyId,line.entryId]));
    const id=line.settlementId??(statementId&&settlements.get(statementId));
    const group=id?byReceipt.get(id):undefined;
    if(group && line.source!=='ADJUSTMENT') group.push(line);
    else other.push(line);
  }
  const otherAgency=runAgencyCents(other);
  const earnings=(lines:typeof calculations)=>lines.reduce((n,l)=>n+l.amountCents,0);
  const used=preview.agencyCents-otherAgency;
  const remaining=summary.totalCents-summary.blockedCents-summary.agencyOnlyCents-used;
  if(!items.length&&!other.length) return null;

  return <details className="crm-payroll-breakdown">
    <summary>How these payroll totals add up</summary>
    <p>{money(summary.totalCents)} in carrier payments includes {money(used)} used for payroll, {money(summary.agencyOnlyCents)} agency only and {money(summary.blockedCents)} needing review.
      {!!remaining && <> The remaining {money(remaining)} has no corresponding eligible line in this run.</>}
      {!!otherAgency && <> Other ledger receipts add {money(otherAgency)}, bringing the payroll basis to {money(preview.agencyCents)}.</>}
      {' '}Each receipt counts once, even when employees share it. Adjustments change earnings only.</p>
    <div className="commission-scroll"><Table className="commission-list-table" aria-label="Payroll totals by receipt">
      <thead><tr><th>Source</th><th>Carrier payment</th><th>Used for payroll</th><th>Employee commission</th></tr></thead>
      <tbody>
        {items.map(r=>{
          const lines=byReceipt.get(r.id)!;
          return <tr key={r.id}>
            <td>{r.statement}<small>{r.payment.reference} · {r.payment.receivedOn}</small>
              {r.blocked&&<small>Needs review</small>}{!!r.agencyOnlyCents&&<small>Agency only · {money(r.agencyOnlyCents)}</small>}</td>
            <td data-label="Carrier payment">{money(r.totalCents)}</td>
            <td data-label="Used for payroll">{money(runAgencyCents(lines))}</td>
            <td data-label="Employee earnings">{money(earnings(lines))}</td>
          </tr>;
        })}
        {!!other.length&&<tr><td>Other ledger entries<small>{other.map(l=>l.accountName+' · '+l.reference+' · '+money(l.amountCents)+' earnings').join(' / ')}</small></td>
          <td data-label="Carrier payment">—</td><td data-label="Used for payroll">{money(otherAgency)}</td>
          <td data-label="Employee earnings">{money(earnings(other))}</td></tr>}
      </tbody>
      <tfoot><tr><th>Totals</th><td data-label="Carrier payment">{money(summary.totalCents)}</td>
        <td data-label="Used for payroll">{money(preview.agencyCents)}</td><td data-label="Employee earnings">{money(preview.totalCents)}</td></tr></tfoot>
    </Table></div>
  </details>;
}
