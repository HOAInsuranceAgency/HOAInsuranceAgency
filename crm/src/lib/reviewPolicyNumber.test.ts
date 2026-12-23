import { beforeEach, expect, it, vi } from 'vitest';
import { reviewPolicyNumber } from './commissions';

const api = vi.hoisted(() => ({ review: vi.fn(), notify: vi.fn() }));
vi.mock('./client', () => ({ client: { mutations: { reviewPolicyNumber: api.review } } }));
vi.mock('./policyNumberUpdates', () => ({ notifyPolicyNumberChange: api.notify }));

const request = { accountId: 'a', policyId: 'p', requestId: 'r', version: 7, evidence: 'See “Declarations”\nPage 1' };
beforeEach(() => vi.resetAllMocks());

it.each(['APPROVE', 'REJECT'] as const)('sends %s as one AWSJSON string with version and evidence', async decision => {
  api.review.mockResolvedValue({ data: JSON.stringify({ ok: true, version: 8 }) });
  const input = { ...request, decision };
  await expect(reviewPolicyNumber(input)).resolves.toMatchObject({ version: 8 });
  expect(api.review).toHaveBeenCalledExactlyOnceWith({ input: JSON.stringify(input) });
  expect(api.notify).toHaveBeenCalledTimes(decision === 'APPROVE' ? 1 : 0);
});

it('does not broadcast an approval when the service rejects a stale review', async () => {
  api.review.mockResolvedValue({ errors: [{ message: 'Refresh the pending policy-number review.' }] });
  await expect(reviewPolicyNumber({ ...request, decision: 'APPROVE' })).rejects.toThrow(/Refresh/);
  expect(api.notify).not.toHaveBeenCalled();
});
