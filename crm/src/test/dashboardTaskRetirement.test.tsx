import { beforeEach, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
const h = vi.hoisted(() => ({ list: vi.fn(), retiredTasks: vi.fn() }));
vi.mock('../lib/packageBrokerFees',()=>({packageFeeRequest:async()=>({packages:[]})}));
vi.mock('../lib/client', async original => ({
  ...await original<typeof import('../lib/client')>(),
  client: { models: Object.fromEntries([
    ...['Account', 'Quote', 'Policy', 'Carrier', 'Invoice', 'PfLoan', 'InvoiceLine', 'PfLoanPayment'].map(name => [name, { list: h.list, listAccountByStageAndName: h.list, listPolicyByBrokerFeeReportingKey: h.list }]),
    ['MarketingTask', { list: h.retiredTasks }],
  ]) },
}));
vi.mock('../lib/communications', () => ({ communicationRequest: async (operation: string) => {
  if (operation === 'team') return { team: [] };
  if (['dashboardInterestPage', 'dashboardLeadPlansPage', 'dashboardOpenQuotesPage', 'dashboardBoundPoliciesPage', 'dashboardQuotesPage', 'dashboardInvoiceAnchors'].includes(operation)) return { items: [] };
  if (operation === 'dashboardQuoteStates') return { items: [], missingIds: [] };
  if (operation === 'dashboardAssignments') return { items: [], accounts: [] };
  throw new Error(`Unexpected dashboard operation: ${operation}`);
} }));
import PerformanceTab from '../pages/dashboard/PerformanceTab';
import LeadsTab from '../pages/dashboard/LeadsTab';
import FinanceTab from '../pages/dashboard/FinanceTab';
beforeEach(() => { h.list.mockReset().mockResolvedValue({ data: [] }); h.retiredTasks.mockReset().mockRejectedValue(new Error('Retired task storage must not be read')); });
it.each([PerformanceTab, LeadsTab, FinanceTab])('loads %s without querying retired task storage', async Component => {
  render(<MemoryRouter><Component /></MemoryRouter>);
  await screen.findByText(/^Updated /);
  expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull();
  expect(h.list).toHaveBeenCalled();
  expect(h.retiredTasks).not.toHaveBeenCalled();
  expect(screen.queryByText(/task open|tasks open|Window missed|Submit by/)).toBeNull();
});
