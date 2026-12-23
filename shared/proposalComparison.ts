import {quotePropertyScheduleFacts} from './quotePropertySchedule';
import type { ProposalAlternative } from './proposalClient';
import type { AcceptanceOption, ProposalDecision } from './proposalAcceptance';
import type { PublicProposalQuote } from './frontBusinessDelivery';
import { clientChargeTotals } from './clientCharges';
import { formatUsdCents, formatUsdDollars } from './money';
import { coverageGroups, publicCoverageDetails, COVERAGE_FIELDS } from './coverageDetails';
export type ComparableProposal = { alternatives?: ProposalAlternative[]; quotes: PublicProposalQuote[]; optionalQuotes: PublicProposalQuote[]; options?: AcceptanceOption[]; snapshot?: {options: AcceptanceOption[]} };
/** Older single-package snapshots remain readable. Multiple alternatives require an explicit choice. */
export function selectedProposalQuotes(p: ComparableProposal, decision?: ProposalDecision) {
  const ids = p.alternatives?.find(a => a.id === decision?.packageId)?.quoteIds;
  const base = p.alternatives?.length ? p.quotes.filter(q => ids?.includes(q.id)) : p.quotes;
  const extras = new Set(decision?.elections.filter(e => e.choice === 'SELECT').map(e => (p.options??p.snapshot?.options)?.find(o=>o.id===e.optionId)?.quoteId??e.optionId));
  return [...base, ...(p.optionalQuotes??[]).filter(q => extras.has(q.id))];
}
/** A property-only quote can carry old GL form defaults from the quote editor. */
export function hasLiabilityTerms(q: Pick<PublicProposalQuote, 'lines'>) {
  const groups = coverageGroups(q.lines);
  return groups.includes('liability') || q.lines.some(line => /^GL$/i.test(line.trim())) || !groups.length;
}

export function separatePropertyAndGL(quotes: PublicProposalQuote[]) {
  if (quotes.length !== 2 || quotes.some(q => q.lines.length !== 1)) return;
  const property = quotes.find(q => /^(?:(?:commercial|residential) )?property$/i.test(q.lines[0].trim()));
  const gl = quotes.find(q => /^(?:(?:commercial )?general liability|c?gl)$/i.test(q.lines[0].trim()));
  if (property && gl && property.id !== gl.id) return { property, gl };
}

export function proposalComparisonRows(quotes: PublicProposalQuote[]) {
  const pair = separatePropertyAndGL(quotes);
  const rows: Record<string,string> = {
    ...(pair ? {
      'Property carrier': pair.property.carrierName,
      'Property premium': formatUsdCents(clientChargeTotals([pair.property]).premiumCents),
      'Liability carrier': pair.gl.carrierName,
      'Liability premium': formatUsdCents(clientChargeTotals([pair.gl]).premiumCents),
    } : { 'Carrier': [...new Set(quotes.map(q=>q.carrierName))].join(' / ') }),
    'Coverage': [...new Set(quotes.flatMap(q=>q.lines))].join(', '),
    'Total quoted policy cost': formatUsdCents(clientChargeTotals(quotes).clientTotalCents),
    'Premium': formatUsdCents(clientChargeTotals(quotes).premiumCents),
    'Supplier fees and taxes': formatUsdCents(clientChargeTotals(quotes).passThroughCents),
    'HOA broker fees': formatUsdCents(clientChargeTotals(quotes).brokerFeeCents),
    'Policy term': [...new Set(quotes.map(q=>`${q.effectiveDate} to ${q.expirationDate}`))].join(' / '),
    'Offer valid through': quotes.map(q=>q.offerExpiresAt||'Not recorded').sort()[0] || 'Not recorded',
  };
  const add=(label:string,value:string)=>{rows[label]=rows[label]?`${rows[label]} / ${value}`:value;};
  for(const q of quotes) {
    const liability = hasLiabilityTerms(q);
    for(const [key,label] of [['blanketLimit','Property limit'],['perOccurrenceDeductible','Per-occurrence deductible'],['perUnitDeductible','Per-unit deductible'],['glEachOccurrence','Liability each occurrence'],['glGeneralAggregate','Liability aggregate'],['glProductsCompletedOps','Products / completed operations'],['glPersonalAdvInjury','Personal / advertising injury'],['glMedicalExpense','Medical expense'],['glDamageToRentedPremises','Damage to rented premises']] as const) {
      if((liability || !key.startsWith('gl')) && q[key]!=null)add(label,formatUsdDollars(q[key]!));
    }
    if(liability && q.glClaimsMade!=null)add('Liability form',q.glClaimsMade?'Claims made':'Occurrence');
    const details=publicCoverageDetails(q.coverageDetails);
    for(const group of coverageGroups(q.lines))for(const [key,label] of Object.entries(COVERAGE_FIELDS[group]??{})) {
      const value=details.terms[group]?.[key];if(value)add(label,value);
    }
    for(const [label,value] of quotePropertyScheduleFacts(details.propertySchedule))add(label,quotes.length>1?`${q.carrierName}: ${value}`:value);
    if(q.coinsurancePct!=null)add('Coinsurance',`${q.coinsurancePct}%`);
    if(q.replacementCostType)add('Valuation',q.replacementCostType);
    if(liability && q.glAggregateAppliesTo)add('Liability aggregate applies to',q.glAggregateAppliesTo);
    for(const e of details.endorsements)add(`Endorsement: ${e.title}`,`${e.status} ${e.form||''} ${e.edition||''}${e.explanation?' - '+e.explanation:''}`.trim());
    for(const r of details.requirements)add(`Requirement: ${r.description}`,`${r.status}${r.dueDate?' - due '+r.dueDate:''}${r.responsibleParty?' - '+r.responsibleParty:''}`);
    if(q.clientConditions)add('Carrier conditions',q.clientConditions);
  }
  return rows;
}

/** Hide redundant costs only when every alternative proves they are zero or identical. */
export function comparisonLabels(rows: Record<string,string>[]) {
  return [...new Set(rows.flatMap(r=>Object.keys(r)))].filter(label=>{
    if(['Supplier fees and taxes','HOA broker fees'].includes(label))return rows.some(r=>r[label]!=='$0.00');
    if(label==='Premium')return rows.some(r=>r.Premium!==r['Total quoted policy cost']);
    return true;
  });
}
