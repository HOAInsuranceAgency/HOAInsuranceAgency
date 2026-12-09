// @vitest-environment node
import { expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({ account: vi.fn(), rows: vi.fn() }));
vi.mock('../../amplify/functions/communications/businessDeliverySources', () => ({ deliveryId: (v: string) => v, deliveryAccount: h.account }));
vi.mock('../../amplify/functions/communications/workflow', () => ({ accountRows: h.rows }));
import { quoteExtractionHistory } from '../../amplify/functions/communications/quoteExtractionHistory';
it('uses only the requested account and does not return the private previous quote snapshot', async () => {
  h.rows.mockResolvedValue([{ id: 'r', data: { quoteId: 'q', documentId: 'd', documentName: 'Offer.pdf', sourceVersion: 'hash', actor: 'rep', confirmedAt: '2026-12-01T15:00:00Z', offer: { id: 'o', label: 'Option 1', evidence: [{ page: 4, excerpt: 'Premium: $1000' }], warnings: [] }, values: { premium: 1000 }, previousValues: { premium: 900 }, previousQuote: { commissionPct: 25, notes: 'PRIVATE' } } }]);
  const result = await quoteExtractionHistory({ accountId: 'a' });
  expect(h.account).toHaveBeenCalledWith('a');
  expect(h.rows).toHaveBeenCalledWith('a', 'QUOTE_EXTRACTION_REVIEW');
  expect(result.history[0]).toMatchObject({ previousValues: { premium: 900 }, values: { premium: 1000 } });
  expect(JSON.stringify(result)).not.toContain('PRIVATE');
  expect(result.history[0]).not.toHaveProperty('previousQuote');
});
