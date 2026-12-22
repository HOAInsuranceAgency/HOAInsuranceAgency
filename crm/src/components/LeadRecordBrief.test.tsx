import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { liveUpdates } from '../lib/liveUpdates';
const h = vi.hoisted(() => ({ request: vi.fn(), activity: vi.fn() }));
vi.mock('../lib/communications', () => ({ communicationRequest: h.request }));
vi.mock('aws-amplify/data', () => ({ generateClient: () => ({ models: { Activity: { listActivityByEntityIdAndOccurredAt: h.activity } } }) }));
vi.mock('../lib/useAgencyDay', () => ({ useAgencyDay: () => '2026-12-07' }));
import LeadRecordBrief from './LeadRecordBrief';
const context = { workflow: { disposition: 'ACTIVE', leadProgress: 'NEW' }, communications: [], issues: [], team: [], tasks: [] };
beforeEach(() => {
  vi.clearAllMocks(); h.request.mockResolvedValue(context); h.activity.mockResolvedValue({ data: [] });
});
it('prioritizes overdue follow-up and opens the existing activity workspace', async () => {
  h.request.mockResolvedValue({ ...context, snooze: { followUpOn: '2026-12-04', note: 'Call the board president' } });
  const navigate = vi.fn(); render(<LeadRecordBrief accountId="a" onNavigate={navigate} />);
  expect(await screen.findByRole('heading', { name: 'Follow-up is overdue' })).toBeVisible();
  expect(screen.getByText('Call the board president')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Review follow-up' }));
  expect(navigate).toHaveBeenCalledWith('activity');
  expect(h.request.mock.calls.every(([operation]) => operation === 'context')).toBe(true);
});
it('shows the action saved in Front alongside its note when the follow-up is due', async () => {
  h.request.mockResolvedValue({ ...context, snooze: { followUpOn: '2026-12-07', action: 'Call the manager', note: 'Ask for loss runs' } });
  render(<LeadRecordBrief accountId="a" onNavigate={vi.fn()} />);
  expect(await screen.findByText('Call the manager · Ask for loss runs')).toBeVisible();
});
it('shows newest communications and record changes without duplicating notes or exposing internal reports', async () => {
  h.request.mockResolvedValue({ ...context, communications: [
    { id: 'note', at: '2026-12-07T14:00:00Z', channel: 'NOTE', direction: 'INTERNAL', text: 'Board asked for a call' },
    { id: 'report', at: '2026-12-07T16:00:00Z', channel: 'EMAIL', internalReport: true, subject: 'Payroll report' },
  ] });
  h.activity.mockResolvedValue({ data: [
    { id: 'change', occurredAt: '2026-12-07T15:00:00Z', summary: 'Renewal date updated', actorName: 'Alex' },
    { id: 'note-audit', occurredAt: '2026-12-07T14:00:00Z', summary: 'Internal note added' },
  ] });
  render(<LeadRecordBrief accountId="a" onNavigate={vi.fn()} />);
  await screen.findByText('Renewal date updated');
  expect(screen.getAllByRole('listitem').map(item => item.textContent)).toEqual([expect.stringContaining('Renewal date updated'), expect.stringContaining('Board asked for a call')]);
  expect(screen.queryByText('Payroll report')).not.toBeInTheDocument();
  expect(screen.queryByText('Internal note added')).not.toBeInTheDocument();
});
it('does not claim an empty history or recommend a step when reads fail, and retries safely', async () => {
  h.request.mockRejectedValueOnce(new Error('Summary unavailable')); h.activity.mockRejectedValueOnce(new Error('History unavailable'));
  render(<LeadRecordBrief accountId="a" onNavigate={vi.fn()} />);
  await screen.findByRole('button', { name: 'Retry summary' });
  expect(screen.queryByText(/No activity available/)).not.toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Make the first contact' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Retry summary' }));
  fireEvent.click(screen.getByRole('button', { name: 'Retry record updates' }));
  expect(await screen.findByRole('heading', { name: 'Make the first contact' })).toBeVisible();
  await screen.findByText(/No activity available/);
});
it('withdraws stale next-step guidance when a background refresh fails', async () => {
  const stop = liveUpdates.start('brief-test');
  try {
    render(<LeadRecordBrief accountId="a" onNavigate={vi.fn()} />);
    await screen.findByRole('heading', { name: 'Make the first contact' });
    h.request.mockRejectedValue(new Error('Refresh unavailable'));
    act(() => liveUpdates.invalidate(['CRM']));
    await screen.findByRole('button', { name: 'Retry summary' });
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Make the first contact' })).not.toBeInTheDocument());
  } finally { stop(); }
});
