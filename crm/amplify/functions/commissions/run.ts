import { createHash, randomUUID } from 'node:crypto';
import { reviewedPolicyFactHash } from './settlement-review';
import { transactionReferences, travelersEvidence } from '../../../../shared/commissionSource';
import { checkReviewedReferences, transactionKeys } from './transaction-references';
import {savePaymentEvidence,recordEvidencePayments,paymentEvidenceKind} from './payment-evidence';
import type {CommissionPaymentEvidence} from '../../../../shared/commissionPaymentEvidence';
import type { Event } from './handler';
import { payrollSentDay, recordedPayrollPayment } from '../../../../shared/commissionPayroll';
import { payrollHistoryEvents } from '../../../../shared/commissionRun';
import * as store from './store';
import { payrollAction, change, condition, assertPaymentReady } from './payroll';
import { activeIntakeWork, activeSettlementWork, intakeSettlementGroups, mapStatementReads, requireStatementIndexes } from './statement-reads';
import { statementPostingChanges } from './posting';
import { policyReceiptEarnings, workspaceEarnings } from './earnings';
import { statementIndexWrites } from './statement-index';
import { approvedPayrollIndexWrites } from './payroll-index';
import { archiveReport, readReport } from './report-history';
import { day, required, sum, integer, batchPaidCents, type CommissionPolicy, type CommissionBatch, type CommissionStatement } from '../../../../shared/commissions';
import { businessTypeConflict, termBeforeAssignment, earlyTermReason, intakeRowsKind, intakeSummary, rowIssues, rowProblems, reservedCents, validateIntakeRow, validateSettlementAllocations, intakePayrollStatements, type IntakeRow, type StatementIntake } from '../../../../shared/commissionIntake';
import { depositPayrollStatements, depositRemainingCents, type CommissionDeposit } from '../../../../shared/commissionDeposits';
import { buildPayrollApproval, cyclePayrollRows, payrollPreview, payrollRowKey, validatePayrollCycle, payrollBlockers, payrollCutoffIssue, payrollDay, cycleBatches, type PayrollCycle, type PayrollWorkspace, type PayrollSettings, type PayrollDelivery } from '../../../../shared/commissionPayroll';
import { type CommissionEarning, type CommissionDeparture, type CommissionAdjustment } from '../../../../shared/commissionExceptions';
import { normalizePayrollEvent, rowDecisionKey, policyFactKey, runAgencyCents, type ReferenceConflict, type CommissionRunState, type CommissionRunPreview, type CommissionRunWorkspace, type CommissionRunReceiptPage, type RunSource, type RunHold, type PayrollEvent } from '../../../../shared/commissionRun';

export const runOperations = new Set(['commissionRunWorkspace', 'commissionRunReceiptChoices', 'createCommissionSourceRun', 'approveCommissionRun', 'holdCommissionRunItem', 'reviewCommissionRowGroup', 'recordCommissionRunEvent','saveCommissionPaymentEvidence']);
const byId = <T extends {id:string}>(rows:T[]) => [...rows].sort((a,b)=>a.id.localeCompare(b.id));
const postingId = (cycle:PayrollCycle, settlement:RunSource['settlements'][number]) => hash(['monthly-run',cycle.id,cycle.revision,settlement.id,settlement.postedRows]);
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([,v]) => v !== undefined).sort(([a],[b]) => a.localeCompare(b)).map(([k,v]) => [k,canonical(v)]));
  return value;
}
const absent = (kind: string, id: string): store.Transaction[number] => ({ConditionCheck:{TableName:store.table(),Key:{kind,id},ConditionExpression:'attribute_not_exists(id)'}});
type RowDecision = { id: string; version: number; key: string; policyId: string; policyFact: string; note: string; evidence: string; reviewStatus?:'ELIGIBLE'|'INELIGIBLE' };

async function sources(includedIntakes: string[] = []): Promise<RunSource[]> {
  await requireStatementIndexes();
  const [active,pending] = await Promise.all([activeIntakeWork(true),activeSettlementWork(true)]);
  const missing = [...new Set([...pending.map(s => s.intakeId),...includedIntakes])].filter(id => !active.some(i => i.id === id));
  const extra = await store.getMany<StatementIntake>(missing.map(id => ({kind:'STATEMENT_INTAKE',id})));
  if (extra.length !== missing.length) throw new Error('A receipt is missing its statement. Review the source records.');
  // Bound the whole workspace; never display incomplete financial totals.
  const all = [...active,...extra].sort((a,b) => a.id.localeCompare(b.id));
  if (all.length > 100) throw new Error('More than 100 active statements require archival before opening the monthly workspace.');
  const [rows,settlements] = await Promise.all([
    mapStatementReads(all, intake => store.list<IntakeRow>(intakeRowsKind(intake.id))),
    intakeSettlementGroups(all.map(intake => intake.id),true),
  ]);
  return all.map((intake,index) => ({intake,rows:rows[index],settlements:settlements.get(intake.id)!}));
}

/** Reuse applicable human-reviewed policy facts as a proposal, accepted only
 * by the version-bound final approval. Warnings and nonroutine rows never inherit. */
async function suggestions(items: RunSource[], policies: CommissionPolicy[], savedDecisions?: RowDecision[]) {
  const decisions=savedDecisions??await store.list<RowDecision>('COMMISSION_ROW_DECISION');
  return items.map(source => ({...source, rows:source.rows.map(row => {
    if (row.deleted || row.postedCents) return row;
    const decision = decisions.find(d => d.key === rowDecisionKey(source.intake.carrierId,row));
    const rowPolicy = policies.find(p => p.id === row.policyId);
    // An explicit row or settlement confirmation supersedes a reusable group suggestion.
    // Allocated rows can be reconfirmed through their existing financial-review action.
    const allocationReview = source.settlements.filter(s => s.status !== 'VOID' && s.allocations.some(a => a.rowId === row.id) && s.review?.policyFactHashes?.[row.policyId])
      .sort((a,b) => b.review!.approvedAt.localeCompare(a.review!.approvedAt))[0]?.review;
    if (rowPolicy && allocationReview) return allocationReview.policyFactHashes![rowPolicy.id] === reviewedPolicyFactHash(rowPolicy) ? row
      : {...row,reviewStatus:'PENDING' as const,suggestedPolicyId:rowPolicy.id};
    const confirmedFact = row.reviewedPolicyFact;
    if (rowPolicy && confirmedFact) return confirmedFact === policyFactKey(rowPolicy) ? row
      : {...row,reviewStatus:'PENDING' as const,suggestedPolicyId:rowPolicy.id,previousPolicyFact:confirmedFact};
    // A short BIP number can occur on different accounts. Keep the decision with the reviewed receipt.
    if (travelersEvidence(row, source.intake.carrierId, policies)) return row;
    const policy = decision && policies.find(p => p.id === decision.policyId);
    if(!policy||(row.policyId&&row.policyId!==policy.id))return row;
    if(decision.policyFact!==policyFactKey(policy))return {...row,reviewStatus:'PENDING' as const,suggestedPolicyId:policy.id,previousPolicyFact:decision.policyFact};
    if(row.reviewStatus!=='PENDING'||row.effectiveDate!==policy.effectiveDate)return row;
    // Earlier terms, ambiguous terms and account restrictions need a fresh decision.
    // Never copy the reason for a one-off exception to another receipt.
    if (policy.ownerWritten || termBeforeAssignment(policy) || businessTypeConflict(row,policy) || policy.eligibility?.eligible === false ||
        policies.some(p=>p.id!==policy.id && p.carrierId===policy.carrierId &&
          p.policyNumber.trim().toUpperCase()===row.policyNumber.trim().toUpperCase() && p.effectiveDate===row.effectiveDate))
      return row;
    const suggested={...row,suggestedPolicyId:policy.id,...(decision.reviewStatus==='ELIGIBLE'?{suggestedNote:decision.note}:{})};
    if(decision.reviewStatus!=='ELIGIBLE'||row.importIssue||row.summaryLabel||row.transactionType!=='RECEIPT'||row.agencyCents===undefined||row.agencyCents<=0||!row.lineRef)return suggested;
    const reviewed={...suggested,policyId:policy.id,reviewStatus:decision.reviewStatus,note:decision.note,reviewEvidence:decision.evidence,reusedDecision:decision.id};
    return rowIssues(reviewed,source.intake.carrierId,policies,source.rows).length?suggested:reviewed;
  })}));
}

function sameHold(hold: RunHold, sources: RunSource[], deposits: CommissionDeposit[]) {
  const source = hold.kind === 'deposit' ? deposits.find(d => d.id === hold.id && d.status === 'AWAITING_REMITTANCE') : sources.flatMap(s => s.settlements).find(s => s.id === hold.id && ['RECORDED','POSTING'].includes(s.status));
  return source && source.version === hold.sourceVersion;
}

/** Build proposed postings and payroll using the existing financial engine.
 * No writes occur here. All accepted changes are committed in one transaction. */
export async function prepareCommissionRun(cycle: PayrollCycle, items: RunSource[], deposits: CommissionDeposit[], state?: CommissionRunState, closeToday = false, reconciliation?: {id:string;version:number}) {
  const [originalPolicies,batches,settings,legacy,departures,adjustments] = await Promise.all([
    store.list<CommissionPolicy>('POLICY'),store.list<CommissionBatch>('BATCH'),store.get<PayrollSettings>('PAYROLL_SETTINGS','payroll'),
    store.list<CommissionStatement>('STATEMENT'),store.list<CommissionDeparture>('DEPARTURE'),store.list<CommissionAdjustment>('ADJUSTMENT'),
  ]);
  const originalEarnings = await workspaceEarnings(originalPolicies,adjustments);
  const decisions=await store.list<RowDecision>('COMMISSION_ROW_DECISION');
  items=await suggestions(items,originalPolicies,decisions);
  let policies = structuredClone(originalPolicies), earnings = structuredClone(originalEarnings);
  const changes = new Map<string,store.Change>(), guards = new Map<string,store.Transaction[number]>();
  for(const source of items)for(const row of source.rows)if(row.reusedDecision) {
    const decision=decisions.find(d=>d.id===row.reusedDecision)!;
    guards.set('COMMISSION_ROW_DECISION|'+decision.id,condition('COMMISSION_ROW_DECISION',decision));
  }
  const issues: CommissionRunPreview['issues'] = [];
  const selectedReceipts = cycle.sourceSettlementIds && new Set(cycle.sourceSettlementIds);
  const inScope = (id:string) => selectedReceipts ? selectedReceipts.has(id) : !cycle.selectedEarningKeys;
  const sourceStatementIds = new Set(items.flatMap(s=>s.settlements.filter(r=>inScope(r.id)&&r.status!=='VOID').flatMap(r=>[...r.statementIds,postingId(cycle,r)])));
  if (selectedReceipts) for (const id of selectedReceipts) {
    const receipt=items.flatMap(s=>s.settlements).find(r=>r.id===id);
    if (!receipt || receipt.status==='VOID' || receipt.receivedOn>cycle.cutoff) issues.push({message:'A selected receipt is missing, voided or outside this cutoff. Create a new receipt selection.',action:'selection',settlementId:id});
  }
  const holds = state?.holds ?? [];
  const held = holds.filter(h => sameHold(h,items,deposits));
  for (const h of holds.filter(h => !sameHold(h,items,deposits))) issues.push({message:'Held receipt '+h.reference+' changed. Review or remove its earlier hold.',...(h.kind==='deposit'?{depositId:h.id}:{settlementId:h.id})});
  const isHeld = (kind: RunHold['kind'], id: string) => held.some(h => h.kind === kind && h.id === id);
  for (const h of held) guards.set(h.kind+'|'+h.id,condition(h.kind==='deposit'?'COMMISSION_DEPOSIT':'INTAKE_SETTLEMENT',{id:h.id,version:h.sourceVersion}));
  const put = (c: store.Change) => {
    const key = c.kind+'|'+c.value.id, prior = changes.get(key);
    changes.set(key, {...c, ...(prior ? {previous:prior.previous} : {})});
  };
  const ready = new Set<string>();
  const agencyOnlyByReceipt:NonNullable<CommissionRunPreview['agencyOnlyByReceipt']>=[];
  let pendingCount = 0;
  // Read original-reference claims once in bounded batches. Existing versions
  // and absent-key guards below still fence every claim in the final transaction.

  const keys = [...new Set(items.flatMap(source => source.settlements.some(s => inScope(s.id)&&['RECORDED','POSTING'].includes(s.status)&&s.receivedOn<=cycle.cutoff&&!isHeld('settlement',s.id))
    ? source.rows.filter(r=>!r.deleted).flatMap(row=>transactionKeys(source.intake.carrierId,row)) : []))];
  type Claim = {id:string;version:number;intakeId:string;rowId:string};
  const claims = new Map<string,Claim>(), carrierClaims = new Map<string,string|undefined>();
  for (let i=0;i<keys.length;i+=5000) {
    const chunk=keys.slice(i,i+5000);
    const [intakeClaims,postedClaims] = await Promise.all([
      store.getMany<Claim>(chunk.map(id=>({kind:'INTAKE_TRANSACTION',id}))),
      store.getMany<{id:string;statementId?:string}>(chunk.map(id=>({kind:'CARRIER_TRANSACTION',id}))),
    ]);
    for (const claim of intakeClaims) claims.set(claim.id,claim);
    for (const claim of postedClaims) carrierClaims.set(claim.id,claim.statementId);
  }
  // Defer retrieving historical documents until the owner opens the comparison.
  function conflictLink(key:string, reference:string, current:IntakeRow, proposed?:store.Data): ReferenceConflict|undefined {
    const owner = proposed ?? claims.get(key);
    if (owner && typeof owner.intakeId==='string' && typeof owner.rowId==='string' &&
        (owner.intakeId!==current.intakeId || owner.rowId!==current.id))
      return {reference,intakeId:owner.intakeId,rowId:owner.rowId};
    const statementId=carrierClaims.get(key);
    if (statementId) return {reference,statementId};
  }
  for (const source of items) {
    let rows = structuredClone(source.rows);
    let settlements = structuredClone(source.settlements);
    for (const settlement of source.settlements.filter(s => inScope(s.id) && ['RECORDED','POSTING'].includes(s.status) && s.receivedOn <= cycle.cutoff && !isHeld('settlement',s.id)).sort((a,b)=>a.id.localeCompare(b.id))) {
      pendingCount++;
      let target: Pick<CommissionRunPreview['issues'][number],'rowId'|'rowVersion'|'field'|'conflict'> = {};
      try {
        const allocations = settlement.allocations.length ? settlement.allocations : rows.filter(r => !r.deleted && r.agencyCents !== undefined && !rowIssues(r,source.intake.carrierId,policies,rows).length)
          .map(r => ({rowId:r.id,amountCents:r.agencyCents!-reservedCents(r.id,settlements,settlement.id)})).filter(a=>a.amountCents!==0);
        // A final payroll approval is not evidence that a partial carrier receipt
        // belongs proportionally to every policy. Reuse explicit saved portions.
        const available=sum(allocations.map(a=>a.amountCents));
        if(!settlement.allocations.length&&settlement.totalCents>0&&available>settlement.totalCents&&allocations.every(a=>a.amountCents>0)) {
          throw new Error('Confirm which policy rows this partial receipt pays in the statement allocation before approving payroll.');
        }
        // Only point to an unallocated row when it actually prevents this payment from balancing.
        if(!settlement.allocations.length && (!allocations.length || available!==settlement.totalCents)) {
          for(const row of rows) {
            if(row.deleted || (row.agencyCents!==undefined && row.agencyCents!==0 && row.agencyCents===reservedCents(row.id,settlements,settlement.id))) continue;
            const problem=rowProblems(row,source.intake.carrierId,policies,rows)[0];
            if(!problem) continue;
            target={rowId:row.id,rowVersion:row.version,field:problem.field};
            if (problem.field==='reference' && row.lineRef) {
              for (const [index,key] of transactionKeys(source.intake.carrierId,row).entries()) {
                const reference=transactionReferences(row)[index];
                const other=rows.find(r=>r.id!==row.id&&!r.deleted&&transactionReferences(r).some(ref=>ref.toLowerCase()===reference.toLowerCase()));
                const link=conflictLink(key,reference,row,changes.get('INTAKE_TRANSACTION|'+key)?.value) ??
                  (other && {reference,intakeId:source.intake.id,rowId:other.id});
                if(link) { target.conflict=link; break; }
              }
            }
            const message=problem.message==='Eligibility review required'?'Choose employee eligibility for this receipt.':problem.message;
            throw new Error((row.policyNumber||row.lineRef||'Source row')+' · '+message);
          }
        }
        validateSettlementAllocations(source.intake,rows,settlements,settlement,allocations,policies);
        const remaining = allocations.filter(a => !settlement.postedRows.includes(a.rowId));
        if (!remaining.length) throw new Error('No remaining allocations. Refresh the statement.');
        const id = postingId(cycle,settlement);
        const statement: CommissionStatement = { id,version:0,carrierId:source.intake.carrierId,reference:source.intake.reference+' / '+settlement.reference,
          source:source.intake.source,receivedOn:settlement.receivedOn,settlementRef:settlement.reference+' / '+id,settlementType:settlement.settlementType,totalCents:sum(remaining.map(a=>a.amountCents)),status:'DRAFT',
          lines:remaining.map(a => {const row=rows.find(r=>r.id===a.rowId)!;return {policyId:row.policyId,lineRef:row.lineRef+' / '+id.slice(0,12),kind:row.transactionType,agencyCents:a.amountCents,eligible:row.reviewStatus==='ELIGIBLE',reviewStatus:row.reviewStatus,eligibilityNote:row.note||'Owner reviewed source match and eligibility',...(row.originalId?{originalId:row.originalId}:{}),...(row.sourceRow?{sourceRow:row.sourceRow}:{})};}),
        };
        const proposed = await statementPostingChanges(statement,'preview',undefined,undefined,{policies,earnings});
        // Check each original transaction reference as well as the deterministic posting reference.
        for (const a of remaining) {
          const row = rows.find(r=>r.id===a.rowId)!;
          for (const [index,key] of transactionKeys(source.intake.carrierId,row).entries()) {
            const plannedClaim = changes.get('INTAKE_TRANSACTION|'+key)?.value ?? proposed.find(c=>c.kind==='INTAKE_TRANSACTION' && c.value.id===key)?.value;
            const claim = claims.get(key);
            const conflict = plannedClaim && (plannedClaim.intakeId!==source.intake.id || plannedClaim.rowId!==row.id);
            if(conflict || (claim && (claim.intakeId!==source.intake.id || claim.rowId!==row.id)) || carrierClaims.has(key)) {
              const reference = transactionReferences(row)[index];
              target={rowId:row.id,rowVersion:row.version,field:'reference',conflict:conflictLink(key,reference,row,plannedClaim)};
              const reason=conflict?'A source transaction appears in more than one statement. Resolve the duplicate before approval.':'A source transaction is already associated with another receipt.';
              throw new Error(reason+' Check transaction reference “'+reference+'” on policy '+row.policyNumber+'.');
            }
            if (!claim) proposed.push(change('INTAKE_TRANSACTION',{id:key,intakeId:source.intake.id,rowId:row.id}));
            else guards.set('INTAKE_TRANSACTION|'+key,condition('INTAKE_TRANSACTION',claim));
            guards.set('CARRIER_TRANSACTION|'+key,absent('CARRIER_TRANSACTION',key));
          }
        }
        for (const c of proposed) {
          put(c);
          if (c.kind === 'POLICY') policies=policies.map(p=>p.id===c.value.id?c.value as unknown as CommissionPolicy:p);
          if (c.kind === 'EARNING') earnings.push(c.value as unknown as CommissionEarning);
        }
        rows=rows.map(r=>({...r,postedCents:sum([r.postedCents,remaining.find(a=>a.rowId===r.id)?.amountCents??0])}));
        for (const a of remaining) put(change(intakeRowsKind(source.intake.id),rows.find(r=>r.id===a.rowId)!,source.rows.find(r=>r.id===a.rowId)));
        const posted = {...settlement,allocations,postedRows:allocations.map(a=>a.rowId),statementIds:[...settlement.statementIds,id],status:'POSTED' as const};
        settlements=settlements.map(s=>s.id===posted.id?posted:s);
        put(change('INTAKE_SETTLEMENT',posted,settlement));
        put(change('STATEMENT_INTAKE',{...source.intake,...intakeSummary(rows,source.intake.carrierId,policies)},source.intake));
        const agencyOnly=sum(allocations.filter(a=>rows.some(r=>r.id===a.rowId && r.reviewStatus==='INELIGIBLE')).map(a=>a.amountCents));
        if (agencyOnly) agencyOnlyByReceipt.push({settlementId:settlement.id,amountCents:agencyOnly});
        ready.add(settlement.id);
      } catch (error) { issues.push({...target,message:settlement.reference+': '+(error instanceof Error?error.message:'Review this receipt.'),intakeId:source.intake.id,settlementId:settlement.id}); }
    }
  }
  // A receipt with its own blocking issue already has a precise remediation.
  // Do not add a second generic "draft statement" warning for the same money.
  const remainingSettlements = items.flatMap(s=>s.settlements).filter(s=>inScope(s.id)&&!ready.has(s.id)&&
    !isHeld('settlement',s.id)&&!issues.some(i=>i.settlementId===s.id && i.intakeId===s.intakeId));
  const statements = [...legacy.filter(s=>!selectedReceipts||sourceStatementIds.has(s.id)),...intakePayrollStatements(remainingSettlements),...depositPayrollStatements(deposits.filter(d=>!selectedReceipts&&!isHeld('deposit',d.id)))];
  // A receipt selection chooses the money sources, not a frozen employee filter.
  // Re-resolve employee attribution after reviewed policy or shared-plan changes.
  const receiptRows = selectedReceipts ? payrollPreview(policies,cycle.cutoff,undefined,earnings,departures).filter(r=>
    policies.find(p=>p.id===r.policyId)?.entries.some(e=>e.id===r.entryId&&!!e.statementId&&sourceStatementIds.has(e.statementId)) && r.source!=='ADJUSTMENT'
  ) : undefined;
  const proposedCycle = {...cycle,...(receiptRows?{selectedEarningKeys:receiptRows.map(payrollRowKey).sort(),producerIds:[...new Set(receiptRows.map(r=>r.producerId))].sort()}:{}),...(closeToday && cycle.cutoff===payrollDay()?{cutoffClosedAt:new Date().toISOString()}:{}),heldItems:held};
  const cutoff = payrollCutoffIssue(proposedCycle);
  if (cutoff) issues.push({message:cutoff,action:'schedule'});
  if (!settings) issues.push({message:'Initialize the saved payroll calendar before approval.',action:'calendar'});
  for (const message of payrollBlockers(proposedCycle,policies,statements,earnings,departures)) issues.push({message});
  for (const a of adjustments.filter(a=>a.status==='DRAFT'&&a.adjustmentType==='UNPAID_CORRECTION'&&a.effectiveOn<=cycle.payDate&&(!proposedCycle.producerIds||proposedCycle.producerIds.includes(a.producerId)))) issues.push({message:'Resolve unpaid compensation correction '+a.id+' before approval.',action:'correction',adjustmentId:a.id});
  const rows = cyclePayrollRows(proposedCycle,policies,earnings,departures);
  if (!rows.length) issues.push({message:'No employee earnings are ready in this run. Add a verified receipt or select a different run.',action:'runs'});
  if (settings && !cutoff) {
    try {
      const approval = buildPayrollApproval(proposedCycle,policies,batches,settings,'preview',new Date().toISOString(),earnings,departures);
      const pending = new Map(changes);
      const add = (c:store.Change) => pending.set(c.kind+'|'+c.value.id,c);
      for (const p of approval.policies) add(change('POLICY',p,originalPolicies.find(old=>old.id===p.id)));
      for (const e of approval.earnings) add(change('EARNING',e,originalEarnings.find(old=>old.id===e.id)));
      for (const b of approval.batches) add(change('BATCH',b));
      add(change('PAYROLL_CYCLE',approval.cycle,cycle));
      add(change('PAYROLL_STATE',{id:'reconciliation'},reconciliation));
      // Include derived lookup writes, audit, settings/state fences, and the frozen
      // report plus one summary and one document per employee before offering approval.
      const count = pending.size + [...pending.values()].reduce((n,c)=>n+statementIndexWrites(store.table(),c).length+approvedPayrollIndexWrites(store.table(),c).length,0)
        + guards.size + 2 + 1 + 2 + approval.batches.length;
      if (count>100) issues.push({message:'This run has too many unposted source rows to approve together. Hold some receipts for a supplemental run, or post their reviewed statements individually before returning here.'});
    }
    catch(error) { issues.push({message:error instanceof Error?error.message:'Review payroll allocations before approval.'}); }
  }
  const sourcesByPosting=new Map<string,{intakeId:string;settlementId:string;reference:string}>();
  for(const source of items) for(const settlement of source.settlements) {
    const link={intakeId:source.intake.id,settlementId:settlement.id,reference:source.intake.reference};
    for(const id of settlement.statementIds) sourcesByPosting.set(id,link);
    if(ready.has(settlement.id)) sourcesByPosting.set(postingId(cycle,settlement),link);
  }
  const calculations = rows.map(r=>{
    const earning=earnings.find(e=>e.id===r.earningId),adjustment=adjustments.find(a=>a.id===earning?.adjustmentId);
    const statementId=policies.find(p=>p.id===r.policyId)?.entries.find(e=>e.id===r.entryId)?.statementId;
    const source=statementId ? sourcesByPosting.get(statementId) : undefined;
    return {...r,intakeId:source?.intakeId,settlementId:source?.settlementId,reference:source?.reference??r.entryId,explanation:adjustment?.reason,evidence:adjustment?.evidence};
  });
  // Financial inputs, including record versions, are bound even when totals happen to stay equal.
  // Query and BatchGet order is unspecified. Normalize only record collections;
  // ordered allocation/entry arrays inside records retain their financial meaning.
  const token = hash([cycle,settings,state,byId(items.map(s=>({...s,id:s.intake.id,rows:byId(s.rows),settlements:byId(s.settlements)}))),byId(deposits),byId(originalPolicies),byId(originalEarnings),byId(legacy),byId(departures),byId(adjustments),reconciliation,closeToday,calculations]);
  const preview: CommissionRunPreview = {token,agencyOnlyByReceipt,cycleId:cycle.id,totalCents:sum(rows.map(r=>r.amountCents)),agencyCents:runAgencyCents(rows),
    employees:[...new Set(rows.map(r=>r.producerId))].map(id=>({id,name:rows.find(r=>r.producerId===id)!.producerName,amountCents:sum(rows.filter(r=>r.producerId===id).map(r=>r.amountCents))})),calculations,issues:[...new Map(issues.map(i=>[JSON.stringify([i.settlementId,i.depositId,i.intakeId,i.message]),i])).values()],held,pendingCount};
  return {preview,policies,earnings,batches,settings,departures,originalPolicies,originalEarnings,changes,guards,reconciliation,cycle:proposedCycle,put};
}

export async function commissionRunAction(event: Event, actor: string, owner: boolean, operation: string, input: store.Data): Promise<unknown> {
  if (!owner) throw new Error('Only the active Owner can manage monthly commission payroll.');
  if(operation==='saveCommissionPaymentEvidence')return savePaymentEvidence(actor,input);
  if(operation==='recordCommissionRunEvent'&&input.kind==='PAYMENT'&&input.evidenceId)return recordEvidencePayments(actor,input);
  if (operation === 'commissionRunReceiptChoices') return receiptChoices(input.cursor);
  if (operation === 'recordCommissionRunEvent') return recordEvent(event,actor,input);
  // Read the reconciliation fence before discovering sources, including newly added receipts.
  const reconciliation = await store.get<{id:string;version:number}>('PAYROLL_STATE','reconciliation');
  const payroll = ['commissionRunWorkspace','approveCommissionRun'].includes(operation) ? await payrollAction(event,actor,true,'payrollWorkspace',{}) as PayrollWorkspace : undefined;
  const requestedCycle = input.id ? await store.get<PayrollCycle>('PAYROLL_CYCLE',required(input.id,'a payroll run')) : undefined;
  const selectedSettlements = requestedCycle?.sourceSettlementIds ? await store.getMany<RunSource['settlements'][number]>(requestedCycle.sourceSettlementIds.map(id=>({kind:'INTAKE_SETTLEMENT',id}))) : [];
  // Receipt-selected runs already load their exact intakes above. Other open
  // runs include only earnings within their cutoff, employees and selected keys.
  const available = requestedCycle?.status==='OPEN'&&!requestedCycle.sourceSettlementIds ? payroll?.availableEarnings?.filter(r=>
    r.receivedOn<=requestedCycle.cutoff&&(!requestedCycle.producerIds||requestedCycle.producerIds.includes(r.producerId))&&
    (!requestedCycle.selectedEarningKeys||requestedCycle.selectedEarningKeys.includes(payrollRowKey(r)))) ?? [] : [];
  const includedLinks = payroll?.sourceLinks?.filter(l=>payroll.batches.some(b=>requestedCycle?.batchIds.includes(b.id)&&b.lines.some(r=>r.policyId===l.policyId&&r.entryId===l.entryId)) || available.some(r=>r.policyId===l.policyId&&r.entryId===l.entryId));
  const items = await sources([...selectedSettlements.map(s=>s.intakeId),...(includedLinks??[]).flatMap(l=>l.intakeId?[l.intakeId]:[])]);
  if (operation === 'createCommissionSourceRun') return createSourceRun(actor,input,reconciliation);
  if (operation === 'reviewCommissionRowGroup') return reviewRows(actor,input,items);
  const deposits = await store.list<CommissionDeposit>('COMMISSION_DEPOSIT');
  const id = input.id ? required(input.id,'a payroll run') : undefined;
  const cycle = id ? await store.get<PayrollCycle>('PAYROLL_CYCLE',id) : undefined;
  const state = id ? await store.get<CommissionRunState>('COMMISSION_RUN_STATE',id) : undefined;
  if (operation === 'commissionRunWorkspace') {
    const policies = await store.list<CommissionPolicy>('POLICY');
    const presented=await suggestions(items,policies);
    const groups=new Map<string,{carrierId:string;matches:{intake:StatementIntake;row:IntakeRow}[]}>();
    for(const {source,row,key} of rowsNeedingDecision(items,presented,policies)) {
      const group=groups.get(key)??{carrierId:source.intake.carrierId,matches:[]};
      group.matches.push({intake:source.intake,row});groups.set(key,group);
    }
    const workspace: CommissionRunWorkspace = {payroll:payroll!,sources:presented,deposits,runState:state,events:id?(await store.list<PayrollEvent>('PAYROLL_EVENT#'+id)).map(e=>normalizePayrollEvent(e,cycle)).sort((a,b)=>a.recordedAt.localeCompare(b.recordedAt)||a.id.localeCompare(b.id)):[],
      groups:[...groups].map(([key,group])=>({key,carrierId:group.carrierId,token:rowGroupToken(group.matches),rows:group.matches.map(m=>({intakeId:m.intake.id,rowId:m.row.id}))}))};
    if (cycle?.status==='OPEN') workspace.preview=(await prepareCommissionRun(cycle,items,deposits,state,input.closeToday===true,reconciliation)).preview;
    if (cycle) workspace.events=payrollHistoryEvents(workspace.events,payroll!.batches,cycle,payroll!.reports?.find(r=>r.cycleId===id&&r.revision===cycle.revision)?.contentHash);
    if(cycle)workspace.paymentEvidence=(await store.list<CommissionPaymentEvidence>(paymentEvidenceKind(cycle.id))).filter(e=>e.revision===cycle.revision);
    return {ok:true,...workspace};
  }
  if (!cycle) throw new Error('Choose a saved payroll run.');
  if (operation==='approveCommissionRun' && cycle.approvalToken===input.token && ['APPROVED','PAID'].includes(cycle.status) && input.confirmed===true) return {ok:true};
  if (cycle.status!=='OPEN') throw new Error('This run is already approved. Use a reviewed revision before submission or a supplement after submission.');
  if (operation==='holdCommissionRunItem') {
    if (input.version!==(state?.version??0)) throw new Error('Held items changed. Refresh and review.');
    const kind=input.kind as RunHold['kind'], itemId=required(input.itemId,'a receipt');
    const holds=(state?.holds??[]).filter(h=>!(h.kind===kind&&h.id===itemId));
    if (input.release!==true) {
      const source=kind==='deposit'?deposits.find(d=>d.id===itemId&&d.status==='AWAITING_REMITTANCE'):kind==='settlement'?items.flatMap(i=>i.settlements).find(s=>s.id===itemId&&['RECORDED','POSTING'].includes(s.status)):undefined;
      if (!source || source.version!==input.sourceVersion || source.receivedOn>cycle.cutoff) throw new Error('Choose a current unresolved receipt within this run’s cutoff.');
      holds.push({kind,id:itemId,sourceVersion:source.version,reference:source.reference,receivedOn:source.receivedOn,amountCents:'postedRows' in source?source.totalCents-sum(source.allocations.filter(a=>source.postedRows.includes(a.rowId)).map(a=>a.amountCents)):depositRemainingCents(source),reason:required(input.reason,'the hold reason',2000),heldAt:new Date().toISOString(),heldBy:actor});
    }
    await store.commit([change('COMMISSION_RUN_STATE',{id:cycle.id,holds},state)],actor,[condition('PAYROLL_CYCLE',cycle)]);
    return {ok:true};
  }
  if (operation==='approveCommissionRun') {
    if (input.confirmed!==true) throw new Error('Confirm the displayed payroll, receipts and held items.');
    const plan=await prepareCommissionRun(cycle,items,deposits,state,input.closeToday===true,reconciliation);
    if (input.token!==plan.preview.token) throw new Error('The reviewed information changed. Compare the updated amounts and approve again.');
    if (plan.preview.issues.length) throw new Error(plan.preview.issues.map(i=>i.message).join(' '));
    const approval=buildPayrollApproval(plan.cycle,plan.policies,plan.batches,plan.settings!,actor,new Date().toISOString(),plan.earnings,plan.departures);
    for (const batch of approval.batches) batch.lines=batch.lines.map(line=>{
      const calculation=plan.preview.calculations.find(r=>r.policyId===line.policyId&&r.entryId===line.entryId&&r.earningId===line.earningId);
      return {...line,reference:calculation?.reference,explanation:calculation?.explanation,evidence:calculation?.evidence};
    });
    for (const p of approval.policies) plan.put(change('POLICY',p,plan.originalPolicies.find(old=>old.id===p.id)));
    for (const e of approval.earnings) plan.put(change('EARNING',e,plan.originalEarnings.find(old=>old.id===e.id)));
    for (const b of approval.batches) plan.put(change('BATCH',b));
    const approved={...approval.cycle,approvalToken:plan.preview.token};
    plan.put(change('PAYROLL_CYCLE',approved,cycle));
    for (const c of await archiveReport(approved,approval.batches,actor)) plan.put(c);
    plan.changes.set('PAYROLL_STATE|reconciliation',change('PAYROLL_STATE',{id:'reconciliation'},plan.reconciliation));
    plan.guards.set('PAYROLL_SETTINGS',condition('PAYROLL_SETTINGS',plan.settings!));
    plan.guards.set('COMMISSION_RUN_STATE',state?condition('COMMISSION_RUN_STATE',state):absent('COMMISSION_RUN_STATE',cycle.id));
    // Preserve human attribution on every posting in this single transaction.
    const writes=[...plan.changes.values()].map(c=>c.kind==='STATEMENT'?{...c,value:{...c.value,postedBy:actor}}:c);
    await store.commit(writes,actor,[...plan.guards.values()]);
    return {ok:true,totalCents:approved.totalCents};
  }
  throw new Error('Unknown monthly commission operation.');
}

/** Browse receipt choices independently of approval scope. One authoritative
 * settlement page bounds reads even when unpaid history spans many statements. */
async function receiptChoices(cursor: unknown): Promise<CommissionRunReceiptPage & {ok:true}> {
  const page=await store.page<RunSource['settlements'][number]>('INTAKE_SETTLEMENT',cursor,25);
  const receipts=page.items.filter(r=>r.status!=='VOID');
  const intakeIds=[...new Set(receipts.map(r=>r.intakeId))];
  const intakes=await store.getMany<StatementIntake>(intakeIds.map(id=>({kind:'STATEMENT_INTAKE',id})));
  if (intakes.length!==intakeIds.length) throw new Error('A receipt is missing its statement. Review the source records.');
  const posted=receipts.filter(r=>r.status==='POSTED');
  const postedIntakes=[...new Set(posted.map(r=>r.intakeId))];
  const rowPages=await mapStatementReads(postedIntakes,id=>store.list<IntakeRow>(intakeRowsKind(id)));
  const rows=new Map(postedIntakes.map((id,i)=>[id,rowPages[i]]));
  const policyIds=[...new Set(posted.flatMap(receipt=>receipt.allocations.map(allocation=>{
    const row=rows.get(receipt.intakeId)?.find(r=>r.id===allocation.rowId);
    if (!row?.policyId) throw new Error('A posted receipt is missing its reviewed policy row. Review the source records.');
    return row.policyId;
  })))];
  const policies=await store.getMany<CommissionPolicy>(policyIds.map(id=>({kind:'POLICY',id})));
  if (policies.length!==policyIds.length) throw new Error('A posted receipt policy is missing. Review the source records.');
  const statementIds=new Set(posted.flatMap(r=>r.statementIds));
  const scopedPolicies=policies.map(p=>({...p,entries:p.entries.filter(e=>statementIds.has(e.statementId))}));
  const [earnings,departures]=posted.length?await Promise.all([policyReceiptEarnings(scopedPolicies),store.list<CommissionDeparture>('DEPARTURE')]):[[],[]];
  const available=payrollPreview(scopedPolicies,payrollDay(),undefined,earnings,departures);
  const unpaidStatements=new Set(available.flatMap(r=>scopedPolicies.find(p=>p.id===r.policyId)?.entries.filter(e=>e.id===r.entryId).map(e=>e.statementId)??[]));
  return {ok:true,choices:receipts.filter(r=>r.status!=='POSTED'||r.statementIds.some(id=>unpaidStatements.has(id))).map(r=>({
    id:r.id,intakeId:r.intakeId,statementReference:intakes.find(i=>i.id===r.intakeId)!.reference,reference:r.reference,receivedOn:r.receivedOn,totalCents:r.totalCents,status:r.status,
  })),...(page.cursor?{cursor:page.cursor}:{})};
}

// Only include rows that still need attention. A statement that happens to
// share a policy and term must keep its own saved eligibility and evidence.
// suggestions() maps sources and rows in order. Use the persisted rows for writes.
function rowsNeedingDecision(items:RunSource[], presented:RunSource[], policies:CommissionPolicy[]) {
  const pending = items.flatMap((source,i)=>{
    const allocated = new Set(source.settlements.filter(s=>s.status!=='VOID').flatMap(s=>s.allocations.map(a=>a.rowId)));
    return source.rows.flatMap((row,j)=>{
      if(row.deleted || row.postedCents || allocated.has(row.id)) return [];
      const current=presented[i].rows[j];
      return current.reviewStatus==='PENDING' || rowIssues(current,source.intake.carrierId,policies,presented[i].rows).length
        ? [{source,row}] : [];
    });
  });
  // Separate already-linked policies and incomplete terms even when the printed
  // number is the same. A row without a trustworthy term cannot authorize another.
  const counts = new Map<string,number>();
  const linked = new Map<string,Set<string>>();
  for (const {source,row} of pending) {
    const key = rowDecisionKey(source.intake.carrierId,row);
    counts.set(key,(counts.get(key)??0)+1);
    const ids = linked.get(key) ?? new Set<string>();
    ids.add(row.policyId);
    linked.set(key,ids);
  }
  return pending.map(({source,row})=>{
    const base = rowDecisionKey(source.intake.carrierId,row);
    const policy = policies.find(p=>p.id===row.policyId);
    const single = !row.effectiveDate || !row.policyNumber.trim() || row.transactionType!=='RECEIPT' ||
      (policy && (termBeforeAssignment(policy) || businessTypeConflict(row,policy)));
    const key = single && counts.get(base)!>1 ? JSON.stringify(['receipt',source.intake.id,row.id])
      : linked.get(base)!.size>1 ? JSON.stringify(['term',base,row.policyId]) : base;
    return {source,row,key};
  });
}

async function reviewRows(actor: string, input: store.Data, items: RunSource[]) {
  if (input.confirmed!==true) throw new Error('Confirm the displayed source matches and eligibility decisions.');
  const carrierId=required(input.carrierId,'a carrier'), key=required(input.key,'a policy group',2000);
  const policies=await store.list<CommissionPolicy>('POLICY');
  const policy=policies.find(p=>p.id===input.policyId&&p.carrierId===carrierId);
  if (!policy) throw new Error('Choose a tracked policy for this carrier.');
  const matches=rowsNeedingDecision(items,await suggestions(items,policies),policies)
    .filter(match=>match.source.intake.carrierId===carrierId && match.key===key);
  if (!matches.length || matches.length>20) throw new Error('Review a group of 1–20 unallocated rows. Larger statements can be reviewed in the statement editor.');
  const versions=matches.map(m=>[m.source.intake.id,m.source.intake.version,m.row.id,m.row.version]).sort();
  if (hash(versions)!==input.rowsToken || input.policyVersion!==policy.version) throw new Error('The source rows or policy changed. Review this group again.');
  if (matches.some(({row})=>row.importIssue)) throw new Error('Resolve import warnings in the statement editor before confirming this group. Open each flagged source, check the original values and save the corrected rows.');
  if (matches.some(({row})=>businessTypeConflict(row,policy)))
    throw new Error('Review the new business or renewal difference on the individual statement row.');
  if(matches.some(({row})=>row.reviewStatus!=='PENDING' && row.reviewStatus!==input.reviewStatus))
    throw new Error('A saved eligibility decision differs. Review the affected row in its statement before changing eligibility.');
  const evidence=required(input.evidence,'the supporting record',2000);
  const early = termBeforeAssignment(policy) && input.reviewStatus==='ELIGIBLE';
  if (early && matches.length > 1) throw new Error('Review earlier policy terms individually in the statement.');
  if (early && (typeof input.note!=='string' || !input.note.trim())) throw new Error(earlyTermReason);
  const note=required(input.note || evidence,'the source match evidence',2000);
  const next=new Map<string,IntakeRow[]>(), writes:store.Change[]=[];
  for (const {source,row} of matches) {
    const reviewed=validateIntakeRow({...row,policyId:policy.id,note,reviewStatus:input.reviewStatus as IntakeRow['reviewStatus']},source.intake.id,row);
    if (reviewed.reviewStatus==='PENDING') throw new Error('Choose eligible or ineligible before confirming this group.');
    const problems=rowIssues(reviewed,carrierId,policies,source.rows);
    if (problems.length) throw new Error(problems.join(' '));
    const updated=next.get(source.intake.id)??source.rows;
    next.set(source.intake.id,updated.map(r=>r.id===row.id?reviewed:r));
    writes.push(change(intakeRowsKind(source.intake.id),{...reviewed,reviewEvidence:evidence,reviewedPolicyFact:policyFactKey(policy),reviewedAt:new Date().toISOString(),reviewedBy:actor},row));
  }
  await checkReviewedReferences(carrierId,matches.map(({row})=>row));
  for (const [id,rows] of next) {const intake=items.find(i=>i.intake.id===id)!.intake;writes.push(change('STATEMENT_INTAKE',{...intake,...intakeSummary(rows,carrierId,policies)},intake));}
  // Only complete terms can propose a match on later statements. The receipt
  // itself retains the review, actor and evidence for every decision.
  if (!early && matches.every(({row})=>row.effectiveDate && row.policyNumber.trim() && row.transactionType==='RECEIPT') &&
      key===rowDecisionKey(carrierId,matches[0].row)) {
    const decisionId=hash(key), previous=await store.get<RowDecision>('COMMISSION_ROW_DECISION',decisionId);
    writes.push(change('COMMISSION_ROW_DECISION',{id:decisionId,key,policyId:policy.id,policyFact:policyFactKey(policy),reviewStatus:input.reviewStatus,note,evidence},previous));
  }
  await store.commit(writes,actor,[condition('POLICY',policy)]);
  return {ok:true,updatedRows:matches.length};
}

export const rowGroupToken = (matches: {intake:StatementIntake;row:IntakeRow}[]) => hash(matches.map(m=>[m.intake.id,m.intake.version,m.row.id,m.row.version]).sort());

async function createSourceRun(actor:string,input:store.Data,reconciliation?:{id:string;version:number}) {
  if (input.confirmed!==true) throw new Error('Confirm the selected receipts and payroll schedule.');
  if (!Array.isArray(input.settlementIds)||!input.settlementIds.length||input.settlementIds.length>50) throw new Error('Choose 1–50 receipts for this run.');
  const ids=[...new Set(input.settlementIds.map(id=>required(id,'a receipt')))].sort();
  // Fetch selected posted receipts explicitly as they may have left active work.
  const receipts=await store.getMany<RunSource['settlements'][number]>(ids.map(id=>({kind:'INTAKE_SETTLEMENT',id})));
  if (receipts.length!==ids.length||receipts.some(r=>r.status==='VOID'||r.receivedOn>String(input.cutoff))) throw new Error('Choose current receipts within the payroll cutoff.');
  const policies=await store.list<CommissionPolicy>('POLICY');
  const all=await suggestions(await sources(receipts.map(r=>r.intakeId)),policies);
  const matched=receipts.flatMap(receipt=>{
    const source=all.find(s=>s.intake.id===receipt.intakeId)!;
    const rows=receipt.allocations.length
      ? receipt.allocations.map(a=>source.rows.find(r=>r.id===a.rowId&&!r.deleted))
      : source.rows.filter(r=>!r.deleted);
    return rows.map(row=>row&&policies.find(p=>p.id===row.policyId&&p.carrierId===source.intake.carrierId));
  });
  if (matched.some(p=>!p)||!matched.length) throw new Error('Match the selected statements to saved policies before creating their payroll run.');
  const producerIds=[...new Set(matched.flatMap(p=>[p!.producerId,...(p!.allocations??[]).flatMap(a=>a.participants.map(p=>p.producerId))]))];
  const id=day(input.payDate).slice(0,7)+'-OFF-'+randomUUID().replaceAll('-','').slice(0,8);
  const cycle={...validatePayrollCycle({...input,id,version:0,producerIds,selectedEarningKeys:undefined} as unknown as PayrollCycle),sourceSettlementIds:ids};
  // Resolve scope now so a fully reserved or paid receipt cannot create an empty run.
  const prepared=await prepareCommissionRun(cycle,all,[],undefined,input.closeToday===true,reconciliation);
  if (!prepared.preview.calculations.length && !prepared.preview.pendingCount) throw new Error('The selected receipts have no unpaid employee earnings. Choose another receipt.');
  await store.commit([change('PAYROLL_CYCLE',cycle)],actor,[
    ...(reconciliation?[condition('PAYROLL_STATE',reconciliation)]:[absent('PAYROLL_STATE','reconciliation')]),
    ...receipts.map(r=>condition('INTAKE_SETTLEMENT',r)),
  ]);
  return {ok:true,id};
}

async function recordEvent(_event: Event, actor: string, input: store.Data) {
  const id=required(input.id,'a payroll run'), kind=input.kind;
  if (kind!=='SUBMISSION'&&kind!=='PAYMENT') throw new Error('Choose submission or employee payment.');
  const cycle=await store.get<PayrollCycle>('PAYROLL_CYCLE',id);
  if (!cycle||!['APPROVED','PAID'].includes(cycle.status)||(kind==='SUBMISSION'&&cycle.reviewRequired)) throw new Error('Use the current approved report after resolving outstanding reviews.');
  const report=await readReport(id,cycle.revision);
  if (!report||input.reportHash!==report.contentHash) throw new Error('The report changed. Review its current revision.');
  let delivery: PayrollDelivery | undefined;
  if (input.deliveryId) {
    delivery=await store.get<PayrollDelivery>('PAYROLL_DELIVERY',required(input.deliveryId,'a sent report'));
    if (kind!=='SUBMISSION'||!delivery||delivery.version!==input.deliveryVersion||delivery.status!=='SENT'||delivery.reportType!=='PAYROLL'||delivery.cycleId!==id||delivery.cycleRevision!==cycle.revision||delivery.reportHash!==report.contentHash) throw new Error('Choose a sent payroll report for this exact revision.');
  }
  if (kind==='SUBMISSION'&&input.batchId) throw new Error('Submission evidence applies to the entire report.');
  const occurredOn=delivery?payrollSentDay(delivery)??day(input.occurredOn):day(input.occurredOn), reference=delivery?'CRM sent payroll report: '+delivery.id:required(input.reference,'actual event evidence',2000);
  if (occurredOn>payrollDay()) throw new Error('Record the actual event only after it occurs.');
  if (input.confirmed!==true) throw new Error('Confirm this actual event against its supporting record.');
  const eventId=hash(kind==='PAYMENT'?[kind,required(input.batchId,'an employee batch'),reference.trim().toLowerCase()]:[kind,reference.trim().toLowerCase()]);
  const prior=await store.get<PayrollEvent>('PAYROLL_EVENT_REFERENCE',eventId);
  const amountCents=kind==='SUBMISSION'?cycle.totalCents:integer(input.amountCents,1,Number.MAX_SAFE_INTEGER,'actual employee payment');
  if (prior) {
    if (prior.cycleId===id&&prior.reportHash===report.contentHash&&prior.occurredOn===occurredOn&&prior.amountCents===amountCents&&prior.batchId===(input.batchId||undefined)) return {ok:true,alreadyRecorded:true};
    throw new Error('This evidence reference already records a different event. Review the saved history.');
  }
  const batches=kind==='PAYMENT'?cycleBatches(cycle,await store.getMany<CommissionBatch>(cycle.batchIds.map(id=>({kind:'BATCH',id})))):[];
  const batch=batches.find(b=>b.id===input.batchId);
  if (batch && recordedPayrollPayment(batch,occurredOn,reference,amountCents)) return {ok:true,alreadyRecorded:true};
  if (input.version!==cycle.version) throw new Error('Payroll changed. Refresh before recording this event.');
  const record={id:eventId,cycleId:id,revision:cycle.revision,reportHash:report.contentHash,eventType:kind,occurredOn,reference,amountCents,...(input.batchId?{batchId:required(input.batchId,'an employee batch')}:{}),recordedAt:new Date().toISOString(),recordedBy:actor};
  const writes=[change('PAYROLL_EVENT#'+id,record),change('PAYROLL_EVENT_REFERENCE',record)];
  if (kind==='SUBMISSION') {
    if (cycle.submittedOn) throw new Error('This report already has a recorded submission.');
    writes.push(change('PAYROLL_CYCLE',{...cycle,submittedOn:occurredOn,submissionReference:reference,submissionReportHash:report.contentHash},cycle));
  } else {
    assertPaymentReady(cycle,batches);
    if (!batch||amountCents>batch.totalCents-batchPaidCents(batch)) throw new Error('Choose an employee and an amount within their unpaid balance.');
    const payments=[...(batch.payments??[]),{id:eventId,amountCents,paidOn:occurredOn,reference,recordedAt:record.recordedAt,recordedBy:actor}];
    const paid=sum(payments.map(p=>p.amountCents))===batch.totalCents;
    const complete=paid&&batches.every(b=>b.id===batch.id||batchPaidCents(b)===b.totalCents);
    writes.push(change('BATCH',{...batch,payments,...(paid?{status:'PAID',actualPaidOn:payments.map(p=>p.paidOn).sort().at(-1),reference}:{})},batch));
    writes.push(change('PAYROLL_CYCLE',{...cycle,...(complete?{status:'PAID',paidOn:[occurredOn,...batches.flatMap(b=>(b.payments??[]).map(p=>p.paidOn))].sort().at(-1),paymentReference:'See employee payment evidence'}:{})},cycle));
  }
  await store.commit(writes,actor,delivery?[condition('PAYROLL_DELIVERY',delivery)]:[]);
  return {ok:true};
}
