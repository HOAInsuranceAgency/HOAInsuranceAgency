import type { StatementIntake } from '../../../../shared/commissionIntake';
import { formatUsdCents as money } from '../../../../shared/money';
import { runAgencyCents, statementCalculationLines, type CommissionRunPreview, type CommissionRunWorkspace } from '../../../../shared/commissionRun';
import { displayPolicyNumber } from '../../lib/commissionPolicySearch';
import { PolicyRounding } from './PayrollBreakdown';
import { Button } from '../../components/ui/Button';
import { Table } from '../../components/ui/Table';

interface Props {
  intake: StatementIntake;
  workspace: CommissionRunWorkspace;
  preview: CommissionRunPreview;
  baseline?: CommissionRunPreview;
  outsideReason?: string;
  next?: StatementIntake;
  open: (id:string)=>void;
  stale:boolean;
  refresh:()=>Promise<void>;
}

export default function StatementPayrollImpact({intake,workspace,preview,baseline,outsideReason,next,open,stale,refresh}:Props) {
  const source=workspace.sources.find(s=>s.intake.id===intake.id);
  if (stale || source && source.intake.version!==intake.version)
    return <p className="commission-notice">Payroll needs a fresh calculation. <Button type="button" onClick={()=>void refresh()}>Refresh payroll</Button></p>;
  if (!source) return null;
  const lines=statementCalculationLines(intake.id,preview,workspace.payroll.sourceLinks);
  const sumLines=(items:typeof lines)=>items.reduce((total,line)=>total+line.amountCents,0);
  const earnings=sumLines(lines);
  const prior=baseline?.cycleId===preview.cycleId ? sumLines(statementCalculationLines(intake.id,baseline,workspace.payroll.sourceLinks)) : undefined;
  const issue=preview.issues.find(i=>i.intakeId===intake.id || source.settlements.some(s=>s.id===i.settlementId));
  const agencyOnly=source.rows.filter(r=>!r.deleted && r.reviewStatus==='INELIGIBLE');
  const explanation=issue?.message || outsideReason || (agencyOnly.length ?
    'Agency-only receipts earn no employee commission.' : !lines.length ? 'No eligible employee earnings in this run. Check the allocation and payment status.' : '');
  return <section className="statement-payroll-impact" aria-label="Statement payroll impact">
    <div className="commission-section-heading">
      <h3>This statement in payroll</h3>
      <div className="monthly-actions">
        {issue?.rowId && <Button type="button" variant="secondary" onClick={()=>open(intake.id)}>Fix remaining issue</Button>}
        {!issue && next && <Button type="button" variant="secondary" onClick={()=>open(next.id)}>Open next statement · {next.carrierName}</Button>}
      </div>
    </div>
    <div className="statement-impact-facts">
      <span>Used for payroll <strong>{money(runAgencyCents(lines))}</strong></span>
      <span>Employee earnings <strong>{money(earnings)}</strong></span>
      {prior!==undefined && prior!==earnings && <span>Change since review began <strong>{earnings>prior?'+':''}{money(earnings-prior)}</strong></span>}
    </div>
    {explanation && <p className={issue?'error-text':'small muted'}>{explanation}</p>}
    <PolicyRounding lines={lines}/>
    {!!lines.length && <details>
      <summary>Calculation by line ({lines.length})</summary>
      <div className="commission-scroll"><Table className="commission-list-table" aria-label="Statement commission lines">
        <thead><tr><th>Policy / employee</th><th>Agency commission</th><th>Rate or adjustment</th><th>Employee earnings</th></tr></thead>
        <tbody>{lines.map((line,index)=><tr key={line.earningId??line.entryId??index}>
          <td>{line.accountName} · {displayPolicyNumber(line.policyNumber,line.policyId)}<br/>{line.producerName} · {line.receivedOn}</td>
          <td data-label="Agency commission">{line.source==='ADJUSTMENT'?'—':money(line.agencyCents)}</td>
          <td data-label="Rate or adjustment">{line.source==='ADJUSTMENT' ? line.explanation||'Approved adjustment' :
            (line.shareBps!==undefined?line.shareBps/100+'% share × ':'')+line.producerBps/100+'%'}</td>
          <td data-label="Employee earnings">{money(line.amountCents)}</td>
        </tr>)}</tbody>
      </Table></div>
    </details>}
  </section>;
}
