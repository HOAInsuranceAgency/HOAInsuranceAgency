import { agencyDay } from '../../../../shared/agencyTime';
import { coverageGroups, normalizeCoverageDetails } from '../../../../shared/coverageDetails';
import { REPLACEMENT_COST_OPTIONS } from '../../../../shared/enums';
import type { HandoffView } from '../../../../shared/policyHandoff';
import { quotePropertyScheduleIssues } from '../../../../shared/quotePropertySchedule';
import { validCalendarDate } from '../../../../shared/renewalPolicy';
import type { Carrier, Policy } from '../../lib/client';
import { carrierPolicyNumber } from '../../lib/commissionPolicySearch';

export type Line = 'property' | 'liability' | 'directors';
export type Source = { policy: Policy; company: string; number: string; lines: Line[] };

export function letterSources(accountId: string, policies: Policy[], carriers: Carrier[], today: string, handoffs: HandoffView[]) {
  const result: Source[] = [];
  for (const policy of policies) {
    // Policy records are created at bind. Older rows have no datePolicyBound stamp.
    if (policy.accountId !== accountId || policy.status !== 'ACTIVE' ||
        (validCalendarDate(policy.expirationDate) && policy.expirationDate <= today)) continue;
    const handoff = handoffs.find(h => h.accountId === accountId && h.policyId === policy.id);
    if (handoff?.discrepancy && !handoff.discrepancy.resolvedAt) continue;
    const change = handoff?.policyNumberChange;
    const number = change?.status === 'APPLIED' ? change.proposedNumber : policy.policyNumber;
    const lines = coverageGroups((policy.lines ?? []).filter((l): l is string => !!l))
      .filter((group): group is Line => group === 'property' || group === 'liability' || group === 'directors');
    if (lines.length) result.push({
      policy, lines,
      company: policy.issuingCompanyName?.trim() || carriers.find(c => c.id === policy.carrierId)?.name.trim() || '',
      number: carrierPolicyNumber(number, policy.id),
    });
  }
  return result;
}

export function dateText(day: string) {
  return new Date(day + 'T00:00:00Z').toLocaleDateString('en-US', {
    month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC',
  });
}

export function sourceLabel({ company, number, policy }: Source) {
  return [company, number || 'Policy number pending', policy.effectiveDate, policy.expirationDate].filter(Boolean).join(' · ');
}

function money(value?: number | null) {
  return value != null && Number.isFinite(value) && value >= 0
    ? value.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 0, maximumFractionDigits: 2 })
    : '';
}

export function coverage(source: Source) {
  try { return normalizeCoverageDetails(source.policy.coverageDetails); }
  catch { return null; } // A malformed legacy import must not supply any unreviewed text.
}

export const unavailable = 'Not provided';
export const excluded = 'Not included';
export const genericContact = 'your property manager or association representative';

export function propertyDefaults(master: Source, accountName: string, today: string) {
  const p = master.policy;
  const details = coverage(master);
  const schedule = quotePropertyScheduleIssues(details?.propertySchedule).length ? undefined : details?.propertySchedule;
  const buildings = schedule?.buildings.map(b => b.label || b.address).filter(Boolean).join(', ');
  const scheduledLimits = schedule && [
    ...schedule.blankets.map(b => b.label + ' ' + b.limit + ' shared by ' + schedule.buildings
      .filter(item => item.blanketId === b.id).map(item => item.label || item.address).join(', ')),
    ...schedule.buildings.filter(b => !b.blanketId).map(b => (b.label || b.address) + ' ' + b.limit),
  ].join(', ');
  const occurrence = money(p.perOccurrenceDeductible);
  const unit = money(p.perUnitDeductible);
  const ambiguous = !!(occurrence && unit);
  const replacement = REPLACEMENT_COST_OPTIONS.find(o => o.value === p.replacementCostType);
  const blanket = money(p.blanketLimit);
  const backup = details?.endorsements.filter(e => /\b(sewer|drain|water)\b.*\bback\s*up\b/i.test(e.title));
  const endorsement = backup?.length === 1 ? backup[0] : undefined;
  return {
    letterDate: today, association: accountName, company: master.company, number: master.number,
    effective: p.effectiveDate ?? '', expiration: p.expirationDate ?? '',
    limit: scheduledLimits || (blanket && blanket + ' blanket'),
    valuation: replacement?.label.split(' — ').pop() ?? '',
    buildings: buildings || details?.terms.property?.schedule?.replace(/\s+/g, ' ') || '',
    deductible: ambiguous ? '' : occurrence || unit,
    basis: ambiguous ? '' : occurrence ? 'per occurrence' : unit ? 'per unit' : '',
    backup: endorsement?.status === 'EXCLUDED' ? excluded :
      endorsement?.status === 'INCLUDED' && /\blimit\b/i.test(endorsement.explanation) && /\bdeductible\b/i.test(endorsement.explanation)
        ? endorsement.explanation.replace(/\s+/g, ' ') : '',
    contact: '',
  };
}

export type PropertyFields = ReturnType<typeof propertyDefaults>;
export type CoverageChoice = { selection: string; values: { each: string; aggregate: string } };
export type PolicyDetails = Pick<PropertyFields, 'company' | 'number' | 'effective' | 'expiration'>;
export type LetterDraft = {
  property: PropertyFields;
  liability: CoverageChoice;
  directors: CoverageChoice;
  // Store only letter-specific answers, shared if the same policy supplies both lines.
  details?: Record<string, Partial<PolicyDetails>>;
};

export function policyDetails(source: Source): PolicyDetails {
  return {
    company: source.company,
    number: source.number,
    effective: source.policy.effectiveDate ?? '',
    expiration: source.policy.expirationDate ?? '',
  };
}

export function choice(line: 'liability' | 'directors', source?: Source): CoverageChoice {
  const selection = source?.policy.id ?? '';
  if (line === 'liability') {
    return { selection, values: { each: money(source?.policy.glEachOccurrence), aggregate: money(source?.policy.glGeneralAggregate) } };
  }
  // Do not turn a single or qualified D&O limit into two distinct limits.
  const reference = source && coverage(source)?.terms.directors?.limit;
  const pair = reference?.match(/^(\$[\d,]+(?:\.\d+)?)\s+(?:each|per) claim\s*[/;]\s*(\$[\d,]+(?:\.\d+)?)\s+(?:annual )?aggregate$/i);
  return { selection, values: { each: pair?.[1] ?? '', aggregate: pair?.[2] ?? '' } };
}

export function optionsFor(sources: Source[], line: Line, p: PropertyFields) {
  return sources.filter(({ lines, policy }) => lines.includes(line) &&
    (!policy.expirationDate || !p.effective || policy.expirationDate > p.effective) &&
    (!policy.effectiveDate || !p.expiration || policy.effectiveDate < p.expiration));
}

const invalidText = (v: string) => !v.trim() || /\[[^\]]+\]|[\x00-\x1f\x7f]/.test(v);

function checkExpiration(expiration: string, today: string) {
  if (expiration <= today) throw new Error('Expiration must be after today. Review the policy term.');
}

function limitRow(line: 'liability' | 'directors', draft: LetterDraft, sources: Source[], master: Source, today: string) {
  const { selection, values } = draft[line];
  if (selection === unavailable || selection === excluded) return { text: selection };
  const source = optionsFor(sources, line, draft.property).find(s => s.policy.id === selection);
  if (!source) throw new Error('Choose the source or indicate whether the coverage is included.');
  const each = line === 'liability' ? 'each occurrence' : 'each claim';
  const aggregate = line === 'liability' ? 'general aggregate' : 'aggregate';
  const format = (value: string, name: string) => value === unavailable ? name + ' not provided' : value.trim() + ' ' + name;
  const amounts = format(values.each, each) + '; ' + format(values.aggregate, aggregate);
  if (source.policy.id === master.policy.id) return { text: amounts, source };

  const saved = policyDetails(source);
  const entered = draft.details?.[selection];
  const company = saved.company || entered?.company?.trim();
  const number = saved.number || entered?.number?.trim();
  const effective = saved.effective || entered?.effective;
  const expiration = saved.expiration || entered?.expiration;
  if (!company || !number || !effective || !expiration || invalidText(company) || invalidText(number)) {
    throw new Error('Complete the separate policy details or mark each missing value as not provided.');
  }
  if (number !== unavailable && !carrierPolicyNumber(number, selection)) {
    throw new Error('Use a carrier policy number for the separate policy or mark it unavailable.');
  }
  if (expiration !== unavailable) {
    if (!validCalendarDate(expiration)) throw new Error('Check the separate policy expiration date.');
    checkExpiration(expiration, today);
  }
  if ((effective !== unavailable && (!validCalendarDate(effective) || effective >= draft.property.expiration)) ||
      (expiration !== unavailable && expiration <= draft.property.effective) ||
      (effective !== unavailable && expiration !== unavailable && expiration <= effective)) {
    throw new Error('Check that the separate policy dates are valid and overlap the property policy term.');
  }
  const term = effective === draft.property.effective && expiration === draft.property.expiration
    ? 'Same term as property policy'
    : [effective === unavailable ? 'Effective date not provided' : 'Effective ' + effective,
       expiration === unavailable ? 'Expiration date not provided' : 'Expires ' + expiration].join(' · ');
  const reference = ['Separate policy', company === unavailable ? 'Insurer not provided' : company,
    number === unavailable ? 'Policy number not provided' : number, term].join(' · ');
  return { text: reference + ' — ' + amounts, source, expiration: expiration === unavailable ? undefined : expiration };
}

export function prepareLetter(draft: LetterDraft, master: Source, sources: Source[], today = agencyDay(new Date())) {
  if (!sources.includes(master) || !master.lines.includes('property') ||
      sources.some(s => s.policy.accountId !== master.policy.accountId)) {
    throw new Error('Choose a property policy and coverage from the same account.');
  }
  const p = draft.property;
  const values = [...Object.values(p), ...[draft.liability, draft.directors].flatMap(c =>
    c.selection === unavailable || c.selection === excluded ? [] : Object.values(c.values))];
  if (values.some(invalidText)) {
    throw new Error('Complete each field or mark it unavailable. Remove any template placeholders.');
  }
  if (!validCalendarDate(p.letterDate) || !validCalendarDate(p.effective) ||
      !validCalendarDate(p.expiration) || p.expiration <= p.effective) {
    throw new Error('Check the letter date and policy term. Expiration must follow the effective date.');
  }
  checkExpiration(p.expiration, today);
  if (!carrierPolicyNumber(p.number, master.policy.id)) throw new Error('Use a carrier policy number or mark it unavailable.');
  const gl = limitRow('liability', draft, sources, master, today);
  const directors = limitRow('directors', draft, sources, master, today);
  const term = dateText(p.effective) + ' - ' + dateText(p.expiration);
  const building = [p.limit === unavailable ? 'Limit not provided' : p.limit,
    p.valuation === unavailable ? 'valuation not provided' : p.valuation,
    p.buildings === unavailable ? 'buildings not specified' : p.buildings].join(', ');
  const deductible = p.deductible === unavailable ? 'Amount not provided' : p.deductible.trim();
  const rows = [
    ['Insurance company', p.company], ['Policy number', p.number], ['Policy term', term],
    ['Building coverage', building],
    ['Property deductible', deductible + (p.basis === unavailable ? ', basis not provided' : ' ' + p.basis)],
    ['Sewer or drain backup', p.backup], ['General liability', gl.text], ['Directors and officers', directors.text],
  ] as const;
  const policyIds = new Set([master.policy.id, gl.source?.policy.id, directors.source?.policy.id]);
  return {
    // A missing stored date can be supplied on the letter. Recheck it at filing, even after midnight.
    expiresOn: [p.expiration, gl.expiration, directors.expiration].reduce<string>(
      (earliest, date) => date && date < earliest ? date : earliest, p.expiration),
    letterDate: dateText(p.letterDate), association: p.association.trim(), term, rows,
    deductible: p.deductible === unavailable ? '' : p.deductible.trim(), contact: p.contact.trim(),
    policyIds: [...policyIds].filter((id): id is string => !!id),
    filename: ['Unit Owner Letter', p.association, p.number === unavailable ? p.effective : p.number, p.letterDate]
      .map(v => v.trim().replace(/[<>:"/\\|?*]/g, '-').replace(/\.{2,}/g, '.').slice(0, 65)).join(' - ') + '.pdf',
  };
}
export type Letter = ReturnType<typeof prepareLetter>;
