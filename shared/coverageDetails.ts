import { decodeAwsJson } from './apiResponse';
import {normalizeQuotePropertySchedule, type QuotePropertySchedule} from './quotePropertySchedule';
import { validCalendarDate } from './renewalPolicy';

/** Quoted text is retained verbatim; never infer a limit, inclusion or endorsement. */
export const COVERAGE_FIELDS = {
  property: { schedule: 'Buildings / items and scheduled limits', causesOfLoss: 'Causes of loss', windHail: 'Wind / hail deductible and basis', otherDeductibles: 'Other deductibles and basis', ordinanceLaw: 'Ordinance & law terms', sewerDrain: 'Sewer or drain backup terms', cyber: 'Cyber coverage terms',
    inflationGuard: "Inflation guard / extended replacement cost", equipmentBreakdown: "Equipment breakdown", businessIncome: "Business income / extra expense", ordinanceA: "Ordinance or law A · undamaged portion", ordinanceBC: "Ordinance or law B and C", earthquake: "Earthquake · limit and deductible", flood: "Flood · limit and deductible", cyberExtortion: "Cyber extortion / misdirected payment / fraud" },
  liability: { retention: 'Retention / deductible', basis: 'Liability coverage basis', hiredAuto: "Hired and non-owned auto liability", productsBasis: "Products / completed operations basis" },
  workers: { workersBenefits: "Workers’ compensation benefits", employerAccident: "Employers’ liability · each accident", diseasePolicy: "Disease · policy limit", diseaseEmployee: "Disease · each employee", volunteerBoard: "Volunteer and board member coverage" },
  directors: { limit: 'D&O limit', retention: 'D&O retention', basis: 'Occurrence / claims made', retroactiveDate: 'Retroactive date / prior acts', defenseCosts: 'Defense costs inside / outside limit' },
  crime: { coverages: 'Crime / fidelity coverages and limits', deductible: 'Crime / fidelity deductible', propertyManager: 'Property manager coverage' },
  umbrella: { limit: 'Umbrella / excess limit', attachment: 'Attachment point', underlying: 'Required underlying policies and limits', aggregate: 'Aggregate', basis: 'Coverage basis / follow form' },
} as const;
export type CoverageGroup = keyof typeof COVERAGE_FIELDS;
export const COVERAGE_LABELS: Record<CoverageGroup, string> = { property: 'Property details', liability: 'Liability details', workers: 'Workers’ compensation', directors: 'Directors & officers', crime: 'Crime / fidelity', umbrella: 'Umbrella / excess' };
export function coverageGroups(lines: readonly string[]): CoverageGroup[] {
  const patterns = {property:/property/i,liability:/general liability|cgl|^gl$/i,workers:/workers?[’']? comp|^wc$/i,
    directors:/d&o|directors/i,crime:/crime|fidelity/i,umbrella:/umbrella|excess/i};
  return (Object.keys(COVERAGE_FIELDS) as CoverageGroup[]).filter(group=>lines.some(line=>patterns[group].test(line.trim())));
}

// Specialty terms share the property storage format. Show just the relevant
// fields on standalone policies without enabling a building schedule.
export function specialtyFields(lines:readonly string[]) {
  const fields:string[]=[];
  if(lines.some(l=>/earthquake/i.test(l)))fields.push('earthquake');
  if(lines.some(l=>/\bflood\b/i.test(l)))fields.push('flood');
  if(lines.some(l=>/cyber/i.test(l)))fields.push('cyber','cyberExtortion');
  return fields;
}
export interface CoverageEndorsement { title: string; form: string; edition: string; status: 'INCLUDED' | 'OPTIONAL' | 'EXCLUDED' | 'CONFIRM'; explanation: string; source: string; page: number | null; }
export interface CoverageRequirement { description: string; dueDate: string; responsibleParty: string; status: 'OPEN' | 'COMPLETE' | 'CONFIRM'; }
export interface CoverageDetails {
  propertySchedule?: QuotePropertySchedule;
  quoteReference: string; program: string; revisionDate: string;
  terms: Partial<Record<CoverageGroup, Record<string, string>>>;
  endorsements: CoverageEndorsement[]; requirements: CoverageRequirement[];
}
export const emptyCoverageDetails = (): CoverageDetails => ({ quoteReference: '', program: '', revisionDate: '', terms: {}, endorsements: [], requirements: [] });
function object(value: unknown): Record<string, unknown> { if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Review the coverage details.'); return value as Record<string, unknown>; }
function text(value: unknown, max = 600): string {
  if (value == null) return '';
  if (typeof value !== 'string' || value.length > max || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)) throw new Error('Review the coverage text.');
  return value.trim();
}
function date(value: unknown) { const result = text(value, 10); if (result && !validCalendarDate(result)) throw new Error('Review the coverage dates.'); return result; }
function list(value: unknown): unknown[] { if (value == null) return []; if (!Array.isArray(value) || value.length > 40) throw new Error('Use up to 40 endorsements or requirements.'); return value; }
export function normalizeCoverageDetails(value: unknown): CoverageDetails {
  if (value == null || value === '') return emptyCoverageDetails();
  // Earlier PDF imports wrote JSON text directly to DynamoDB. AppSync then
  // encoded that text again. Accept both wire formats and keep schema validation.
  if (typeof value === 'string') {
    if (value.length > (value.startsWith('"') ? 120002 : 60000)) throw new Error('Coverage details are too long.');
    try { value = decodeAwsJson(value); } catch { throw new Error('Review the coverage details.'); }
  }
  const raw = object(value), terms = raw.terms == null ? {} : object(raw.terms), result = emptyCoverageDetails();
  const schedule=normalizeQuotePropertySchedule(raw.propertySchedule);
  if(schedule)result.propertySchedule=schedule;
  result.quoteReference = text(raw.quoteReference, 200); result.program = text(raw.program, 200); result.revisionDate = date(raw.revisionDate);
  for (const group of Object.keys(COVERAGE_FIELDS) as CoverageGroup[]) {
    if (terms[group] == null) continue;
    const values = object(terms[group]), selected: Record<string, string> = {};
    for (const key of Object.keys(COVERAGE_FIELDS[group])) { const v = text(values[key], 1200); if (v) selected[key] = v; }
    if (Object.keys(selected).length) result.terms[group] = selected;
  }
  result.endorsements = list(raw.endorsements).map(value => {
    const r = object(value), title = text(r.title, 200), status = r.status;
    if (!title || !['INCLUDED', 'OPTIONAL', 'EXCLUDED', 'CONFIRM'].includes(String(status))) throw new Error('Give each endorsement a title and coverage status.');
    if (r.page != null && (!Number.isInteger(r.page) || Number(r.page) < 1 || Number(r.page) > 10000)) throw new Error('Source pages start at 1.');
    return { title, form: text(r.form, 100), edition: text(r.edition, 40), status: status as CoverageEndorsement['status'], explanation: text(r.explanation, 1200), source: text(r.source, 200), page: r.page == null ? null : Number(r.page) };
  });
  result.requirements = list(raw.requirements).map(value => {
    const r = object(value), description = text(r.description), status = r.status;
    if (!description || !['OPEN', 'COMPLETE', 'CONFIRM'].includes(String(status))) throw new Error('Give each requirement a description and status.');
    return { description, dueDate: date(r.dueDate), responsibleParty: text(r.responsibleParty, 160), status: status as CoverageRequirement['status'] };
  });
  if (JSON.stringify(result).length > 60000) throw new Error('Coverage details are too long.');
  return result;
}
export function hasCoverageDetails(details: CoverageDetails): boolean { return !!(details.propertySchedule || details.quoteReference || details.program || details.revisionDate || Object.keys(details.terms).length || details.endorsements.length || details.requirements.length); }
/** Explicit client projection excludes internal source labels and page references. */
export function publicCoverageDetails(value: unknown) {
  const d = normalizeCoverageDetails(value);
  return { ...(d.propertySchedule ? {propertySchedule:{...d.propertySchedule,source:'',page:null as number|null}} : {}), quoteReference: d.quoteReference, program: d.program, revisionDate: d.revisionDate, terms: d.terms,
    endorsements: d.endorsements.map(({ title, form, edition, status, explanation }) => ({ title, form, edition, status, explanation })),
    requirements: d.requirements.map(({ description, dueDate, responsibleParty, status }) => ({ description, dueDate, responsibleParty, status })) };
}

/** Shared public presentation for the existing proposal preview and PDF. */
export function publicCoverageRows(value: unknown): [string,string][] {
  const detail=publicCoverageDetails(value), rows:[string,string][]=[];
  if(detail.quoteReference)rows.push(['Carrier quote reference',detail.quoteReference]);
  if(detail.program)rows.push(['Program',detail.program]);
  if(detail.revisionDate)rows.push(['Revision date',detail.revisionDate]);
  for(const group of Object.keys(COVERAGE_FIELDS) as CoverageGroup[])for(const [key,label] of Object.entries(COVERAGE_FIELDS[group])){
    const value=detail.terms[group]?.[key];if(value)rows.push([`${COVERAGE_LABELS[group]} - ${label}`,value]);
  }
  const statuses={INCLUDED:'Included',OPTIONAL:'Optional - not included unless selected',EXCLUDED:'Excluded',CONFIRM:'Needs confirmation'};
  for(const item of detail.endorsements)rows.push([item.title,[statuses[item.status],item.form,item.edition,item.explanation].filter(Boolean).join(' - ')]);
  for(const item of detail.requirements)rows.push(['Requirement',[item.description,item.status,item.dueDate,item.responsibleParty].filter(Boolean).join(' - ')]);
  return rows;
}
