import { normalizeCoverageDetails, type CoverageGroup } from './coverageDetails';

/** Only reviewed, allowlisted values can become quote terms. Agency financial setup stays manual. */
export const EXTRACTION_FIELDS = {
  premium: ['Premium', 'money', 'common'],
  effectiveDate: ['Effective date', 'date', 'common'],
  expirationDate: ['Expiration date', 'date', 'common'],
  offerExpiresAt: ['Offer valid through', 'date', 'common'],
  blanketLimit: ['Property blanket limit', 'money', 'property'],
  perOccurrenceDeductible: ['Per-occurrence deductible', 'money', 'property'],
  perUnitDeductible: ['Per-unit deductible', 'money', 'property'],
  coinsurancePct: ['Coinsurance percentage', 'percent', 'property'],
  glEachOccurrence: ['GL each occurrence', 'money', 'liability'],
  glGeneralAggregate: ['GL aggregate', 'money', 'liability'],
  glDamageToRentedPremises: ['GL damage to rented premises', 'money', 'liability'],
  glMedicalExpense: ['GL medical expense', 'money', 'liability'],
  glPersonalAdvInjury: ['GL personal and advertising injury', 'money', 'liability'],
  glProductsCompletedOps: ['GL products/completed operations', 'money', 'liability'],
  quoteReference: ['Quote reference', 'text', 'common'],
  program: ['Carrier program', 'text', 'common'],
  revisionDate: ['Quote revision date', 'date', 'common'],
  minimumEarnedPremiumPct: ['Minimum earned premium percentage', 'percent', 'common'],
  clientConditions: ['Carrier conditions for the client', 'multiline', 'common'],
  replacementCostType: ['Property valuation', 'choice', 'property'],
  glClaimsMade: ['GL coverage form', 'choice', 'liability'],
  glAggregateAppliesTo: ['GL aggregate applies to', 'choice', 'liability'],
  propertyCausesOfLoss: ['Property causes of loss', 'text', 'property'],
  propertySchedule: ['Property schedule and limits', 'text', 'property'],
  windHail: ['Wind/hail deductible and basis', 'text', 'property'],
  otherDeductibles: ['Other deductibles and basis', 'text', 'property'],
  ordinanceLaw: ['Ordinance & law terms', 'text', 'property'],
  sewerDrain: ['Sewer or drain backup terms', 'text', 'property'],
  cyber: ['Cyber coverage terms', 'text', 'property'],
  inflationGuard: ["Inflation guard / extended replacement cost", 'text', 'property'],
  equipmentBreakdown: ["Equipment breakdown", 'text', 'property'],
  businessIncome: ["Business income / extra expense", 'text', 'property'],
  ordinanceA: ["Ordinance or law A · undamaged portion", 'text', 'property'],
  ordinanceBC: ["Ordinance or law B and C", 'text', 'property'],
  earthquake: ["Earthquake · limit and deductible", 'text', 'property'],
  flood: ["Flood · limit and deductible", 'text', 'property'],
  cyberExtortion: ["Cyber extortion / misdirected payment / fraud", 'text', 'property'],
  hiredAuto: ["Hired and non-owned auto liability", 'text', 'liability'],
  productsBasis: ["Products / completed operations basis", 'text', 'liability'],
  workersBenefits: ["Workers’ compensation benefits", 'text', 'workers'],
  employerAccident: ["Employers’ liability · each accident", 'text', 'workers'],
  diseasePolicy: ["Disease · policy limit", 'text', 'workers'],
  diseaseEmployee: ["Disease · each employee", 'text', 'workers'],
  volunteerBoard: ["Volunteer and board member coverage", 'text', 'workers'],
  liabilityRetention: ['Liability retention/deductible', 'text', 'liability'],
  liabilityBasis: ['Liability coverage basis', 'text', 'liability'],
  directorsLimit: ['D&O limit', 'text', 'directors'],
  directorsRetention: ['D&O retention', 'text', 'directors'],
  directorsBasis: ['D&O coverage basis', 'text', 'directors'],
  directorsRetroactiveDate: ['D&O retroactive date/prior acts', 'text', 'directors'],
  directorsDefenseCosts: ['D&O defense costs', 'text', 'directors'],
  crimeCoverages: ['Crime/fidelity coverages and limits', 'text', 'crime'],
  crimeDeductible: ['Crime/fidelity deductible', 'text', 'crime'],
  crimePropertyManager: ['Crime property manager coverage', 'text', 'crime'],
  umbrellaLimit: ['Umbrella/excess limit', 'text', 'umbrella'],
  umbrellaAttachment: ['Umbrella attachment point', 'text', 'umbrella'],
  umbrellaUnderlying: ['Umbrella underlying requirements', 'text', 'umbrella'],
  umbrellaAggregate: ['Umbrella aggregate', 'text', 'umbrella'],
  umbrellaBasis: ['Umbrella coverage basis', 'text', 'umbrella'],
} as const;
export type QuoteExtractField = keyof typeof EXTRACTION_FIELDS;
export const EXTRACTION_CHOICES: Partial<Record<QuoteExtractField, readonly (readonly [string,string])[]>> = {
  replacementCostType: [['RC','Replacement cost'],['ERC','Extended replacement cost'],['GRC','Guaranteed replacement cost']],
  glClaimsMade: [['false','Occurrence'],['true','Claims made']],
  glAggregateAppliesTo: [['POLICY','Policy'],['PROJECT','Project'],['LOCATION','Location'],['OTHER','Other']],
};
export const QUOTE_EXTRACT_FIELDS = Object.fromEntries(Object.entries(EXTRACTION_FIELDS).map(([field, [label]]) => [field, label])) as Record<QuoteExtractField, string>;
const paths: Partial<Record<QuoteExtractField, [CoverageGroup, string]>> = {
  propertyCausesOfLoss: ['property','causesOfLoss'], propertySchedule: ['property','schedule'], windHail: ['property','windHail'], otherDeductibles: ['property','otherDeductibles'],
  ordinanceLaw: ['property','ordinanceLaw'], sewerDrain: ['property','sewerDrain'], cyber: ['property','cyber'],
  inflationGuard: ['property','inflationGuard'],
  equipmentBreakdown: ['property','equipmentBreakdown'],
  businessIncome: ['property','businessIncome'],
  ordinanceA: ['property','ordinanceA'],
  ordinanceBC: ['property','ordinanceBC'],
  earthquake: ['property','earthquake'],
  flood: ['property','flood'],
  cyberExtortion: ['property','cyberExtortion'],
  hiredAuto: ['liability','hiredAuto'],
  productsBasis: ['liability','productsBasis'],
  workersBenefits: ['workers','workersBenefits'],
  employerAccident: ['workers','employerAccident'],
  diseasePolicy: ['workers','diseasePolicy'],
  diseaseEmployee: ['workers','diseaseEmployee'],
  volunteerBoard: ['workers','volunteerBoard'],
  liabilityRetention: ['liability','retention'], liabilityBasis: ['liability','basis'],
  directorsLimit: ['directors','limit'], directorsRetention: ['directors','retention'], directorsBasis: ['directors','basis'], directorsRetroactiveDate: ['directors','retroactiveDate'], directorsDefenseCosts: ['directors','defenseCosts'],
  crimeCoverages: ['crime','coverages'], crimeDeductible: ['crime','deductible'], crimePropertyManager: ['crime','propertyManager'],
  umbrellaLimit: ['umbrella','limit'], umbrellaAttachment: ['umbrella','attachment'], umbrellaUnderlying: ['umbrella','underlying'], umbrellaAggregate: ['umbrella','aggregate'], umbrellaBasis: ['umbrella','basis'],
};
export function quoteExtractionPreviousValues(quote: Record<string, unknown>): Record<string, unknown> {
  const details = normalizeCoverageDetails(quote.coverageDetails);
  return Object.fromEntries((Object.keys(EXTRACTION_FIELDS) as QuoteExtractField[]).map(field => {
    const path = paths[field];
    return [field, path ? details.terms[path[0]]?.[path[1]] ?? null : field === 'quoteReference' || field === 'program' || field === 'revisionDate' ? details[field] || null : quote[field] ?? null];
  }));
}
/** Retain unrelated reviewed endorsements/requirements; never flatten arbitrary keys into a Quote. */
export function quoteExtractionStorageValues(values: Record<string, unknown>, original?: Record<string, unknown>): Record<string, unknown> {
  const details = normalizeCoverageDetails(original?.coverageDetails), fields: Record<string, unknown> = {};
  if(details.propertySchedule)details.propertySchedule.reviewed=false;
  for (const field of Object.keys(EXTRACTION_FIELDS) as QuoteExtractField[]) {
    // Older clients omit new fields. Preserve them on revision; explicit blanks clear them.
    if (!(field in values)) continue;
    const path = paths[field], value = values[field];
    if (path) { const terms = details.terms[path[0]] ?? {}; if (value) terms[path[1]] = String(value); else delete terms[path[1]]; details.terms[path[0]] = terms; }
    else if (field === 'quoteReference' || field === 'program' || field === 'revisionDate') details[field] = value == null ? '' : String(value);
    else if (field === 'glClaimsMade') fields[field] = value == null ? null : value === true || value === 'true';
    else fields[field] = value;
  }
  return {...fields, coverageDetails: JSON.stringify(normalizeCoverageDetails(details))};
}
