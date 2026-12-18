import type { IntakeRow } from './commissionIntake';
import type { CommissionPolicy } from './commissions';
import { accountKey, travelersEvidence } from './commissionSource';

type Source = Pick<IntakeRow,'policyNumber'|'effectiveDate'|'sourceDetails'>;
const pending = (n:string,id?:string)=>!n.trim() || /^bound-|^policy number pending$/i.test(n.trim()) || n===id;
const compact = (n:string) => n.trim().toUpperCase().replace(/[\s.-]+/g,'');
function insuredTerms(row:Source,carrierId:string,policies:CommissionPolicy[]) {
  const insured=accountKey(row.sourceDetails?.insured??'');
  if(!insured || !row.effectiveDate) return [];
  const account=policies.filter(p=>p.carrierId===carrierId && accountKey(p.accountName)===insured);
  if(new Set(account.map(p=>p.accountId)).size!==1) return [];
  return account.filter(p=>p.effectiveDate===row.effectiveDate);
}

// Preserve every letter and digit, including leading zeros and term suffixes.
// Insured and term are required when the number does not literally agree.
export function formattedPolicy(row:Source,carrierId:string,policies:CommissionPolicy[]) {
  const number=compact(row.policyNumber);
  if(!row.effectiveDate || !row.sourceDetails?.insured || pending(row.policyNumber) || !/^[A-Z0-9]{4,}$/.test(number)) return;
  const matches=policies.filter(p=>p.carrierId===carrierId && p.effectiveDate===row.effectiveDate &&
    !pending(p.policyNumber,p.id) && compact(p.policyNumber)===number);
  if(matches.length!==1 || matches[0].policyNumber.trim().toUpperCase()===row.policyNumber.trim().toUpperCase()) return;
  if(insuredTerms(row,carrierId,policies).includes(matches[0])) return matches[0];
}

/** Weaker evidence can only propose a term for a human to check. */
export function suggestedTerm(row:Source,carrierId:string,policies:CommissionPolicy[]) {
  const travelers=travelersEvidence(row,carrierId,policies);
  if(travelers?.comparison) {
    const policy=travelers.comparison;
    return {policy,reason:'Travelers lists '+row.policyNumber+' for '+row.sourceDetails?.insured+
      '. The BIP identifier and start date agree. Verify the shortened insured name and explain the number difference.'};
  }
  if(travelers && !travelers.match) return;
  const terms=insuredTerms(row,carrierId,policies);
  if(terms.length!==1) return;
  const policy=terms[0], key=compact(row.policyNumber);
  const numberMatches=key?policies.filter(p=>p.carrierId===carrierId && !pending(p.policyNumber,p.id) && compact(p.policyNumber)===key):[];
  if(numberMatches.some(p=>p.accountId!==policy.accountId || (p.effectiveDate===row.effectiveDate && p.id!==policy.id))) return;
  const prior=numberMatches.filter(p=>p.expirationDate===policy.effectiveDate && p.id!==policy.id);
  if(prior.length===1 && policy.transaction==='RENEWAL')
    return {policy,reason:'The source number matches the preceding term ending '+policy.effectiveDate+'. Verify the renewal number.'};
  if(numberMatches.length && !numberMatches.includes(policy)) return;
  return {policy,reason:'Carrier, insured and start date match. '+(pending(policy.policyNumber,policy.id)
    ?'CRM needs the issued policy number.':'Verify the policy number against the statement.')};
}

export type NumberTarget=Pick<CommissionPolicy,'id'|'accountId'|'accountName'|'carrierId'|'version'|'policyNumber'|'effectiveDate'>;
export function canProposeNumber(row:IntakeRow,policy:NumberTarget,carrierId:string,policies:CommissionPolicy[]) {
  const value=row.policyNumber.trim();
  return pending(policy.policyNumber,policy.id) && policy.carrierId===carrierId && row.effectiveDate===policy.effectiveDate &&
    !row.deleted && !row.importIssue && !row.summaryLabel && !pending(value,policy.id) &&
    /\d/.test(value) && value.length<=128 && !/^(?:N\/A|NONE|UNKNOWN|PENDING|TBD|0+)$/i.test(value) &&
    !/[-_/]20\d{4}[-_/]/.test(value) && compact(row.lineRef)!==compact(value) &&
    (!row.sourceDetails?.insured || accountKey(row.sourceDetails.insured)===accountKey(policy.accountName)) &&
    !policies.some(p=>p.id!==policy.id && p.carrierId===carrierId && compact(p.policyNumber)===compact(value) &&
        (p.accountId!==policy.accountId || p.effectiveDate===policy.effectiveDate));
}

export function originalOptions(row:IntakeRow,policy:CommissionPolicy,amount?:number,receivedOn?:string) {
  const reverse=row.transactionType==='REVERSAL';
  if(row.transactionType==='RECEIPT') return {options:[],suggestion:undefined};
  const amounts=new Map<string,number>();
  for(const child of policy.entries) if(child.originalId)
    amounts.set(child.originalId,(amounts.get(child.originalId)??0)+Math.abs(child.agencyCents));
  const references=[row.lineRef,row.sourceDetails?.transactionId,row.sourceDetails?.invoice]
    .map(s=>s?.trim().toUpperCase()).filter(Boolean);
  const options=policy.entries.flatMap(entry=>{
    if(entry.supersededBy || entry.excludedByCase || (entry.revenueKind??'CARRIER_COMMISSION')!=='CARRIER_COMMISSION' ||
      (reverse?entry.kind!=='RECEIPT' && entry.kind!=='RESTORATION':entry.kind!=='REVERSAL') ||
      (receivedOn && entry.receivedOn>receivedOn)) return [];
    const remaining=Math.abs(entry.agencyCents)-(amounts.get(entry.id)??0);
    if(remaining<=0) return [];
    const suffix=' / '+entry.statementId.slice(0,12);
    const reference=entry.lineRef.endsWith(suffix)?entry.lineRef.slice(0,-suffix.length):entry.lineRef;
    const sameRef=references.includes(reference.trim().toUpperCase());
    const exact=remaining===Math.abs(amount??0);
    return [{entry,remaining,reference,rank:(sameRef?2:0)+(exact?1:0),
      reason:sameRef?exact?'Reference and remaining amount match':'Reference matches':'Remaining amount matches'}];
  }).sort((a,b)=>b.rank-a.rank || b.entry.receivedOn.localeCompare(a.entry.receivedOn));
  const first=options[0];
  // A conflicting reference or tied amount must never select a different original.
  const suggestion=first && first.rank && first.rank!==options[1]?.rank && amount &&
    (reverse?amount<0:amount>0) && first.remaining>=Math.abs(amount) ? first : undefined;
  return {options,suggestion};
}
