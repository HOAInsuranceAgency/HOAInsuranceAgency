import type { PublicProposalQuote } from './frontBusinessDelivery';
import type { ProposalRecommendation } from './proposalPreparation';
import { clientChargeBreakdown, clientChargeTotals } from './clientCharges';
import { publicCoverageDetails } from './coverageDetails';
import { formatUsdCents } from './money';

type Alternative = { id: string; name: string; quoteIds: string[] };
const money = (value: number) => formatUsdCents(Math.round(value * 100));
const recorded = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** Preserve the quoted basis; missing amounts are never presented as zero. */
export function recommendationDeductibles(q: PublicProposalQuote): string[] {
  const d = publicCoverageDetails(q.coverageDetails), result: string[] = [];
  if (recorded(q.perOccurrenceDeductible)) result.push(`${money(q.perOccurrenceDeductible)} per occurrence`);
  if (recorded(q.perUnitDeductible)) result.push(`${money(q.perUnitDeductible)} per unit`);
  for (const [label, value] of [
    ['Wind / hail', d.terms.property?.windHail], ['Other property deductibles', d.terms.property?.otherDeductibles],
    ['Liability retention / deductible', d.terms.liability?.retention], ['D&O retention', d.terms.directors?.retention],
    ['Crime / fidelity deductible', d.terms.crime?.deductible],
  ]) if (value) result.push(`${label}: ${value}`);
  if (d.propertySchedule?.buildings.length) result.push('Building / blanket-specific terms: see the covered-building comparison.');
  return result.length ? result : ['Not recorded — confirm with the carrier.'];
}

function selected(r: ProposalRecommendation, alternatives: Alternative[], quotes: PublicProposalQuote[], optional: PublicProposalQuote[]) {
  const option = alternatives.find(a => a.id === r.optionId);
  if (!option || !option.quoteIds.length) throw new Error('Choose a recommended option with recorded quotes.');
  const base = option.quoteIds.map(id => quotes.find(q => q.id === id));
  const additions = r.optionalQuoteIds.map(id => optional.find(q => q.id === id));
  if ([...base, ...additions].some(q => !q)) throw new Error('Refresh the recommended quotes before reviewing.');
  if ([...base, ...additions].some(q => !recorded(q!.premium) || q!.premium <= 0)) throw new Error('Complete the selected quote premiums before drafting the recommendation.');
  return { option, base: base as PublicProposalQuote[], additions: additions as PublicProposalQuote[] };
}

/** Keep the CRM's reviewed text field portable across the editor, PDF and portal. */
export function programHighlights(value: string) {
  return value.split(/\r?\n/).map(row=>row.trim().replace(/^[-•] +/,'')).filter(Boolean);
}

function programDraft(quotes:PublicProposalQuote[]) {
  const entries:string[]=[];
  const add=(value:string)=>{
    const line=value.replace(/\s+/g,' ').trim();
    if([...entries,line].join('\n').length<=800)entries.push(line);
  };
  const property=quotes.find(q=>q.lines.some(l=>/property/i.test(l))) ?? quotes.find(q=>recorded(q.blanketLimit));
  if(property && recorded(property.blanketLimit))add('Property blanket limit of '+money(property.blanketLimit)+' with '+property.carrierName+'.');
  if(property){
    const values=recommendationDeductibles(property).filter(v=>!/^Not recorded|^Building \/|^Liability |^D&O |^Crime /i.test(v));
    if(values.length)add('Property deductible: '+values.join(' · '));
  }
  const gl=quotes.find(q=>q.lines.some(l=>/general liability|^c?gl$/i.test(l))&&recorded(q.glEachOccurrence));
  if(gl)add('General liability: '+money(gl.glEachOccurrence!)+' per occurrence'+(recorded(gl.glGeneralAggregate)?', '+money(gl.glGeneralAggregate)+' aggregate':'')+'.');
  const extra=quotes.filter(q=>q!==property&&q!==gl).flatMap(q=>q.lines);
  if(extra.length)add('Also included: '+[...new Set(extra)].join(', ')+'.');
  if(!entries.length)add('Coverage includes '+[...new Set(quotes.flatMap(q=>q.lines))].join(', ')+'.');
  const total='Total for the policy term: '+formatUsdCents(clientChargeTotals(quotes).clientTotalCents)+' including recorded fees.';
  while(entries.length && [...entries,total].join('\n').length>800)entries.pop();
  return [...entries,total].join('\n');
}

/** Deterministic wording from recorded facts; no claims of superior coverage or inferred savings. */
export function draftProposalRecommendation(r: ProposalRecommendation, alternatives: Alternative[], quotes: PublicProposalQuote[], optional: PublicProposalQuote[],singleProgram=false): string {
  const { base, additions } = selected(r, alternatives, quotes, optional), program = [...base, ...additions];
  if(singleProgram)return programDraft(program);
  const sentences = [
    `We recommend ${base.map(q => `${q.lines.join(' / ')} with ${q.carrierName}`).join('; ')}.`,
    `The quoted policy-term cost is ${formatUsdCents(clientChargeTotals(program).clientTotalCents)}, including recorded fees${additions.length ? ' and recommended additions' : ''}.`,
    ...base.map(q => `${q.carrierName}${base.length > 1 ? ` (${q.lines.join(' / ')})` : ''} — recorded deductible: ${recommendationDeductibles(q).join('; ')}`),
    ...base.filter(q => recorded(q.blanketLimit)).map(q => `${q.carrierName} lists a property blanket limit of ${money(q.blanketLimit!)}.`),
    ...(additions.length ? [`Recommended additions: ${additions.map(q => `${q.lines.join(' / ')} with ${q.carrierName}`).join('; ')}.`] : []),
  ];
  const ending = 'Review the quoted terms, exclusions and alternatives before confirming your choices.';
  let result = '';
  for (const sentence of sentences) {
    const normalized = sentence.replace(/\s+/g, ' ').trim();
    const clean = /[.!?]$/.test(normalized) ? normalized : `${normalized}.`;
    if (result.length + clean.length + ending.length + 2 <= 800) result += (result ? ' ' : '') + clean;
  }
  return `${result}${result ? ' ' : ''}${ending}`;
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>`${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  return JSON.stringify(value ?? null);
}

/** The review covers the actual text and current selected quote facts, excluding private source metadata. */
export function recommendationReviewInput(r: ProposalRecommendation, alternatives: Alternative[], quotes: PublicProposalQuote[], optional: PublicProposalQuote[],program?: import("./proposalProgram").ProgramSummary): string {
  const { option, base, additions } = selected(r, alternatives, quotes, optional);
  const facts = (q: PublicProposalQuote) => ({ id:q.id, carrier:q.carrierName, lines:q.lines, charges:clientChargeBreakdown(q),
    effective:q.effectiveDate, expiration:q.expirationDate, offer:q.offerExpiresAt??null,
    deductible:q.perOccurrenceDeductible??null, perUnit:q.perUnitDeductible??null, blanket:q.blanketLimit??null,
    glEach:q.glEachOccurrence??null, glAggregate:q.glGeneralAggregate??null,
    coverage:publicCoverageDetails(q.coverageDetails), conditions:q.clientConditions??null });
  return canonical({ ...(program?{program}:{}), version:1, optionId:option.id, optionName:option.name, rationale:r.rationale.trim(),
    base:base.map(facts).sort((a,b)=>a.id.localeCompare(b.id)), additions:additions.map(facts).sort((a,b)=>a.id.localeCompare(b.id)) });
}

export async function recommendationReviewKey(input: string): Promise<string> {
  const bytes = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(bytes), b=>b.toString(16).padStart(2,'0')).join('');
}

export async function assertRecommendationReviewed(r: ProposalRecommendation | undefined, alternatives: Alternative[], quotes: PublicProposalQuote[], optional: PublicProposalQuote[],program?: import("./proposalProgram").ProgramSummary) {
  if (!r) return;
  if (!r.reviewKey || r.reviewKey !== await recommendationReviewKey(recommendationReviewInput(r, alternatives, quotes, optional,program)))
    throw new Error('Review the recommendation wording against the current quotes and confirm it before generating or sharing the proposal.');
}

/** Internal draft and review evidence never appear in the client payload. */
export function clientRecommendation(r: ProposalRecommendation | undefined) {
  return r ? {optionId:r.optionId, optionalQuoteIds:[...r.optionalQuoteIds], rationale:r.rationale} : undefined;
}
