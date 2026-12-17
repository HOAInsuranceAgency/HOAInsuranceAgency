import { expect, it } from 'vitest';
import { coverageGroups, emptyCoverageDetails, normalizeCoverageDetails, publicCoverageDetails } from '../../../shared/coverageDetails';
import { authorizedQuoteTerms } from '../../../shared/quoteAuthorization';
import { packageAssessment, emptyCommercialPlan } from '../../../shared/quotePackages';
import { quoteExtractionStorageValues } from '../../../shared/quoteExtractionFields';

it('reads the GraphQL envelope around coverage text written by a PDF import', () => {
  const stored = quoteExtractionStorageValues({ quoteReference: 'LOCAL-IMPORT', directorsLimit: '$1,000,000' });
  expect(typeof stored.coverageDetails).toBe('string');
  const wire = JSON.stringify(stored.coverageDetails);
  expect(normalizeCoverageDetails(wire)).toMatchObject({ quoteReference: 'LOCAL-IMPORT', terms: { directors: { limit: '$1,000,000' } } });
});

it.each(['null', '[]', 'true', JSON.stringify(JSON.stringify(JSON.stringify({ quoteReference: 'Too many envelopes' })))])('keeps invalid or excessive coverage envelopes closed %s', value => {
  expect(() => normalizeCoverageDetails(value)).toThrow();
});

it('retains the original coverage text limit inside a second envelope', () => {
  const oversized = JSON.stringify({ unused: 'x'.repeat(60000) });
  expect(oversized.length).toBeGreaterThan(60000);
  expect(() => normalizeCoverageDetails(oversized)).toThrow('too long');
  expect(() => normalizeCoverageDetails(JSON.stringify(oversized))).toThrow('too long');
});

it('accepts the original maximum text size inside the second envelope', () => {
  const shell = JSON.stringify({ quoteReference: 'LOCAL-LIMIT', unused: '' });
  const atLimit = JSON.stringify({ quoteReference: 'LOCAL-LIMIT', unused: 'x'.repeat(60000 - shell.length) });
  expect(atLimit).toHaveLength(60000);
  expect(normalizeCoverageDetails(JSON.stringify(atLimit)).quoteReference).toBe('LOCAL-LIMIT');
});

it('shows only fields relevant to selected coverages', () => {
  expect(coverageGroups(['D&O', 'Crime/Fidelity'])).toEqual(['directors', 'crime']);
  expect(coverageGroups(['General Liability', 'Umbrella'])).toEqual(['liability', 'umbrella']);
});
it('normalizes recorded terms and excludes source references and unrecognized internal fields from the customer projection', () => {
  const d = { ...emptyCoverageDetails(), terms: { directors: { limit: '$1,000,000', commission: 'PRIVATE' } }, endorsements: [{ title: 'Defense costs', form: 'D123', edition: '01/26', status: 'CONFIRM', explanation: 'Confirm defense costs basis.', source: 'PRIVATE SOURCE', page: 3 }], privateNotes: 'PRIVATE' };
  const normalized = normalizeCoverageDetails(JSON.stringify(d));
  expect(normalized.terms.directors).toEqual({ limit: '$1,000,000' });
  expect(publicCoverageDetails(normalized).endorsements[0]).toEqual({ title: 'Defense costs', form: 'D123', edition: '01/26', status: 'CONFIRM', explanation: 'Confirm defense costs basis.' });
  expect(JSON.stringify(publicCoverageDetails(normalized))).not.toContain('PRIVATE');
});
it('preserves legacy authorization fingerprints but invalidates approval when a coverage detail changes', () => {
  expect(authorizedQuoteTerms({})).toBe(authorizedQuoteTerms({ coverageDetails: emptyCoverageDetails() }));
  const coverageDetails = { ...emptyCoverageDetails(), terms: { umbrella: { attachment: '$1,000,000' } } };
  expect(authorizedQuoteTerms({ coverageDetails })).not.toBe(authorizedQuoteTerms({}));
  expect(authorizedQuoteTerms({ coverageDetails })).not.toBe(authorizedQuoteTerms({ coverageDetails: { ...coverageDetails, terms: { umbrella: { attachment: '$2,000,000' } } } }));
});
it.each([{ endorsements: [{ title: 'X', status: 'INCLUDED', page: 0 }] }, { revisionDate: '2027-02-30' }, { requirements: [{ description: 'X', status: 'UNKNOWN' }] }])('rejects invalid recorded coverage facts %j', patch => {
  expect(() => normalizeCoverageDetails({ ...emptyCoverageDetails(), ...patch })).toThrow();
});
it('keeps retained revision terms out of a proposal until explicitly reviewed', () => {
  const plan = { ...emptyCommercialPlan('a'), requiredLines: ['Property'] }, option = { id: 'o', name: 'Option', quoteIds: ['q'] };
  const quote = { id: 'q', accountId: 'a', carrierId: 'c', status: 'QUOTED', premium: 1000, effectiveDate: '2027-01-01', expirationDate: '2028-01-01', lines: ['Property'], coverageReviewRequired: true };
  expect(packageAssessment(plan, option, [quote], '2026-12-01', false).problems).toContain('Review retained terms against the revised carrier quote');
});
