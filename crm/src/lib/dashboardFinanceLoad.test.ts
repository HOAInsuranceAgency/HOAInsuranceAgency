import { beforeEach, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({
  invoiceList: vi.fn(), loanList: vi.fn(), feePolicies: vi.fn(), request: vi.fn(), assignments: vi.fn(), forbidden: vi.fn(), packages:vi.fn(),
}));
vi.mock('./client', async () => ({
  listAllPages: (await import('../../../shared/pagination')).listAllPages,
  client: { models: {
    Invoice: { list: h.invoiceList }, PfLoan: { list: h.loanList },
    PfLoanPayment: { list: h.forbidden }, Policy: { list: h.forbidden, listPolicyByBrokerFeeReportingKey: h.feePolicies },
    InvoiceLine: { list: h.forbidden }, Account: { list: h.forbidden },
  } },
}));
vi.mock('./communications', () => ({ communicationRequest: h.request }));
vi.mock('./dashboardAssignments', () => ({ loadAssignments: h.assignments }));
vi.mock('./packageBrokerFees',()=>({packageFeeRequest:h.packages}));
import { loadFinanceDashboard, loadFinancePolicyAnchors, loadFinanceInvoiceAnchors, loadFinanceBrokerFeePolicies, loadRecentFinanceInterest } from './dashboardFinanceLoad';

beforeEach(() => {
  for (const mock of Object.values(h)) mock.mockReset();
  h.forbidden.mockRejectedValue(new Error('Whole-history/table read is forbidden'));
  h.invoiceList.mockResolvedValue({ data: [] });
  h.loanList.mockResolvedValue({ data: [] });
  h.feePolicies.mockResolvedValue({ data: [] });
  h.packages.mockResolvedValue({packages:[]});
  h.assignments.mockResolvedValue({ entries: {}, team: [], accounts: [] });
});

it('uses a fixed indexed window across pages, including paid/removed-loan receipts', async () => {
  const asOf = new Date('2026-09-30T16:00:00.000Z');
  const receipt = { id: 'old-loan-payment', accountId: 'a', postedAt: asOf.toISOString(), interest: 6 };
  h.request.mockResolvedValueOnce({ items: [receipt], nextToken: 'page-2' }).mockResolvedValueOnce({ items: [receipt] });
  expect(await loadRecentFinanceInterest(asOf)).toEqual([receipt]);
  expect(h.request.mock.calls).toEqual([
    ['dashboardInterestPage', { from: '2026-08-31T16:00:00.000Z', to: '2026-09-30T16:00:00.000Z' }],
    ['dashboardInterestPage', { from: '2026-08-31T16:00:00.000Z', to: '2026-09-30T16:00:00.000Z', nextToken: 'page-2' }],
  ]);
  expect(h.forbidden).not.toHaveBeenCalled();
});

it('fails a broken/repeating page instead of showing partial income', async () => {
  h.request.mockResolvedValue({ items: [], nextToken: 'same-page' });
  await expect(loadRecentFinanceInterest(new Date())).rejects.toThrow('did not advance');
  h.request.mockReset().mockResolvedValueOnce({ items: [], nextToken: 'next' }).mockRejectedValueOnce(new Error('Read failed'));
  await expect(loadRecentFinanceInterest(new Date())).rejects.toThrow('Read failed');
});

it('reads every fee-only index page, including retained cancelled fees, without scanning policy history', async () => {
  const active = { id: 'active-fee', accountId: 'a', brokerFee: 500, brokerFeeCollected: 500, brokerFeeRefunded: 0, status: 'ACTIVE' };
  const cancelled = { id: 'retained-fee', accountId: 'b', brokerFee: 200, brokerFeeCollected: 200, brokerFeeRefunded: 50, status: 'CANCELLED' };
  h.feePolicies.mockResolvedValueOnce({ data: [active], nextToken: 'fee-page-2' }).mockResolvedValueOnce({ data: [cancelled] });
  h.request.mockResolvedValue({ items: [] });
  const result = await loadFinanceDashboard();
  expect(result.brokerFeePolicies).toEqual([active, cancelled]);
  expect(h.feePolicies.mock.calls).toEqual([
    [{ brokerFeeReportingKey: 'BROKER_FEE' }, { nextToken: undefined, selectionSet: ['id', 'accountId', 'brokerFee', 'brokerFeeCollected', 'brokerFeeRefunded', 'status'] }],
    [{ brokerFeeReportingKey: 'BROKER_FEE' }, { nextToken: 'fee-page-2', selectionSet: ['id', 'accountId', 'brokerFee', 'brokerFeeCollected', 'brokerFeeRefunded', 'status'] }],
  ]);
  expect(h.assignments).toHaveBeenCalledWith(['a', 'b']);
  expect(h.forbidden).not.toHaveBeenCalled();
});

it('rejects incomplete or repeating fee-index pages instead of publishing partial fee totals', async () => {
  const policy = { id: 'fee', accountId: 'a', brokerFee: 500 };
  h.feePolicies.mockResolvedValueOnce({ data: [policy], nextToken: 'next' }).mockResolvedValueOnce({ data: [], errors: [{ message: 'Fee index unavailable' }] });
  await expect(loadFinanceBrokerFeePolicies()).rejects.toThrow('Fee index unavailable');
  h.feePolicies.mockReset().mockResolvedValueOnce({ data: [policy], nextToken: 'next' }).mockRejectedValueOnce(new Error('Fee index read failed'));
  await expect(loadFinanceBrokerFeePolicies()).rejects.toThrow('Fee index read failed');
  h.feePolicies.mockReset().mockResolvedValue({ data: [], nextToken: 'same-page' });
  await expect(loadFinanceBrokerFeePolicies()).rejects.toThrow('did not advance');
  expect(h.feePolicies).toHaveBeenCalledTimes(2);
  expect(h.forbidden).not.toHaveBeenCalled();
});

it('preserves GraphQL authorization classification on the final broker-fee index page', async () => {
  h.feePolicies.mockResolvedValueOnce({ data: [{ id: 'fee', accountId: 'a', brokerFee: 500 }], nextToken: 'final' })
    .mockResolvedValueOnce({ data: [], errors: [{ message: 'Access revoked', errorType: 'Unauthorized' }] });
  await expect(loadFinanceBrokerFeePolicies()).rejects.toMatchObject({ name: 'Unauthorized' });
  expect(h.feePolicies).toHaveBeenCalledTimes(2);
});

it('reads batched line anchors only for open invoices on outstanding-loan accounts and fetches referenced policy anchors', async () => {
  const relatedLines = vi.fn().mockRejectedValue(new Error('Per-invoice relation reads are forbidden'));
  const unrelatedLines = vi.fn().mockRejectedValue(new Error('Unrelated lines must not load'));
  h.invoiceList.mockResolvedValue({ data: [
    { id: 'relevant', accountId: 'a', policyId: 'invoice-policy', status: 'SENT', lines: relatedLines },
    { id: 'unrelated', accountId: 'b', status: 'PROCESSING', lines: unrelatedLines },
    { id: 'history', accountId: 'a', status: 'PAID', lines: unrelatedLines },
  ] });
  h.loanList.mockResolvedValue({ data: [
    { id: 'live', accountId: 'a', policyId: 'loan-policy', status: 'ACTIVE', balance: 100 },
    { id: 'offer', accountId: 'c', policyId: 'offer-policy', status: 'QUOTED', balance: 100 },
  ] });
  h.request.mockImplementation(async (operation, input) => {
    if (operation === 'dashboardInterestPage') return { items: [{ id: 'orphan-receipt', accountId: 'd', interest: 7, postedAt: input.to }] };
    if (operation === 'dashboardInvoiceAnchors') return input.nextToken
      ? { items: [{ id: 'line-2', invoiceId: 'relevant', policyId: 'line-policy-2' }] }
      : { items: [{ id: 'line-1', invoiceId: 'relevant', policyId: 'line-policy' }], nextToken: 'lines-2' };
    return { items: input.policyIds.map((id: string) => ({ id, accountId: 'a', quoteId: `quote-${id}` })), missingIds: [] };
  });
  h.assignments.mockResolvedValue({ entries: {}, team: [], accounts: [{ id: 'a', name: 'Account A' }] });
  const result = await loadFinanceDashboard();
  expect(relatedLines).not.toHaveBeenCalled();
  expect(h.request.mock.calls.filter(([operation]) => operation === 'dashboardInvoiceAnchors')).toEqual([
    ['dashboardInvoiceAnchors', { invoiceIds: ['relevant'] }],
    ['dashboardInvoiceAnchors', { invoiceIds: ['relevant'], nextToken: 'lines-2' }],
  ]);
  expect(unrelatedLines).not.toHaveBeenCalled();
  expect(h.request.mock.calls.find(([operation]) => operation === 'dashboardPolicyAnchors')?.[1].policyIds)
    .toEqual(['loan-policy', 'invoice-policy', 'line-policy', 'line-policy-2']);
  expect(h.assignments).toHaveBeenCalledWith(['a', 'b', 'd']);
  expect(result.accounts).toEqual([{ id: 'a', name: 'Account A' }]);
  expect(result.invoiceLines).toHaveLength(2);
  expect(h.forbidden).not.toHaveBeenCalled();
  expect(h.invoiceList).toHaveBeenCalledWith(expect.objectContaining({ filter: { or: [{ status: { eq: 'SENT' } }, { status: { eq: 'PROCESSING' } }] } }));
  expect(h.loanList).toHaveBeenCalledWith(expect.objectContaining({
    filter: { or: [{ status: { ne: 'PAID' } }, { groupedInvoiceId: { attributeExists: true } }] },
  }));
});

it('deduplicates and bounds policy batches without dropping later pages', async () => {
  h.request.mockImplementation(async (_operation, input) => ({
    items: input.policyIds.filter((id: string) => id !== 'p-250').map((id: string) => ({ id, accountId: 'a' })),
    missingIds: input.policyIds.includes('p-250') ? ['p-250'] : [],
  }));
  const ids = Array.from({ length: 251 }, (_, n) => `p-${n}`);
  expect(await loadFinancePolicyAnchors([...ids, ids[0]])).toHaveLength(250);
  expect(h.request.mock.calls.map(([, input]) => input.policyIds.length)).toEqual([100, 100, 51]);
  h.request.mockResolvedValue({ items: [], missingIds: [] });
  await expect(loadFinancePolicyAnchors(['p'])).rejects.toThrow('incomplete');
});

it('loads a large invoice set in batches rather than one request per invoice', async () => {
  h.request.mockImplementation(async (_operation, input) => ({
    items: input.invoiceIds.map((invoiceId: string) => ({ id: `line-${invoiceId}`, invoiceId, policyId: `policy-${invoiceId}` })),
  }));
  const ids = Array.from({ length: 251 }, (_, n) => `invoice-${n}`);
  const result = await loadFinanceInvoiceAnchors([...ids, ids[0]]);
  expect(result).toHaveLength(251);
  expect(new Set(result.map(line => line.invoiceId))).toEqual(new Set(ids));
  expect(h.request).toHaveBeenCalledTimes(11);
  expect(h.request.mock.calls.map(([, input]) => input.invoiceIds.length)).toEqual([...Array(10).fill(25), 1]);
  expect(h.request.mock.calls.every(([operation]) => operation === 'dashboardInvoiceAnchors')).toBe(true);
  expect(h.forbidden).not.toHaveBeenCalled();
});

it('requires every invoice-anchor page to complete before reporting absence', async () => {
  const line = { id: 'line', invoiceId: 'invoice', policyId: 'policy' };
  h.request.mockResolvedValueOnce({ items: [line], nextToken: 'page-2' }).mockRejectedValueOnce(new Error('Page unavailable'));
  await expect(loadFinanceInvoiceAnchors(['invoice'])).rejects.toThrow('Page unavailable');
  h.request.mockReset().mockResolvedValue({ items: [], nextToken: 'same-page' });
  await expect(loadFinanceInvoiceAnchors(['invoice'])).rejects.toThrow('did not advance');
  h.request.mockReset().mockResolvedValue({ items: [{ ...line, invoiceId: 'other-invoice' }] });
  await expect(loadFinanceInvoiceAnchors(['invoice'])).rejects.toThrow('incomplete');
  h.request.mockReset().mockResolvedValueOnce({ items: [line], nextToken: 'page-2' }).mockResolvedValueOnce({ items: [line] });
  expect(await loadFinanceInvoiceAnchors(['invoice'])).toEqual([{ invoiceId: 'invoice', policyId: 'policy' }]);
});
