import {useState} from 'react';
import type {CommissionOverview} from '../../../../shared/commissions';
import type {IntakeRow, StatementIntake} from '../../../../shared/commissionIntake';
import type {ReferenceConflict, RunSource} from '../../../../shared/commissionRun';
import {transactionReferences} from '../../../../shared/commissionSource';
import {formatUsdCents as money} from '../../../../shared/money';
import {isAuthorizationError} from '../../../../shared/authorizationError';
import {commissionWorkflowAction} from '../../lib/commissions';
import {displayPolicyNumber} from '../../lib/commissionPolicySearch';
import {useCommissionWorkflow} from '../../lib/commissionWorkflow';
import {useAsyncResource} from '../../lib/useAsyncResource';
import Modal from '../../components/Modal';
import {Table} from '../../components/ui/Table';
import {Button} from '../../components/ui/Button';

type Props = {
  intake: StatementIntake;
  row: IntakeRow;
  conflict: ReferenceConflict;
  data: CommissionOverview;
  sources: RunSource[];
  open: (id: string) => void;
  denied: (error: unknown) => void;
};

export default function CommissionReferenceComparison(props:Props) {
  const [visible,setVisible] = useState(false);
  return <>
    <Button type="button" variant="link" onClick={()=>setVisible(true)}>Compare source rows</Button>
    {visible && <Comparison {...props} close={()=>setVisible(false)}/>}
  </>;
}

function Comparison({intake,row,conflict,data,sources,open,denied,close}:Props & {close:()=>void}) {
  const workflow=useCommissionWorkflow();
  const otherId='intakeId' in conflict ? conflict.intakeId : undefined;
  const active=sources.find(s=>s.intake.id===otherId);
  // Closed statements need not be in the active payroll list. Read one only on demand.
  const original=useAsyncResource(async()=>{
    if(!otherId || active) return null;
    try { return await commissionWorkflowAction<RunSource>('getStatementIntake',{id:otherId}); }
    catch(error) {
      if(isAuthorizationError(error)) denied(error);
      throw error;
    }
  },[otherId,!!active],{clearDataOnError:()=>true});
  const source=active ?? original.data;
  const other='rowId' in conflict && source && source.intake.id===otherId && source.intake.carrierId===intake.carrierId ?
    source.rows.find(r=>r.id===conflict.rowId && transactionReferences(r).some(ref=>ref.toLowerCase()===conflict.reference.toLowerCase())) : undefined;
  const legacy='statementId' in conflict ? data.statements.find(s=>s.id===conflict.statementId && s.carrierId===intake.carrierId) : undefined;
  const legacyLine=legacy?.lines.find(l=>l.lineRef.toLowerCase()===conflict.reference.toLowerCase());
  function line(heading:string, statement:StatementIntake, entry:IntakeRow) {
    const policy=data.policies.find(p=>p.id===entry.policyId);
    return <tr>
      <th scope="row">{heading}</th>
      <td>{statement.reference}<div>{statement.statementDate || 'Received '+statement.documentReceivedOn}</div></td>
      <td>{policy?.accountName || entry.sourceDetails?.insured || 'Account unconfirmed'}<div>{displayPolicyNumber(entry.policyNumber)}</div></td>
      <td>{entry.lineRef}{entry.sourceRow && <div>Row {entry.sourceRow}</div>}</td>
      <td>{entry.agencyCents===undefined?'Unconfirmed':money(entry.agencyCents)}</td>
    </tr>;
  }
  const legacyPolicy=data.policies.find(p=>p.id===legacyLine?.policyId);
  return <Modal title="Compare transaction references" className="commission-policy-dialog" closeLabel="Close comparison" onClose={close}>
    <p><strong>{intake.carrierName} · {conflict.reference}</strong></p>
    <p>Check both source lines before correcting the reference. A new label alone cannot clear a repeated carrier transaction ID.</p>
    <div className="commission-scroll">
      <Table aria-label="Transactions using this reference">
        <thead><tr><th>Source</th><th>Statement and date</th><th>Account and policy</th><th>Reference</th><th>Agency commission</th></tr></thead>
        <tbody>
          {line('Under review',intake,row)}
          {source && other && line('Matching line',source.intake,other)}
          {legacy && legacyLine && <tr>
            <th scope="row">Earlier posting</th>
            <td>{legacy.reference}<div>Received {legacy.receivedOn}</div></td>
            <td>{legacyPolicy?.accountName || 'Account unconfirmed'}<div>{displayPolicyNumber(legacyPolicy?.policyNumber)}</div></td>
            <td>{legacyLine.lineRef}</td><td>{money(legacyLine.agencyCents)}</td>
          </tr>}
        </tbody>
      </Table>
    </div>
    {otherId && !active && original.loading && <p role="status">Loading original statement…</p>}
    {original.error && <p role="alert">{original.error} <Button onClick={()=>void original.refetch()}>Retry comparison</Button></p>}
    {!other && !legacyLine && !original.error && !original.loading && <p role="status">The earlier line could not be verified. Check the original records before continuing.</p>}
    <div className="monthly-actions">
      {other && otherId && <Button onClick={()=>{close();open(otherId);}}>Open matching statement</Button>}
      {legacy && legacyLine && <Button onClick={()=>{close();workflow.navigate({tab:'statements',statementId:legacy.id});}}>Open earlier reconciliation</Button>}
      <Button onClick={close}>Return to payroll</Button>
    </div>
  </Modal>;
}
