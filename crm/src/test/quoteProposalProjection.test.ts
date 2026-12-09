import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { packageTerms } from '../../../shared/quotePackages';

const h = vi.hoisted(() => ({
  records: new Map<string, any>(), rows: new Map<string, any>(),
  errors: new Map<string, string[]>(),
  quote: vi.fn(), carrier: vi.fn(), account: vi.fn(),
  active: { Quote: 0, Carrier: 0 }, peak: { Quote: 0, Carrier: 0 },
  reverse: false,
}));
vi.mock('../../amplify/functions/communications/data', () => ({
  dataClient: async () => ({ models: {
    Account: { get: h.account }, Quote: { get: h.quote }, Carrier: { get: h.carrier },
  } }),
}));
vi.mock('../../amplify/functions/communications/store', async original => ({
  ...await original<typeof import('../../amplify/functions/communications/store')>(),
  get: async (id: string) => {
    const value = h.rows.get(id);
    return value && structuredClone(value);
  },
}));
import { loadDeliverySource } from '../../amplify/functions/communications/businessDeliverySources';
import { row } from '../../amplify/functions/communications/store';

const NOW = '2026-11-04T16:00:00.000Z';
const selection = { accountId: 'a1', kind: 'PACKAGE' as const, recordId: 'option', documentIds: [] };
const quoteIds = Array.from({ length: 25 }, (_, i) => `q${String(i).padStart(2, '0')}`).reverse();
function review() {
  h.rows.set('commercial:a1', row('COMMERCIAL_PLAN', 'commercial:a1', {
    accountId: 'a1', version: 1, estimatedCents: null, requiredLines: ['Property'], selectedOptionId: null,
    options: [{ id: 'option', name: 'Reviewed package', quoteIds: [...quoteIds], reviewed: {
      at: NOW, by: 'actor', terms: Object.fromEntries(quoteIds.map(id => [id, packageTerms(h.records.get(`Quote:${id}`))])),
    } }],
  }, { accountId: 'a1' }));
}
async function modelRead(model: 'Quote' | 'Carrier', id: string, options?: { selectionSet?: readonly string[] }) {
  h.active[model]++; h.peak[model] = Math.max(h.peak[model], h.active[model]);
  const n = Number(id.replace(/\D/g, '')) || 0;
  await new Promise(resolve => setTimeout(resolve, 1 + (h.reverse ? 4 - n % 5 : n % 5)));
  h.active[model]--;
  const value = h.records.get(`${model}:${id}`);
  // Honor projection, so omitting a review/fence field cannot pass the test.
  const data = value ? structuredClone(options?.selectionSet
    ? Object.fromEntries(options.selectionSet.filter(key => key in value).map(key => [key, value[key]]))
    : value) : null;
  return { data, errors: h.errors.get(`${model}:${id}`) };
}
async function load() {
  // Observe rejections before advancing timers, including a failed in-flight batch.
  const settled = loadDeliverySource(selection).then(value => ({ value }), error => ({ error }));
  await vi.runAllTimersAsync();
  const result = await settled;
  if ('error' in result) throw result.error;
  return result.value;
}
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date(NOW));
  h.records.clear(); h.rows.clear(); h.errors.clear(); h.reverse = false;
  h.active = { Quote: 0, Carrier: 0 }; h.peak = { Quote: 0, Carrier: 0 };
  h.quote.mockReset().mockImplementation(({ id }, options) => modelRead('Quote', id, options));
  h.carrier.mockReset().mockImplementation(({ id }, options) => modelRead('Carrier', id, options));
  h.account.mockReset().mockImplementation(async ({ id }) => ({ data: structuredClone(h.records.get(`Account:${id}`)) }));
  h.records.set('Account:a1', { id: 'a1', name: 'Synthetic HOA', updatedAt: NOW });
  h.records.set('Carrier:c1', { id: 'c1', name: 'Carrier 1', updatedAt: NOW });
  for (const [i, id] of quoteIds.entries()) h.records.set(`Quote:${id}`, {
    id, accountId: 'a1', carrierId: 'c1', status: 'QUOTED', premium: 1000 + i, commissionPct: 15,
    notes: `Private review note ${id}`, lines: ['Property'], effectiveDate: '2027-01-01', expirationDate: '2028-01-01',
    offerExpiresAt: '2026-12-20', perOccurrenceDeductible: i + 500, blanketLimit: 1_000_000, updatedAt: NOW,
  });
  for (const model of ['ACCOUNT', 'QUOTE', 'CARRIER']) vi.stubEnv(`${model}_TABLE`, model);
  vi.stubEnv('COMMUNICATION_TABLE', 'Communication');
  review();
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

describe('expanded quote terms in proposal source reads', () => {
  it('keeps reviewed expanded coverage terms in the source projection', async () => {
    const quote=h.records.get(`Quote:${quoteIds[0]}`);quote.coverageDetails=JSON.stringify({quoteReference:'CARRIER-2027',terms:{property:{windHail:'2%'}},endorsements:[{title:'Water exclusion',status:'EXCLUDED',explanation:'Recorded exclusion',source:'PRIVATE-SOURCE-MARKER'}]});review();
    const source=await load();expect(source.quoteTerms[quote.id]).toBe(packageTerms(quote));expect(source.quotes.map(q=>q.id)).toContain(quote.id);expect(source.quotes[0].coverageDetails?.terms.property?.windHail).toBe('2%');expect(JSON.stringify(source.quotes)).not.toContain('PRIVATE-SOURCE-MARKER');
  });
  it('rejects retained terms that have not been reviewed after a revision', async () => {
    h.records.get(`Quote:${quoteIds[0]}`).coverageReviewRequired=true;review();
    await expect(load()).rejects.toThrow(/retained terms/);
  });
});
