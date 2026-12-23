import {clientChargeBreakdown} from './clientCharges';
import {publicCoverageDetails} from './coverageDetails';
import type {PublicProposalQuote} from './frontBusinessDelivery';
import {formatUsdCents,formatUsdDollars} from './money';
import type {ProposalPreparation} from './proposalPreparation';
import type {PublishedProposal} from './proposalClient';
import type {ProposalDecision} from './proposalAcceptance';

export interface ProgramRules { removableQuoteIds: string[] }
export interface MarketingQuote {
  carrier: string;
  coverage: string;
  price: string;
  highlights: string;
}
export interface ProgramSummary extends ProgramRules { marketing: MarketingQuote[]; choiceMode?: 'BIND_OR_DECLINE' | 'POLICY_ELECTIONS' }
export interface ProgramDecline {
  signerId:string;
  quoteId:string;
  label:string;
  declinedAt:string;
  method:'EMAIL_CODE'|'PAPER_VERIFIED';
}
export const DECLINED_MESSAGE='This entire proposal was declined. Signing is closed for everyone and no binding request can proceed.';
export interface RemovalRequest { quoteIds: string[]; labels: string[]; signerId: string; requestedAt: string }

export function currentMarket(q:{offerExpiresAt?:string|null; expirationDate?:string|null; coverageReviewRequired?:boolean|null; premium?:number|null},day:string) {
  return !q.coverageReviewRequired && (!q.expirationDate || q.expirationDate>day) && (!q.offerExpiresAt || q.offerExpiresAt>=day) && (q.premium??0)>0;
}

// Keep competing quotes separate from the program, its price, expiration and authorization.
export function programSummary(p: ProposalPreparation, candidates: PublicProposalQuote[]): ProgramSummary | undefined {
  if(!p.program)return;
  const excluded=new Set([...p.optionalQuoteIds,...p.omittedQuoteIds??[]]);
  const marketing=candidates.filter(q=>!excluded.has(q.id)).sort((a,b)=>a.id.localeCompare(b.id)).map(q=>{
    const terms=publicCoverageDetails(q.coverageDetails).terms;
    const details=[
      q.perOccurrenceDeductible!=null && formatUsdDollars(q.perOccurrenceDeductible)+' deductible',
      q.perUnitDeductible!=null && formatUsdDollars(q.perUnitDeductible)+' per unit',
      q.blanketLimit!=null && formatUsdDollars(q.blanketLimit)+' blanket',
      /liability|^c?gl$/i.test(q.lines.join(' ')) && q.glEachOccurrence!=null && formatUsdDollars(q.glEachOccurrence)+' per occurrence',
      terms.directors?.limit && 'D&O limit '+terms.directors.limit, terms.crime?.coverages,
      terms.umbrella?.limit && 'Umbrella limit '+terms.umbrella.limit, terms.property?.windHail, terms.property?.cyber,
      q.offerExpiresAt && 'Valid through '+q.offerExpiresAt
    ].filter(Boolean);
    return {carrier:q.carrierName,coverage:q.lines.join(', '),
      price:q.premium>0?formatUsdCents(clientChargeBreakdown(q).clientTotalCents):'Price not recorded',
      highlights:details.slice(0,3).join(' / ')||'Terms not recorded'};
  });
  return {removableQuoteIds:[...p.program.removableQuoteIds].sort(),marketing,choiceMode:'POLICY_ELECTIONS'};
}

export function includedDecision(packageId:string,options:{id:string}[]):ProposalDecision {
  return {packageId,elections:options.map(o=>({optionId:o.id,choice:'SELECT' as const})).sort((a,b)=>a.optionId.localeCompare(b.optionId)),questions:''};
}

export const PAUSED_MESSAGE='A policy removal was requested. Signing is paused for everyone until your representative issues a revised proposal.';
function validateChange(p: PublishedProposal, signerId:string, value:unknown, now:string):RemovalRequest {
  if(p.snapshot.programDecline)throw new Error(DECLINED_MESSAGE);
  const program=p.information?.program;
  if(!p.snapshot.singleProgram || !program || !p.snapshot.signers.some(s=>s.id===signerId) || p.withdrawnSignerIds.includes(signerId))throw new Error('A verified signer and current program are required.');
  if(p.snapshot.removalRequest)throw new Error(PAUSED_MESSAGE);
  const authorized=(id:string)=>p.signatures.some(s=>s.signerId===id&&s.intent==='BINDING_AUTHORIZATION');
  if(authorized(signerId)||p.snapshot.signers.filter(s=>s.required).every(s=>authorized(s.id)))throw new Error('Contact your representative about changes after authorization.');
  if(!Array.isArray(value)||!value.length||value.length>12||new Set(value).size!==value.length)throw new Error('Choose each removable policy once.');
  const quotes=value.map(id=>{
    const q=[...p.quotes,...p.optionalQuotes].find(q=>q.id===id);
    if(!q||!program.removableQuoteIds.includes(q.id))throw new Error('Only policies marked removable by your representative can be requested for removal.');
    return q;
  });
  return {signerId, requestedAt:now, quoteIds:quotes.map(q=>q.id),labels:quotes.map(q=>q.lines.join(', ')+' with '+q.carrierName)};
}

// Preserve the original contract only for already issued removal-request versions.
export function requestPolicyRemoval(p:PublishedProposal,signerId:string,value:unknown,now:string) {
  if(p.information?.program?.choiceMode==='POLICY_ELECTIONS')throw new Error('Choose Decline on the individual policy before signing.');
  if(p.information?.program?.choiceMode)throw new Error('A decline closes the entire proposal. Review this version before continuing.');
  return validateChange(p,signerId,value,now);
}

export function declineProgram(p:PublishedProposal, signerId:string, quoteId:unknown, confirmed:unknown, declinedAt:string, method:ProgramDecline['method']):ProgramDecline {
  if(p.information?.program?.choiceMode==='POLICY_ELECTIONS')throw new Error('Decline individual policies when acknowledging this proposal.');
  if(p.information?.program?.choiceMode!=='BIND_OR_DECLINE'||confirmed!==true)
    throw new Error('Confirm that you are declining the entire proposal for everyone.');
  const request=validateChange(p,signerId,[quoteId],declinedAt);
  return {signerId,quoteId:request.quoteIds[0],label:request.labels[0],declinedAt,method};
}

export function requireBindRequests(p:PublishedProposal,ids:unknown) {
  const program=p.information?.program;
  if(program?.choiceMode!=='BIND_OR_DECLINE'||!program.removableQuoteIds.length)return;
  const allowed=program.removableQuoteIds;
  if(!Array.isArray(ids)||ids.length!==allowed.length||!allowed.every(id=>ids.includes(id)))
    throw new Error('Choose Request to bind for each marked line before signing. Decline closes the entire proposal.');
}

// The first signature records one explicit answer per marked quote. Unmarked
// policies stay included. The second signature must reuse the first decision.
export function policyDecision(p: PublishedProposal, requested: unknown, declined: unknown): ProposalDecision {
  const rules = p.information?.program;
  const marked = p.snapshot.declinableQuoteIds;
  if (!p.snapshot.singleProgram || rules?.choiceMode !== 'POLICY_ELECTIONS' || !marked ||
      marked.length !== rules.removableQuoteIds.length || new Set(marked).size !== marked.length ||
      marked.some(id => !rules.removableQuoteIds.includes(id) || !p.optionalQuotes.some(q => q.id === id) ||
        !p.snapshot.options.some(o => o.quoted && (o.quoteId ?? o.id) === id))) {
    throw new Error('Review the marked policies with your representative.');
  }
  const yes = requested ?? [], no = declined ?? [];
  const answers = Array.isArray(yes) && Array.isArray(no) ? [...yes, ...no] : [];
  if (!Array.isArray(yes) || !Array.isArray(no) || answers.length !== marked.length ||
      new Set(answers).size !== marked.length || !marked.every(id => answers.includes(id))) {
    throw new Error('Choose Request to bind or Decline once for each marked policy.');
  }
  const decision = includedDecision(p.optionId, p.snapshot.options);
  const excluded = new Set(p.snapshot.options.filter(o => no.includes(o.quoteId ?? o.id)).map(o => o.id));
  for (const election of decision.elections) {
    if (excluded.has(election.optionId)) election.choice = 'DECLINE';
  }
  return decision;
}

export function requirePolicyResponses(p: PublishedProposal, decision: ProposalDecision, requested: unknown, declined: unknown) {
  if (p.information?.program?.choiceMode !== 'POLICY_ELECTIONS') {
    requireBindRequests(p, requested);
    return;
  }
  const expected = policyDecision(p, requested, declined);
  if (expected.packageId !== decision.packageId || expected.elections.length !== decision.elections.length ||
      expected.elections.some((e, i) => decision.elections[i].optionId !== e.optionId || decision.elections[i].choice !== e.choice)) {
    throw new Error('The marked policies must match the signed decision.');
  }
}

export function decisionLines(p:PublishedProposal){
  const program=p.information?.program;
  if(!program?.choiceMode)return [];
  return p.optionalQuotes.filter(q=>program.removableQuoteIds.includes(q.id))
    .map(q=>({id:q.id,label:q.lines.join(', ')+' · '+q.carrierName}));
}

export function clientProgram(p:PublishedProposal){
  if(!p.information?.program)return {};
  return {program:{...p.information.program,contact:p.design.contact,
    ...(p.snapshot.programDecline?{declined:true}:{}),
    ...(p.snapshot.removalRequest?{requestedRemovals:p.snapshot.removalRequest.labels}:{})}};
}

/** Minimal status for the Quotes tab, without contact information or signatures. */
export function programStatus(p:PublishedProposal) {
  const {singleProgram,revokedAt,removalRequest,reference,createdAt}=p.snapshot;
  return singleProgram&&!revokedAt?[{optionId:p.optionId,reference,createdAt,removalRequest,programDecline:p.snapshot.programDecline}]:[];
}

export function checkReplacement(old:PublishedProposal|undefined,ids:string[]){
  if(old?.snapshot.removalRequest?.quoteIds.some(id=>ids.includes(id)))
    throw new Error('Remove the requested policies from the program before issuing a revised proposal.');
}

// A missing structured term must never be described as included, or priced as zero.
export function programCoverage(quotes:PublicProposalQuote[]){
  const subjects:[string,RegExp][]=[
    ['Ordinance & Law',/ordinance|law and ordinance/i],
    ['Directors & Officers',/d\s*&\s*o\b|directors/i],
    ['Crime / Fidelity',/crime|fidelity/i],
    ['Cyber',/cyber/i],
    ['Sewer or Drain',/sewer|drain|water back[ -]?up/i],
  ];
  return subjects.map(([label,pattern])=>{
    const matches=quotes.flatMap(q=>{
      const d=publicCoverageDetails(q.coverageDetails);
      const line=q.lines.some(l=>pattern.test(l));
      const endorsements=d.endorsements.filter(e=>pattern.test(e.title));
      // Carry only carrier-recorded details. Preserve explicit exclusions and
      // unconfirmed endorsements, and never infer pricing from a sublimit.
      const status={INCLUDED:'Included',OPTIONAL:'Optional endorsement, outside program',EXCLUDED:'Excluded',CONFIRM:'Confirm with representative'};
      const terms=endorsements.map(e=>[e.title,status[e.status],e.explanation].filter(Boolean).join(' - '));
      const prop=d.terms.property;
      const limit=label==='Directors & Officers'? d.terms.directors?.limit :
        label==='Crime / Fidelity'? d.terms.crime?.coverages :
        label==='Ordinance & Law'? prop?.ordinanceLaw :
        label==='Sewer or Drain'? prop?.sewerDrain :
        prop?.cyber || q.clientConditions?.split('\n').find(row=>/^Cyber liability limit \$[\d,.]+ included in the quoted total\.$/i.test(row.trim()));
      if(limit)terms.push(limit);
      if(!line&&!terms.length)return [];
      const cost=line&&q.lines.length===1?formatUsdCents(clientChargeBreakdown(q).clientTotalCents):'No separate price recorded';
      return [q.carrierName+' · '+cost+' · '+(terms.join(' / ')||'Terms not recorded')];
    });
    return [label,matches.join('\n')||'Not quoted in this program'] as const;
  });
}
