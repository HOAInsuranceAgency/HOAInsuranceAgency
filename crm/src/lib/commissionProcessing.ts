import {appendEntry,sum,type CommissionPolicy} from '../../../shared/commissions';
import {businessTypeConflict, exactPolicyMatches, isDatedSummaryReference, normalizePolicyNumber, ownerWrittenReason, rowExclusion, rowIssues, termBeforeAssignment,
  type IntakeRow, type IntakeSettlement, type StatementIntake} from '../../../shared/commissionIntake';
import {accountKey} from '../../../shared/commissionSource';

export function summaryReason(row:IntakeRow) {
  const label=row.summaryLabel || '';
  return rowExclusion(/year to date|ytd|balance/i.test(label)?'balance':
    /page |footer/i.test(label)?'layout':/information|non[ -]transaction/i.test(label)?'information':'total');
}

function canExclude(row:IntakeRow) {
  const label=row.summaryLabel?.trim();
  if(!label || !row.raw || row.policyId || row.effectiveDate ||
    row.transactionType!=='RECEIPT' || row.originalId || row.sourceDetails?.invoiceLine) return false;
  const insured=row.sourceDetails?.insured?.trim().replace(/\s+/g,' ') || '';
  const periodLabel=/^for month ending$/i.test(row.raw[3]?.trim() || '') && isDatedSummaryReference(label,insured);
  if(row.raw[3]?.trim() && !periodLabel) return false;
  // The import also copies a mapped invoice or transaction ID into source evidence.
  // Only the unchanged date on an agent/report total can serve both roles.
  const date=row.raw[1]?.trim() || '';
  const dated=isDatedSummaryReference(label,date) && row.lineRef.trim()===date;
  const invoiceTotal=/^total$/i.test(label) && row.sourceDetails?.invoice===label && row.lineRef===label &&
    date===label && !row.policyNumber && !row.raw[0] && !row.sourceDetails?.transactionId;
  if(!invoiceTotal && [row.sourceDetails?.transactionId,row.sourceDetails?.invoice].some(value=>value && (!dated || value.trim()!==date))) return false;
  if(label==='Gen. Liability totals') return /^gen\.? liability$/i.test(row.policyNumber) && /^totals$/i.test(insured) &&
    row.raw[0]===row.policyNumber && !row.lineRef && !date && !row.raw[4] && row.agencyCents!==undefined;
  if(/^TOTAL COMMISSION ACTIVITY DIRECT BILL YEAR TO DATE COMMISSION$/i.test(label))
    return insured===label && row.agencyCents===undefined && !row.policyNumber && !row.raw[0] &&
      !row.lineRef && !date && !row.raw[4] && !row.raw[3] &&
      /^\$?[\d,]+\.\d{2}\s+\$?[\d,]+\.\d{2}$/.test(row.raw[2]);
  const named=(s:string)=>!s.trim() || s.trim().replace(/\s+/g,' ')===label;
  const reference=(s:string)=>named(s) || (dated && s.trim()===date);
  return named(row.policyNumber) && reference(row.lineRef) && named(row.raw[0]||'') && reference(row.raw[1]||'') &&
    named(row.raw[4]||'') && (!row.raw[2]?.trim() || row.agencyCents!==undefined);
}

export type RoutineItem={row:IntakeRow; policy:CommissionPolicy; earnings:number};
export function planStatementReview(intake:StatementIntake, rows:IntakeRow[], policies:CommissionPolicy[], settlements:IntakeSettlement[]) {
  const receipts=settlements.filter(s=>s.status!=='VOID' && s.intakeId===intake.id);
  const locked=new Set(receipts.flatMap(s=>s.allocations.map(a=>a.rowId)));
  const versions:Record<string,number>={};
  const routine:RoutineItem[]=[], exclusions:IntakeRow[]=[], exceptions:IntakeRow[]=[];
  const counts=new Map<string,number>();
  for(const r of rows) if(!r.deleted && r.policyId) counts.set(r.policyId,(counts.get(r.policyId)??0)+1);
  function propose(row:IntakeRow):IntakeRow {
    if(row.deleted || row.postedCents || locked.has(row.id)) return row;
    if(row.reviewStatus!=='PENDING') {
      if(rowIssues(row,intake.carrierId,policies,rows).length) exceptions.push(row);
      return row;
    }
    const exception=()=>{exceptions.push(row);return row;};
    if(row.note?.trim() || row.reviewedAt || row.reviewedPolicyFact) return exception();
    if(row.summaryLabel) {
      if(!canExclude(row)) return exception();
      const excluded={...row,deleted:true,exclusion:summaryReason(row),note:row.summaryLabel};
      exclusions.push(excluded);
      return excluded;
    }
    if(!row.policyId || !row.effectiveDate || row.importIssue || !row.agencyCents || row.agencyCents<0 ||
      row.transactionType!=='RECEIPT' || row.originalId || counts.get(row.policyId)!==1) return exception();
    const matches=exactPolicyMatches(row,intake.carrierId,policies);
    const p=matches[0];
    if(matches.length!==1 || p.id!==row.policyId || businessTypeConflict(row,p) || p.allocations?.length || p.reviewHolds?.some(h=>h.status==='OPEN') ||
      normalizePolicyNumber(row.policyNumber)!==normalizePolicyNumber(p.policyNumber) ||
      (row.sourceDetails?.insured && accountKey(row.sourceDetails.insured)!==accountKey(p.accountName)) ||
      (row.raw && (row.raw[0]?.trim()!==row.policyNumber.trim() || row.raw[1]?.trim()!==row.lineRef.trim())) ||
      (!p.ownerWritten && (termBeforeAssignment(p) || p.eligibility?.eligible===false || !(p.producerBps>0) ||
        (p.receiptsFrom && (!receipts.length || receipts.some(s=>s.receivedOn<p.receiptsFrom!)))))) return exception();
    const next:IntakeRow={...row,reviewStatus:p.ownerWritten?'INELIGIBLE':'ELIGIBLE',note:p.ownerWritten?ownerWrittenReason:''};
    if(rowIssues(next,intake.carrierId,policies,rows).length) return exception();
    try {
      // In-memory estimate only. No payment date or earning is persisted here.
      const estimate=appendEntry(p,{policyId:p.id,lineRef:row.lineRef,kind:'RECEIPT',agencyCents:row.agencyCents,
        eligible:!p.ownerWritten,reviewStatus:next.reviewStatus,eligibilityNote:next.note||'Estimate'},
        {id:intake.id,receivedOn:receipts[0]?.receivedOn??p.effectiveDate},row.id);
      const earnings=estimate.entries.at(-1)!.producerCents;
      if(earnings<0) return exception();
      routine.push({row:next,policy:p,earnings});
      versions[p.id]=p.version;
      return next;
    } catch {return exception();}
  }
  const proposed=rows.map(propose);
  const active=proposed.filter(r=>!r.deleted);
  const total=sum(active.map(r=>r.agencyCents??0));
  const reconciled=active.length>0 && active.every(r=>r.agencyCents!==undefined) && total===intake.totalCents;
  const changed=proposed.filter((r,index)=>r!==rows[index]);
  // A suggested policy link is separate from eligibility for bulk confirmation.
  const matched=active.filter(row=>{
    if(!row.policyId) return false;
    const matches=exactPolicyMatches(row,intake.carrierId,policies);
    return matches.length===1 && matches[0].id===row.policyId;
  }).length;
  return {matched,routine,exclusions,exceptions,changed,proposed,versions,total,reconciled,
    earnings:sum(routine.map(i=>i.earnings)), agency:sum(routine.map(i=>i.row.agencyCents!))};
}
export type StatementReview=ReturnType<typeof planStatementReview>;

export type Portion={id:string; cents:number};
// Track ambiguity as well as reachability. Never take the first matching
// combination, or suggest a shortened search when a workspace is large.
export function suggestPortions(items:Portion[], payment:number, limit=8):Portion[] {
  if(payment<=0 || !Number.isSafeInteger(payment) || items.length>100 ||
    new Set(items.map(i=>i.id)).size!==items.length || items.some(i=>i.cents<=0 || !Number.isSafeInteger(i.cents))) return [];
  if(items.length===1 && items[0].cents>payment) return [{...items[0],cents:payment}];
  const ways=new Map<number,Portion[]|null>([[0,[]]]);
  for(const item of items) {
    for(const [prior,parts] of [...ways]) {
      const amount=prior+item.cents;
      if(amount>payment) continue;
      ways.set(amount,ways.has(amount)||!parts||parts.length>=limit?null:[...parts,item]);
      if(ways.size>12000 || ways.get(payment)===null) return [];
    }
  }
  return ways.get(payment)??[];
}
