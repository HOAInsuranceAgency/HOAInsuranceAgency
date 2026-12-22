import {programSummary} from './proposalProgram';
import {applicationLayout} from './carrierApplication';
import { selectProposalBuildings, type ProposalBuilding } from "./proposalBuildings";

/** Reviewed, versioned proposal inputs. No client election is implied by these staff choices. */
export const COVERAGE_REVIEW_ITEMS = [
  ['terrorism', 'Terrorism', 'Review the quoted terrorism terms or request an opt-out quote.'],
  ['ordinance-law', 'Ordinance / Law', 'Review the quoted limits or request increased limits.'],
  ['flood', 'Flood', 'Request a separate flood quote.'],
  ['sewer-drain', 'Sewer or Drain', 'Review the quoted limit or request a higher limit.'],
  ['property-deductible', 'Property Deductible', 'Request an alternative deductible or per-unit structure.'],
  ['crime-fidelity', 'Crime / Fidelity', 'Request coverage or increased limits.'],
  ['general-liability', 'General Liability', 'Review the quoted liability limits or request increased limits.'],
  ['umbrella', 'Umbrella / Excess', 'Request coverage or increased limits.'],
  ['cyber', 'Cyber', 'Request a cyber coverage quote.'],
] as const;
export type CoverageReviewId = typeof COVERAGE_REVIEW_ITEMS[number][0];
export interface ProposalAddress { address: string; city: string; state: string; zip: string }
/** Staff advice only. Never a client election or binding authorization. */
export interface ProposalRecommendation { optionId: string; optionalQuoteIds: string[]; rationale: string; draftText?: string; reviewKey?: string }
export interface ProposalPreparation {
  program?: import('./proposalProgram').ProgramRules;
  /** Staff choices only. An omitted quote is never a client declination. */
  omittedQuoteIds?: string[];
  comparisonOnly?: boolean;
  recommendation?: ProposalRecommendation;
  buildingSchedule?: {id: string; updatedAt: string}[];
  declines?: {documentId:string;updatedAt:string;carrier:string;reason:string}[];
  applications?: {documentId:string;updatedAt:string;quoteId:string;layout?:import('./carrierApplication').ApplicationLayout}[];
  mailing: { mode: 'UNCONFIRMED' | 'PROPERTY' | 'OTHER' | 'MANAGER'; partyId?:string;relationshipId?:string; address?: ProposalAddress };
  expiring: { source: 'PRIOR_CARRIER' | 'POLICY'; id: string; updatedAt: string; annualPremium: number; optionIds: string[]; scope: string }[];
  optionalQuoteIds: string[];
  coverageRequests: { id: CoverageReviewId; details: string }[];
}
export interface ExpiringCandidate {
  source: 'PRIOR_CARRIER' | 'POLICY'; id: string; updatedAt: string;
  carrierName: string | null; lineOfBusiness: string | null; premium: number | null;
  effectiveDate: string | null; expirationDate: string | null;
}
export interface ProposalInformationSnapshot {
  program?: import('./proposalProgram').ProgramSummary;
  declines?: {carrier:string;reason:string}[];
  applicationQuoteIds?: string[];
  electronicApplicationIds?:string[];
  recommendation?: ProposalRecommendation;
  buildings?: ProposalBuilding[];
  firstNamedInsured: string; propertyAddress: ProposalAddress; mailingAddress: ProposalAddress | null;
  effectiveDate: string; expirationDate: string;
  expiring: (ExpiringCandidate & { annualPremium: number; optionIds: string[]; scope: string })[];
  coverageRequests: { id: string; label: string; details: string }[];
}
export function defaultProposalPreparation(): ProposalPreparation {
  return { mailing: { mode: 'UNCONFIRMED' }, expiring: [], optionalQuoteIds: [], coverageRequests: COVERAGE_REVIEW_ITEMS.map(([id,,details]) => ({ id, details })) };
}
const identifier = (v: unknown): string => {
  if (typeof v !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(v)) throw new Error('Review the proposal record identifier.');
  return v;
};
function prose(v: unknown, max: number, label: string, multiline = false): string {
  if (typeof v !== 'string' || v.length > max || (multiline ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/ : /[\u0000-\u001f\u007f]/).test(v)) throw new Error(`Review ${label}.`);
  return v.trim();
}
function ids(v: unknown, max: number): string[] {
  if (!Array.isArray(v) || v.length > max) throw new Error('Review the selected proposal records.');
  const result = v.map(identifier);
  if (new Set(result).size !== result.length) throw new Error('Select each proposal record only once.');
  return result;
}
export function parseProposalPreparation(value: unknown): ProposalPreparation {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Review the proposal information.');
  const v = value as ProposalPreparation;
  if (!v.mailing || !['UNCONFIRMED', 'PROPERTY', 'OTHER', 'MANAGER'].includes(v.mailing.mode)) throw new Error('Choose how to confirm the mailing address.');
  const mailing: ProposalPreparation['mailing'] = { mode: v.mailing.mode };
  if (mailing.mode==='MANAGER') {
    mailing.partyId=identifier(v.mailing.partyId);
    mailing.relationshipId=identifier(v.mailing.relationshipId);
  }
  if (mailing.mode === 'OTHER'||mailing.mode==='MANAGER') {
    const a = v.mailing.address;
    if (!a) throw new Error('Enter the mailing address.');
    mailing.address = { address: prose(a.address, 300, 'mailing street'), city: prose(a.city, 100, 'mailing city'), state: prose(a.state, 80, 'mailing state'), zip: prose(a.zip, 20, 'mailing postal code') };
    if (Object.values(mailing.address).some(s => !s)) throw new Error('Complete every mailing address field.');
  }
  if (!Array.isArray(v.expiring) || v.expiring.length > 12) throw new Error('Select up to 12 comparable expiring policies.');
  const expiring = v.expiring.map(e => {
    if (!e || !['PRIOR_CARRIER', 'POLICY'].includes(e.source)) throw new Error('Choose a recorded expiring policy.');
    const id = identifier(e.id), updatedAt = prose(e.updatedAt, 80, 'expiring policy version'), scope = prose(e.scope, 400, 'comparison scope');
    const optionIds = ids(e.optionIds, 6);
    if (!updatedAt || !scope || !optionIds.length || typeof e.annualPremium !== 'number' || !Number.isFinite(e.annualPremium) || e.annualPremium < 0 || !Number.isSafeInteger(Math.round(e.annualPremium * 100))) throw new Error('Confirm the annual premium, comparable coverage and proposal options for each expiring policy.');
    return { source: e.source, id, updatedAt, annualPremium: Math.round(e.annualPremium * 100) / 100, optionIds, scope };
  });
  if (new Set(expiring.map(e => `${e.source}:${e.id}`)).size !== expiring.length) throw new Error('Select each expiring policy only once.');
  if (!Array.isArray(v.coverageRequests) || v.coverageRequests.length > 9) throw new Error('Choose up to nine coverage review items.');
  const coverageRequests = v.coverageRequests.map(r => {
    if (!r || !COVERAGE_REVIEW_ITEMS.some(([id]) => id === r.id)) throw new Error('Choose an approved coverage review item.');
    return { id: r.id, details: prose(r.details, 400, 'coverage review details') };
  });
  if (new Set(coverageRequests.map(r => r.id)).size !== coverageRequests.length) throw new Error('Choose each coverage review item once.');
  const refs = v.buildingSchedule ?? [];
  if (!Array.isArray(refs) || refs.length > 20) throw new Error('Select up to 20 buildings for this proposal.');
  const buildingSchedule = refs.map(b => {
    if (!b || typeof b !== 'object') throw new Error('Review the selected building.');
    const id = identifier(b.id), updatedAt = prose(b.updatedAt,80,'building version');
    if (!updatedAt) throw new Error('Refresh the building schedule before selecting buildings.');
    return {id,updatedAt};
  });
  if (new Set(buildingSchedule.map(b=>b.id)).size !== buildingSchedule.length) throw new Error('Select each building only once.');
  const optionalQuoteIds = ids(v.optionalQuoteIds, 12);
  const program=v.program===undefined?undefined:{removableQuoteIds:ids(v.program?.removableQuoteIds,12)};
  if(program && (v.comparisonOnly || coverageRequests.length || program.removableQuoteIds.some(id=>!optionalQuoteIds.includes(id)))) throw new Error('Mark only included additional policies as removable. Remove legacy coverage questions.');
  const omittedQuoteIds = v.omittedQuoteIds === undefined ? undefined : ids(v.omittedQuoteIds, 500);
  if(omittedQuoteIds?.some(id=>optionalQuoteIds.includes(id))) throw new Error('Choose one proposal use per additional quote.');
  if(v.comparisonOnly!==undefined && typeof v.comparisonOnly!=='boolean' || v.comparisonOnly && v.recommendation) throw new Error('Review the recommendation choice.');
  let recommendation: ProposalRecommendation | undefined;
  if (v.recommendation !== undefined) {
    const r = v.recommendation;
    if (!r || typeof r !== 'object') throw new Error('Review the proposal recommendation.');
    recommendation = { optionId: identifier(r.optionId), optionalQuoteIds: ids(r.optionalQuoteIds, 12), rationale: prose(r.rationale, 800, 'recommendation rationale', true) };
    if (r.draftText !== undefined) recommendation.draftText = prose(r.draftText, 800, 'recommendation draft', true);
    if (r.reviewKey !== undefined) { if (typeof r.reviewKey !== 'string' || !/^[a-f0-9]{64}$/.test(r.reviewKey)) throw new Error('Review the recommendation confirmation.'); recommendation.reviewKey = r.reviewKey; }
    if (!recommendation.rationale) throw new Error('Explain the recommendation for the client.');
    if (recommendation.optionalQuoteIds.some(id => !optionalQuoteIds.includes(id))) throw new Error('Recommended additions must be included in the proposal.');
  }
  if(program && recommendation && (recommendation.optionalQuoteIds.length!==optionalQuoteIds.length))
    throw new Error('Include every proposed policy in the recommendation and total.');
  if((v.declines!==undefined&&!Array.isArray(v.declines))||(v.applications!==undefined&&!Array.isArray(v.applications)))throw new Error('Review the proposal documents.');
  const documentVersion=(d:{documentId:string;updatedAt:string})=>{
    if(!d||typeof d.updatedAt!=='string'||!Number.isFinite(Date.parse(d.updatedAt)))throw new Error('Choose a current carrier document.');
    return {documentId:identifier(d.documentId),updatedAt:d.updatedAt};
  };
  const declines=(v.declines??[]).map(d=>{
    const source=documentVersion(d),carrier=prose(d.carrier,140,'carrier name'),reason=prose(d.reason,320,'reason for declining');
    if(!carrier||!reason)throw new Error('Complete the carrier name and reason or remove the decline.');
    return {...source,carrier,reason};
  });
  const applications=(v.applications??[]).map(d=>({...documentVersion(d),quoteId:identifier(d.quoteId),...(d.layout!==undefined?{layout:applicationLayout(d.layout)}:{})}));
  ids([...declines,...applications].map(d=>d.documentId),16);
  ids(applications.map(d=>d.quoteId),12);
  return { ...(program?{program}:{}), ...(declines.length?{declines}:{}),...(applications.length?{applications}:{}),...(omittedQuoteIds ? {omittedQuoteIds} : {}), ...(v.comparisonOnly?{comparisonOnly:true}:{}), ...(recommendation ? {recommendation} : {}), ...(v.buildingSchedule !== undefined ? {buildingSchedule} : {}), mailing, expiring, coverageRequests, optionalQuoteIds };

}
export function preparationRequests(preparation?: ProposalPreparation) {
  return (preparation?.coverageRequests ?? []).map(r => ({ id: `review-${r.id}`, label: COVERAGE_REVIEW_ITEMS.find(([id]) => id === r.id)![1], details: r.details }));
}
export function proposalRequestOptions(preparation?: ProposalPreparation) {
  return preparationRequests(preparation).map(r => ({ id: r.id, label:r.label, details:r.details, quoted: false }));
}
export function assembleProposalInformation(account: { name: string; legalName?: string | null; address?: string | null; city?: string | null; state?: string | null; zip?: string | null }, term: { effectiveDate: string; expirationDate: string }, preparation: ProposalPreparation, candidates: ExpiringCandidate[], optionIds: string[], buildings: ProposalBuilding[] = [], markets: import('./frontBusinessDelivery').PublicProposalQuote[] = []): ProposalInformationSnapshot {
  const p = parseProposalPreparation(preparation);
  if (p.recommendation && !optionIds.includes(p.recommendation.optionId)) throw new Error('The recommended option is outside this proposal. Review the recommendation.');
  if(p.program && (optionIds.length!==1||!p.recommendation))throw new Error('Choose one program and review the recommendation.');
  const propertyAddress = { address: account.address ?? '', city: account.city ?? '', state: account.state ?? '', zip: account.zip ?? '' };
  const expiring = p.expiring.map(e => {
    const source = candidates.find(c => c.id === e.id && c.source === e.source);
    if (!source || source.updatedAt !== e.updatedAt) throw new Error('An expiring policy changed or is unavailable. Re-select it and review its annual premium.');
    if (e.optionIds.some(id => !optionIds.includes(id))) throw new Error('An expiring-policy comparison refers to an option outside this proposal.');
    return { ...source, annualPremium: e.annualPremium, optionIds: [...e.optionIds], scope: e.scope };
  });
  return { ...(p.program?{program:programSummary(p,markets)}:{}), ...(p.declines?.length?{declines:p.declines.map(({carrier,reason})=>({carrier,reason}))}:{}),...(p.applications?.length?{applicationQuoteIds:p.applications.map(d=>d.quoteId),electronicApplicationIds:p.applications.filter(d=>d.layout).map(d=>d.quoteId)}:{}),...(p.recommendation ? {recommendation:p.recommendation} : {}), ...(p.buildingSchedule?.length ? {buildings:selectProposalBuildings(p.buildingSchedule,buildings)} : {}), firstNamedInsured: account.legalName?.trim() || account.name, propertyAddress, mailingAddress: p.mailing.mode === 'OTHER'||p.mailing.mode==='MANAGER' ? p.mailing.address! : p.mailing.mode === 'PROPERTY' ? { ...propertyAddress } : null, effectiveDate:term.effectiveDate, expirationDate:term.expirationDate, expiring, coverageRequests: preparationRequests(p) };
}
/** Only explicitly matched policies participate. Missing comparison data is never zero. */
export function expiringPremiumCents(information: ProposalInformationSnapshot, optionId: string): number | null {
  const selected = information.expiring.filter(e => e.optionIds.includes(optionId));
  if(!selected.length)return null;
  const total=selected.reduce((sum,e)=>sum+Math.round(e.annualPremium*100),0);
  if(!Number.isSafeInteger(total))throw new Error('The expiring premium total exceeds the supported amount.');
  return total;
}

/** Drafts may be incomplete. Recheck current quotes at preview and before issuing new links. */
export function proposalDecisionGaps(p:ProposalPreparation, candidates:readonly {id:string}[], optionIds:readonly string[]) {
  const gaps:{section:string;message:string}[]=[];
  if(p.program && (optionIds.length!==1||!p.recommendation||p.recommendation.optionId!==optionIds[0]))
    gaps.push({section:'proposal-recommendation',message:'Choose one program and confirm the recommendation.'});
  if(!p.program && optionIds.length && !p.comparisonOnly && !optionIds.includes(p.recommendation?.optionId??''))
    gaps.push({section:'proposal-recommendation',message:'Choose a recommended option or select comparison only.'});
  const reviewed = new Set([...p.optionalQuoteIds,...(p.omittedQuoteIds??[])]);
  const count=candidates.filter(q=>!reviewed.has(q.id)).length;
  if(p.program && p.optionalQuoteIds.some(id=>!candidates.some(q=>q.id===id)))gaps.push({section:'proposal-additions',message:'An included policy is no longer available. Review the program.'});
  if(!p.program&&count)gaps.push({section:'proposal-additions', message:`Choose a proposal use for ${count} remaining ${count===1?'addition':'additions'}, including any you want to leave out.`});
  if(p.mailing.mode==='UNCONFIRMED')
    gaps.push({section:'proposal-mailing',message:'Confirm the mailing address or enter a different one.'});
  return gaps;
}
export function requireProposalDecisions(p:ProposalPreparation, candidates:readonly {id:string}[], optionIds:readonly string[]) {
  const gaps=proposalDecisionGaps(p,candidates,optionIds);
  if(gaps.length) throw new Error(gaps.map(g=>g.message).join(' '));
}
