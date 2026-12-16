import { describe, expect, it } from 'vitest';
import {
  formatCommission,
  emptyCommercialPlan,
  packageAssessment,
  packageTerms,
  pendingCommission,
  parseEstimate,
  alternativeQuoteIds,
  type CommercialPlan,
  type PackageQuote,
} from '../../../shared/quotePackages';
import { websiteFormLabel } from '../../../shared/leadSource';
const today = '2026-09-14';
const quote = (
  id: string,
  lines: string[],
  commission: number,
): PackageQuote => ({
  id,
  accountId: 'a',
  carrierId: id,
  status: 'QUOTED',
  lines,
  premium: commission * 10,
  commissionPct: 10,
  effectiveDate: '2026-10-01',
  expirationDate: '2027-10-01',
  offerExpiresAt: '2026-09-30',
});
const quotes = [
  quote('bundle', ['Property', 'D&O'], 1500),
  quote('property', ['Property'], 1100),
  quote('do', ['D&O'], 250),
];
function plan(): CommercialPlan {
  return {
    ...emptyCommercialPlan('a'),
    estimatedCents: 200000,
    requiredLines: ['Property', 'D&O'],
    options: [['bundle'], ['property', 'do']].map((ids, i) => ({
      id: `option${i}`,
      name: `Option ${i}`,
      quoteIds: ids,
      reviewed: {
        at: today,
        by: 'champion',
        terms: Object.fromEntries(
          ids.map((id) => [id, packageTerms(quotes.find((q) => q.id === id)!)]),
        ),
      },
    })),
  };
}
describe('complete package commissions', () => {
  it.each([['Property', 'Commercial Property'], ['Commercial Property', 'Property']])('matches legacy %s with %s without inventing other coverage', (required, actual) => {
    const p = { ...plan(), requiredLines: [required] };
    const q = quote('property', [actual], 1000);
    const option = { id: 'one', name: 'Property offer', quoteIds: [q.id] };
    expect(packageAssessment(p, option, [q], today, false).complete).toBe(true);
    expect(packageAssessment({ ...p, requiredLines: ['General Liability'] }, option, [q], today, false).problems).toContain('Missing General Liability');
  });
  it('detects overlap across legacy and current property labels', () => {
    const p = { ...plan(), requiredLines: ['Property'] };
    const qs = [quote('legacy', ['Property'], 1000), quote('current', ['Commercial Property'], 1200)];
    expect(packageAssessment(p, { id: 'one', name: 'Layered offers', quoteIds: qs.map(q => q.id) }, qs, today, false).overlaps).toEqual(['property']);
  });
  it('allows reviewed client proposals with unknown commission without reporting zero earnings', () => {
    const p = plan();
    const qs = quotes.map(q => ({ ...q, commissionPct: null }));
    p.options = [p.options[0]];
    p.options[0].reviewed!.terms.bundle = packageTerms(qs[0]);
    expect(packageAssessment(p, p.options[0], qs, today)).toMatchObject({
      complete: true, commissionReady: false, internalFlags: ['Commission setup pending'],
      commissionCents: null, pendingCents: null, agencyRevenueCents: null, clientTotalCents: 1500000,
    });
    expect(pendingCommission(p, qs, today)).toMatchObject({ cents: null, label: 'Commission setup pending' });
    p.selectedOptionId = p.options[0].id;
    p.selectedTerms = p.options[0].reviewed!.terms;
    expect(pendingCommission(p, qs, today)).toMatchObject({ cents: null, label: 'Commission setup pending' });
  });
  it('does not claim the lowest forecast while a complete alternative has unknown commission', () => {
    const p = plan();
    const qs = quotes.map(q => q.id === 'bundle' ? { ...q, commissionPct: null } : q);
    p.options[0].reviewed!.terms.bundle = packageTerms(qs[0]);
    expect(pendingCommission(p, qs, today)).toMatchObject({ cents: null, label: 'Commission setup pending' });
  });
  it('still blocks proposals with an invalid premium even when commission is deferred', () => {
    const p = plan();
    for (const premium of [0, -1, NaN]) {
      const qs = quotes.map(q => ({ ...q, premium, commissionPct: null }));
      expect(packageAssessment(p, p.options[0], qs, today, false).complete).toBe(false);
    }
  });
  it('uses per-policy client totals while retaining commission and agency revenue as separate calculations', () => {
    const p = plan();
    const qs = quotes.map(q => ({ ...q, premium: q.id === 'property' ? 100.104 : 200.104, brokerFee: q.id === 'property' ? 10.02 : 0, billType: 'AGENCY', passThroughCharges: [{ id: 'tax', kind: 'TAX', description: 'Supplier tax', amountCents: 503 }] }));
    const result = packageAssessment(p, p.options[1], qs, today, false);
    expect(result).toMatchObject({ complete: true, premiumCents: 30020, passThroughCents: 1006, brokerFeeCents: 1002, clientTotalCents: 32028, commissionCents: 3002, agencyRevenueCents: 4004 });
  });

  it('separates fee totals from premium/carrier commission and requires review after a fee changes', () => {
    const p = plan(), feeQuotes = quotes.map(q => ({ ...q, brokerFee: q.id === 'bundle' ? 500 : 0, billType: 'AGENCY' }));
    expect(packageAssessment(p, p.options[0], feeQuotes, today).problems).toContain('Review this package’s current terms');
    p.options[0].reviewed!.terms.bundle = packageTerms(feeQuotes[0]);
    expect(packageAssessment(p, p.options[0], feeQuotes, today)).toMatchObject({ complete: true, premiumCents: 1500000, commissionCents: 150000, brokerFeeCents: 50000, clientTotalCents: 1550000, agencyRevenueCents: 200000 });
    expect(packageTerms(quotes[0])).toBe(packageTerms({ ...quotes[0], brokerFee: 0 }));
  });
  it('compares the whole bundle with the combined standalone quotes, without counting all alternatives', () => {
    expect(pendingCommission(plan(), quotes, today)).toMatchObject({
      cents: 135000,
      optionId: 'option1',
    });
    expect(plan().estimatedCents).toBe(200000);
  });
  it('uses the bundle when that complete option earns less', () => {
    const qs = quotes.map((q) =>
        q.id === 'bundle' ? { ...q, premium: 10000 } : q,
      ),
      p = plan();
    p.options[0].reviewed!.terms.bundle = packageTerms(qs[0]);
    expect(pendingCommission(p, qs, today).cents).toBe(100000);
  });
  it('does not treat one cheap line as the complete account opportunity', () => {
    const p = plan();
    p.options = [{ ...p.options[1], quoteIds: ['do'] }];
    expect(pendingCommission(p, quotes, today)).toMatchObject({
      cents: null,
      label: 'Incomplete package',
    });
  });
  it.each(['DRAFT', 'SUBMITTED', 'DECLINED', 'LOST'])(
    'excludes %s quotes',
    (status) => {
      const p = plan();
      p.options = [p.options[1]];
      expect(
        pendingCommission(
          p,
          quotes.map((q) => (q.id === 'property' ? { ...q, status } : q)),
          today,
        ).cents,
      ).toBeNull();
    },
  );
  it('excludes expired offers, missing rates, deleted quotes and changed terms', () => {
    const p = plan();
    p.options = [p.options[1]];
    for (const patch of [
      { offerExpiresAt: '2026-09-13' },
      { commissionPct: null },
      { premium: 12000 },
      { effectiveDate: '2026-11-01' },
      { expirationDate: 'invalid' },
      { accountId: 'other' },
    ])
      expect(
        pendingCommission(
          p,
          quotes.map((q) => (q.id === 'property' ? { ...q, ...patch } : q)),
          today,
        ).cents,
      ).toBeNull();
    expect(
      pendingCommission(
        p,
        quotes.filter((q) => q.id !== 'do'),
        today,
      ).cents,
    ).toBeNull();
  });
  it('requires actual compatibility review, including overlapping lines', () => {
    const p = plan(),
      option = {
        id: 'overlap',
        name: 'Layers',
        quoteIds: ['bundle', 'property'],
      };
    expect(packageAssessment(p, option, quotes, today)).toMatchObject({
      complete: false,
      overlaps: ['property'],
    });
    expect(packageAssessment(p, option, quotes, today, false).complete).toBe(
      true,
    );
  });
  it('rejects duplicate inclusion of the same quote', () => {
    const p = plan();
    expect(
      packageAssessment(
        p,
        { ...p.options[0], quoteIds: ['bundle', 'bundle'] },
        quotes,
        today,
      ).complete,
    ).toBe(false);
  });
  it('uses the client-selected package even if another option is cheaper', () => {
    const p = plan();
    p.selectedOptionId = 'option0';
    p.selectedTerms = p.options[0].reviewed!.terms;
    expect(pendingCommission(p, quotes, today)).toMatchObject({
      cents: 150000,
      label: 'Client-selected package',
    });
    expect(alternativeQuoteIds(p)).toEqual(['property', 'do']);
  });
  it('retains partial binding and only counts commission still pending', () => {
    const p = plan();
    p.selectedOptionId = 'option1';
    p.selectedTerms = p.options[1].reviewed!.terms;
    expect(
      pendingCommission(
        p,
        quotes.map((q) =>
          q.id === 'property' ? { ...q, status: 'BOUND' } : q,
        ),
        today,
      ),
    ).toMatchObject({
      cents: 25000,
      unfinished: true,
      label: 'Partially bound',
    });
    expect(
      pendingCommission(
        p,
        quotes.map((q) => ({ ...q, status: 'BOUND' })),
        today,
      ),
    ).toMatchObject({ cents: 0, unfinished: false, label: 'Fully bound' });
  });
  it('does not switch away from a selected package whose remaining quote goes missing', () => {
    const p = plan();
    p.selectedOptionId = 'option1';
    p.selectedTerms = p.options[1].reviewed!.terms;
    expect(
      pendingCommission(
        p,
        quotes.filter((q) => q.id !== 'do'),
        today,
      ),
    ).toMatchObject({
      cents: null,
      unfinished: true,
      label: 'Selected package needs review',
    });
  });
  it('requires renewed client selection after reviewed terms change', () => {
    const p = plan();
    p.selectedOptionId = 'option1';
    p.selectedTerms = { ...p.options[1].reviewed!.terms };
    const qs = quotes.map((q) =>
      q.id === 'property' ? { ...q, premium: 13000 } : q,
    );
    p.options[1].reviewed!.terms.property = packageTerms(qs[1]);
    expect(pendingCommission(p, qs, today)).toMatchObject({
      cents: null,
      unfinished: true,
    });
  });
  it('treats a recorded zero commission as zero, not unknown', () => {
    const p = plan(),
      qs = quotes.map((q) => ({ ...q, commissionPct: 0 }));
    p.options[0].reviewed!.terms.bundle = packageTerms(qs[0]);
    expect(pendingCommission(p, qs, today).cents).toBe(0);
  });
});
describe('manual estimates and form names', () => {
  it('preserves cents in amounts shown to staff', () => {
    expect(formatCommission(125050)).toBe('$1,250.50');
    expect(formatCommission(0)).toBe('$0');
  });
  it('stores dollars exactly as cents and distinguishes blank from zero', () => {
    expect(parseEstimate('1234.56')).toBe(123456);
    expect(parseEstimate('0')).toBe(0);
    expect(parseEstimate('')).toBeNull();
  });
  it.each(['-1', 'NaN', 'Infinity', '1.001', '1e3', 42])(
    'rejects invalid amount %s',
    (value) => expect(() => parseEstimate(value)).toThrow(),
  );
  it('shows friendly forms without inventing missing historical attribution', () => {
    expect(websiteFormLabel('website-ho6:willow-court')).toBe(
      'Association / HO-6 form',
    );
    expect(websiteFormLabel('website-assessment:home')).toBe(
      'Instant assessment',
    );
    expect(websiteFormLabel('website')).toBe('Not recorded');
  });
});

it('permits reviewed renewal offers and keeps competing replacements in separate choices',()=>{
  const current=plan(), renewal={...quotes[0],renewalPolicyId:'prior'};
  const option=current.options[0];
  option.reviewed!.terms.bundle=packageTerms(renewal);
  expect(packageAssessment(current,option,[renewal],today).problems).toEqual([]);
  const other={...quotes[1],renewalPolicyId:'prior'};
  expect(packageAssessment(current,{...option,quoteIds:['bundle','property']},[renewal,other],today).problems)
    .toContain('Put competing renewals of one policy in separate options');
});
