import { carrierFeeOnly } from './carrierFeeOnly';
import {normalizeCoverageDetails} from './coverageDetails';
import {quotePropertyScheduleIssues} from './quotePropertySchedule';
import { formatUsdCents } from './money';
import { authorizedQuoteTerms } from './quoteAuthorization';
import { validCalendarDate } from './renewalPolicy';
import { brokerFeeCents } from './brokerFees';
import { clientChargeTotals } from './clientCharges';
import { normalizeClientConditions, normalizePassThroughCharges } from './passThroughCharges';

export interface PackageQuote {
  id: string;
  accountId: string;
  status: string;
  carrierId?: string | null;
  lines?: (string | null)[] | null;
  premium?: number | null;
  commissionPct?: number | null;
  brokerFee?: number | null;
  ipfsAmountFinanced?: number | null;
  ipfsQuoteRef?: string | null;
  clientBillingSelected?: boolean | null;
  ipfsPriorBrokerFees?: number | null;
  carrierBillToAgency?: boolean | null;
  passThroughCharges?: unknown;
  clientConditions?: string | null;
  coverageDetails?: unknown;
  coverageReviewRequired?: boolean | null;
  billType?: string | null;
  effectiveDate?: string | null;
  expirationDate?: string | null;
  offerExpiresAt?: string | null;
  renewalPolicyId?: string | null;
}
export interface PackageOption {
  id: string;
  name: string;
  quoteIds: string[];
  reviewed?: { at: string; by: string; terms: Record<string, string> };
}
export interface CommercialPlan {
  accountId: string;
  version: number;
  estimatedCents: number | null;
  requiredLines: string[];
  options: PackageOption[];
  selectedOptionId: string | null;
  selectedTerms?: Record<string, string>;
  selectedOptionalQuoteIds?: string[];
  declinedOptionalQuoteIds?: string[];
  selectedAt?: string;
}
export const formatCommission = (cents: number) => formatUsdCents(cents, 'optionalCents');
export const emptyCommercialPlan = (accountId: string): CommercialPlan => ({
  accountId,
  version: 0,
  estimatedCents: null,
  requiredLines: [],
  options: [],
  selectedOptionId: null,
});
export const packageTerms = (quote: PackageQuote) =>
  JSON.stringify({
    terms: authorizedQuoteTerms(quote as unknown as Record<string, unknown>),
    commissionPct: quote.commissionPct ?? null,
    offerExpiresAt: quote.offerExpiresAt ?? null,
    renewalPolicyId: quote.renewalPolicyId ?? null,
    notes: (quote as PackageQuote & { notes?: string | null }).notes ?? null,
  });
export const commissionCents = (q: PackageQuote): number | null => {
  if (
    q.premium == null ||
    !Number.isFinite(q.premium) ||
    q.premium <= 0 ||
    !Number.isSafeInteger(Math.round(q.premium * 100)) ||
    q.commissionPct == null ||
    !Number.isFinite(q.commissionPct) ||
    q.commissionPct < 0 ||
    q.commissionPct > 100
  )
    return null;
  const cents = Math.round(q.premium * q.commissionPct);
  return Number.isSafeInteger(cents) ? cents : null;
};
// Only this explicit legacy name is equivalent. Do not equate broad coverage
// groups (for example umbrella and excess) or infer coverage from partial text.
const coverageKey = (line: string) => {
  const key = line.trim().toLowerCase();
  return key === 'commercial property' ? 'property' : key;
};
const linesOf = (lines: (string | null)[] | null | undefined) => [
  ...new Set(
    (lines ?? [])
      .filter((v): v is string => !!v)
      .map(coverageKey)
      .filter(Boolean),
  ),
];
export function packageAssessment(
  plan: CommercialPlan,
  option: PackageOption,
  quotes: PackageQuote[],
  today: string,
  requireReview = true,
) {
  const selected = option.quoteIds.map((id) =>
    quotes.find((q) => q.id === id && q.accountId === plan.accountId),
  );
  const problems: string[] = [];
  for(const q of selected.filter(Boolean)){try{problems.push(...quotePropertyScheduleIssues(normalizeCoverageDetails(q!.coverageDetails).propertySchedule));}catch{problems.push('Review the building and blanket terms');}}
  if (selected.some(q => q?.coverageReviewRequired)) problems.push('Review retained terms against the revised carrier quote');
  if (!plan.requiredLines.length) problems.push('Choose the coverages needed');
  if (!selected.length) problems.push('Choose quotes for this option');
  if (new Set(option.quoteIds).size !== option.quoteIds.length)
    problems.push('A quote can only be counted once');
  if (selected.some((q) => !q)) problems.push('A quote is missing');
  const valid = selected.filter((q): q is PackageQuote => !!q);
  if (valid.some((q) => !['QUOTED', 'PRESENTED', 'BOUND'].includes(q.status)))
    problems.push('An offer is not ready or has been withdrawn');
  if (
    valid.some(
      (q) =>
        q.status !== 'BOUND' &&
        q.offerExpiresAt &&
        (!validCalendarDate(q.offerExpiresAt) || q.offerExpiresAt < today),
    )
  )
    problems.push('An offer has expired or has an invalid expiration');
  if (
    valid.some(
      (q) =>
        !q.carrierId ||
        !validCalendarDate(q.effectiveDate) ||
        !validCalendarDate(q.expirationDate) ||
        q.expirationDate <= q.effectiveDate ||
        q.expirationDate <= today,
    )
  )
    problems.push('Check the carrier and policy term');
  if (
    new Set(valid.map((q) => `${q.effectiveDate}/${q.expirationDate}`)).size > 1
  )
    problems.push('The policy terms do not match');
  // Renewal alternatives use the same signatures and carrier checks as new business.
  const renewing = valid.flatMap(q=>q.renewalPolicyId ? [q.renewalPolicyId] : []);
  if (new Set(renewing).size !== renewing.length)
    problems.push('Put competing renewals of one policy in separate options');
  const included = new Set(valid.flatMap((q) => linesOf(q.lines)));
  const missing = plan.requiredLines.filter(
    (line) => !included.has(coverageKey(line)),
  );
  if (missing.length) problems.push(`Missing ${missing.join(', ')}`);
  if (valid.some((q) => !linesOf(q.lines).length))
    problems.push('Record each quote’s coverages');
  const commissionReady = valid.every(q => commissionCents(q) != null);
  const internalFlags = commissionReady ? [] : ['Commission setup pending'];
  if (valid.some(q => q.premium == null || !Number.isFinite(q.premium) || q.premium <= 0))
    problems.push('Record a positive quoted premium');
  const chargeSources = valid.map(q => {
    let fee = 0, passThroughCharges;
    try { fee = brokerFeeCents(q.brokerFee); }
    catch { problems.push('Check the broker fee amounts'); }
    try { normalizeClientConditions(q.clientConditions); passThroughCharges = normalizePassThroughCharges(q.passThroughCharges); }
    catch { problems.push('Review the pass-through charges and client conditions'); }
    return { premium: q.premium, brokerFee: fee / 100, passThroughCharges };
  });
  let charges = clientChargeTotals([]);
  try { charges = clientChargeTotals(chargeSources); }
  catch { problems.push('Check the recorded amounts'); }
  if (valid.some(q => (q.brokerFee ?? 0) > 0 && q.billType !== 'AGENCY' && !carrierFeeOnly(q)))
    problems.push('Broker fees require agency billing.');
  if (
    !Number.isSafeInteger(
      valid.reduce((sum, q) => sum + (commissionCents(q) ?? 0), 0),
    )
  )
    problems.push('Check the recorded amounts');
  if (
    requireReview &&
    (!option.reviewed ||
      valid.some((q) => {
        try { return option.reviewed?.terms[q.id] !== packageTerms(q); }
        catch { return true; }
      }))
  )
    problems.push('Review this package’s current terms');
  const boundCount = valid.filter((q) => q.status === 'BOUND').length;
  return {
    problems: [...new Set(problems)],
    complete: problems.length === 0,
    commissionReady,
    internalFlags,
    ...charges,
    agencyRevenueCents: commissionReady ? valid.reduce((sum, q) => sum + (commissionCents(q) ?? 0), 0) + charges.brokerFeeCents : null,
    commissionCents: commissionReady ? valid.reduce(
      (sum, q) => sum + (commissionCents(q) ?? 0),
      0,
    ) : null,
    pendingCents: commissionReady ? valid
      .filter((q) => q.status !== 'BOUND')
      .reduce((sum, q) => sum + (commissionCents(q) ?? 0), 0) : null,
    boundCount,
    quoteCount: option.quoteIds.length,
    // Overlap can be legitimate (layers / different limits). It requires the
    // same explicit compatibility review as any package, never automatic splitting.
    overlaps: [...included].filter(
      (line) => valid.filter((q) => linesOf(q.lines).includes(line)).length > 1,
    ),
  };
}
/** Keep the signed additions in operational counts without changing the base offer. */
export function packageForTracking(plan: CommercialPlan, option: PackageOption): PackageOption {
  const additions = plan.selectedOptionalQuoteIds;
  if (plan.selectedOptionId !== option.id || !additions?.length) return option;
  const terms = { ...option.reviewed?.terms };
  for (const id of additions) {
    if (!option.quoteIds.includes(id) && plan.selectedTerms?.[id]) terms[id] = plan.selectedTerms[id];
  }
  return {
    ...option,
    quoteIds: [...new Set([...option.quoteIds, ...additions])],
    reviewed: option.reviewed && { ...option.reviewed, terms },
  };
}

export function pendingCommission(
  plan: CommercialPlan,
  quotes: PackageQuote[],
  today: string,
) {
  const options = plan.options.map(option => packageForTracking(plan, option)).map((option) => ({
    option,
    ...packageAssessment(plan, option, quotes, today),
  }));
  const selected = options.find((o) => o.option.id === plan.selectedOptionId);
  if (plan.selectedOptionId) {
    // An incomplete assessment can include unreadable terms. Keep the review
    // flag and withhold the forecast without trying to serialize them again.
    const currentSelection =
      selected?.complete &&
      Object.keys(plan.selectedTerms ?? {}).length ===
        selected.option.quoteIds.length &&
      selected.option.quoteIds.every((id) => {
        const q = quotes.find((q) => q.id === id);
        return q && plan.selectedTerms?.[id] === packageTerms(q);
      });
    return {
      cents:
        selected?.complete && currentSelection ? selected.pendingCents : null,
      label:
        !selected?.complete || !currentSelection
          ? 'Selected package needs review'
          : !selected.commissionReady
            ? 'Commission setup pending'
          : selected.boundCount === selected.quoteCount
            ? 'Fully bound'
            : selected.boundCount
              ? 'Partially bound'
              : 'Client-selected package',
      optionId: selected?.option.id,
      unfinished: !!selected && selected.boundCount < selected.quoteCount,
    };
  }
  // An unpriced alternative may earn less than the known alternatives. Do not
  // claim a lowest complete-package forecast until all complete options are priced.
  if (options.some(o => o.complete && o.boundCount === 0 && !o.commissionReady)) return {
    cents: null, label: 'Commission setup pending', optionId: undefined, unfinished: false,
  };
  const ready = options
    .filter((o) => o.complete && o.boundCount === 0 && o.commissionReady)
    .sort(
      (a, b) =>
        (a.commissionCents ?? 0) - (b.commissionCents ?? 0) ||
        a.option.id.localeCompare(b.option.id),
    );
  return {
    cents: ready[0]?.commissionCents ?? null,
    label: ready.length
      ? 'Lowest complete package'
      : options.some(o => o.complete && !o.commissionReady)
        ? 'Commission setup pending'
      : plan.options.length
        ? 'Incomplete package'
        : 'No package options',
    optionId: ready[0]?.option.id,
    unfinished: false,
  };
}
export function parseEstimate(value: unknown): number | null {
  if (value === null || value === '') return null;
  if (typeof value !== 'string' || !/^\d{1,9}(\.\d{1,2})?$/.test(value))
    throw new Error('Enter a dollar amount with up to two decimal places');
  const [whole, fraction = ''] = value.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}
export function alternativeQuoteIds(plan?: CommercialPlan | null): string[] {
  const selected = plan?.options.find((o) => o.id === plan.selectedOptionId);
  if (!plan || !selected) return [];
  const active = new Set(packageForTracking(plan, selected).quoteIds);
  return [...new Set([...plan.options.flatMap(o => o.quoteIds), ...(plan.declinedOptionalQuoteIds ?? [])])]
    .filter(id => !active.has(id));
}
