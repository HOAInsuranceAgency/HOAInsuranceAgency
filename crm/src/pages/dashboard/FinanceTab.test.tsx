import { invalidateLiveUpdates } from "../../test/liveUpdates";
import { beforeEach, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const h = vi.hoisted(() => ({
  rows: {} as Record<string, Record<string, unknown>[]>,
  loadAssignments: vi.fn(),
  saveReport: vi.fn(),
}));
vi.mock('../../lib/client', async original => ({
  ...await original<typeof import('../../lib/client')>(),
  client: { models: Object.fromEntries(['Account', 'Invoice', 'InvoiceLine', 'PfLoan', 'Policy', 'PfLoanPayment']
    .map(model => [model, {
      list: vi.fn(async () => ({ data: (h.rows[model] ?? []).map(row => model === 'Invoice' ? { ...row, lines: async () => ({ data: [] }) } : row) })),
      ...(model === 'Policy' ? { listPolicyByBrokerFeeReportingKey: vi.fn(async () => ({ data: h.rows.Policy ?? [] })) } : {}),
    }])) },
}));
vi.mock('../../lib/dashboardAssignments', () => ({ loadAssignments: h.loadAssignments }));
vi.mock('../../lib/packageBrokerFees',()=>({packageFeeRequest:async()=>({packages:[]})}));
vi.mock('../../lib/communications', () => ({ communicationRequest: async (operation: string, input: { policyIds?: string[] }) => {
  if (operation === 'dashboardInterestPage') return { items: h.rows.PfLoanPayment ?? [] };
  if (operation === 'dashboardInvoiceAnchors') return { items: [] };
  if (operation === 'dashboardPolicyAnchors') return { items: [], missingIds: input.policyIds ?? [] };
  throw new Error(`Unexpected read: ${operation}`);
} }));
vi.mock('../../lib/reportDownload', async original => ({
  ...await original<typeof import('../../lib/reportDownload')>(), saveReport: h.saveReport,
}));
import FinanceTab from './FinanceTab';

beforeEach(() => {
  h.rows = {
    Account: [{ id: 'a', name: 'Cypress HOA' }],
    Invoice: [{ id: 'i', accountId: 'a', policyId: 'p', status: 'SENT', number: 'INV-1', stripeLinkAmountCents: 100000 }],
    PfLoan: [{ id: 'l', accountId: 'a', policyId: 'p', status: 'ACTIVE', balance: 800, amountFinanced: 800, paidThrough: 0 }],
    PfLoanPayment: [{ id: 'payment', accountId: 'a', postedAt: new Date().toISOString(), interest: 12.34 }],
  };
  h.loadAssignments.mockReset().mockResolvedValue({
    accounts: h.rows.Account,
    entries: { a: { accountId: 'a', salespersonId: 'sam' } },
    team: [{ userId: 'sam', name: 'Sam Rivera', salesperson: true }],
  });
  h.saveReport.mockReset();
});

it('shows incomplete overlapping A/R and exports the portfolio salesperson', async () => {
  render(<MemoryRouter><FinanceTab /></MemoryRouter>);
  await screen.findByRole('heading', { name: 'A/R aging' });
  expect(screen.getByText('A/R · Known non-billed (incomplete)')).toBeInTheDocument();
  expect(screen.getByText(/Non-billed total is incomplete: 1 financing records/)).toHaveTextContent('$800');
  const portfolio = screen.getByRole('heading', { name: 'Premium finance portfolio' }).closest('.card')! as HTMLElement;
  expect(within(portfolio).getByRole('columnheader', { name: 'Salesperson' })).toBeInTheDocument();
  expect(within(portfolio).getByText('Sam Rivera')).toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'In motion' })).not.toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Interest income by salesperson' })).toBeInTheDocument();
  fireEvent.change(screen.getByRole('combobox', { name: 'Download Premium finance portfolio' }), { target: { value: 'csv' } });
  expect(h.saveReport).toHaveBeenCalledWith(expect.objectContaining({
    sections: expect.arrayContaining([expect.objectContaining({
      title: 'Outstanding financing',
      columns: expect.arrayContaining(['Salesperson']),
      rows: [expect.arrayContaining(['Sam Rivera', 'Review needed; excluded from non-billed A/R'])],
    })]),
  }), expect.any(Object), 'csv');
});

it('shows a failed invoice as outstanding and exports its payment failure status', async () => {
  h.rows.Invoice[0].stripePaymentIntentId = 'pi_failed';
  render(<MemoryRouter><FinanceTab /></MemoryRouter>);
  const row = (await screen.findByText('INV-1')).closest('tr')!;
  expect(within(row).getByText('Payment failed')).toBeVisible();
  expect(within(row).getByText('$1,000')).toBeVisible();
  fireEvent.change(screen.getByRole('combobox', { name: 'Download A/R aging' }), { target: { value: 'csv' } });
  expect(h.saveReport).toHaveBeenCalledWith(expect.objectContaining({
    sections: expect.arrayContaining([expect.objectContaining({
      rows: expect.arrayContaining([expect.arrayContaining(['PAYMENT_FAILED'])]),
    })]),
  }), expect.any(Object), 'csv');
});

it('does not show or export a misleading unassigned report if attribution fails', async () => {
  h.loadAssignments.mockRejectedValue(new Error('Assignments unavailable'));
  render(<MemoryRouter><FinanceTab /></MemoryRouter>);
  expect(await screen.findByText('Assignments unavailable')).toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Premium finance portfolio' })).not.toBeInTheDocument();
  expect(screen.queryByRole('combobox', { name: 'Download Finance summary' })).not.toBeInTheDocument();
});

it('keeps funded cancellations in the portfolio and non-billed debt until reconciled', async () => {
  h.rows.Invoice = [];
  h.rows.PfLoan = [{
    id: 'cancelled', accountId: 'a', policyId: 'p', status: 'CANCELLED', balance: 750,
    amountFinanced: 800, paidThrough: 1, expectedCarrierRefundAt: '2026-10-20',
    stripePaymentMethodId: 'saved-mandate',
  }];
  render(<MemoryRouter><FinanceTab /></MemoryRouter>);
  await screen.findByRole('heading', { name: 'Premium finance portfolio' });
  expect(screen.getByText('A/R · Total non-billed').closest('.stat')).toHaveTextContent('$750');
  expect(screen.getByText('Awaiting refund / reconciliation')).toBeInTheDocument();
  expect(screen.getByText('Stopped')).toBeInTheDocument();
});

it('shows an unsigned combined invoice at its gross amount, then shows only the funded balance', async () => {
  h.rows.Invoice = [{
    id: 'group', accountId: 'a', status: 'SENT', number: 'INV-COMBINED', dueAt: '2000-01-01',
    sourcePricingVersion: 3, groupedFinanceLoanId: 'plan', remittanceCarrierCents: 95000, remittanceCommissionCents: 5000,
  }];
  const plan = { id: 'plan', accountId: 'a', groupedInvoiceId: 'group', groupedPolicyIds: ['p', 'q'], balance: 750 };
  h.rows.PfLoan = [{ ...plan, status: 'QUOTED' }];
  render(<MemoryRouter><FinanceTab /></MemoryRouter>);
  const pending = (await screen.findByText('INV-COMBINED')).closest('tr')!;
  expect(within(pending).getByText('Awaiting financing')).toBeInTheDocument();
  expect(within(pending).getByText('$1,000')).toBeInTheDocument();
  expect(within(pending).queryByText(/overdue/)).toBeNull();

  h.rows.PfLoan = [{ ...plan, status: 'ACTIVE' }];
  await invalidateLiveUpdates();
  await waitFor(() => expect(screen.queryByText('INV-COMBINED')).toBeNull());
  expect(screen.getByText('A/R · Total non-billed').closest('.stat')).toHaveTextContent('$750');
});

it('retains finance data for transient failures but clears denied data through retry', async () => {
  const initial = h.loadAssignments.getMockImplementation()!;
  render(<MemoryRouter><FinanceTab /></MemoryRouter>);
  await screen.findByRole('heading', { name: 'Premium finance portfolio' });
  h.loadAssignments.mockRejectedValueOnce(new Error('Report temporarily unavailable'));
  await invalidateLiveUpdates();
  await screen.findByText(/Report temporarily unavailable/);
  expect(screen.getByText('INV-1')).toBeVisible();
  expect(screen.getByRole('combobox', { name: 'Download Finance summary' })).toBeDisabled();
  h.loadAssignments.mockRejectedValueOnce(Object.assign(new Error('Credentials changed'), { name: 'Unauthorized' }));
  await invalidateLiveUpdates();
  expect(await screen.findByRole('alert')).toHaveTextContent('Credentials changed');
  expect(screen.queryByText('INV-1')).toBeNull();
  expect(screen.queryByRole('heading', { name: 'A/R aging' })).toBeNull();
  expect(screen.queryByRole('combobox', { name: 'Download Finance summary' })).toBeNull();
  let finish!: (value: unknown) => void;
  h.loadAssignments.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(finish).toBeTypeOf('function'));
  expect(screen.getByText('Loading…')).toBeVisible();
  expect(screen.queryByRole('heading', { name: 'A/R aging' })).toBeNull();
  await act(async () => finish(await initial()));
  expect(await screen.findByText('INV-1')).toBeVisible();
});
