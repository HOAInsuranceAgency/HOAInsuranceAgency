import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({ request: vi.fn(), copy: vi.fn(), edit: true }));
vi.mock('../lib/communications', () => ({ communicationRequest: h.request }));
vi.mock('./AccountPermissions', () => ({ useAccountPermissions: () => ({ edit: h.edit }) }));
import DocumentUploadLink from './DocumentUploadLink';
import { liveUpdates } from '../lib/liveUpdates';
const snapshot = { version: 1, portal: { id: 'p', url: 'https://example.test/documents/?t=private-token', expiresAt: '2099-01-01T00:00:00Z', expired: false, revoked: false, full: false } };
beforeEach(() => { vi.resetAllMocks(); h.edit = true; h.request.mockResolvedValue(snapshot); h.copy.mockResolvedValue(undefined); Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: h.copy } }); });
it('copies the existing link without renewing or sending it', async () => {
  render(<DocumentUploadLink accountId="a" />);
  fireEvent.click(await screen.findByRole('button', { name: 'Copy document upload link' }));
  await screen.findByText('Document upload link copied.');
  expect(h.copy).toHaveBeenCalledWith(snapshot.portal.url);
  expect(h.request).toHaveBeenCalledTimes(1);
});
it('renews only on an explicit action and keeps failures retryable', async () => {
  h.request.mockResolvedValueOnce(snapshot).mockRejectedValueOnce(new Error('Refresh before renewing')).mockResolvedValue(snapshot);
  render(<DocumentUploadLink accountId="a" />);
  fireEvent.click(await screen.findByRole('button', { name: 'Renew for 60 days' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Refresh before renewing');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Renew for 60 days' })).toBeEnabled());
  expect(h.request).toHaveBeenLastCalledWith('renewDocumentUploadLink', { accountId: 'a', portalId: 'p', version: 1 }, true);
});
it('does not offer renewal to a read-only user', async () => {
  h.edit = false; render(<DocumentUploadLink accountId="a" />);
  expect(await screen.findByRole('button', { name: 'Copy document upload link' })).toBeEnabled();
  expect(screen.queryByRole('button', { name: 'Renew for 60 days' })).not.toBeInTheDocument();
});

afterEach(() => vi.useRealTimers());
it('disables an expired link while the screen stays open, without sending or renewing', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2027-01-01T12:00:00Z'));
  h.request.mockResolvedValue({ ...snapshot, portal: { ...snapshot.portal, expiresAt: '2027-01-01T12:01:00Z' } });
  render(<DocumentUploadLink accountId="a" />);
  await act(async () => { await Promise.resolve(); });
  const copy = screen.getByRole('button', { name: 'Copy document upload link' });
  expect(copy).toBeEnabled();
  fireEvent.click(copy);
  await act(async () => { await Promise.resolve(); });
  expect(screen.getByText('Document upload link copied.')).toBeVisible();
  await act(async () => { vi.advanceTimersByTime(60_001); });
  expect(copy).toBeDisabled();
  expect(screen.queryByText('Document upload link copied.')).not.toBeInTheDocument();
  expect(screen.getByText(/^Expired:/)).toBeVisible();
  fireEvent.click(copy);
  expect(h.copy).toHaveBeenCalledTimes(1);
  expect(h.request).toHaveBeenCalledTimes(1);
});

it('blocks stale link actions after a failed background refresh until a successful retry', async () => {
  const stop = liveUpdates.start('document-link-refresh-test');
  try {
    render(<DocumentUploadLink accountId="a" />);
    const copy = await screen.findByRole('button', { name: 'Copy document upload link' });
    h.request.mockRejectedValueOnce(new Error('Network unavailable'));
    act(() => liveUpdates.invalidate(['CRM']));
    expect(await screen.findByRole('alert')).toHaveTextContent('Upload link details could not refresh');
    expect(copy).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Renew for 60 days' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Retry upload link' }));
    await waitFor(() => expect(copy).toBeEnabled());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(h.copy).not.toHaveBeenCalled();
    expect(h.request.mock.calls.every(call => call[0] === 'documentUploadLink')).toBe(true);
  } finally { stop(); }
});
it('rechecks expiry at copy time if the browser has not yet run its expiration timer', async () => {
  render(<DocumentUploadLink accountId="a" />);
  const copy = await screen.findByRole('button', { name: 'Copy document upload link' });
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse(snapshot.portal.expiresAt) + 1);
  try {
    fireEvent.click(copy);
    expect(await screen.findByRole('alert')).toHaveTextContent('This link has expired');
    expect(h.copy).not.toHaveBeenCalled();
    expect(copy).toBeDisabled();
  } finally { clock.mockRestore(); }
});
