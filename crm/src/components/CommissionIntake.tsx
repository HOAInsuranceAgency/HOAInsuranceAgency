import { CommissionReviewSummary } from './CommissionReviewSummary';
import { planStatementReview, summaryReason, suggestPortions } from '../lib/commissionProcessing';
import { CommissionNumberProposal } from './CommissionNumberProposal';
import { type NumberTarget, canProposeNumber, formattedPolicy, originalOptions, suggestedTerm } from '../../../shared/commissionLinking';
import { accountKey, transactionReferences, travelersEvidence } from "../../../shared/commissionSource";
import { ownerWrittenReason } from "../../../shared/commissionIntake";
import { CommissionTermWriter } from './CommissionTermWriter';
import { CommissionAgreementSummary, RowEligibilityImpact } from './CommissionEligibility';
import { rowDecisionKey } from "../../../shared/commissionRun";
import { displayPolicyNumber, type PolicySourceContext } from "../lib/commissionPolicySearch";
import Modal from './Modal';
import { changePaymentEvidence, chooseEligibility, eligibilityChoice, ownerChoice, paymentEvidenceType, paymentOptions, repeatedReferences } from '../lib/commissionReview';
import CommissionBatchIntake from './CommissionBatchIntake';
import { formatUsdCents as money } from "../../../shared/money";
import type { CommissionOperationName } from '../../../shared/apiOperations';
import { useCallback,useEffect,useMemo,useRef,useState,type ChangeEvent,type FormEvent,type InputHTMLAttributes,type ReactNode } from "react";
import {
emptyImportMapping,
importedMoney,
parseStatementCsv,
} from "../../../shared/commissionImport";
import {
exactPolicyMatches,
businessTypeConflict,
settlementAmountIssue,
canCorrectReceipt,
earlyTermReason,
termBeforeAssignment,
INDIVIDUAL_REFERENCE,
exclusionReasons,
rowExclusion,
type ExclusionCode,
type RowExclusion,
prepareIntakeRows,
reservedCents,
rowIssues,
rowProblems,
type CarrierImportTemplate,
type IntakeRow,
type IntakeSettlement,
type IntakeWorkspace,
type StatementIntake,
} from "../../../shared/commissionIntake";
import { sum,type CommissionOverview } from "../../../shared/commissions";
import { isAuthorizationError } from "../../../shared/authorizationError";
import { useEditProtection,useCommissionUnsavedChanges as useUnsavedChanges } from "../lib/commissionEditProtection";
import { commissionWorkflowAction as commissionAction } from "../lib/commissions";
import { displayCommissionAmount,importColumnLabels,suggestImportMapping,suggestImportTable,prepareSavedStatementFormat,statementReferenceProposal } from '../lib/commissionSourceGuidance';
import { readCommissionWorkbook } from "../lib/commissionWorkbook";
import { CommissionBadge,useCommissionPreference,useCommissionWorkflow } from '../lib/commissionWorkflow';
import { useAsyncResource } from "../lib/useAsyncResource";
import { CommissionDepositMatch, savedDepositOptions } from './CommissionDepositMatch';
import CommissionDeposits from "./CommissionDeposits";
import CommissionDraftRecovery from "./CommissionDraftRecovery";
import "./CommissionIntake.css";
import CommissionJourney,{ commissionSteps } from "./CommissionJourney";
import CommissionPanel from "./CommissionPanel";
import { statementDetails,type StatementDetails } from '../lib/commissionStatementDetails';
import { matchingLayout } from '../../../shared/commissionAutomation';
import { isAgencyOnlyStatement, paidStatement, statementPrepared, statementProgress, statementRowCounts } from '../lib/commissionStatementProgress';
import { fetchStatementFile } from '../lib/commissionSourceFile';
import CommissionSourcePreview from './CommissionSourcePreview';
import { Button } from './ui/Button';
import { Input } from './ui/Input';
import { Select } from './ui/Select';
import { Table } from './ui/Table';
import { Textarea } from './ui/Textarea';


type Detail = {
  intake: StatementIntake;
  rows: IntakeRow[];
  settlements: IntakeSettlement[];
};
export type PolicySetup = (
  policyNumber: string,
  carrierId: string,
  adopted: (id: string) => void,
  sourceContext?: PolicySourceContext,
) => ReactNode;
function useTask(onError?: (error: unknown) => void) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState("");
  const lock = useRef(false);
  const run = async (work: () => Promise<void>) => {
    if (lock.current) return false;
    lock.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await work();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Statement action failed.");
      onError?.(e);
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  return { busy, error, message, setMessage, run };
}
function Feedback({ task }: { task: ReturnType<typeof useTask> }) {
  const {navigate}=useCommissionWorkflow();
  return (
    <>
      {task.error && (
        <p className="error-text" role="alert">
          {task.error}
          {/GIM|assignment|agreement|plan rate/i.test(task.error) && <Button variant="secondary" onClick={()=>navigate({tab:"settings",settingsSection:"commission-plan-assignments",intakeStep:1})}>Review employee assignment</Button>}
        </p>
      )}
      {task.message && (
        <p className="commission-notice" role="status">
          {task.message}
        </p>
      )}
    </>
  );
}
function CurrencyInput(props: InputHTMLAttributes<HTMLInputElement>) {
  const [focused, setFocused] = useState(false);
  return <Input {...props} type="text" inputMode="decimal"
    value={!focused ? displayCommissionAmount(String(props.value ?? "")) : props.value}
    onFocus={e => { setFocused(true); props.onFocus?.(e); }}
    onBlur={e => { setFocused(false); props.onBlur?.(e); }} />;
}
function Field({ label, value, set, type = "text", required = false, currency = false }: {
  label: string; value: string; set: (v: string) => void; type?: string; required?: boolean; currency?: boolean;
}) {
  const props = { value, required, onChange: (e: ChangeEvent<HTMLInputElement>) => set(e.target.value) };
  return <label className="field"><span>{label}</span>
    {currency ? <CurrencyInput {...props} /> : <Input {...props} type={type} />}
  </label>;
}

function statementStep(intake: StatementIntake, settlements: IntakeSettlement[]) {
  return statementProgress(intake, settlements).step;
}

function StatementSummary({ detail, data, choose }: { detail: Detail; data: CommissionOverview; choose: (step: number) => void }) {
  const { intake, settlements } = detail;
  const { navigate, target } = useCommissionWorkflow();
  const postedStatements = new Set(settlements.flatMap(s=>s.statementIds));
  const entries = data.policies.flatMap(p=>p.entries.filter(e=>postedStatements.has(e.statementId)));
  const entryIds = new Set(entries.map(e=>e.id));
  const shared = (data.earnings ?? []).filter(e=>e.source==='SHARED_RECEIPT' && entryIds.has(e.entryId) && e.status==='PAYABLE');
  const earned = sum([...entries.filter(e=>e.kind==='RECEIPT'&&!e.allocationId).map(e=>e.producerCents), ...shared.map(e=>e.amountCents)]);
  const recorded = sum(settlements.filter(s=>s.status!=='VOID').map(s=>s.totalCents));
  const allocated = sum(settlements.filter(s=>s.status!=='VOID').flatMap(s=>s.allocations.map(a=>a.amountCents)));
  const complete = statementProgress(intake,settlements).complete;
  const preparation = !intake.rowCount ? 'Ready to import' : intake.needsReview || intake.unmatched || intake.totalCents===undefined || intake.totalCents!==intake.rowTotalCents ? 'Review needed' : 'Matches complete';
  const payment = !settlements.some(s=>s.status!=='VOID') ? 'Awaiting payment' : settlements.some(s=>['RECORDED','POSTING'].includes(s.status)) ? 'Received · posting needed' : complete ? 'Fully posted' : 'Partially paid';
  const next = !intake.rowCount ? 'Review source columns' : preparation==='Review needed' ? 'Review unresolved rows' : settlements.some(s=>['RECORDED','POSTING'].includes(s.status)) ? 'Review and post payment' : complete ? 'Continue to payroll' : 'Confirm carrier payment';
  const move = () => {
    if (complete) { navigate({tab:'payroll',intakeId:intake.id,intakeReference:intake.reference,...(target.cycleId ? {cycleId:target.cycleId} : {})}); return; }
    choose(statementStep(intake, settlements));
  };
  return <section className="intake-summary" aria-label="Statement totals and next action">
    <div className="commission-action-bar"><CommissionBadge>{preparation}</CommissionBadge><CommissionBadge tone={complete?'green':'amber'}>{payment}</CommissionBadge><Button variant="primary" onClick={move}>{next}</Button></div>
    <p className="intake-next-action">{!intake.rowCount ? "Your file is saved. Next, check the suggested columns and source preview, then confirm and import the rows for review." : preparation === "Review needed" ? "Next, check each policy match and eligibility, then save the reviewed rows. Employee earnings are calculated only after payment is confirmed and posted." : complete ? "This statement is posted. Continue to payroll to review employee earnings." : settlements.some(s => ["RECORDED", "POSTING"].includes(s.status)) ? "Next, review the recorded payment and its allocation, then confirm posting. Resume any interrupted posting before payroll." : "Next, record the carrier payment received, then review its allocation before posting earnings."}</p>
    <div className="intake-totals"><span>Source <strong>{intake.totalCents===undefined?'Not entered':money(intake.totalCents)}</strong></span><span>Recorded receipts <strong>{money(recorded)}</strong></span><span>Allocated <strong>{money(allocated)}</strong></span><span>Posted agency receipts <strong>{money(intake.postedCents)}</strong></span><span>Employee earnings <strong>{money(earned)}</strong></span><span>Source remaining <strong>{intake.totalCents===undefined?'Not entered':money(intake.totalCents-intake.postedCents)}</strong></span></div>
    {!!entries.length && <p className="small">Posted earnings: {entries.some(e=>e.batchId)||shared.some(e=>e.batchId)?'Some or all are included in payroll; inspect the selected cycle for approval and payment status.':'Awaiting payroll review.'}</p>}
  </section>;
}

type PayrollImpact = (intake:StatementIntake, goToRows:()=>void)=>ReactNode;
export default function CommissionIntake({
  renderPayrollImpact,
  data,
  refreshLedger,
  renderPolicySetup,
  onAccessDenied,
  guided = false,
  monthly = false,
}: {
  data: CommissionOverview;
  renderPayrollImpact?: PayrollImpact;
  refreshLedger: () => Promise<void>;
  renderPolicySetup: PolicySetup;
  onAccessDenied: (error: unknown) => void;
  guided?: boolean;
  monthly?: boolean;
}) {
  const [filter, setFilter] = useCommissionPreference('statement-filter', 'active');
  const [historyPages, setHistoryPages] = useState<(string | undefined)[]>([undefined]);
  const includeHistory = ['all','Posted','Voided'].includes(filter);
  const historyCursor = includeHistory ? historyPages.at(-1) : undefined;
  const resource = useAsyncResource(
    async () => {
      try { return await commissionAction<IntakeWorkspace>("intakeWorkspace", {history:includeHistory,cursor:historyCursor}); }
      catch (error) { if (isAuthorizationError(error)) onAccessDenied(error); throw error; }
    },
    [includeHistory, historyCursor],
    { live: { topics: ['OWNER'], protectEdits: true } },
  );
  const { requestLeave } = useEditProtection();
  const { target, remember, navigate } = useCommissionWorkflow();
  const [selected, saveSelected] = useCommissionPreference('selected-statement', target.intakeId??'', !!guided || target.intakeId!==undefined || !!target.depositId);
  const setSelected = (id:string, newIntake = false) => { saveSelected(id); remember?.({intakeId:id,newIntake,depositId:undefined,statementId:undefined,cycleId:undefined,intakeStep:undefined,intakeRow:undefined,intakeReference:undefined}); };
  const [adding, setAdding] = useState(target.newIntake===true);
  useEffect(() => { if (target.depositId) {saveSelected("");setAdding(false);} },[target.depositId]);
  const [query, setQuery] = useCommissionPreference('statement-search', '');
  useEffect(() => { if (target.intakeId !== undefined) { saveSelected(target.intakeId); setAdding(target.newIntake === true); } }, [target.intakeId,target.newIntake]);
  const denied = (error: unknown) => {
    if (isAuthorizationError(error)) {
      resource.invalidate(error);
      onAccessDenied(error);
    }
  };
  const refresh = async () => {
    await resource.refetch();
    await refreshLedger();
  };
  const [picked,setPicked]=useState<string[]>([]);
  const [sequence,setSequence]=useState<{ids:string[];index:number;deferred:string[]}>();
  const [groupResult,setGroupResult]=useState('');
  const workspace = resource.data;
  if (!workspace)
    return (
      <div className="card">
        <p role={resource.error ? "alert" : undefined}>
          {resource.error || "Loading statement inbox…"}
        </p>
        {resource.error && (
          <Button variant="secondary" onClick={() => void resource.refetch()}>
            Retry statement inbox
          </Button>
        )}
      </div>
    );
  const inboxError = resource.error || resource.refreshError;
  const inboxWarning = inboxError && <div className="commission-notice" role="alert">
    Statement list updates paused. {inboxError} <Button disabled={resource.loading} onClick={()=>void resource.refetch()}>Retry statement inbox</Button>
  </div>;
  const workingGroup=sequence?.ids[sequence.index]===selected ? sequence : undefined;
  const finished=(s:StatementIntake)=>statementPrepared(s,workspace.settlements,workspace.receiptTotals?.[s.id]);
  const startGroup=(ids:string[])=>{
    const unique=[...new Set(ids)];
    if(!unique.length) return;
    setAdding(false);setPicked([]);setGroupResult('');
    setSequence({ids:unique,index:0,deferred:[]});
    setSelected(unique[0]);
  };
  const advance=(defer:boolean)=>{
    if(!workingGroup) return;
    const {ids,index,deferred}=workingGroup;
    const later=defer?[...deferred,selected]:deferred;
    let next=index+1;
    while(next<ids.length && workspace.intakes.some(s=>s.id===ids[next] && finished(s))) next++;
    if(next<ids.length) {
      setSequence({ids,index:next,deferred:later});
      setSelected(ids[next]);
    } else {
      setSequence(undefined);
      setGroupResult('Group finished · '+(ids.length-later.length)+' prepared or already closed · '+later.length+' deferred');
      setPicked(later);
      setSelected('');
    }
  };
  if (selected) return <section className="commission-intake" aria-label="Carrier statement inbox">{inboxWarning}
    {workingGroup && <div className="commission-action-bar" aria-label="Statement sequence">
      <strong role="status">Statement {workingGroup.index+1} of {workingGroup.ids.length} · {workingGroup.deferred.length} deferred</strong>
      <Button type="button" variant="secondary" onClick={()=>requestLeave(()=>advance(true))}>Defer & continue</Button>
      <Button type="button" variant="link" onClick={()=>requestLeave(()=>{
        setPicked([...workingGroup.deferred,...workingGroup.ids.slice(workingGroup.index)]);
        setSequence(undefined);setSelected('');
      })}>Stop group</Button>
    </div>}
    <IntakeDetail
          onPrepared={workingGroup && !inboxError ? ()=>requestLeave(()=>advance(false)) : undefined}
          key={selected}
          renderPayrollImpact={renderPayrollImpact}
          monthly={monthly||!!workingGroup}
          id={selected}
          deposits={workspace.deposits??[]} depositStale={!!inboxError}
          data={data}
          templates={workspace.templates}
          refresh={refresh}
          renderPolicySetup={renderPolicySetup}
          onError={denied}
          close={() => monthly ? navigate({tab:'statements',intakeId:''}) : requestLeave(() => setSelected(""))}
        /></section>;
  const newStatementForm = (
        <NewIntake
          carriers={data.carriers}
          aliases={data.carrierAliases}
          policies={data.policies}
          templates={workspace.templates}
          onError={denied}
          saved={async (id,groupIds) => {
            await refresh();
            if(groupIds?.length) {startGroup(groupIds);return;}
            setAdding(false);
            setSelected(id);
          }}
          cancel={() => requestLeave(() => {if(monthly){navigate({tab:"payroll",cycleId:target.cycleId});return;}setAdding(false);setSelected("");})}
        />
  );
  if(monthly && adding)return <section className="commission-intake" aria-label="Receive carrier statements">{inboxWarning}{newStatementForm}</section>;
  const openFromInbox=(statement:StatementIntake)=>{
    if (guided && statement.status==='OPEN' && !progress.get(statement.id)?.complete) {
      navigate({tab:'run',intakeId:statement.id,originTab:'statements'});
      return;
    }
    requestLeave(()=>{setSelected(statement.id);setAdding(false);});
  };
  const progress = new Map(workspace.intakes.map(s=>[s.id,statementProgress(s,workspace.settlements,workspace.receiptTotals?.[s.id])]));
  const queue = [...workspace.intakes].sort((a, b) => progress.get(a.id)!.priority - progress.get(b.id)!.priority ||
    a.documentReceivedOn.localeCompare(b.documentReceivedOn) || a.reference.localeCompare(b.reference));
  // A recorded payment can still leave a balance or unresolved source rows.
  // Use the same checks for the counts and filters so those statements stay findable.
  const active = (s:StatementIntake) => s.status==='OPEN' && !progress.get(s.id)!.complete;
  const needsReview = (s:StatementIntake) => active(s) && progress.get(s.id)!.review;
  const awaitingPayment = (s:StatementIntake) => active(s) &&
    (progress.get(s.id)!.phase==='Awaiting payment' || progress.get(s.id)!.partial);
  const matchesFilter = (s:StatementIntake) => {
    const state = progress.get(s.id)!;
    switch (filter) {
      case 'all': return true;
      case 'active': return active(s);
      case 'Needs matching / review': return needsReview(s);
      case 'Awaiting payment': return awaitingPayment(s);
      case 'Pending bank activity': return active(s) && state.bankPending;
      case 'Partial payments': return active(s) && state.partial;
      default: return state.phase === filter;
    }
  };
  const search = query.trim().toLowerCase();
  const items = queue.filter(s => matchesFilter(s) &&
    [s.reference,s.carrierName,s.filename,s.statementPeriod,s.statementDate,s.documentReceivedOn].join(" ").toLowerCase().includes(search));
  const candidates=items.filter(s=>!finished(s));
  const groupIds=candidates.filter(s=>picked.includes(s.id)).map(s=>s.id);
  return (
    <section className="commission-intake" aria-label="Carrier statement inbox">
      {inboxWarning}
      <div className="commission-section-heading">
        <div>
          <h2>Statement inbox</h2>
          <p>
            Log the statement when it arrives. The actual carrier payment date determines which payroll can include it.
          </p>
        </div>
        {guided ? <Button variant="secondary" onClick={()=>navigate({tab:'statements',depositId:'new',intakeId:''})}>Log carrier deposit</Button> :
          <Button variant="primary" onClick={() => requestLeave(() => { setAdding(true); setSelected("", true); })}>
            Log carrier statement
          </Button>}
      </div>
      {(!guided || !!target.depositId || !workspace.deposits || !!workspace.deposits.length) &&
        <CommissionDeposits aliases={data.carrierAliases} hideCreate={guided} workspace={workspace} carriers={data.carriers} refresh={refresh} onError={denied} openStatement={setSelected}/>}

      {!guided&&<section className="intake-work-queue" aria-label="Prioritized commission work">
        <h3>Next work</h3>
        <p className="small muted">Received settlements first, then statement review, then statements awaiting payment. Oldest arrivals come first within each group.</p>
        {queue.filter(s => progress.get(s.id)!.priority < 3).slice(0, 5).map(s =>
          <div className="intake-queue-item" key={s.id}>
            <div><strong>{s.reference}</strong><span className="small muted">{s.carrierName} · {progress.get(s.id)!.phase}</span></div>
            <Button variant="secondary" onClick={() => requestLeave(() => { setSelected(s.id); setAdding(false); })}>
              {progress.get(s.id)!.priority === 0 ? "Review settlement" : progress.get(s.id)!.priority === 1 ? "Review statement" : "Review payment"}
            </Button>
          </div>)}
        {!queue.some(s => progress.get(s.id)!.priority < 3) && <p>No unfinished statements.</p>}
      </section>}
      <div className="intake-stats">
        <div><strong>{queue.filter(needsReview).length}</strong>
          <span>Statements to review</span></div>
        <div><strong>{queue.filter(awaitingPayment).length}</strong>
          <span>Awaiting payment</span></div>
        <div><strong>{workspace.settlements.filter(s=>s.status==='RECORDED'||s.status==='POSTING').length}</strong>
          <span>{guided?'Payments recorded for review':'Settlements to post'}</span></div>
      </div>
      {adding && newStatementForm}
      <div className="intake-filters">
        <Field label="Find a statement" value={query} set={setQuery} />
        <label className="field">
          Show
          <Select value={filter} onChange={(e) => {const value=e.target.value;requestLeave(()=>{setFilter(value);setHistoryPages([undefined]);});}}>
            <option value="active">Active work</option>
            <option value="all">All statements</option>
            {[
              "Needs matching / review",
              "Awaiting payment",
              "Pending bank activity",
              "Partial payments",
              "Settlement needs review",
              "Posted",
              "Voided",
            ].map((s) => (
              <option key={s} value={s}>{s==='Settlement needs review'?'Recorded payments':s}</option>
            ))}
          </Select>
        </label>
        <Button
          variant="secondary"
          onClick={() => requestLeave(() => void refresh())}
        >
          Refresh inbox
        </Button>
        {(!!search || !['active','all'].includes(filter)) && <div className="intake-filter-status">
          <span role="status">Showing {items.length} of {queue.length} loaded statements</span>
          <Button type="button" variant="link" onClick={()=>requestLeave(()=>{
            setQuery(''); setFilter(includeHistory?'all':'active'); setHistoryPages([undefined]);
          })}>Clear filters</Button>
        </div>}
      </div>
      {groupResult && <p role="status" className="intake-completion-note">{groupResult}</p>}
      {!!candidates.length && !adding && <details className="intake-review-summary">
        <summary>Review a group of statements ({candidates.length} unfinished)</summary>
        <p>Move to the next statement after its rows and payment are ready. Defer any statement awaiting bank activity. Payroll approval stays separate.</p>
        <Button type="button" variant="link" onClick={()=>setPicked(candidates.map(s=>s.id))}>Select all shown</Button>
        <Button type="button" variant="link" onClick={()=>setPicked([])}>Clear selection</Button>
        <div className="intake-group-options">{candidates.map(s=><label key={s.id}>
          <Input type="checkbox" checked={picked.includes(s.id)} onChange={e=>setPicked(e.target.checked?
            [...picked,s.id]:picked.filter(id=>id!==s.id))}/>
          {s.reference} · {s.carrierName} · {progress.get(s.id)?.label}
        </label>)}</div>
        <Button type="button" variant="primary" disabled={!groupIds.length || !!inboxError || resource.loading}
          onClick={()=>requestLeave(()=>startGroup(groupIds))}>Start group ({groupIds.length})</Button>
      </details>}
      {includeHistory && <div className="intake-actions"><p>History page {historyPages.length}. Search and status filters apply to this page and active work.</p><Button variant="secondary" disabled={historyPages.length===1} onClick={()=>requestLeave(()=>setHistoryPages(p=>p.slice(0,-1)))}>Previous history page</Button><Button variant="secondary" disabled={!workspace.historyCursor} onClick={()=>requestLeave(()=>setHistoryPages(p=>[...p,workspace.historyCursor]))}>Next history page</Button></div>}
      <div className="commission-scroll">
        <Table className="commission-list-table" aria-label="Carrier statements">
          <thead>
            <tr>
              <th>Statement / carrier</th>
              <th>Statement dates</th>
              <th>Source rows</th>
              <th className="commission-money">Agency commission</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {items.map((s) => (
              <tr key={s.id}>
                <td>
                  <strong>{s.reference}</strong>
                  <div className="small muted">{s.carrierName}</div>
                </td>
                <td data-label="Statement dates">
                  {s.statementPeriod && <div>{s.statementPeriod}</div>}
                  {s.statementDate && <div>Dated {s.statementDate}</div>}
                  <div className="small muted">Arrived {s.documentReceivedOn}</div>
                </td>
                <td data-label="Source rows">
                  {s.rowCount} {s.rowCount===1?'row':'rows'}
                  <div className="small muted">
                    {s.unmatched} unmatched · {s.needsReview} need review
                  </div>
                </td>
                <td className="commission-money" data-label="Agency commission">
                  {s.totalCents === undefined
                    ? "Total not entered"
                    : money(s.totalCents)}
                  <div className="small muted">
                    {money(s.postedCents)} posted to ledger
                  </div>
                </td>
                <td data-label="Status">
                  <span className="intake-status">
                    {progress.get(s.id)?.label}
                  </span>
                  {progress.get(s.id)?.pending.map(payment=><div key={payment.id} className="small muted">
                    Received {payment.receivedOn}{Number.isSafeInteger(payment.totalCents)?' · '+money(payment.totalCents):''}</div>)}
                  {progress.get(s.id)?.partial && <div className="small muted">{money(progress.get(s.id)!.balance!)} remaining</div>}
                </td>
                <td>
                  <Button
                    variant="secondary"
                    onClick={() => openFromInbox(s)}
                  >
                    Open
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
        {!items.length && (
          <p className="commission-compact-empty">
            No statements in this view.{' '}
            {(query||filter!=='all')&&<Button variant="link" onClick={()=>requestLeave(()=>{setQuery('');setFilter('all');setHistoryPages([undefined]);})}>Show all statements</Button>}
          </p>
        )}
      </div>

    </section>
  );
}
const NewIntake = CommissionBatchIntake;
function IntakeDetail({
  deposits, depositStale, onPrepared,
  renderPayrollImpact,
  id,
  data,
  templates,
  refresh,
  renderPolicySetup,
  onError,
  close,
  monthly = false,
}: {
  renderPayrollImpact?: PayrollImpact;
  id: string;
  deposits: NonNullable<IntakeWorkspace['deposits']>;
  depositStale:boolean;
  onPrepared?:()=>void;
  data: CommissionOverview;
  templates: CarrierImportTemplate[];
  refresh: () => Promise<void>;
  renderPolicySetup: PolicySetup;
  onError: (e: unknown) => void;
  close: () => void;
  monthly?: boolean;
}) {
  const headerTask = useTask(onError);
  const editVersion = useRef<number>();
  const resource = useAsyncResource(
    async () => {
      try {
        const next=await commissionAction<Detail>("getStatementIntake", { id });
        if(editVersion.current!==undefined && next.intake.version!==editVersion.current)
          throw new Error("Another view changed this statement. Your edits are still here. Compare your saved working copy before reopening.");
        return next;
      }
      catch (error) { if (isAuthorizationError(error)) onError(error); throw error; }
    },
    [id],
    { live: { topics: ['OWNER'], protectEdits: true } },
  );
  const task = useTask(onError),
    detail = resource.data;
  const { target, navigate, receiptCutoff, remember } = useCommissionWorkflow();
  const [printed,setPrinted]=useState<StatementDetails>();
  const [chosenStep, setChosenStep] = useState<number | null>(target.intakeStep ?? null);
  const [visited, setVisited] = useState<number[]>([]);
  const [anotherReceipt, setAnotherReceipt] = useState(false);
  const [correction, setCorrection] = useState<{receipt:IntakeSettlement; intake:StatementIntake}>();
  const [enteringPayment,setEnteringPayment] = useState(false);
  const [differentPayment,setDifferentPayment]=useState(false);
  const [focusStep, setFocusStep] = useState(false);
  const [editingRows,setEditingRows] = useState(false);
  const [draftCents,setDraftCents] = useState<number|null>();
  const statementError = resource.error || resource.refreshError;
  const currentVersion=detail?.intake.version;
  const updateRowState = useCallback((dirty:boolean, cents:number|null) => {
    editVersion.current = dirty ? currentVersion : undefined;
    setEditingRows(dirty);
    setDraftCents(dirty ? cents : undefined);
  },[currentVersion]);
  const nextStep = detail ? statementStep(detail.intake, detail.settlements) : 0;
  const activeStep = chosenStep === null ? nextStep : chosenStep;
  const agencyOnly=!!detail && isAgencyOnlyStatement(detail);
  const ready=!!onPrepared && !!detail && (!agencyOnly || nextStep===4) && !editingRows && !headerTask.busy && !enteringPayment && !correction && !anotherReceipt &&
    !resource.loading && !resource.refreshing && !task.busy && !statementError && statementPrepared(detail.intake,detail.settlements);
  const advanceRef=useRef(onPrepared);
  useEffect(()=>{advanceRef.current=onPrepared;},[onPrepared]);
  useEffect(()=>{
    if(!ready) return;
    // Let the saved action clear its edit guard before changing statements.
    const timer=window.setTimeout(()=>advanceRef.current?.(),0);
    return ()=>window.clearTimeout(timer);
  },[ready,id]);
  const chooseStep = (step: number) => {
    if (step === 4 && detail && nextStep === 4) { navigate({tab:"payroll",intakeId:id,intakeReference:detail.intake.reference,...(target.cycleId ? {cycleId:target.cycleId} : {})}); return; }
    setChosenStep(step); setFocusStep(true);
  };
  useEffect(() => { if (detail) setVisited(old => old.includes(activeStep) ? old : [...old, activeStep]); }, [activeStep, !!detail]);
  const shown = (step: number) => activeStep === step || visited.includes(step);
  // Keep the monthly editor's return address current without persisting form contents.
  useEffect(()=>{
    if (monthly && detail && target.intakeId===id && target.intakeStep!==activeStep) remember?.({intakeStep:activeStep});
  },[monthly,!!detail,target.intakeId,target.intakeStep,id,activeStep]);
  const previousStep = useRef<number | null>(null);
  useEffect(() => {
    if (!detail) return;
    if (previousStep.current !== null && previousStep.current !== nextStep) {
      setChosenStep(null); setFocusStep(true);
    }
    previousStep.current = nextStep;
  }, [nextStep, !!detail]);
  useEffect(() => {
    if (!focusStep || !detail) return;
    const section = document.getElementById(activeStep === 0 ? "intake-import" : activeStep === 1 ? "intake-rows" : activeStep === 4 ? "intake-complete" : "intake-payment");
    section?.scrollIntoView?.({ block: "start" });
    section?.querySelector<HTMLElement>("h3")?.focus({ preventScroll: true });
    setFocusStep(false);
  }, [focusStep, activeStep, detail]);
  const reload = async () => {
    await resource.refetch();
    await refresh();
  };
  const saveRows = async (rows: IntakeRow[], confirmed: boolean, reviewVersions?:Record<string,number>) => {
    const current = await commissionAction<Detail>("getStatementIntake", {
      id,
    });
    if(detail && current.intake.version!==detail.intake.version)
      throw new Error("This statement changed in another view. Your edits are still here. Compare the saved working copy before reopening the statement.");
    // Never silently overwrite a teammate's row edits; use the versions reviewed on screen.
    let version = current.intake.version;
    for (let offset = 0; offset < rows.length; offset += 20) {
      try {
        await commissionAction("saveIntakeRows", {
          id,
          version,
          rows: rows.slice(offset, offset + 20),
          confirmed,
          extractionReviewed: confirmed,
          ...(reviewVersions ? {reviewVersions:Object.fromEntries(rows.slice(offset,offset+20)
            .filter(r=>reviewVersions[r.policyId]!==undefined).map(r=>[r.policyId,reviewVersions[r.policyId]]))} : {}),
        });
      } catch (error) {
        if (offset)
          throw new Error(
            offset +
              " rows were saved before this request stopped. Reopen the statement to review saved rows before continuing. " +
              (error instanceof Error ? error.message : ""),
          );
        throw error;
      }
      version++;
    }
    editVersion.current=undefined;
    await reload();
    setChosenStep(null); setFocusStep(true);
  };
  if (!detail)
    return (
      <div className="card">
        <p role={resource.error ? "alert" : undefined}>
          {resource.error || "Opening statement…"}
        </p>
        <Button variant="secondary" onClick={() => void resource.refetch()}>
          Retry
        </Button>
      </div>
    );
  const { intake, rows, settlements } = detail;
  const payments=settlements.filter(s=>s.status!=='VOID');
  const received=sum(payments.map(s=>s.totalCents));
  const balance=intake.totalCents===undefined ? undefined : intake.totalCents-received;
  const covered=payments.length>0 && balance===0;
  const matchingDeposits=balance && balance>0 && intake.status==='OPEN'
    ? savedDepositOptions(deposits,intake.carrierId,balance,data) : [];
  const afterPayment=async()=>{await reload();setDifferentPayment(false);setAnotherReceipt(false);setChosenStep(null);setFocusStep(true);};
  const lateOnly=!!receiptCutoff && payments.length>0 && payments.every(s=>s.receivedOn>receiptCutoff);
  const correcting=target.intakeId===id && target.intakeRow &&
    rows.some(r=>r.id===target.intakeRow?.id && r.version===target.intakeRow?.version && !r.deleted);
  const paid=nextStep===4 && !agencyOnly ? paidStatement(detail,data) : undefined;
  const completionText=paid ? 'Employee commission paid.'
    : nextStep===2 ? 'Confirm the carrier payment when it arrives.'
    : nextStep===4 ? agencyOnly ? 'Agency receipt posted. Employee earnings are $0.00.' : 'Settlement posted.'
    : agencyOnly ? 'Review the receipt below to finish without employee payroll.'
    : lateOnly ? 'Payment recorded after cutoff. Keep it for a later payroll.'
    : monthly ? 'Payment recorded. Return to payroll to review the included amounts.'
    : 'Payment recorded. Review and post the settlement below.';
  return (
    <div className="intake-detail">
      <div className="commission-section-heading">
        <div>
          <h2>{intake.reference}</h2>
          <p>
            {intake.carrierName}{intake.statementPeriod?' · '+intake.statementPeriod:''}{intake.statementDate?' · Statement dated '+intake.statementDate:''} · Arrived {intake.documentReceivedOn} ·{" "}
            {intake.filename}
          </p>
        </div>
        <div className="intake-actions">
          <Button
            variant="secondary"
            onClick={() =>
              void task.run(async () => {
                const r = await commissionAction<{ url: string }>("file", {
                  key: intake.source,
                });
                window.open(r.url, "_blank", "noopener,noreferrer");
              })
            }
          >
            Original statement
          </Button>
          <Button variant="secondary" disabled={task.busy || headerTask.busy || resource.loading} onClick={() => void task.run(reload)}>Refresh statement</Button>
          {!monthly&&<Button variant="secondary" onClick={close}>Close statement</Button>}
        </div>
      </div>
      <Feedback task={task} />
      {statementError&&<div role="alert" className="commission-notice">
        Statement updates paused. {statementError} Refresh the statement before saving.
      </div>}
      <fieldset className="commission-statement-body" disabled={!!statementError || resource.loading || headerTask.busy}>
      {intake.status === "VOID" ? (
        <p className="commission-notice">Voided: {intake.voidReason}</p>
      ) : (
        <>
          {monthly ? <div className="intake-actions commission-statement-steps" role="group" aria-label="Statement tasks">
            {!!rows.length && nextStep<4&&<Button className="ui-button--choice" aria-current={activeStep===0?'step':undefined} onClick={()=>chooseStep(0)}>Review column mapping</Button>}
            <Button className="ui-button--choice" aria-current={activeStep===(rows.length?1:0)?'step':undefined} onClick={() => chooseStep(rows.length ? 1 : 0)}>Source rows</Button>
            <Button className="ui-button--choice" aria-current={activeStep===2||activeStep===3?'step':undefined} onClick={() => chooseStep(2)}>Carrier payment</Button>
            {paid && <Button className="ui-button--choice" aria-current={activeStep===4?'step':undefined} onClick={()=>setChosenStep(4)}>Payment summary</Button>}
            {activeStep===1&&intake.needsReview>0&&<Button variant="link" onClick={()=>navigate({tab:'settings',settingsSection:'commission-existing-policies',intakeStep:1})}>Review policy tracking</Button>}
          </div> : paid ? null : <><CommissionJourney nextStep={nextStep} activeStep={activeStep} choose={chooseStep} />
          <StatementSummary detail={detail} data={data} choose={chooseStep} /></>}
          {nextStep < 2 && settlements.some(s => s.status === "RECORDED" || s.status === "POSTING") && <p role="status" className="commission-notice">Payment recorded. Complete the source review before allocating or posting this settlement.</p>}
          {nextStep>=2 && !correcting && !editingRows && <div className="intake-completion-note" role="status">
            <strong>Source review complete</strong>
            <span>{statementRowCounts(rows)} · {money(intake.rowTotalCents)} reconciled. {completionText}</span>
          </div>}
          {monthly && !agencyOnly && !paid && nextStep>=2 && activeStep>=2 && !editingRows && renderPayrollImpact?.(intake,()=>chooseStep(1))}
          {!monthly && !paid && activeStep !== nextStep && <div className="intake-completion-note"><span>{activeStep === 1 && nextStep === 0 ? "Enter source rows below. Each row still needs your review before posting." : activeStep > nextStep ? "Record received money now; source review is still required before posting." : "You are viewing an earlier step. Its saved work is complete."}</span><Button variant="secondary" onClick={() => chooseStep(nextStep)}>Return to {commissionSteps[nextStep].toLowerCase()}</Button></div>}
          {printed?.carrierId && printed.carrierId!==intake.carrierId &&
            <p role="alert" className="commission-notice">The document suggests {data.carriers.find(c=>c.id===printed.carrierId)?.name}. Verify the carrier before importing. A saved statement keeps its original carrier.</p>}
          {printed?.conflicts.length ? <p className="commission-notice">Check the original for conflicting or unclear {printed.conflicts.join(', ')}.</p> : null}
          <CommissionPanel title="Statement details & control total" hint={intake.totalCents === undefined ? "Enter the statement total" : money(intake.totalCents) + " saved"} open={intake.totalCents===undefined || !!(printed?.statementDate&&!intake.statementDate || printed?.statementPeriod&&!intake.statementPeriod) || (!!rows.length && intake.totalCents!==intake.rowTotalCents)} >
          <HeaderEditor
            key={
              JSON.stringify([intake.totalCents,intake.statementDate,intake.statementPeriod,intake.reference])
            }
            printed={printed}
            task={headerTask}
            draftCents={draftCents}
            intake={intake}
            refresh={reload}
            onError={onError}
          />
          </CommissionPanel>
          <div className={activeStep < 2 ? "intake-review-layout" : "intake-current-work"}>
          {activeStep < 2 && <CommissionSourcePreview intake={intake} onError={onError} />}
          <div className="intake-review-main">
          {shown(0) && <div id="intake-import" hidden={activeStep !== 0}>
          <h3 tabIndex={-1}>Import source</h3>
          <CommissionPanel
            title="Import statement rows"
            open={activeStep===0}
            hint="Check columns, compare the preview, then import for review"
          >
            {editingRows&&<p className="commission-notice" role="alert">Save the changes in Source rows before applying a new mapping. You can save rows as pending.</p>}
            <IntakeImport
              editingRows={editingRows}
              settlements={settlements}
              intake={intake}
              rows={rows}
              data={data}
              templates={templates.filter(t=>t.carrierId===intake.carrierId)}
              onDetails={setPrinted}
              refresh={reload}
              saveRows={saveRows}
              onError={onError}
            />
          </CommissionPanel>
          <div className="intake-source-options"><p>Cannot read this file automatically? Enter its rows, then confirm policy matches and eligibility.</p><Button variant="secondary" onClick={() => chooseStep(1)}>Enter source rows manually</Button></div>
          </div>}{shown(1) && <div hidden={activeStep !== 1}><RowsEditor
            key={"rows-" + rows.map((r) => r.id + ":" + r.version).sort().join(",")}
            detail={detail}
            data={data}
            refresh={refresh}
            saveRows={saveRows}
            onDirtyChange={updateRowState}
            onContinue={() => chooseStep(nextStep)}
            renderPolicySetup={renderPolicySetup}
            onError={onError}
          />
          </div>}
          {(shown(2) || shown(3)) && <section className="card" id="intake-payment" hidden={activeStep < 2 || activeStep === 4}>
            <div className="commission-section-heading">
              <div>
                <h3 tabIndex={-1}>{activeStep === 3 ? agencyOnly ? "Review agency-only payment" : monthly ? lateOnly ? "Payment recorded for a later payroll" : "Payment ready for monthly review" : "Review & post settlement" : covered && !anotherReceipt ? "Carrier payment recorded" : "Confirm carrier payment"}</h3>
                <p>
                  Record actual agency commission received or retained. The
                  statement received date does not establish payment.
                </p>
              </div>
            </div>
            {payments.length>0 && <div className="intake-receipt-history">
              <strong>Saved carrier receipts</strong>
              {payments.map(s=><div key={s.id}>
                <p>{s.bankReference??s.reference} · {s.receivedOn} · <strong>{money(s.totalCents)}</strong> · {s.settlementType==='RETAINED'?'Retained at settlement':s.settlementType==='NET_SETTLEMENT'?'Net settlement':'Carrier deposit'} · {s.status.toLowerCase()}</p>
                {s.evidence && <p className="small">{s.evidence}</p>}
                {s.correction && <details>
                  <summary>Payment corrected · {s.correction.at.slice(0,10)}</summary>
                  <p>Previously {s.correction.previous.reference} · {s.correction.previous.receivedOn} · {money(s.correction.previous.totalCents)}</p>
                  <p>{s.correction.previous.evidence}</p>
                  <p>{s.correction.reason} · {s.correction.by}</p>
                </details>}
                {!agencyOnly && receiptCutoff && s.receivedOn>receiptCutoff && <p className="small">Received after the {receiptCutoff} cutoff. Review this payment in a later payroll.</p>}
                {canCorrectReceipt(s) && <Button variant="link" type="button" disabled={editingRows||enteringPayment}
                  onClick={()=>setCorrection({receipt:s,intake})}>Correct payment</Button>}
              </div>)}
              {balance!==undefined && <p>Received {money(received)} · {balance<0?'Above statement total':'Remaining balance'} <strong>{money(Math.abs(balance))}</strong></p>}
            </div>}
            {correction && <SettlementForm intake={correction.intake} settlements={settlements}
              correction={correction.receipt} cancelCorrection={()=>setCorrection(undefined)} onError={onError}
              refresh={async()=>{setCorrection(undefined);await reload();setChosenStep(null);setFocusStep(true);}}/>}
            {payments.length>0 && (editingRows||enteringPayment) && <p className="small">Finish the open edits before correcting a saved receipt.</p>}
            {shown(2) && <div hidden={activeStep !== 2}>
              {!payments.length && <div className="intake-completion-note">
                <span>{intake.pendingBankActivity
                  ? 'Bank activity pending. Confirm the actual date and amount after it clears.'
                  : matchingDeposits.length ? 'Check saved deposits before entering a new payment.'
                  : 'Awaiting payment. Leave the statement open until the carrier pays.'}</span>
                <Button type="button" variant="secondary" disabled={task.busy||enteringPayment||editingRows}
                  onClick={()=>void task.run(async()=>{
                    await commissionAction('setIntakeBankPending',{id:intake.id,version:intake.version,pending:!intake.pendingBankActivity});
                    await reload();
                  })}>{intake.pendingBankActivity?'Clear pending bank status':'Mark bank activity pending'}</Button>
                <Button type="button" variant="link" onClick={()=>monthly?navigate({tab:'payroll',cycleId:target.cycleId}):close()}>Awaiting payment · return later</Button>
              </div>}
              {((nextStep < 4 && !covered) || anotherReceipt) ? <>
              {!!matchingDeposits.length && !differentPayment && <CommissionDepositMatch options={matchingDeposits} intake={intake} balance={balance!}
                cutoff={receiptCutoff} disabled={depositStale||!!resource.refreshError||task.busy||editingRows||enteringPayment||!!correction}
                run={task.run} refresh={afterPayment}/>}
              {!!matchingDeposits.length && <Button variant="link" type="button" aria-expanded={differentPayment}
                disabled={task.busy||enteringPayment} onClick={()=>setDifferentPayment(!differentPayment)}>
                {differentPayment?'Return to saved deposits':'Record a different payment'}
              </Button>}
              <fieldset className="commission-manual-receipt" hidden={!!matchingDeposits.length&&!differentPayment&&!enteringPayment} disabled={task.busy}>
              <p className="intake-step-help">Enter the payment reference, actual receipt date, amount and evidence. Then return to review the payroll calculations. If payment has not arrived, leave this step for later; your source review is saved.</p>
              <SettlementForm onPaymentEdit={setEnteringPayment} key={settlements.map(s => s.id + ":" + s.version).join(",")} intake={intake} settlements={settlements} refresh={afterPayment} onError={onError} />
              </fieldset>
              </> : <>
                <p>The saved receipts cover this statement. Check the evidence above before entering another payment.</p>
                {nextStep!==4 && <Button type="button" variant="primary" onClick={()=>chooseStep(nextStep)}>{nextStep<2?'Complete source review':'Review saved payment'}</Button>}
                <Button type="button" variant="secondary" onClick={() => setAnotherReceipt(true)}>Record another receipt</Button>
              </>}
            </div>}
            {shown(3) && <div hidden={activeStep !== 3}>
            {monthly && !agencyOnly && <div className="intake-completion-note">
              <p>{lateOnly?'Keep the saved payment for a later run. It falls outside this payroll.':'Review employee calculations in payroll. Open the allocation editor for a partial or net payment.'}</p>
              <Button variant="primary" onClick={() => navigate({tab:'payroll',cycleId:target.cycleId})}>Review monthly payroll</Button>
            </div>}
            {settlements.map((s) => (
              <SettlementCard
                monthly={monthly}
                agencyOnly={agencyOnly}
                editing={editingRows || enteringPayment || !!correction}
                key={s.id + ":" + s.version}
                settlement={s}
                detail={detail}
                data={data}
                refresh={reload}
                onError={onError}
              />
            ))}
            </div>}
            {!settlements.length && (
              <p className="small muted">
                No payment recorded. This statement does not create earnings or
                block payroll while awaiting payment.
              </p>
            )}
          </section>}
          <section id="intake-complete" className="card" hidden={activeStep !== 4}>
            <h3 tabIndex={-1}>Statement and carrier payment complete</h3>{paid ? <>
              <p><strong>Payroll complete · {money(paid.cents)} paid</strong>{paid.dates.length?' on '+paid.dates.join(', '):''}. No further payroll action is needed.</p>
              {monthly && <Button onClick={()=>navigate({tab:'payroll',cycleId:target.cycleId})}>Return to payroll</Button>}
            </> : agencyOnly ? <>
              <p>The agency receipt is posted. Employee earnings are $0.00. No payroll approval is needed for this statement.</p>
              {monthly && !onPrepared && <Button variant="primary" onClick={()=>navigate({tab:'payroll',cycleId:target.cycleId})}>Return to payroll</Button>}
            </> : <p>Return to payroll to review the included earnings and this run’s approval or payment status.</p>}
            {settlements.map(s => <p key={s.id}>{s.reference} · {money(s.totalCents)} · {s.status}</p>)}
          </section>
          </div>
          </div>
          {nextStep < 2 && activeStep < 2 && !covered && <details className="intake-source-options"><summary>Carrier payment already received?</summary><p>You can record the receipt now. Matching and eligibility review must still finish before allocation and posting.</p><Button type="button" variant="secondary" onClick={() => chooseStep(2)}>Record received payment</Button></details>}
          <CommissionPanel title="Payment history" hint={settlements.length ? `${settlements.length} recorded ${settlements.length===1?'settlement':'settlements'}` : "No payments recorded"}>
            {settlements.map(s => <p key={s.id}>{s.reference} · {s.receivedOn} · {money(s.totalCents)} · {s.status}</p>)}
          </CommissionPanel>
          <CommissionPanel
            title="Void this intake"
            danger
            hint="Retain the original document and audit trail"
          >
            <VoidForm
              label="Void statement intake"
              action="voidStatementIntake"
              input={{ id, version: intake.version }}
              refresh={reload}
              onError={onError}
            />
          </CommissionPanel>
        </>
      )}
      </fieldset>
    </div>
  );
}
function HeaderEditor({
  task,
  printed,
  draftCents,
  intake,
  refresh,
  onError,
}: {
  intake: StatementIntake;
  printed?: StatementDetails;
  task: ReturnType<typeof useTask>;
  draftCents?: number|null;
  refresh: () => Promise<void>;
  onError: (e: unknown) => void;
}) {
  const [total, setTotal] = useState(
      intake.totalCents === undefined
        ? ""
        : (intake.totalCents / 100).toFixed(2),
    ),
    [date, setDate] = useState(intake.statementDate ?? ""),
    [period,setPeriod]=useState(intake.statementPeriod??''),
    [reference,setReference]=useState(intake.reference);
  const initial = useRef(JSON.stringify([total,date,period,reference]));
  // Even an invalid amount (null) pins the row draft to its current statement revision.
  const rowsDirty = draftCents !== undefined;
  const source = printed && (!printed.carrierId || printed.carrierId===intake.carrierId) && !printed.conflicts.includes('carrier') ? printed : undefined;
  const suggestedRef=source?.reference && source.reference!==reference &&
    reference===intake.filename.replace(/\.[^.]+$/,'') ? source.reference : undefined;
  const { markClean } = useUnsavedChanges(
    JSON.stringify([total,date,period,reference]) !== initial.current,
    { busy: task.busy },
  );
  const currentRows = rowsDirty ? draftCents : intake.rowTotalCents;
  const difference =
    total === "" || currentRows===null
      ? undefined
      : (() => {
          try {
            return importedMoney(total) - currentRows;
          } catch {
            return undefined;
          }
        })();
  return (
    <form
      className="card intake-control"
      onSubmit={(e) => {
        e.preventDefault();
        if (rowsDirty) return;
        void task.run(async () => {
          await commissionAction("saveStatementIntake", {
            ...intake,
            totalCents: total === "" ? null : importedMoney(total),
            statementDate: date,
            statementPeriod:period.trim(),reference:reference.trim(),
          });
          markClean();
          await refresh();
        });
      }}
    >
      <fieldset disabled={task.busy}>
        {source && ((!total&&source.totalCents!=null)||(!date&&source.statementDate)||(!period&&source.statementPeriod)||suggestedRef) &&
          <div className="commission-notice">
            <strong>From the statement</strong>
            <p>{[suggestedRef,!period&&source.statementPeriod,!date&&source.statementDate,!total&&source.totalCents!=null&&money(source.totalCents)].filter(Boolean).join(' · ')}</p>
            <Button type="button" variant="secondary" onClick={()=>{
              if (!total && source.totalCents!=null) setTotal((source.totalCents/100).toFixed(2));
              if (!date && source.statementDate) setDate(source.statementDate);
              if (!period && source.statementPeriod) setPeriod(source.statementPeriod);
              if (suggestedRef) setReference(suggestedRef);
            }}>Use printed details</Button>
          </div>}
        {source?.totalCents!=null && difference!==undefined && importedMoney(total)!==source.totalCents &&
          <p className="commission-notice">The printed total appears to be {money(source.totalCents)}. Check the original before saving.</p>}
        <div className="form-grid">
          <Field label="Statement reference" value={reference} set={setReference} />
          <Field label="Statement period (optional)" value={period} set={setPeriod} />
          <Field
            label="Statement agency commission total ($)"
            currency
            value={total}
            set={setTotal}
          />
          <Field
            label="Statement date (optional)"
            type="date"
            value={date}
            set={setDate}
          />
          <div className="field">
            <span>{draftCents===undefined?'Imported / entered rows':'Current rows · unsaved'}</span>
            <strong>{currentRows===null?'Check amounts':money(currentRows)}</strong>
            <span className={intake.rowCount && difference ? "error-text small" : "small muted"}>
              {currentRows===null ? "Check missing or invalid row amounts." : !intake.rowCount && draftCents===undefined ? "Import the source rows to compare them with this total." : difference === undefined
                ? "Enter the source total before posting."
                : difference
                  ? money(difference) + " difference to resolve"
                  : "Statement total reconciles"}
            </span>
          </div>
        </div>
        {rowsDirty && <p role="status" className="commission-notice">
          Save the source rows before saving statement details. You can leave rows pending.
        </p>}
        <Button variant="secondary" disabled={rowsDirty || !reference.trim()}>Save statement details</Button>
      </fieldset>
      <CommissionDraftRecovery compact intake={intake} scope="header" value={{ total, date, period, reference }}
        restore={d => { setTotal(d.total); setDate(d.date); setReference(d.reference??intake.reference);setPeriod(d.period??intake.statementPeriod??""); }} disabled={task.busy} onError={onError}
        renderSaved={d => <dl className="intake-saved-values"><div><dt>Reference</dt><dd>{d.reference||intake.reference}</dd></div><div><dt>Period</dt><dd>{d.period||"Not entered"}</dd></div><div><dt>Date</dt><dd>{d.date || "Not entered"}</dd></div><div><dt>Total</dt><dd>{displayCommissionAmount(d.total) || "Not entered"}</dd></div></dl>} />
      <Feedback task={task} />
    </form>
  );
}
type SourceTable = { name: string; rows: string[][]; confidence?: number };
function SourceEvidence({row, carrierId, policies}: {
  row: IntakeRow; carrierId: string; policies: CommissionOverview["policies"];
}) {
  const source = row.sourceDetails;
  const evidence = travelersEvidence(row, carrierId, policies);
  const formatted=formattedPolicy(row,carrierId,policies);
  if (!source && !evidence) return null;
  return <div className="intake-evidence">
    {source?.insured && <span>Insured · {source.insured}</span>}
    {source?.invoice && <span>Invoice · {source.invoice}</span>}
    {source?.transactionId && source.transactionId !== row.lineRef && <span>Carrier transaction ID · {source.transactionId}</span>}
    {source?.invoiceDate && <span>Invoice date · {source.invoiceDate}</span>}
    {source?.paymentDate && <span>Payment date on statement · {source.paymentDate}</span>}
    {evidence && <span>{evidence.message}</span>}
    {formatted && <span>Only spacing or punctuation differs from {formatted.policyNumber}. Insured and term match.</span>}
  </div>;
}

type ChangeLine = { id:string; row:string|number; policy:string; amount:string; before:string; after:string };
function StatementChanges({title, lines, hint, action, stale, busy, close, apply}:{
  title:string; lines:ChangeLine[]; hint:string; action:string; stale:boolean; busy:boolean; close:()=>void; apply:()=>void;
}) {
  return <Modal title={title} className="commission-policy-dialog" closeLabel="Close review" onClose={()=>{if(!busy) close();}}>
    <p className="commission-modal-context">{hint}</p>
    <div className="commission-scroll">
      <Table aria-label="Proposed changes" className="commission-change-preview">
        <thead><tr><th>Row</th><th>Policy or summary</th><th>Current</th><th>Proposed</th><th>Agency amount</th></tr></thead>
        <tbody>{lines.map(line=><tr key={line.id}><td>{line.row}</td><td>{line.policy}</td>
          <td>{line.before}</td><td><strong>{line.after}</strong></td><td>{line.amount}</td></tr>)}</tbody>
      </Table>
    </div>
    {stale&&<p role="alert" className="error-text">The source or policy details changed. Close this review and check the rows again.</p>}
    <div className="intake-actions commission-change-actions">
      <Button type="button" disabled={busy} onClick={close}>Cancel</Button>
      <Button type="button" variant="primary" disabled={busy||stale||!lines.length} onClick={apply}>{action}</Button>
    </div>
  </Modal>;
}

function IntakeImport({
  editingRows,
  intake,
  settlements,
  rows,
  data,
  templates,
  onDetails,
  refresh,
  saveRows,
  onError,
}: {
  intake: StatementIntake;
  rows: IntakeRow[];
  settlements: IntakeSettlement[];
  editingRows: boolean;
  data: CommissionOverview;
  templates: CarrierImportTemplate[];
  onDetails: (details:StatementDetails)=>void;
  refresh: () => Promise<void>;
  saveRows: (rows: IntakeRow[], reviewed: boolean, reviewVersions?:Record<string,number>) => Promise<void>;
  onError: (e: unknown) => void;
}) {
  const [tables, setTables] = useState<SourceTable[]>([]),
    [sheet, setSheet] = useState(0),
    [header, setHeader] = useState(0),
    [mapping, setMapping] = useState(emptyImportMapping),
    [splitInvoices, setSplitInvoices] = useState(false),
    [acceptedReferences,setAcceptedReferences] = useState(''),
    [reviewed, setReviewed] = useState(false),
    [text, setText] = useState(""),
    [processing, setProcessing] = useState(false),
    [pollCount, setPollCount] = useState(0);
  const [repairReview, setRepairReview] = useState<ChangeLine[]>();
  const alive = useRef(true);
  const task = useTask(onError),
    table = tables[sheet]?.rows.slice(header);
  const existingRows = new Map(rows.map(r=>[r.id,r]));
  let preview: IntakeRow[] = [],
    issue = "";
  if (table)
    try {
      preview = prepareIntakeRows(
        table,
        mapping,
        intake.id,
        sheet * 10000 + header,
        data.policies,
        intake.carrierId,
        header,
      ).map((r) => ({
        ...r,
        version: existingRows.get(r.id)?.version ?? 0,
      }));
    } catch (e) {
      issue = (e as Error).message;
    }
  const invoiceRows = preview.filter(row => row.sourceDetails?.invoiceLine);
  const useInvoiceLines = splitInvoices && invoiceRows.length > 0;
  if (useInvoiceLines) preview = preview.map(row => row.sourceDetails?.invoiceLine
    ? {...row, lineRef: row.sourceDetails.invoiceLine} : row);
  const proposal = table && !rows.length && !editingRows && !invoiceRows.length
    ? statementReferenceProposal(table[0],mapping,text,preview,intake.carrierName) : undefined;
  const proposalKey = proposal && JSON.stringify([sheet,header,mapping,...proposal.suggestions]);
  const applyReferences = !!proposal && acceptedReferences===proposalKey;
  if(applyReferences) preview=preview.map(row=>proposal.suggestions.has(row.id)
    ? {...row,lineRef:proposal.suggestions.get(row.id)!} : row);
  const duplicates = repeatedReferences(preview);
  const duplicateKeys = new Set(duplicates.map(([key])=>key));
  const typeDifferences = new Map(preview.map(row => [row.id, businessTypeConflict(row,data.policies.find(p=>p.id===row.policyId))]));
  const correctionCount = preview.filter(r => !r.policyId || r.importIssue || !r.lineRef || typeDifferences.get(r.id) ||
    transactionReferences(r).some(ref=>duplicateKeys.has(ref.toLowerCase()))).length;
  const mappedTotal = sum(preview.map(r=>r.agencyCents ?? 0));
  const individualReferences = mapping.reference === INDIVIDUAL_REFERENCE;
  const referenceHeading = table?.[0]?.[mapping.reference]?.trim().toLowerCase().replace(/\s+/g,' ');
  const accountReference = referenceHeading === 'account number';
  const describedInvoice = referenceHeading === 'invoice no. & description';
  const canSaveFormat = !accountReference && !describedInvoice && !proposal && !individualReferences && !duplicates.length && !useInvoiceLines && !preview.some(r=>!r.summaryLabel&&!r.lineRef);
  const template=matchingLayout(templates,intake.carrierId,table?.[0]);
  const changedLayout=!!templates.length && !!table && !template;
  const hasSourceDates = preview.some(r=>r.sourceDetails?.invoiceDate || r.sourceDetails?.paymentDate);
  const lockedIds = new Set(settlements.filter(s=>s.status!=='VOID').flatMap(s=>s.allocations.map(a=>a.rowId)));
  const repairs = preview.flatMap(imported=>{
    const original=existingRows.get(imported.id);
    if(!original||lockedIds.has(original.id)||original.deleted||original.postedCents||!imported.lineRef.trim()||original.lineRef===imported.lineRef) return [];
    if (!original.policyNumber.trim() || original.policyNumber.trim().toUpperCase() !== imported.policyNumber.toUpperCase()) return [];
    if (original.raw?.[1] && original.lineRef.trim() && original.raw[1] !== original.lineRef) return [];
    if (useInvoiceLines && imported.sourceDetails?.invoiceLine && (original.agencyCents !== imported.agencyCents ||
        original.effectiveDate && imported.effectiveDate && original.effectiveDate !== imported.effectiveDate)) return [];
    return [{...original,lineRef:imported.lineRef,sourceDetails:original.sourceDetails ?? imported.sourceDetails,reviewStatus:'PENDING' as const}];
  });
  const updatedById = new Map(repairs.map(r=>[r.id,r]));
  const repairedRows=rows.map(row=>updatedById.get(row.id)??row);
  const proposedRepairs=():ChangeLine[]=>repairs.map(row=>({
    id:row.id, row:row.sourceRow??row.id, policy:row.policyNumber,
    amount:row.agencyCents===undefined?'Check amount':money(row.agencyCents),
    before:existingRows.get(row.id)?.lineRef||'Missing', after:row.lineRef,
  }));
  const replacing = preview.filter(r=>existingRows.has(r.id));
  const differentRows = !!rows.length && (replacing.length !== rows.length || replacing.length !== preview.length);
  const protectedRows = differentRows || rows.some(old=>lockedIds.has(old.id)||old.deleted||old.postedCents||old.reviewStatus!=='PENDING'||
    old.policyId||old.note||(old.raw && (old.raw[0]!==old.policyNumber||old.raw[1]!==old.lineRef)));
  const review=planStatementReview(intake,preview,data.policies,settlements);
  const excludedIds=new Set(protectedRows||editingRows ? [] : review.exclusions.map(r=>r.id));
  const previewTotal=excludedIds.size ? review.total : mappedTotal;
  const importRows=async(combined:boolean)=>{
    if(canSaveFormat && !table![0].some(h=>h.length>200) &&
      (!template || Object.keys(mapping).some(key=>mapping[key as keyof typeof mapping]!==template.mapping[key as keyof typeof mapping])))
      await commissionAction("saveCarrierImportTemplate", {carrierId:intake.carrierId, version:template?.version??0, headers:table![0],mapping});
    await saveRows(combined?review.proposed:preview,combined,combined?review.versions:undefined);
    setReviewed(false);
    task.setMessage(combined?'Review saved. Check any exceptions before verifying payment.':'Source rows saved. Review matches and eligibility below.');
  };
  const choose = (next: SourceTable[], requestedSheet?: number, requestedHeader?: number) => {
    if (!alive.current) return;
    const suggested = suggestImportTable(requestedSheet === undefined ? next : [next[requestedSheet]], templates);
    const index = requestedSheet ?? suggested?.sheet ?? 0;
    const head = requestedHeader ?? suggested?.header ?? 0;
    setTables(next);
    setAcceptedReferences('');
    setSplitInvoices(false);
    setSheet(index);
    setHeader(head);
    const headings=next[index]?.rows[head]??[];
    setMapping(suggestImportMapping(headings,matchingLayout(templates,intake.carrierId,headings)));
    setReviewed(false);
  };
  const autoPrepared=useRef(false);
  const hasRows=useRef(false);
  hasRows.current=editingRows || rows.length>0;
  const prepare=async(next:SourceTable[],rawText='')=>{
    if(!alive.current)return;
    choose(next);
    const info=statementDetails(next,rawText,data.carriers,data.carrierAliases,intake.filename);
    onDetails(info);
    if(hasRows.current||autoPrepared.current||info.conflicts.includes('carrier')||
      (info.carrierId&&info.carrierId!==intake.carrierId))return;
    const proposed=prepareSavedStatementFormat(next,templates,intake.id,intake.carrierId,data.policies);
    if(!proposed?.length||repeatedReferences(proposed).length||proposed.some(r=>!r.summaryLabel&&!r.lineRef))return;
    autoPrepared.current=true;
    await saveRows(proposed,false);
    task.setMessage('Saved carrier format reused. Source rows are prepared for your review; no money has been posted.');
  };
  useUnsavedChanges(reviewed, { busy: task.busy });
  const read = async () => {
    if (/\.(csv|xlsx)$/i.test(intake.filename)) {
      const source = await commissionAction<{ url: string }>("file", {
        key: intake.source,
      });
      const response = await fetchStatementFile(source.url,"Could not read the original file.");
      if (/\.xlsx$/i.test(intake.filename))
        await prepare(
          readCommissionWorkbook(new Uint8Array(await response.arrayBuffer())),
        );
      else
        await prepare([
          {
            name: intake.filename,
            rows: parseStatementCsv(await response.text()),
          },
        ]);
    } else {
      const result = await commissionAction<{
        status: string;
        tables?: SourceTable[];
        text?: string;
      }>("extractIntakeDocument", { id: intake.id, version: intake.version });
      if (!alive.current) return;
      if (result.status === "PROCESSING") {
        setProcessing(true);
        task.setMessage(
          "Extracting the source. Progress checks continue automatically; your file is saved.",
        );
        if (!intake.extractionJobId) await refresh();
      } else {
        setProcessing(false);
        await prepare(result.tables ?? [], result.text);
        setText(result.text ?? "");
        task.setMessage(
          "Review all extracted values against the original before importing.",
        );
      }
    }
  };
  const readRef = useRef(read);
  readRef.current = read;
  useEffect(() => {
    alive.current = true;
    if (!rows.length || !!intake.extractionJobId || /\.(csv|xlsx)$/i.test(intake.filename)) void task.run(() => readRef.current());
    return () => { alive.current = false; };
  }, [intake.id, intake.source]);
  useEffect(() => {
    if (!processing || task.busy) return;
    if (pollCount >= 60) {
      setProcessing(false);
      task.setMessage("Extraction is taking longer than expected. Your source is saved; check again when ready.");
      return;
    }
    const timer = window.setTimeout(() => {
      void task.run(() => readRef.current()).then(ok => {
        if (!alive.current) return;
        if (!ok) setProcessing(false);
        setPollCount(n => n + 1);
      });
    }, 3000);
    return () => window.clearTimeout(timer);
  }, [processing, pollCount, task.busy]);
  return (
    <div>
      <section className="intake-import-guide" aria-label="Source import instructions">
        <h3>{rows.length ? "Source import options" : "Next: check columns, then import"}</h3>
        <ol>
          <li><strong>Check the column choices.</strong> {template && individualReferences ? "The saved format does not supply a usable transaction ID. Review each reference below." : template ? "Check the saved carrier format against this statement." : "Recognizable headings are suggested automatically. A worksheet and header are selected when only one matches the required columns."} Correct any missing or incorrect choice.</li>
          <li><strong>Compare the preview with the original.</strong> Check policy numbers, references, amounts, dates and transaction types.</li>
          <li><strong>Prepare rows for review.</strong> Confirm the preview after checking the original. If correcting references, apply only those changes.</li>
        </ol>
        <p className="small">{rows.length ? "Review the new references before applying corrections. Existing decisions and allocations are protected from full reimport." : "The file is saved; its rows still need to be imported."} This step creates no earnings and records no payment.</p>
      </section>
      <div className="intake-actions">
        <Button
          variant="secondary"
          disabled={task.busy}
          onClick={() => { setPollCount(0); void task.run(read); }}
        >
          {task.busy
            ? "Reading…"
            : /\.(csv|xlsx)$/i.test(intake.filename)
              ? tables.length ? "Reload source file" : "Read saved spreadsheet"
              : intake.extractionJobId
                ? "Check PDF extraction"
                : "Extract PDF / image"}
        </Button>
        {intake.extractionJobId && (
          <Button
            variant="secondary"
            disabled={task.busy}
            onClick={() =>
              void task.run(async () => {
                await commissionAction("extractIntakeDocument", {
                  id: intake.id,
                  version: intake.version,
                  restart: true,
                  requestId: crypto.randomUUID(),
                });
                await refresh();
                setTables([]); setText(""); setReviewed(false);
                setPollCount(0); setProcessing(true);
                task.setMessage("New extraction started. Progress checks continue automatically.");
              })
            }
          >
            Restart extraction
          </Button>
        )}
      </div>
      <Feedback task={task} />
      {!!tables.length && (
        <>
          <details className="intake-source-options"><summary>Worksheet &amp; header options · {tables[sheet].name} · row {header + 1}</summary>
          <div className="form-grid">
            <label className="field">
              Table / worksheet
              <Select
                value={sheet}
                onChange={(e) => choose(tables, Number(e.target.value))}
              >
                {tables.map((t, i) => (
                  <option key={i} value={i}>
                    {t.name}
                  </option>
                ))}
              </Select>
            </label>
            <label className="field">
              Header row
              <Input
                type="number"
                min={1}
                max={tables[sheet].rows.length - 1}
                value={header + 1}
                onChange={(e) =>
                  choose(tables, sheet, Math.max(0, Number(e.target.value) - 1))
                }
              />
            </label>
          </div>
          </details>
          {tables[sheet].confidence !== undefined && (
            <p className="small muted">
              Extraction confidence {tables[sheet].confidence!.toFixed(1)}%.
              Verify policy numbers, dates, signs and totals.
            </p>
          )}
          {changedLayout && <p className="commission-notice" role="status">The column layout has changed since the last {intake.carrierName} import. Check the samples before accepting this mapping.</p>}
          <div className="form-grid" id="intake-column-mapping">
            {(
              [
                ["policy", "Policy number"],
                ["reference", "Transaction reference"],
                ["amount", "Agency commission amount"],
                ["effective", "Policy effective date"],
                ["transaction", "Transaction type"],
              ] as const
            ).map(([key, label]) => (
              <label className="field" key={key}>
                {label}
                <Select
                  aria-label={label}
                  value={mapping[key]}
                  onChange={(e) => {
                    setMapping({ ...mapping, [key]: Number(e.target.value) });
                    setAcceptedReferences('');
                    setSplitInvoices(false);
                    setReviewed(false);
                  }}
                >
                  <option value={-1}>
                    {key === "effective" || key === "transaction"
                      ? "Not supplied"
                      : "Choose column"}
                  </option>
                  {key==="reference" && <option value={INDIVIDUAL_REFERENCE}>No reference column · review individually</option>}
                  {table?.[0]?.map((name, i) => (
                    <option value={i} key={i}>
                      {name || "Column " + (i + 1)}
                    </option>
                  ))}
                </Select>
                {mapping[key]>=0 && <small className="intake-mapping-sample">Sample · {table?.slice(1).find(r=>r[mapping[key]]?.trim())?.[mapping[key]] || "Empty column"}</small>}
              </label>
            ))}
          </div>
          {issue && <p className="commission-notice" role="alert">{issue}</p>}
          {accountReference && <p className="commission-notice" role="status">An account number can repeat across statements. Verify it identifies this transaction or choose individual references. This mapping will apply to this file only.</p>}
          {describedInvoice && !proposal && <p className="commission-notice" role="status">This column combines invoice numbers with descriptions. Check each invoice number in row details. Only use a policy effective date if the statement supplies it separately.</p>}
          {proposal && <section className="intake-invoice-review" aria-label="Suggested transaction references">
            <strong>Check transaction references</strong>
            <p>{individualReferences ? 'This statement has no transaction ID column. Check the agent, statement month and policy against the original.' :
              'The invoice column includes a description. Check each number before using it.'} These choices apply to this file only.</p>
            {preview.filter(row=>proposal.suggestions.has(row.id)).map(row=><div key={row.id}>
              Row {row.sourceRow} · {row.raw?.[1] || row.policyNumber} → <strong>{proposal.suggestions.get(row.id)}</strong>
            </div>)}
            <label className="intake-check"><Input type="checkbox" checked={applyReferences}
              onChange={e=>{setAcceptedReferences(e.target.checked?proposalKey!:'');setReviewed(false);}}/>
              {proposal.label}</label>
          </section>}
          {individualReferences && !proposal && <p className="commission-notice">These rows will stay pending. Supply and verify each transaction reference in row details before confirming eligibility.</p>}
          {hasSourceDates && <p className="small muted">Only the policy effective date is used for matching. Invoice and payment dates are shown for comparison. Confirm deposits separately.</p>}
          {!!invoiceRows.length && <section className="intake-invoice-review" aria-label="Shared invoice review">
            <strong>One invoice covers several policies</strong>
            <p>Check these {invoiceRows.length} lines against the original. If the carrier supplied a transaction ID for each line, select that column instead.</p>
            <details><summary>Compare proposed references</summary>
              {invoiceRows.map(r=><div key={r.id}>Row {r.sourceRow} · {money(r.agencyCents!)} · {r.sourceDetails!.invoice} → {r.sourceDetails!.invoiceLine}</div>)}
            </details>
            <label className="intake-check"><Input type="checkbox" checked={useInvoiceLines}
              onChange={e=>{setSplitInvoices(e.currentTarget.checked);setReviewed(false);}} />
              Use invoice and policy as the reference for these {invoiceRows.length} lines</label>
          </section>}
          {!!duplicates.length&&<div role="alert" className="commission-notice">
            <strong>Repeated transaction references</strong>
            <p>{duplicates.slice(0,4).map(([ref,count])=>ref+' ('+count+' rows)').join(', ')}. Check the reference column before importing. A shared invoice can cover several legitimate policy transactions.</p>
            {(!invoiceRows.length || useInvoiceLines) && <p>Keep unresolved rows pending. A repeated carrier transaction ID must be checked against the original before posting.</p>}
          </div>}
          {!!rows.length&&!!repairs.length&&<section className="commission-notice" aria-label="Reference correction">
            <strong>Update transaction references only</strong>
            <p>Compare the source lines below. This keeps policy matches, amounts and exclusions. Review eligibility again on changed lines.</p>
            {repeatedReferences(repairedRows).length>0?<p>Choose a column with distinct references or correct individual references in row details.</p>:
              <Button disabled={task.busy||editingRows} onClick={()=>setRepairReview(proposedRepairs())}>
                Review {repairs.length} reference {repairs.length===1?'correction':'corrections'}
              </Button>}
          </section>}
          {!issue && (
            <>
              <p>
                <strong>
                  {intake.carrierName} · {preview.length} source {preview.length===1?'row':'rows'} ·{" "}
                  {!!excludedIds.size && <>{preview.length-excludedIds.size} remaining after exclusions · </>}
                  {money(previewTotal)} {excludedIds.size ? 'after proposed exclusions' : 'across all rows'}
                </strong>{" "}
                · {excludedIds.size ? review.exceptions.length+(review.exceptions.length===1?' row':' rows')+' left to review' :
                  correctionCount ? correctionCount+(correctionCount===1?" row needs":" rows need")+" matching or correction" : "Ready for eligibility review"}
              </p>
              <div className="intake-import-totals">
                <span>Statement control total <strong>{intake.totalCents===undefined?'Not entered':money(intake.totalCents)}</strong></span>
                {!!excludedIds.size && <span>Proposed summary exclusions <strong>{excludedIds.size}</strong></span>}
                {intake.totalCents!==undefined && <span>Difference from statement <strong>{money(previewTotal-intake.totalCents)}</strong></span>}
              </div>
              <div className="commission-scroll">
                <Table className="intake-import-table" aria-label="Import preview">
                  <thead>
                    <tr>
                      <th>Source row</th>
                      <th>Policy</th>
                      <th>Reference</th>
                      <th>Agency amount</th>
                      <th>Review</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.slice(0, 10).map((r) => (
                      <tr key={r.id}>
                        <td data-label="Source row">{r.sourceRow}</td>
                        <td data-label="Policy">{r.policyNumber}<SourceEvidence row={r} carrierId={intake.carrierId} policies={data.policies}/></td>
                        <td data-label="Reference">{r.lineRef || (excludedIds.has(r.id) ? '—' : "Individual review needed")}</td>
                        <td data-label="Agency amount">
                          {r.agencyCents === undefined
                            ? r.raw?.[2]
                            : money(r.agencyCents)}
                        </td>
                        <td data-label="Review">
                          {excludedIds.has(r.id) ? 'Proposed exclusion · summary' : <>
                          {r.importIssue || typeDifferences.get(r.id)?.message ||
                            (r.policyId
                              ? travelersEvidence(r,intake.carrierId,data.policies)?.match?.id===r.policyId ? "Suggested Travelers match" : formattedPolicy(r,intake.carrierId,data.policies) ? "Suggested formatting match" : "Suggested exact match"
                              : "Needs policy match")}
                          <span className="small muted">{r.effectiveDate || "No effective date"} · {r.transactionType}</span>
                          </>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              </div>
              {preview.length > 10 && (
                <p className="small muted">
                  First 10 rows shown. All {preview.length} rows will remain in
                  the statement for review.
                </p>
              )}
              {!protectedRows && !editingRows && <CommissionReviewSummary plan={review} printed={intake.totalCents}
                disabled={task.busy} confirm={()=>void task.run(()=>importRows(true))}
                mapping={Object.entries(mapping).filter(([,n])=>n>=0).map(([name,n])=>name+' → '+(table?.[0][n]||'column '+(n+1)))}/>}
              <div className="intake-import-confirm">
              <h4>{review.changed.length && review.reconciled && !protectedRows ? 'Or prepare rows for individual review':'Confirm the preview to continue'}</h4>
              {protectedRows&&<p className="commission-notice">{differentRows ? 'The selected table does not line up with the saved rows. Check the worksheet and header.' : 'This statement has saved matches, edits or locked rows.'} Use reference corrections above or edit individual unlocked rows.</p>}
              {!review.changed.length && !!preview.some(r => r.summaryLabel) && <p><strong>{preview.filter(r => r.summaryLabel).length} possible summary rows detected.</strong> They will be retained for review. In the next step, compare their labels with the original and choose Exclude these summary rows.</p>}
              <p className="small">{reviewed ? "Ready to import. The next screen section is policy and eligibility review." : "Check the suggested mapping, then confirm it once to prepare these rows."}</p>
              <p>The confirmation action accepts the displayed mapping for preparation. Financial approval remains separate.</p>
              <div className="intake-actions">
                <Button
                  variant="primary"
                  disabled={task.busy || !preview.length || protectedRows || editingRows}
                  onClick={()=>void task.run(()=>importRows(false))}
                >
                  {!canSaveFormat?'Prepare pending rows without saving format':'Confirm mapping & prepare review'}
                </Button>
              </div></div>
            </>
          )}
        </>
      )}
      {repairReview && <StatementChanges title="Confirm transaction references" lines={repairReview}
        hint="Only the listed references will be saved. Amounts, matches and exclusions stay the same. Check eligibility again for the changed rows."
        action={'Apply '+repairReview.length+' reference '+(repairReview.length===1?'correction':'corrections')}
        stale={editingRows || repeatedReferences(repairedRows).length>0 || JSON.stringify(repairReview)!==JSON.stringify(proposedRepairs())}
        busy={task.busy} close={()=>setRepairReview(undefined)}
        apply={()=>{setRepairReview(undefined);void task.run(async()=>{await saveRows(repairs,false);setReviewed(false);});}} />}
      {!!tables.length && <CommissionDraftRecovery compact intake={intake} scope="import" value={{ sheet, header, mapping }}
        restore={d => { if (tables[d.sheet]) { setSheet(d.sheet); setHeader(d.header); setMapping(d.mapping); setSplitInvoices(false); setAcceptedReferences(''); setReviewed(false); } }}
        disabled={task.busy || processing} onError={onError}
        renderSaved={d => <dl className="intake-saved-values">
          <div><dt>Worksheet</dt><dd>{tables[d.sheet]?.name || "Worksheet unavailable"}</dd></div>
          <div><dt>Header row</dt><dd>{d.header + 1}</dd></div>
          {(Object.keys(importColumnLabels) as (keyof typeof importColumnLabels)[]).map(key => <div key={key}><dt>{importColumnLabels[key]}</dt><dd>{d.mapping[key] === INDIVIDUAL_REFERENCE ? "Review individually" : d.mapping[key] < 0 ? "Not selected" : tables[d.sheet]?.rows[d.header]?.[d.mapping[key]] || "Column unavailable"}</dd></div>)}
        </dl>} />}
      {text && (
        <CommissionPanel
          title="Extracted source text"
          hint="For checking or entering rows manually"
        >
          <pre className="intake-source-text">{text}</pre>
        </CommissionPanel>
      )}
    </div>
  );
}
function ExclusionForm({single=false,count,before,after,apply}:{
  single?:boolean; count:number; before:string; after:string; apply:(reason:RowExclusion)=>void;
}) {
  const [code,setCode]=useState<ExclusionCode|''>('');
  const [custom,setCustom]=useState('');
  return <div className="commission-notice intake-exclusion">
    <div className="form-grid">
      <label className="field">{single?'Reason for excluding this row':'Reason for excluding selected non-transaction rows'}
        <Select value={code} onChange={event=>setCode(event.target.value as ExclusionCode|'')}>
          <option value="">Choose a reason…</option>
          {Object.entries(exclusionReasons).map(([key,label])=><option key={key} value={key}>{label}</option>)}
        </Select>
      </label>
      {code==='other'&&<label className="field">Custom exclusion reason
        <Input maxLength={1000} value={custom} onChange={e=>setCustom(e.target.value)} />
      </label>}
    </div>
    <p>{count} selected · Control total {before} → {after}</p>
    <Button type="button" variant="secondary" disabled={!code || (code==='other'&&!custom.trim())}
      onClick={()=>{if(code) apply(rowExclusion(code,custom.trim()));}}>
      {single?'Exclude this row':'Exclude selected non-transaction rows'}
    </Button>
    <p className="small">For a real receipt without employee earnings, choose Agency only under the review decision.</p>
  </div>;
}

function RowsEditor({
  refresh,
  detail,
  data,
  saveRows,
  renderPolicySetup,
  onError,
  onContinue,
  onDirtyChange,
}: {
  onDirtyChange: (dirty:boolean, cents:number|null) => void;
  detail: Detail;
  data: CommissionOverview;
  refresh:()=>Promise<void>;
  saveRows: (rows: IntakeRow[], reviewed: boolean, reviewVersions?:Record<string,number>) => Promise<void>;
  renderPolicySetup: PolicySetup;
  onError: (e: unknown) => void;
  onContinue: () => void;
}) {
  const {target}=useCommissionWorkflow();
  const request=target.intakeId===detail.intake.id?target.intakeRow:undefined;
  // Ignore late links to a row that changed or was excluded after the payroll review.
  const requestedRow=request && detail.rows.find(r=>r.id===request.id && r.version===request.version && !r.deleted);
  const requestedElement=useRef<HTMLTableRowElement>(null);
  const located=useRef(false);
  const [drafts, setDrafts] = useState(detail.rows),
    [page, setPage] = useState(0),
    [selected, setSelected] = useState<string[]>([]),
    [confirmed, setConfirmed] = useState(false),
    [setupRow, setSetupRow] = useState(""),
    [showDetails, setShowDetails] = useState(!!requestedRow);
  const choiceFor = (r:IntakeRow, choice:string) => update(r.id, chooseEligibility(choice,r.note));
  const [amounts, setAmounts] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      detail.rows.map((r) => [
        r.id,
        r.agencyCents === undefined ? "" : (r.agencyCents / 100).toFixed(2),
      ]),
    ),
  );
  const initialAmounts = useRef(amounts);
  const initial = useRef(JSON.stringify(detail.rows));
  const task = useTask(onError);
  const dirty =
    JSON.stringify(drafts) !== initial.current ||
    JSON.stringify(amounts) !== JSON.stringify(initialAmounts.current);
  const { markClean } = useUnsavedChanges(dirty, { busy: task.busy });
  const currentAmount = (r:IntakeRow) => amounts[r.id]?.trim() ? importedMoney(amounts[r.id]) : r.agencyCents;
  const previewCents = (row:IntakeRow) => {
    try { return currentAmount(row); } catch { return undefined; }
  };
  const rowSum=(omitted:string[]=[])=>{
    const skip=new Set(omitted);
    try {
      const cents=drafts.filter(r=>!r.deleted&&!skip.has(r.id)).map(currentAmount);
      return cents.every((n):n is number=>n!==undefined) ? sum(cents) : null;
    } catch { return null; }
  };
  const liveTotal=rowSum();
  useEffect(()=>onDirtyChange(dirty,liveTotal),[dirty,liveTotal,onDirtyChange]);
  const update = (id: string, value: Partial<IntakeRow>) => {
    setDrafts((prev) =>
      prev.map((r) => (r.id === id ? { ...r, ...value,
        ...(value.reviewStatus || value.policyId !== undefined ? {businessTypeReview: undefined} : {}) } : r)),
    );
    setConfirmed(false);
  };
  const locked = (r: IntakeRow) =>
    !!r.postedCents || detail.settlements.some(
      (s) => s.status !== "VOID" && s.allocations.some((a) => a.rowId === r.id),
    );
  const review=useMemo(()=>planStatementReview(detail.intake,detail.rows,data.policies,detail.settlements),
    [detail.intake,detail.rows,data.policies,detail.settlements]);
  const exceptionIds=new Set(review.exceptions.map(r=>r.id));
  const combined=review.reconciled && !!review.changed.length && !requestedRow;
  const defaultFilter=combined && exceptionIds.size && detail.rows.some(r=>r.raw)?'exceptions':'unresolved';
  const [rowFilter, setRowFilter] = useCommissionPreference('rows-filter:' + detail.intake.id, defaultFilter);
  const [focusedRow, setFocusedRow] = useCommissionPreference('focused-row:' + detail.intake.id, '');
  const needsReference = (r:IntakeRow) => request?.field==='reference' && requestedRow?.id===r.id && !!requestedRow.lineRef.trim() && r.lineRef.trim().toLowerCase()===requestedRow.lineRef.trim().toLowerCase();
  const unresolved = (r: IntakeRow) => !locked(r) && !r.deleted && (needsReference(r) || r.reviewStatus === 'PENDING' ||
    !!rowIssues({...r,agencyCents:previewCents(r)}, detail.intake.carrierId, data.policies, drafts).length);
  const rowChanged = (r: IntakeRow) => JSON.stringify(r) !== JSON.stringify(detail.rows.find(old => old.id === r.id)) ||
    (amounts[r.id] ?? "") !== (r.agencyCents === undefined ? "" : (r.agencyCents / 100).toFixed(2));
  // Keep edited decisions on screen until saved, even when they no longer need review.
  const inReview = (r:IntakeRow) => unresolved(r) || rowChanged(r) || r.id===requestedRow?.id;
  const exceptionRows=drafts.filter(r=>exceptionIds.has(r.id)||rowChanged(r)||r.id===requestedRow?.id);
  const showExceptions=rowFilter==='exceptions' && combined && exceptionRows.length>0;
  const filtered = showExceptions ? exceptionRows : rowFilter === 'all' ? drafts : rowFilter==='excluded' ? drafts.filter(r=>r.deleted || rowChanged(r) || r.id===requestedRow?.id) : drafts.filter(inReview);
  const reviewed = statementStep(detail.intake, detail.settlements) >= 2;
  const balanced=liveTotal!==null && liveTotal===detail.intake.totalCents;
  const reviewReady = drafts.length > 0 && balanced && !drafts.some(unresolved);
  const currentPage = Math.min(page, Math.max(0, Math.ceil(filtered.length / 10) - 1));
  const visible = filtered.slice(currentPage * 10, currentPage * 10 + 10);
  const focus = filtered.find(r => r.id === focusedRow)?.id ?? filtered[0]?.id;
  const mobileRow = filtered.find(r => r.id === focus);
  const displayed = mobileRow && !visible.some(r => r.id === mobileRow.id) ? [...visible, mobileRow] : visible;
  useEffect(()=>{
    located.current=false;
    if (requestedRow) setShowDetails(true);
  },[request?.id,request?.version,request?.field]);
  const requestedIndex=filtered.findIndex(r=>r.id===requestedRow?.id);
  useEffect(()=>{
    if(!request || !requestedRow || requestedIndex<0 || located.current) return;
    const targetPage=Math.floor(requestedIndex/10);
    if(focus!==requestedRow.id || currentPage!==targetPage) {
      setFocusedRow(requestedRow.id);
      setPage(targetPage);
      return;
    }
    const control=requestedElement.current?.querySelector<HTMLElement>('[data-review-field="'+request.field+'"]');
    if(!control) return;
    located.current=true;
    control.scrollIntoView?.({block:'center'});
    control.focus({preventScroll:true});
  },[request,requestedRow,requestedIndex,currentPage,focus,setFocusedRow]);
  const routine = drafts.filter(r => {
    const policy=data.policies.find(p=>p.id===r.policyId);
    if (!policy || policy.ownerWritten || r.summaryLabel || businessTypeConflict(r,policy) || policy.reviewHolds?.some(h=>h.status==='OPEN') || termBeforeAssignment(policy) || policy.eligibility?.eligible===false || policy.allocations?.length) return false;
    return !locked(r) && !r.deleted && r.reviewStatus === 'PENDING' && r.transactionType === 'RECEIPT' &&
      !r.importIssue && (r.agencyCents ?? 0) > 0 && exactPolicyMatches(r,detail.intake.carrierId,data.policies).length === 1 &&
      !rowIssues({...r,reviewStatus:'ELIGIBLE'},detail.intake.carrierId,data.policies,drafts).length;
  });
  const controlTotal=(omitted:string[]=[])=>{
    const cents=rowSum(omitted);
    return cents===null ? 'Check amounts' : money(cents);
  };
  const summaries = drafts.filter(r => !locked(r) && !r.deleted && r.summaryLabel);
  const excludeRows = (ids: string[], reason: (row: IntakeRow) => RowExclusion) => {
    setDrafts(prev => prev.map(r => {
      if (!ids.includes(r.id) || locked(r) || r.deleted) return r;
      const exclusion=reason(r);
      // Preserve an existing review note. Older readers use the note as a fallback.
      return {...r, deleted:true, exclusion, note:r.note || r.summaryLabel || exclusion.custom || exclusion.label};
    }));
    setConfirmed(false); setSelected([]);
  };
  type BulkReview = { ids:string[]; reason?:(row:IntakeRow)=>RowExclusion; lines:ChangeLine[]; skipped:number; total:string };
  const [bulk,setBulk] = useState<BulkReview>();
  const batchPreview = (ids:string[],reason?:BulkReview['reason']) => {
    const selectedIds=new Set(ids);
    const matches=new Set(routine);
    const lines:ChangeLine[]=[];
    for (const r of drafts) {
      if (!selectedIds.has(r.id) || locked(r) || r.deleted || (!reason && !matches.has(r))) continue;
      const removal=reason?.(r);
      const policy=data.policies.find(p=>p.id===r.policyId);
      lines.push({id:r.id,row:r.sourceRow??r.id,policy:r.summaryLabel||r.policyNumber||r.lineRef||'Unknown',
        amount:displayCommissionAmount(amounts[r.id]??'')||'Check amount',
        before:(r.reviewStatus==='PENDING'?'Needs review':r.reviewStatus==='ELIGIBLE'?'Eligible':'Agency only')+
          (r.lineRef?' · '+r.lineRef:''),
        after:removal?'Exclude · '+(removal.custom||removal.label):
          'Eligible · '+policy!.producerName+' · '+policy!.producerBps/100+'%'});
    }
    return {ids,reason,lines,skipped:ids.length-lines.length,
      total:controlTotal()+(reason?' → '+controlTotal(lines.map(line=>line.id)):'')};
  };
  const applyBatch = (change:BulkReview) => {
    const ids=change.lines.map(line=>line.id);
    if (change.reason) excludeRows(ids,change.reason);
    else {
      const ready=new Set(ids);
      setDrafts(prev=>prev.map(r=>ready.has(r.id)?{...r,reviewStatus:'ELIGIBLE'}:r));
      setConfirmed(false);
      setSelected([]);
    }
    setBulk(undefined);
  };
  const reviewBatch = (ids:string[],reason?:BulkReview['reason']) => {
    const change=batchPreview(ids,reason);
    if (ids.length>1) setBulk(change);
    else if (change.lines.length) applyBatch(change);
  };
  const bulkChanged = !!bulk && JSON.stringify(bulk)!==JSON.stringify(batchPreview(bulk.ids,bulk.reason));
  const restoreRow = (r:IntakeRow) => {
    const original=detail.rows.find(old=>old.id===r.id);
    const generated=r.exclusion && r.note===(r.summaryLabel || r.exclusion.custom || r.exclusion.label);
    const note=original&&!original.deleted?original.note:generated?'':r.note;
    update(r.id,{deleted:false,exclusion:undefined,note,reviewStatus:'PENDING'});
  };
  const missingGroups = new Map<string,{row:IntakeRow;count:number}>();
  for(const row of drafts) {
    if(locked(row)||row.deleted||row.policyId||row.summaryLabel) continue;
    const key=rowDecisionKey(detail.intake.carrierId,row);
    const group=missingGroups.get(key);
    if(group) group.count++;
    else missingGroups.set(key,{row,count:1});
  }
  // Unrelated policy updates must not clear an in-progress confirmation.
  // Recheck the selected terms and new matches without replacing other inputs.
  const previousPolicies=useRef<typeof data.policies>();
  useEffect(() => {
    const before=previousPolicies.current;
    previousPolicies.current=data.policies;
    const matches=new Map<string,string>();
    const priorById=new Map(before?.map(p=>[p.id,p]));
    const currentById=new Map(data.policies.map(p=>[p.id,p]));
    const reviewedTerms=new Set(drafts.filter(r=>!locked(r)&&!r.deleted&&r.policyId).map(r=>r.policyId));
    const affected=[...reviewedTerms].some(id=>
      JSON.stringify(priorById.get(id))!==JSON.stringify(currentById.get(id)));
    for (const row of drafts) {
      if (locked(row) || row.deleted || row.policyId || row.importIssue || row.summaryLabel) continue;
      const exact=exactPolicyMatches(row,detail.intake.carrierId,data.policies);
      if (exact.length===1) matches.set(row.id,exact[0].id);
    }
    if (matches.size) setDrafts(prev=>prev.map(r=>matches.has(r.id) && !r.policyId
      ? {...r,policyId:matches.get(r.id)!,reviewStatus:'PENDING'} : r));
    if (affected || matches.size) setConfirmed(false);
  }, [data.policies]);
  const add = () => {
    const id = crypto.randomUUID();
    setDrafts([
      ...drafts,
      {
        id,
        intakeId: detail.intake.id,
        version: 0,
        policyId: "",
        policyNumber: "",
        effectiveDate: "",
        lineRef: "",
        transactionType: "RECEIPT",
        reviewStatus: "PENDING",
        agencyCents: undefined,
        note: "",
        postedCents: 0,
      },
    ]);
    setRowFilter("all"); setFocusedRow(id); setShowDetails(true); setPage(Math.floor(drafts.length / 10));
  };
  const setup = drafts.find((r) => r.id === setupRow);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    await task.run(async () => {
      const next = drafts.map((r) => ({
        ...r,
        agencyCents: currentAmount(r),
      }));
      const changed = next.filter(
        (r) =>
          !locked(r) &&
          JSON.stringify(r) !==
            JSON.stringify(detail.rows.find((old) => old.id === r.id)),
      );
      if (!changed.length) {
        // Equivalent currency input (100 vs 100.00) should not keep the header locked.
        if (JSON.stringify(next) === initial.current) {
          setDrafts(detail.rows);
          setAmounts(initialAmounts.current);
          markClean();
        }
        task.setMessage("No row changes to save.");
        return;
      }
      if (changed.some((r) => r.reviewStatus !== "PENDING" || !!r.deleted !== !!detail.rows.find(old => old.id === r.id)?.deleted) && !confirmed)
        throw new Error(
          "Confirm the changed source values and eligibility decisions before saving reviewed rows.",
        );
      for(const row of changed) {
        if(row.deleted||row.reviewStatus==='PENDING') continue;
        const issues=rowIssues({...row,importIssue:confirmed?undefined:row.importIssue},detail.intake.carrierId,data.policies,next);
        const policy=data.policies.find(p=>p.id===row.policyId);
        if (policy && termBeforeAssignment(policy) && row.transactionType==='RECEIPT' && row.reviewStatus==='ELIGIBLE' && !row.note.trim()) issues.push(earlyTermReason);
        if(needsReference(row)) issues.push('Check the repeated transaction reference against the original payment before saving.');
        if(issues.length){
          setFocusedRow(row.id);setShowDetails(true);
          setPage(Math.max(0,Math.floor(filtered.findIndex(r=>r.id===row.id)/10)));
          throw new Error((row.policyNumber||'Source row')+' · '+issues.join(' '));
        }
      }
      await saveRows(changed, confirmed);
      markClean();
    });
  };
  return (
    <section className="card intake-rows" id="intake-rows">
      <div className="commission-section-heading">
        <div>
          <h3 tabIndex={-1}>Policy matches & eligibility</h3>
          <p>
            Use agency commission paid on the statement. Rates and earnings come
            from the policy’s saved agreement.
          </p>
        </div>
        <Button
          variant="secondary"
          disabled={task.busy || drafts.length >= 1000}
          onClick={add}
        >
          Add source row
        </Button>
      </div>
      {requestedRow && <div className="commission-notice" role="status">
        <strong>{requestedRow.policyNumber||'Source row'} · {requestedRow.lineRef||'Missing reference'}</strong>
        <p>{request?.field==='reference'
          ? requestedRow.lineRef.trim() ? 'Verify the original transaction before changing a repeated reference. Leave a genuine duplicate out of payroll.' : 'Enter the transaction reference from the original statement.'
          : 'Check the highlighted row against the original statement.'}
          {detail.settlements.some(s=>s.status!=='VOID') && ' The carrier payment is already saved.'}</p>
      </div>}
      {reviewed && !dirty && !requestedRow && <div className="intake-completion-note"><strong>All row decisions are saved.</strong><Button type="button" variant="primary" onClick={onContinue}>Continue to payment</Button><Button type="button" variant="secondary" onClick={() => setRowFilter("all")}>View reviewed rows</Button></div>}
      {!!drafts.length && !dirty && !(combined && review.exclusions.length) && !balanced && <p role="alert" className="commission-notice">Check the statement control total above. It must equal the imported rows before continuing to payment.</p>}
      {dirty && <div className={'intake-live-total'+(balanced?' is-balanced':'')} role="status">
        <span>Current rows <strong>{controlTotal()}</strong></span>
        <span>Statement <strong>{detail.intake.totalCents===undefined?'Not entered':money(detail.intake.totalCents)}</strong></span>
        <strong>{balanced?'Balanced · unsaved':liveTotal===null?'Check row amounts':detail.intake.totalCents===undefined?'Enter the statement total':
          money(Math.abs(liveTotal-detail.intake.totalCents))+(liveTotal>detail.intake.totalCents?' over':' short')}</strong>
      </div>}
      {!reviewed && !requestedRow && !dirty && <CommissionReviewSummary plan={review} printed={detail.intake.totalCents}
        disabled={task.busy || !!bulk} focus={showExceptions?undefined:()=>{setRowFilter('exceptions');setPage(0);}}
        confirm={()=>void task.run(async()=>{
          await saveRows(review.changed,true,review.versions);
          markClean();
        })}/>}
      {!reviewed && <p className="intake-step-help">Check the policy, amount and rate for each row. Choose Owner-written or Ineligible to keep a real receipt with $0 employee earnings. Exclude only non-transaction rows such as totals. Use Edit details for corrections.</p>}
      <div className="intake-filters"><label className="field">Rows to review<Select value={rowFilter==='exceptions'&&!showExceptions?'unresolved':rowFilter} onChange={e=>{setRowFilter(e.target.value);setPage(0);}}>{combined&&!!exceptionRows.length&&<option value="exceptions">Exceptions only ({exceptionRows.length})</option>}<option value="unresolved">Needs review or saving ({drafts.filter(inReview).length})</option><option value="all">All rows ({drafts.length})</option><option value="excluded">Excluded or edited ({drafts.filter(r=>r.deleted||rowChanged(r)).length})</option></Select></label>
      <label className="field intake-mobile-picker" hidden={!showDetails || !filtered.length}>Focused source row<Select value={focus ?? ''} onChange={e=>setFocusedRow(e.target.value)}>{filtered.map(r=><option key={r.id} value={r.id}>{r.lineRef || r.policyNumber || 'New row'}</option>)}</Select></label></div>
      {!showExceptions && !!summaries.length && <div className="commission-notice" role="region" aria-label="Possible statement summaries">
        <strong>{summaries.length} possible summary rows</strong>
        <p>Compare these labels and amounts with the original. Totals and year-to-date balances are not additional policy receipts. They remain included until you exclude them and save your confirmed review.</p>
        <ul>{summaries.map(r => <li key={r.id}>Row {r.sourceRow ?? r.id}: {r.summaryLabel} · {displayCommissionAmount(amounts[r.id] ?? "")}</li>)}</ul>
        <p>Control total {controlTotal()} → {controlTotal(summaries.map(r=>r.id))}</p>
        <Button type="button" variant="secondary" disabled={task.busy} onClick={() => reviewBatch(summaries.map(r => r.id),
          summaryReason)}>Exclude these summary rows</Button>
      </div>}
      {!!missingGroups.size && <CommissionPanel title="Resolve missing policy groups" hint="Complete tracking once, then recheck every matching row">
        {[...missingGroups.values()].map(({row:r,count})=><p key={r.id}>
          {r.policyNumber || 'Missing policy number'} · {r.effectiveDate || 'Term required if ambiguous'} · {r.sourceDetails?.insured && r.sourceDetails.insured+' · '}
          {count} {count===1?'row':'rows'} <Button variant="secondary" onClick={()=>setSetupRow(r.id)}>Find policy / complete tracking</Button>
        </p>)}
      </CommissionPanel>}

      <form onSubmit={(e) => void submit(e)} hidden={!filtered.length && !dirty}>
        <fieldset disabled={task.busy}>
          {!!selected.length && <ExclusionForm count={selected.length} before={controlTotal()} after={controlTotal(selected)}
            apply={reason=>reviewBatch(selected,()=>reason)}/>}
          <details className="intake-source-options"><summary>Group review tools</summary>
            {!!routine.length && <p className="small">{routine.length} routine rows have exact matches and no source issues. <Button type="button" variant="secondary" onClick={() => setSelected(routine.map(r => r.id))}>Select routine review group</Button></p>}
          <div className="intake-actions">
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setDrafts((prev) =>
                  prev.map((r) => {
                    const matches = exactPolicyMatches(
                      r,
                      detail.intake.carrierId,
                      data.policies,
                    );
                    return !locked(r) && !r.deleted && !r.policyId && matches.length === 1
                      ? {
                          ...r,
                          policyId: matches[0].id,
                          reviewStatus: "PENDING",
                        }
                      : r;
                  }),
                );
                setConfirmed(false);
              }}
            >
              Suggest exact matches
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={!routine.some(r=>selected.includes(r.id))}
              onClick={() => reviewBatch(selected)}
            >
              Mark selected routine rows eligible
            </Button>
          </div>
          </details>
          <div className="commission-scroll">
            <Table className="intake-review-overview" aria-label="Source row review">
              <thead><tr><th>Select</th><th>Policy / reference</th><th>Amount / employee</th><th>Review decision</th><th>Details</th></tr></thead>
              <tbody>{visible.map(r => {
                const policy = data.policies.find(p => p.id === r.policyId);
                const issues = rowIssues(r, detail.intake.carrierId, data.policies, drafts);
                return <tr key={r.id}>
                  <td><Input type="checkbox" aria-label={"Select source row " + (r.sourceRow ?? r.id)} disabled={locked(r) || r.deleted} checked={selected.includes(r.id)} onChange={e => { const checked = e.currentTarget.checked; setSelected(ids => checked ? [...ids, r.id] : ids.filter(id => id !== r.id)); }} /></td>
                  <td><strong>{r.summaryLabel || r.policyNumber || "Policy needed"}</strong><span className="small muted">{r.lineRef || "Reference needed"}</span><span className="small muted">{r.effectiveDate || "Term not supplied"}</span>{!policy && !r.deleted && <span className="error-text small">Match a policy in Edit details</span>}</td>
                  <td><strong>{displayCommissionAmount(amounts[r.id] ?? "") || "Amount needed"}</strong><span className="small muted">{r.reviewStatus==='INELIGIBLE'&&!r.deleted ? 'Agency only · $0.00 employee earnings' :
                    policy?.ownerWritten && r.transactionType==='RECEIPT' && !r.postedCents ? 'Owner-written · agency only proposed' : policy ? `${policy.producerName} · ${policy.producerBps / 100}%` : "Employee not matched"}</span></td>
                  <td><Select aria-label={"Review decision " + r.id} disabled={locked(r) || r.deleted} value={eligibilityChoice(r.reviewStatus,r.note)} onChange={e => choiceFor(r,e.target.value)}><option value="PENDING">Needs review</option><option value="ELIGIBLE" disabled={!!policy?.ownerWritten && r.transactionType==='RECEIPT'}>Eligible</option>{r.transactionType==='RECEIPT'&&<option value={ownerChoice}>Owner-written — agency only</option>}<option value="INELIGIBLE">Ineligible</option></Select>{r.deleted ? <span className="small">Excluded</span> : issues.filter(issue => issue !== "Eligibility review required").map(issue => <span className="error-text small" key={issue}>{issue}</span>)}</td>
                  <td><Button type="button" variant="secondary" aria-label={"Edit details " + r.lineRef} onClick={() => {setFocusedRow(r.id); setShowDetails(true);}}>Edit details</Button></td>
                </tr>;
              })}</tbody>
            </Table>
          </div>
          <div hidden={!showDetails} className="intake-expanded-row">
            <div className="commission-section-heading"><h4>Row details</h4><Button type="button" variant="secondary" onClick={() => setShowDetails(false)}>Close row details</Button></div>
          <div className="commission-scroll">
            <Table className="intake-row-table">
              <thead>
                <tr>
                  <th>Statement details</th>
                  <th>Policy match</th>
                  <th>Agency commission</th>
                  <th>Review</th>
                </tr>
              </thead>
              <tbody>
                {displayed.map((r) => {
                  const previewAmount = previewCents(r);
                  const policy = data.policies.find((p) => p.id === r.policyId),
                    frozen = locked(r) || !!r.deleted,
                    problems = rowProblems(
                      { ...r, agencyCents: previewAmount },
                      detail.intake.carrierId,
                      data.policies,
                      drafts,
                    );
                  const ownerOnly=eligibilityChoice(r.reviewStatus,r.note)===ownerChoice;
                  const possible=!policy && !frozen && !r.importIssue && !r.summaryLabel
                    ? suggestedTerm(r,detail.intake.carrierId,data.policies) : undefined;
                  // A reversal can belong to a later payment. The settlement preview and
                  // posting both check the original date against the actual allocation.
                  const originals=policy && r.transactionType!=='RECEIPT'
                    ? originalOptions(r,policy,previewAmount) : undefined;
                  const original=originals?.suggestion;
                  const pending=!policy&&!possible&&!r.policyId&&r.sourceDetails?.insured
                    ? data.pendingSetups?.filter(p=>p.carrierId===detail.intake.carrierId && p.effectiveDate===r.effectiveDate &&
                        accountKey(p.accountName)===accountKey(r.sourceDetails!.insured!)) : undefined;
                  const setup=pending?.length===1?pending[0]:undefined;
                  const target:NumberTarget|undefined=policy??(setup?.carrierId && setup.accountId && setup.version
                    ? {...setup,carrierId:setup.carrierId,accountId:setup.accountId,version:setup.version} : undefined);
                  const difference=businessTypeConflict(r,policy);
                  const early=!!policy && termBeforeAssignment(policy) && r.transactionType==='RECEIPT';
                  if (early && !frozen && r.reviewStatus==='ELIGIBLE' && !r.note.trim()) problems.push({field:'note',message:earlyTermReason});
                  const issues=problems.map(problem=>problem.message).filter(message=>!difference || !message.startsWith(difference.message));
                  const invalid=(field:typeof problems[number]["field"])=>problems.some(problem=>problem.field===field);
                  return (
                    <tr
                      key={r.id}
                      ref={requestedRow?.id===r.id ? requestedElement : undefined}
                      className={(r.deleted ? "intake-excluded " : "") + (r.id === focus ? "intake-focused-row " : "") + (!visible.some(v=>v.id===r.id) ? "intake-mobile-only" : "")}
                    >
                      <td className="commission-source-fields">
                        <label>Policy number
                        <Input
                          aria-invalid={invalid('policy')}
                          data-review-field="policy" aria-label={"Source policy " + r.id}
                          disabled={frozen}
                          placeholder="Policy number"
                          value={r.policyNumber}
                          onChange={(e) =>
                            update(r.id, {
                              policyNumber: e.target.value,
                              reviewStatus: "PENDING",
                            })
                          }
                        />
                        </label>
                        {policy&&<small>CRM policy · {policy.accountName} · {displayPolicyNumber(policy.policyNumber,policy.id)}</small>}
                        <SourceEvidence row={r} carrierId={detail.intake.carrierId} policies={data.policies}/>
                        <label>Transaction reference
                        <Input
                          aria-invalid={needsReference(r)||invalid('reference')}
                          data-review-field="reference" aria-label={"Transaction reference " + r.id}
                          disabled={frozen}
                          placeholder="Carrier transaction reference"
                          value={r.lineRef}
                          onChange={(e) =>
                            update(r.id, {
                              lineRef: e.target.value,
                              reviewStatus: "PENDING",
                            })
                          }
                        />
                        </label>
                        {needsReference(r)&&!issues.includes('Duplicate transaction reference')&&<small className="error-text">Another receipt uses this reference. Verify both transactions before saving.</small>}
                        {issues.includes('Duplicate transaction reference')&&<small className="error-text">This reference appears on multiple rows. Verify each transaction against the original invoice.</small>}
                        <label>Policy effective date
                        <Input
                          aria-invalid={invalid('effective')}
                          data-review-field="effective" aria-label={"Source effective date " + r.id}
                          disabled={frozen}
                          type="date"
                          value={r.effectiveDate}
                          onChange={(e) =>
                            update(r.id, {
                              effectiveDate: e.target.value,
                              reviewStatus: "PENDING",
                            })
                          }
                        />
                        </label>
                        {policy&&<small>CRM start date · {policy.effectiveDate}</small>}
                        {r.raw && (
                          <details className="small muted intake-source-values"><summary>Source values as supplied</summary>{r.raw.filter(Boolean).join(" · ")}</details>
                        )}
                      </td>
                      <td data-label="Policy match">
                        <Select
                          aria-invalid={invalid('match')} data-review-field="match" aria-label={"Policy match " + r.id}
                          disabled={frozen}
                          value={r.policyId}
                          onChange={(e) =>
                            update(r.id, {
                              policyId: e.target.value,
                              reviewStatus: "PENDING",
                              originalId: undefined,
                            })
                          }
                        >
                          <option value="">Match a policy term</option>
                          {data.policies
                            .filter(
                              (p) => p.carrierId === detail.intake.carrierId,
                            )
                            .map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.accountName} · {displayPolicyNumber(p.policyNumber,p.id)} ·{" "}
                                {p.effectiveDate}
                              </option>
                            ))}
                        </Select>
                        {possible && <div className="commission-suggestion">
                          <strong>{possible.policy.accountName} · {displayPolicyNumber(possible.policy.policyNumber,possible.policy.id)} · {possible.policy.effectiveDate}</strong>
                          <p>{possible.reason}</p>
                          <Button type="button" variant="secondary" onClick={()=>update(r.id,{policyId:possible.policy.id,reviewStatus:'PENDING',originalId:undefined})}>Use suggested term</Button>
                        </div>}
                        {!frozen && target && canProposeNumber(r,target,detail.intake.carrierId,data.policies) &&
                          <CommissionNumberProposal key={[target.id,target.version,r.policyNumber].join(':')} policy={target}
                            number={r.policyNumber.trim()} reference={detail.intake.reference} refresh={refresh} onError={onError}/>}
                        {policy && !r.deleted && <>
                          <CommissionAgreementSummary policy={policy}/>
                          <CommissionTermWriter policy={policy} disabled={dirty||task.busy} refresh={refresh} key={policy.id+':'+policy.version}/>
                          <RowEligibilityImpact policy={policy} row={{...r,agencyCents:previewAmount}}
                            payments={detail.settlements} reference={detail.intake.reference} rowTotal={detail.intake.rowTotalCents}
                            edited={rowChanged(r)} blocked={problems.some(p=>p.field!=='eligibility' && (p.field!=='note'||!!difference))}
                            otherLines={drafts.some(other=>other.id!==r.id && other.policyId===policy.id && !other.deleted && !other.postedCents)}/>
                        </>}
                        {!frozen && (
                          <Button
                            type="button"
                            variant="secondary"
                            onClick={() => setSetupRow(r.id)}
                          >
                            Find in CRM / add tracking
                          </Button>
                        )}
                        {r.transactionType !== "RECEIPT" && (
                          <Select
                            aria-invalid={invalid('original')} data-review-field="original" aria-label={"Original receipt " + r.id}
                            disabled={frozen}
                            value={r.originalId ?? ""}
                            onChange={(e) =>
                              update(r.id, {
                                originalId: e.target.value,
                                reviewStatus: "PENDING",
                              })
                            }
                          >
                            <option value="">
                              Link original receipt / reversal
                            </option>
                            {r.originalId && !originals?.options.some(o=>o.entry.id===r.originalId) && <option value={r.originalId}>Check previously linked entry</option>}
                            {originals?.options.map(({entry,reference,remaining}) => (
                              <option key={entry.id} value={entry.id}>{reference} · {entry.receivedOn} · {money(remaining)} available</option>
                            ))}
                          </Select>
                        )}
                        {!frozen && originals && r.originalId && !originals.options.some(o=>o.entry.id===r.originalId && o.remaining>=Math.abs(previewAmount??0)) &&
                          <p className="error-text">Check the original entry and the amount still available for this adjustment.</p>}
                        {!frozen && originals && !original && !r.originalId && <p className="small muted">{originals.options.length
                          ?'Check the reference, remaining amount and date of the payment receiving this adjustment.'
                          :'No available original on this term. Check the policy, transaction type and receipt date.'}</p>}
                        {!frozen && original && !r.originalId && <div className="commission-suggestion">
                          <strong>{original.reference} · {original.entry.receivedOn} · {money(original.remaining)}</strong>
                          <p>{original.reason}. Check the original on this policy.</p>
                          <Button type="button" variant="secondary" onClick={()=>update(r.id,{originalId:original.entry.id,reviewStatus:'PENDING'})}>
                            {r.transactionType==='REVERSAL'?'Use original receipt':'Use original reversal'}
                          </Button>
                        </div>}
                      </td>
                      <td data-label="Agency commission">
                        <CurrencyInput
                          aria-invalid={invalid('amount')} data-review-field="amount" aria-label={"Agency amount " + r.id}
                          disabled={frozen}
                          placeholder="0.00"
                          value={amounts[r.id] ?? ""}
                          onChange={(e) => {
                            setAmounts({ ...amounts, [r.id]: e.target.value });
                            update(r.id, {
                              agencyCents: undefined,
                              reviewStatus: "PENDING",
                            });
                          }}
                        />
                        <Select
                          aria-label={"Transaction type " + r.id}
                          disabled={frozen}
                          value={r.transactionType}
                          onChange={(e) =>
                            update(r.id, {
                              transactionType: e.target
                                .value as IntakeRow["transactionType"],
                              reviewStatus: "PENDING",
                              originalId: undefined,
                            })
                          }
                        >
                          <option value="RECEIPT">Commission receipt</option>
                          <option value="REVERSAL">Reversal</option>
                          <option value="RESTORATION">Restoration</option>
                        </Select>
                        <span className="small muted">
                          {money(r.postedCents)} posted
                          {locked(r) ? " · Allocated row locked" : ""}
                        </span>
                      </td>
                      <td data-label="Review">
                        <Select
                          aria-invalid={invalid('eligibility')} data-review-field="eligibility" aria-label={"Eligibility " + r.id}
                          disabled={frozen}
                          value={eligibilityChoice(r.reviewStatus,r.note)}
                          onChange={e => choiceFor(r,e.target.value)}
                        >
                          <option value="PENDING">Needs review</option>
                          <option value="ELIGIBLE" disabled={!!policy?.ownerWritten && r.transactionType==='RECEIPT'}>Eligible</option>
                          {r.transactionType==='RECEIPT'&&<option value={ownerChoice}>Owner-written — agency only</option>}<option value="INELIGIBLE">Ineligible</option>
                        </Select>
                        {difference && <div className="commission-notice">
                          <strong>{difference.message}</strong>
                          <p>Check the policy term and eligibility. If the CRM classification is correct, confirm it for this receipt and explain why below.</p>
                          <label className="commission-check">
                            <Input type="checkbox" disabled={frozen || r.reviewStatus==='PENDING'}
                              checked={r.businessTypeReview===difference.key}
                              onChange={e=>update(r.id,{businessTypeReview:e.target.checked?difference.key:undefined})}/>
                            I verified the CRM classification for this receipt.
                          </label>
                        </div>}
                        {ownerOnly && <span className="intake-owner-label">{ownerWrittenReason}</span>}
                        <Textarea
                          aria-invalid={invalid('note')} data-review-field="note" aria-label={"Review notes " + r.id}
                          disabled={frozen}
                          rows={2}
                          maxLength={ownerOnly ? 1999-ownerWrittenReason.length : 2000}
                          placeholder={difference?'Reason for using the CRM classification':early && r.reviewStatus==='ELIGIBLE'?'Reason for this earlier term':'Notes for exceptions'}
                          value={ownerOnly ? r.note.slice(ownerWrittenReason.length).trimStart() : r.note}
                          onChange={(e) =>
                            update(r.id, { note: ownerOnly ? chooseEligibility(ownerChoice,e.target.value).note : e.target.value })
                          }
                        />
                        {r.importIssue && (
                          <span className="small error-text">
                            {r.importIssue}
                          </span>
                        )}
                        {!!issues.length && (
                          <span className="small muted">
                            {issues.join(" · ")}
                          </span>
                        )}
                        {r.deleted ? <div className="commission-notice">
                          <strong>Excluded · {r.exclusion?.custom || r.exclusion?.label || r.note}</strong>
                          {r.reviewedBy && !rowChanged(r) && <span className="small">Reviewed by {r.reviewedBy}{r.reviewedAt && ' · '+r.reviewedAt.slice(0,10)}</span>}
                          {!locked(r) && <Button type="button" variant="secondary" onClick={()=>restoreRow(r)}>Restore source row</Button>}
                        </div> : !frozen && r.id===focus && showDetails && (
                          <details className="intake-source-options">
                            <summary>Exclude non-transaction row</summary>
                            <ExclusionForm single count={1} before={controlTotal()} after={controlTotal([r.id])}
                              apply={reason=>excludeRows([r.id],()=>reason)}/>
                          </details>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          </div>
          </div>
          {!drafts.length && (
            <p className="commission-compact-empty">
              Import the original statement or add a source row. Incomplete rows
              can be saved.
            </p>
          )}
          <div className="intake-actions" hidden={filtered.length <= 10}>
            <Button
              type="button"
              variant="secondary"
              disabled={page === 0}
              onClick={() => setPage(page - 1)}
            >
              Previous rows
            </Button>
            <span className="small">
              Page {currentPage + 1} of {Math.max(1, Math.ceil(filtered.length / 10))}
            </span>
            <Button
              type="button"
              variant="secondary"
              disabled={(currentPage + 1) * 10 >= filtered.length}
              onClick={() => setPage(page + 1)}
            >
              Next rows
            </Button>
          </div>
          <label className="commission-check">
            <Input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
            />{" "}
            I checked changed source values, policy terms and eligibility
            decisions, including extracted values.
          </label>
          <div className="intake-actions">
            <Button variant="primary" disabled={!dirty}>
              {task.busy ? "Saving…" : reviewReady ? requestedRow ? "Save correction & recalculate" : "Save review & continue" : "Save source rows"}
            </Button>
            <span className="small muted">
              {reviewReady ? detail.settlements.some(s=>s.status!=='VOID') ? "Keep the recorded payment and recalculate payroll." : "Save these decisions to move to carrier payment." : !balanced && dirty ? "Save your draft now. Reconcile the rows with the statement before moving to payment." : "Choose a review decision for every row. Pending rows can be saved for later."}
            </span>
          </div>
        </fieldset>
      </form>
      <CommissionDraftRecovery compact intake={detail.intake} scope="rows" value={{ drafts, amounts }}
        renderSaved={d => <ul>{d.drafts.map(r => <li key={r.id}>{r.policyNumber} · {r.lineRef} · {displayCommissionAmount(d.amounts[r.id] ?? "")} · {r.reviewStatus}</li>)}</ul>}
        restore={d => { setDrafts(d.drafts); setAmounts(d.amounts); setConfirmed(false); setSelected([]); setPage(0); }}
        disabled={task.busy} onError={onError} />
      <Feedback task={task} />
      {bulk && <StatementChanges title={bulk.reason?'Review exclusions':'Review employee eligibility'} lines={bulk.lines}
        hint={'Control total '+bulk.total+'. '+(bulk.skipped?bulk.skipped+(bulk.skipped===1?' selected row will stay unchanged. ':' selected rows will stay unchanged. '):'')+
          'These changes go into your draft. Confirm and save the source rows to finish.'}
        action={bulk.reason?'Exclude listed rows':'Mark listed rows eligible'} stale={bulkChanged}
        busy={task.busy} close={()=>setBulk(undefined)} apply={()=>applyBatch(bulk)} />}
      {setup && (
        <Modal key={setup.id} title="Find in CRM / add tracking" className="commission-policy-dialog" closeLabel="Close policy setup" onClose={()=>setSetupRow("")}>
          <p className="commission-modal-context"><strong>{detail.intake.carrierName} · {setup.policyNumber || 'Policy number pending'}</strong>
            {' · '}{setup.effectiveDate||'Term not supplied'} · {displayCommissionAmount(amounts[setup.id]??'')||'Amount missing'}
            {' · '}{setup.sourceDetails?.insured||data.policies.find(p=>p.id===setup.policyId)?.accountName||setup.lineRef||'Account to match'}</p>
          {renderPolicySetup(
            setup.policyNumber,
            detail.intake.carrierId,
            (policyId) => {
              // A single adoption can suggest all identical terms, while ambiguous terms stay unresolved.
              setDrafts(prev=>prev.map(r=>!locked(r)&&!r.deleted&&(
                r.id===setup.id || (!r.policyId&&!!setup.policyNumber.trim()&&!!setup.effectiveDate&&
                  r.policyNumber.trim().toUpperCase()===setup.policyNumber.trim().toUpperCase()&&r.effectiveDate===setup.effectiveDate&&
                  accountKey(r.sourceDetails?.insured??'')===accountKey(setup.sourceDetails?.insured??''))
              ) ? {...r,policyId,originalId:undefined,reviewStatus:'PENDING'}:r));
              setConfirmed(false);
              setSetupRow("");
            },
            {insured:setup.sourceDetails?.insured,effectiveDate:setup.effectiveDate},
          )}
        </Modal>
      )}
    </section>
  );
}
function SettlementForm({
  intake, settlements, refresh, onError, correction, cancelCorrection, onPaymentEdit,
}: {
  intake: StatementIntake;
  settlements: IntakeSettlement[];
  refresh: () => Promise<void>;
  onError: (e: unknown) => void;
  correction?: IntakeSettlement;
  cancelCorrection?: () => void;
  onPaymentEdit?: (dirty:boolean)=>void;
}) {
  const {receiptCutoff}=useCommissionWorkflow();
  const remaining = (intake.totalCents ?? 0) - sum(settlements.filter(s => s.status !== "VOID").map(s => s.totalCents));
  const suggestedAmount = useRef(correction ? (correction.totalCents/100).toFixed(2) : remaining > 0 ? (remaining / 100).toFixed(2) : "").current;
  const [reference, setReference] = useState(correction?.reference ?? ""),
    [date, setDate] = useState(correction?.receivedOn ?? ""),
    [amount, setAmount] = useState(suggestedAmount),
    [evidence, setEvidence] = useState(correction?.evidence ?? ""),
    [evidenceOption,setEvidenceOption]=useState<string>(paymentEvidenceType(correction?.evidence??'')),
    [type, setType] = useState<string>(correction?.settlementType ?? "DEPOSIT"),
    [reason, setReason] = useState(''),
    [confirmed, setConfirmed] = useState(false);
  const task = useTask(onError);
  let cents: number | undefined;
  try { if(amount.trim()) cents=importedMoney(amount); } catch { /* Allow partial typing. */ }
  const changed = correction ? reference.trim()!==correction.reference || date!==correction.receivedOn ||
    cents!==correction.totalCents || evidence.trim()!==correction.evidence || type!==correction.settlementType
    : !!reference || !!date || amount!==suggestedAmount || !!evidence || type!=='DEPOSIT';
  const dirty=changed || !!reason || confirmed;
  const { markClean } = useUnsavedChanges(dirty, { busy: task.busy });
  useEffect(()=>{onPaymentEdit?.(dirty); return ()=>onPaymentEdit?.(false);},[onPaymentEdit,dirty]);
  const amountIssue = cents===undefined ? (amount.trim() ? 'Enter a dollar amount with up to two decimal places.' : undefined)
    : settlementAmountIssue(type,cents);
  const ready = confirmed && !!reference.trim() && !!date && cents!==undefined && !amountIssue && !!evidence.trim() &&
    (!correction || (changed && !!reason.trim()));
  const cutoffLabel=(day:string)=>!receiptCutoff?'':day>receiptCutoff?'After cutoff':'Within cutoff';
  const form = (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready) return;
        void task.run(async () => {
          await commissionAction(correction ? "correctIntakeSettlement" : "recordIntakeSettlement", {
            ...(correction ? {settlementId:correction.id,settlementVersion:correction.version,reason:reason.trim()} : {}),
            id: intake.id,
            version: intake.version,
            reference,
            receivedOn: date,
            totalCents: importedMoney(amount),
            evidence,
            settlementType: type,
            confirmed,
          });
          markClean();
          setReference("");
          setDate("");
          setAmount("");
          setEvidence("");
          setConfirmed(false);
          await refresh();
        });
      }}
    >
      <fieldset disabled={task.busy}>
        {correction && <div className="commission-modal-context">
          <strong>{intake.reference}</strong>
          <p>Saved · {correction.reference} · {correction.receivedOn} · {money(correction.totalCents)} · {cutoffLabel(correction.receivedOn)}</p>
          <p>{correction.evidence}</p>
        </div>}
        <div className="form-grid">
          <Field
            label="Deposit / settlement reference"
            required
            value={reference}
            set={value => { setReference(value); setConfirmed(false); }}
          />
          <Field
            label="Actual commission receipt date"
            required
            type="date"
            value={date}
            set={value => { setDate(value); setConfirmed(false); }}
          />
          <Field
            label="Agency commission received / retained ($)"
            currency
            required
            value={amount}
            set={value => { setAmount(value); setConfirmed(false); }}
          />
          <label className="field">
            Settlement type
            <Select value={type} onChange={(e) => {setType(e.target.value); setConfirmed(false);}}>
              <option value="DEPOSIT">Carrier deposit</option>
              <option value="RETAINED">Agency-bill retained commission</option>
              <option value="NET_SETTLEMENT">Net settlement / offset</option>
            </Select>
          </label>
        </div>
        {amountIssue && <p role="alert" className="small error-text">{amountIssue}</p>}
        {receiptCutoff && <p role="status" className="small">
          Receipt cutoff · {receiptCutoff}. {date ? date>receiptCutoff ?
            'This payment falls after cutoff. Save the actual date for a later payroll.' :
            'This date is within cutoff. The payment still needs to pass review.' :
            'Enter the actual date you received or retained the commission.'}
        </p>}
        {!correction && !!suggestedAmount && <p className="small muted">Amount suggested from the unrecorded source balance: {displayCommissionAmount(suggestedAmount)}. Change it for a partial or different receipt; confirm against actual payment evidence.</p>}
        <label className="field">
          Evidence type
          <Select value={evidenceOption} onChange={e=>{
            const next=e.target.value;
            setEvidenceOption(next);
            setEvidence(changePaymentEvidence(evidence,next));
            setConfirmed(false);
          }}>
            <option value="">Choose evidence or enter details below…</option>
            {paymentOptions.map(text=><option key={text}>{text}</option>)}
            <option value="other">Other · enter evidence</option>
          </Select>
        </label>
        <label className="field">
          Payment evidence
          <Textarea
            required
            maxLength={2000}
            value={evidence}
            onChange={(e) => {setEvidence(e.target.value);setEvidenceOption(paymentEvidenceType(e.target.value)); setConfirmed(false);}}
            placeholder="Bank receipt, or collection and remittance evidence for retained commission"
          />
        </label>
        {correction && <>
          <label className="field">Reason for correction
            <Input required maxLength={1000} value={reason} onChange={e=>{setReason(e.target.value);setConfirmed(false);}}/>
          </label>
          <div className="commission-notice" role="status">
            <strong>Payment after correction</strong>
            <p>{reference || 'Reference needed'} · {date || 'Date needed'} · {cents===undefined?'Check amount':money(cents)} {date && cutoffLabel(date)}</p>
            {receiptCutoff && date && (date>receiptCutoff)!==(correction.receivedOn>receiptCutoff) &&
              <p>{date>receiptCutoff?'This moves the receipt past this payroll cutoff.':'This brings the receipt within this payroll cutoff.'}</p>}
            {cents!==undefined && intake.totalCents!==undefined &&
              <p>Remaining statement balance · {money(remaining+correction.totalCents-cents)}</p>}
            <p>Payroll will recalculate. Check any held or selected receipts again. Earlier approved reports keep their original amounts.</p>
          </div>
        </>}
        <label className="commission-check">
          <Input
            type="checkbox"
            checked={confirmed}
            onChange={(e) => setConfirmed(e.target.checked)}
          />{" "}
          {correction?'I verified the corrected details against the original payment evidence.':'I verified that this settlement occurred on the date entered.'}
        </label>
        <Button variant="primary" disabled={!ready}>
          {correction?'Save payment correction':'Save payment & continue'}
        </Button>
      </fieldset>
      {!correction && <CommissionDraftRecovery compact intake={intake} scope="settlement" value={{ reference, date, amount, evidence, type }}
        renderSaved={d => <dl className="intake-saved-values">{Object.entries({...d,amount:displayCommissionAmount(d.amount)}).map(([key,value]) => <div key={key}><dt>{key}</dt><dd>{value || "Not entered"}</dd></div>)}</dl>}
        restore={d => { setReference(d.reference); setDate(d.date); setAmount(d.amount); setEvidence(d.evidence);setEvidenceOption(paymentEvidenceType(d.evidence)); setType(d.type); setConfirmed(false); }}
        disabled={task.busy} onError={onError} />}
      <Feedback task={task} />
    </form>
  );
  return correction ? <Modal title="Correct carrier payment" className="commission-policy-dialog"
    closeLabel="Cancel payment correction" onClose={()=>{if(!task.busy)cancelCorrection?.();}}>{form}</Modal> : form;
}
function SettlementCard({
  settlement: s,
  monthly = false,
  agencyOnly,
  editing,
  detail,
  data,
  refresh,
  onError,
}: {
  settlement: IntakeSettlement;
  monthly?: boolean;
  agencyOnly: boolean;
  editing: boolean;
  detail: Detail;
  data: CommissionOverview;
  refresh: () => Promise<void>;
  onError: (e: unknown) => void;
}) {
  const reviewedAvailable = detail.rows.filter(r=>!r.deleted && r.agencyCents!==undefined && !rowIssues(r,detail.intake.carrierId,data.policies,detail.rows).length);
  const proposed: Record<string,string> = Object.fromEntries(reviewedAvailable.map(r=>[r.id, ((r.agencyCents! - reservedCents(r.id,detail.settlements,s.id))/100).toFixed(2)]).filter(([,v])=>Number(v)!==0));
  const fullPayment = s.status === "RECORDED" && sum(Object.values(proposed).map(importedMoney)) === s.totalCents && s.totalCents > 0 && Object.keys(proposed).length > 0;
  const [amounts, setAmounts] = useState<Record<string, string>>(() => s.status === "POSTING" ? Object.fromEntries(s.allocations.map(a => [a.rowId, (a.amountCents / 100).toFixed(2)])) : fullPayment ? proposed : {}),
    [confirmed, setConfirmed] = useState(false),
    [page, setPage] = useState(0);
  const task = useTask(onError);
  const request = useRef<string | null>(null);
  const initialAmounts = useRef(JSON.stringify(amounts));
  const { markClean } = useUnsavedChanges(
    ["RECORDED", "POSTING"].includes(s.status) && (JSON.stringify(amounts) !== initialAmounts.current || confirmed),
    { busy: task.busy },
  );
  const available = detail.rows.filter(
    (r) =>
      !r.deleted &&
      r.agencyCents !== undefined &&
      r.agencyCents !== reservedCents(r.id, detail.settlements, s.id),
  );
  const balance = (r: IntakeRow) =>
    r.agencyCents! - reservedCents(r.id, detail.settlements, s.id);
  const portions=useMemo(()=>!fullPayment && s.status==='RECORDED' && !s.allocations.length &&
    available.every(r=>r.transactionType==='RECEIPT' && reviewedAvailable.includes(r)) &&
    detail.rows.every(r=>r.deleted || r.agencyCents!==undefined)
    ? suggestPortions(available.map(r=>({id:r.id,cents:balance(r)})),s.totalCents,available.length) : [],
    [fullPayment,s,detail,data.policies]);
  let total = 0;
  let amountError = "";
  try {
    total = sum(
      Object.values(amounts)
        .filter((v) => v.trim())
        .map(importedMoney),
    );
  } catch {
    amountError = "Correct the allocated amounts.";
  }
  const allocationKey = JSON.stringify(amounts);
  const [previewKey, setPreviewKey] = useState(allocationKey);
  useEffect(()=>{const timer=window.setTimeout(()=>setPreviewKey(allocationKey),400);return()=>window.clearTimeout(timer);},[allocationKey]);
  type FinancialPreview = { token: string; employeeCents: number; calculations: { lineRef: string; producerName: string; producerBps: number; shareBps?: number; amountCents: number; reviewOnly: boolean }[] };
  const financial = useAsyncResource(async () => {
    if (!['RECORDED','POSTING'].includes(s.status) || amountError || total!==s.totalCents || previewKey!==allocationKey) return null;
    try { return await commissionAction<FinancialPreview>('previewIntakeSettlement',{id:detail.intake.id,settlementId:s.id,version:s.version,allocations:Object.entries(JSON.parse(previewKey) as Record<string,string>).filter(([,v])=>v.trim()).map(([rowId,v])=>({rowId,amountCents:importedMoney(v)}))}); }
    catch(error){onError(error);throw error;}
  }, [previewKey,s.version,detail.intake.version,data.policies], {clearDataOnError:()=>true,live:{topics:['OWNER'],protectEdits:true}});
  useEffect(() => setConfirmed(false), [financial.data?.token]);
  const previewReady = previewKey === allocationKey && !financial.loading && !!financial.data?.token && !!financial.data?.calculations && !financial.error;
  const unexpectedEarnings = agencyOnly && previewReady && (financial.data!.employeeCents!==0 ||
    financial.data!.calculations.some(c=>c.amountCents!==0 || c.reviewOnly));
  const canSubmit=confirmed && !editing && !amountError && total===s.totalCents && previewReady && !unexpectedEarnings;
  const post = async () => {
      const fresh = await commissionAction<Detail>("getStatementIntake", {
        id: detail.intake.id,
      });
      let current = fresh.settlements.find((x) => x.id === s.id);
      if (!current || !["POSTING", "POSTED"].includes(current.status))
        throw new Error(
          "Settlement no longer available. Refresh the statement.",
        );
      while (current.status === "POSTING") {
        if (agencyOnly && current.review?.token !== financial.data!.token)
          throw new Error("The saved allocation changed. Review the payment again.");
        request.current ??= crypto.randomUUID();
        const result = await commissionAction<{
          complete: boolean;
          postedRows: number;
          totalRows: number;
        }>("postIntakeSettlement", {
          id: detail.intake.id,
          settlementId: current.id,
          version: current.version,
          requestId: request.current,
          confirmed: true,
        });
        request.current = null;
        task.setMessage(
          "Posted " +
            result.postedRows +
            " of " +
            result.totalRows +
            " reviewed rows.",
        );
        if (result.complete) break;
        const latest = await commissionAction<Detail>("getStatementIntake", {
          id: detail.intake.id,
        });
        current = latest.settlements.find((x) => x.id === s.id)!;
      }
      markClean();
      await refresh();
    };
  return (
    <CommissionPanel
      title={
        <>
          {s.reference} · {money(s.totalCents)} ·{" "}
          {s.status === "POSTING"
            ? "Posting in progress"
            : s.status === "RECORDED"
              ? agencyOnly ? "Agency only · $0.00 employee earnings" : monthly ? "Optional payment allocation" : "Ready to allocate"
              : s.status === "POSTED"
                ? "Posted"
                : "Voided"}
        </>
      }
      open={(agencyOnly || !monthly) && ["RECORDED", "POSTING"].includes(s.status)}
      hint={
        "Actual receipt " +
        s.receivedOn +
        " · " +
        s.postedRows.length +
        " rows posted"
      }
    >
      <details><summary>Payment evidence</summary><p>{s.evidence}</p></details>
      {s.status === "VOID" && <p>Void reason: {s.voidReason}</p>}
      {["RECORDED", "POSTING"].includes(s.status) && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void task.run(async () => {
              if (!canSubmit) throw new Error("Check the payment allocation and confirm the current financial review.");
              await commissionAction("allocateIntakeSettlement", {
                id: detail.intake.id,
                settlementId: s.id,
                version: s.version,
                confirmed,
                previewToken: financial.data!.token,
                allocations: Object.entries(amounts)
                  .filter(([, value]) => value.trim())
                  .map(([rowId, value]) => ({
                    rowId,
                    amountCents: importedMoney(value),
                  })),
              });
              if (monthly && !agencyOnly) { markClean(); await refresh(); task.setMessage("Allocation saved. Return to monthly review to approve payroll."); return; }
              try { await post(); }
              catch (error) {
                throw new Error("Allocation saved. Posting stopped; refresh this statement and review the remaining calculations. " + (error instanceof Error ? error.message : ""));
              }
            });
          }}
        >
          <fieldset disabled={task.busy}>
            {s.status === 'POSTING' && <p>{s.postedRows.length} rows are already posted. The saved allocation is fixed; review the employee calculations for the remaining rows.</p>}
            {fullPayment && <p className="commission-notice">This verified full payment matches the remaining reviewed balance. The complete allocation is proposed below; review it before posting.</p>}
            {!fullPayment && <p className="commission-notice">Partial or net payment: allocate only the amounts supported by payment evidence. No policy allocation is assumed.</p>}
            {!!portions.length && <section className="intake-review-summary" aria-label="Suggested payment allocation">
              <h4>Suggested allocation · {money(s.totalCents)}</h4>
              <ul>{portions.map(({id,cents})=>{
                const row=available.find(r=>r.id===id)!;
                return <li key={id}>{row.policyNumber} · {row.lineRef} · {money(cents)}
                  {balance(row)>cents?' · '+money(balance(row)-cents)+' left on this row':''}</li>;
              })}</ul>
              <Button type="button" variant="secondary" disabled={Object.values(amounts).some(v=>!!v.trim())}
                onClick={()=>{setAmounts(Object.fromEntries(portions.map(p=>[p.id,(p.cents/100).toFixed(2)])));
                  setConfirmed(false);request.current=null;}}>Use suggested allocation</Button>
            </section>}
            <p>
              Allocate this payment to the reviewed source rows. Enter a smaller
              amount for a partial payment.
            </p>
            <Button
              type="button"
              variant="secondary"
              disabled={s.status === 'POSTING'}
              onClick={() => {
                setAmounts(
                  Object.fromEntries(
                    available
                      .filter(
                        (r) =>
                          !rowIssues(
                            r,
                            detail.intake.carrierId,
                            data.policies,
                            detail.rows,
                          ).length,
                      )
                      .map((r) => [r.id, (balance(r) / 100).toFixed(2)]),
                  ),
                );
                setConfirmed(false);
              }}
            >
              Fill remaining reviewed amounts
            </Button>
            <div className="commission-scroll">
              <Table className="commission-list-table">
                <thead>
                  <tr>
                    <th>Policy / source transaction</th>
                    <th>Unallocated</th>
                    <th>This settlement ($)</th>
                  </tr>
                </thead>
                <tbody>
                  {available.slice(page * 20, page * 20 + 20).map((r) => (
                    <tr key={r.id}>
                      <td>
                        {r.policyNumber} · {r.lineRef}
                        <span className="small muted">
                          {rowIssues(
                            r,
                            detail.intake.carrierId,
                            data.policies,
                            detail.rows,
                          ).join(" · ")}
                        </span>
                      </td>
                      <td data-label="Unallocated">{money(balance(r))}</td>
                      <td data-label="This settlement ($)">
                        <CurrencyInput
                          aria-label={"Allocate " + r.lineRef}
                          disabled={s.status === 'POSTING'}
                          value={amounts[r.id] ?? ""}
                          onChange={(e) => {
                            setAmounts({ ...amounts, [r.id]: e.target.value });
                            setConfirmed(false);
                          }}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
            <div className="intake-actions">
              <Button
                type="button"
                variant="secondary"
                disabled={!page}
                onClick={() => setPage(page - 1)}
              >
                Previous allocations
              </Button>
              <span>Page {page + 1}</span>
              <Button
                type="button"
                variant="secondary"
                disabled={(page + 1) * 20 >= available.length}
                onClick={() => setPage(page + 1)}
              >
                Next allocations
              </Button>
            </div>
            <p>
              <strong>
                Allocated {money(total)} / received {money(s.totalCents)}
              </strong>
              {total !== s.totalCents
                ? " · " + money(s.totalCents - total) + " difference"
                : " · Balanced"}
            </p>
            <p>Remaining after this payment: {detail.intake.totalCents===undefined?'Enter source total':money(detail.intake.totalCents-detail.intake.postedCents-(s.totalCents-sum(s.allocations.filter(a=>s.postedRows.includes(a.rowId)).map(a=>a.amountCents))))}</p>
            {amountError && <p className="error-text">{amountError}</p>}
            <Button type="button" variant="secondary" disabled={task.busy || financial.loading} onClick={()=>{setConfirmed(false);void financial.refetch();}}>Refresh employee calculations</Button>
            {financial.loading && total===s.totalCents && <p role="status">Checking employee calculations…</p>}
            {financial.error && <p role="alert">{financial.error}<Button type="button" variant="secondary" onClick={()=>void financial.refetch()}>Refresh financial review</Button></p>}
            {unexpectedEarnings && <p role="alert">The calculation differs from the agency-only decision. Review the policy rows before posting.</p>}
            {agencyOnly && editing && <p className="commission-notice">Finish your open edits before posting this receipt.</p>}
            {previewReady && !agencyOnly && <div className="commission-financial-summary"><strong>Employee earnings to post: {money(financial.data!.employeeCents)}</strong><details open><summary>Employee calculations</summary><ul>{financial.data!.calculations.map((c,i)=><li key={i}>{c.producerName} · {c.lineRef} · {c.shareBps===undefined?'':(c.shareBps/100)+'% share × '}{c.producerBps/100}% saved rate · {money(c.amountCents)}{c.reviewOnly?' — exception review; no automatic payroll change':''}</li>)}</ul></details></div>}
            <label className="commission-check">
              <Input
                type="checkbox"
                checked={confirmed}
                onChange={(e) => setConfirmed(e.target.checked)}
              />{" "}
              {agencyOnly ? 'I verified the payment and allocation. Post this agency receipt with $0.00 employee earnings.' : monthly ? 'I checked this partial or net payment allocation against the receipt evidence.' : 'I reviewed the source matches, eligibility and payment allocation. Post this verified settlement to earnings.'}
            </label>
            <Button
              variant="primary"
              disabled={!canSubmit}
            >
              {agencyOnly ? 'Post agency-only receipt' : monthly ? 'Save allocation for monthly review' : s.status === 'POSTING' ? 'Confirm remaining calculations & resume posting' : 'Confirm allocation & post earnings'}
            </Button>
          </fieldset>
        </form>
      )}
      {s.status === "POSTING" && (
        <>
          <p>
            {s.postedRows.length} of {s.allocations.length} rows posted. This
            settlement continues to block affected payroll cutoffs until posting
            completes.
          </p>
          <p>Review the remaining employee calculations above and confirm to resume. Already posted rows are preserved.</p>
        </>
      )}
      {!s.postedRows.length && s.status !== "VOID" && (
        <CommissionPanel
          title="Correct an incorrectly recorded settlement"
          danger
        >
          <VoidForm
            label="Void incorrect settlement"
            action="voidIntakeSettlement"
            input={{
              id: detail.intake.id,
              settlementId: s.id,
              version: s.version,
            }}
            refresh={refresh}
            onError={onError}
          />
        </CommissionPanel>
      )}
      {s.status === "RECORDED" && <CommissionDraftRecovery compact intake={detail.intake} scope={"allocation-" + s.id} value={{ amounts }}
        renderSaved={d => <ul>{Object.entries(d.amounts).map(([id,amount]) => <li key={id}>{detail.rows.find(r => r.id === id)?.lineRef || id} · {displayCommissionAmount(amount) || "Not entered"}</li>)}</ul>}
        restore={d => { setAmounts(d.amounts); setConfirmed(false); }} disabled={task.busy} onError={onError} />}
      <Feedback task={task} />
    </CommissionPanel>
  );
}
function VoidForm({
  label,
  action,
  input,
  refresh,
  onError,
}: {
  label: string;
  action: CommissionOperationName;
  input: Record<string, unknown>;
  refresh: () => Promise<void>;
  onError: (e: unknown) => void;
}) {
  const [reason, setReason] = useState(""),
    [confirmed, setConfirmed] = useState(false);
  const task = useTask(onError);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void task.run(async () => {
          await commissionAction(action, { ...input, reason, confirmed });
          await refresh();
        });
      }}
    >
      <fieldset disabled={task.busy}>
        <label className="field">
          Reason and supporting evidence
          <Textarea
            required
            maxLength={2000}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </label>
        <label className="commission-check">
          <Input
            type="checkbox"
            checked={confirmed}
            onChange={(e) => setConfirmed(e.target.checked)}
          />{" "}
          I confirm this record is incorrect and should remain in history as
          voided.
        </label>
        <Button
          variant="danger" className="payroll--button"
          disabled={!confirmed}
        >
          {label}
        </Button>
      </fieldset>
      <Feedback task={task} />
    </form>
  );
}
