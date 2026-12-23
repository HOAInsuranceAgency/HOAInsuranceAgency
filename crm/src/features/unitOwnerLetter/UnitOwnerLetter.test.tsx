import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Policy } from '../../lib/client';
import { letterSources } from './letter';
import UnitOwnerLetter from './UnitOwnerLetter';

const services = vi.hoisted(() => ({
  policy: vi.fn(), request: vi.fn(), upload: vi.fn(), download: vi.fn(), render: vi.fn(),
  relationships: vi.fn(), parties: vi.fn(),
}));
vi.mock('../../lib/client', async () => ({
  client: { models: { Policy: { get: services.policy } } },
  listAllPages: (await import('../../lib/pagination')).listAllPages,
  friendlyError: (e: Error) => e.message,
}));
vi.mock('../../lib/communications', () => ({ communicationRequest: services.request }));
vi.mock('../../lib/relationships', () => ({ loadAccountRelationships: services.relationships, loadPartyIds: services.parties }));
vi.mock('../../lib/storage', () => ({ uploadDocument: services.upload, downloadFile: services.download }));
vi.mock('./pdf', () => ({ renderLetter: services.render }));
vi.mock('../../components/PdfPreview', () => ({ default: () => <p>PDF preview</p> }));

const policy = {
  id: 'property', accountId: 'a', status: 'ACTIVE', lines: ['Commercial Property'], policyNumber: 'P-101',
  updatedAt: '2026-10-01', effectiveDate: '2098-12-01', expirationDate: '2099-12-01',
  issuingCompanyName: 'Example Insurance', blanketLimit: 1000000, replacementCostType: 'RC',
  perOccurrenceDeductible: 15000, coverageDetails: { terms: { property: { schedule: 'Building A' } } },
} as Policy;
const gl = { ...policy, id: 'liability', lines: ['General Liability'], policyNumber: 'GL-102', glEachOccurrence: 1000000, glGeneralAggregate: 2000000 };
const file = new File(['pdf-bytes'], 'Letter.pdf', { type: 'application/pdf' });
const onSaved = vi.fn();
const day = '2026-12-20';

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = vi.fn(() => 'blob:local');
    static revokeObjectURL = vi.fn();
  });
  services.relationships.mockResolvedValue({ relationships: [{ id: 'link1', accountId: 'a', role: 'MANAGER', partyId: 'manager' }] });
  services.parties.mockResolvedValue([{ id: 'manager', name: 'Community Management' }]);
  services.request.mockImplementation(async op => op === 'policyHandoffs' ? { handoffs: [] } : { edit: true });
  services.policy.mockImplementation(async ({ id }) => ({ data: id === gl.id ? gl : policy }));
  services.render.mockResolvedValue(file);
  services.upload.mockResolvedValue({ id: 'doc', name: file.name, s3Key: 'saved/letter.pdf' });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

function open(policies = [policy, gl]) {
  render(<MemoryRouter><UnitOwnerLetter accountId="a" accountName="Maple Grove" today={day}
    sources={letterSources('a', policies, [], day, [])} carriers={[]} onClose={vi.fn()} onSaved={onSaved} /></MemoryRouter>);
}

async function review() {
  const user = userEvent.setup();
  open();
  expect(await screen.findByLabelText('Property manager or association contact')).toHaveValue('Community Management');
  await user.selectOptions(screen.getByLabelText('General liability'), gl.id);
  await user.selectOptions(screen.getByLabelText('Directors and officers'), 'Not provided');
  await user.click(screen.getByRole('button', { name: 'Review PDF' }));
  expect(services.render).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: /Mark unavailable for Sewer/ }));
  await user.click(screen.getByRole('button', { name: 'Review PDF' }));
  return screen.findByRole('button', { name: 'Save PDF to Documents' });
}

it('saves the reviewed bytes once on the property policy, then downloads the saved document', async () => {
  const save = await review();
  expect(services.upload).not.toHaveBeenCalled();
  expect(services.render.mock.calls[0][0].rows[6][1]).toContain('GL-102');
  expect(services.render.mock.calls[0][0].rows[5][1]).toEqual('Not provided');
  fireEvent.click(save);
  fireEvent.click(save);
  expect(await screen.findByRole('status')).toHaveTextContent('Saved to Documents');
  expect(services.upload).toHaveBeenCalledExactlyOnceWith({
    entityType: 'ACCOUNT', entityId: 'a', policyId: 'property', category: 'POLICY_DOC', file,
  });
  expect(services.upload.mock.calls[0][0].file).toBe(file);
  expect(onSaved).toHaveBeenCalledOnce();
  expect(screen.getByRole('link', { name: 'View in Documents' })).toHaveAttribute('href', '/accounts/a?tab=documents&link=policy%3Aproperty');
  await userEvent.click(screen.getByRole('button', { name: 'Download PDF' }));
  expect(services.download).toHaveBeenCalledWith('saved/letter.pdf', { filename: file.name });
});

it('rejects a change to a separate policy between preview and save', async () => {
  const save = await review();
  services.policy.mockImplementation(async ({ id }) => ({ data: id === gl.id ? { ...gl, status: 'CANCELLED' } : policy }));
  await userEvent.click(save);
  expect(await screen.findByRole('alert')).toHaveTextContent('unavailable');
  expect(services.upload).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: 'Download PDF' })).toBeNull();
});

it('checks current document access before saving', async () => {
  const save = await review();
  services.request.mockImplementation(async op => op === 'accountPermissions' ? { edit: false } : { handoffs: [] });
  await userEvent.click(save);
  expect(await screen.findByRole('alert')).toHaveTextContent('permission');
  expect(services.upload).not.toHaveBeenCalled();
});

it('does not show success after a failed upload and keeps the exact preview available for retry', async () => {
  const save = await review();
  services.upload.mockRejectedValueOnce(new Error('Upload failed'));
  await userEvent.click(save);
  expect(await screen.findByRole('alert')).toHaveTextContent('Upload failed');
  expect(onSaved).not.toHaveBeenCalled();
  await userEvent.click(save);
  await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
  expect(services.render).toHaveBeenCalledOnce();
});

it('resets letter fields on property change and leaves ambiguous management contacts blank', async () => {
  services.relationships.mockResolvedValue({ relationships: ['m1','m2'].map(partyId => ({ id: 'link-' + partyId, partyId, role: 'MANAGER', accountId: 'a' })) });
  open([policy, { ...policy, id: 'other', policyNumber: 'P-202', perOccurrenceDeductible: 20000 }]);
  const selector = screen.getByLabelText('Property policy');
  await userEvent.selectOptions(selector, 'property');
  expect(await screen.findByLabelText('Property manager or association contact')).toHaveValue('');
  fireEvent.change(screen.getByLabelText('Sewer or drain backup'), { target: { value: 'First policy only' } });
  await userEvent.selectOptions(selector, 'other');
  expect(screen.getByLabelText('Standard property deductible')).toHaveValue('$20,000');
  expect(screen.getByLabelText('Sewer or drain backup')).toHaveValue('');
});

it('keeps keyboard focus inside the confirmation after saving and removes the editor', async () => {
  const user = userEvent.setup();
  await user.click(await review());
  const download = await screen.findByRole('button', { name: 'Download PDF' });
  const close = screen.getByRole('button', { name: 'Close' });
  expect(screen.queryByText('Review PDF')).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'View in Documents' })).toHaveFocus();
  await user.tab();
  expect(download).toHaveFocus();
  await user.tab();
  expect(close).toHaveFocus();
  await user.tab({ shift: true });
  expect(download).toHaveFocus();
});

it('prefills one current manager pinned to multiple pages', async () => {
  const pinned = { id: 'link1', accountId: 'a', role: 'MANAGER', partyId: 'manager' };
  services.relationships.mockResolvedValueOnce({ relationships: [pinned], nextToken: 'more' })
    .mockResolvedValueOnce({ relationships: [{ ...pinned }] });
  open();
  expect(await screen.findByLabelText('Property manager or association contact')).toHaveValue('Community Management');
  expect(services.relationships).toHaveBeenLastCalledWith('a', 'more');
  expect(services.parties).toHaveBeenCalledExactlyOnceWith(['manager']);
});

it('requires missing separate policy fields and carries the reviewed answers through editing', async () => {
  const user = userEvent.setup();
  open([policy, { ...gl, policyNumber: 'bound-internal', issuingCompanyName: null, effectiveDate: null, expirationDate: null }]);
  await user.selectOptions(await screen.findByLabelText('General liability'), gl.id);
  await user.selectOptions(screen.getByLabelText('Directors and officers'), 'Not provided');
  await user.click(screen.getByRole('button', { name: /Mark unavailable for Sewer/ }));
  await user.click(screen.getByRole('button', { name: 'Review PDF' }));
  expect(services.render).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('General liability insurer'), { target: { value: 'Other Insurance' } });
  fireEvent.change(screen.getByLabelText('General liability policy number'), { target: { value: 'GL-999' } });
  await user.click(screen.getByRole('button', { name: /Mark unavailable for General liability effective date/ }));
  fireEvent.change(screen.getByLabelText('General liability expiration date'), { target: { value: '2099-06-01' } });
  await user.click(screen.getByRole('button', { name: 'Review PDF' }));
  await user.click(await screen.findByRole('button', { name: 'Edit details' }));
  expect(screen.getByLabelText('General liability policy number')).toHaveValue('GL-999');
  expect(services.render.mock.calls[0][0].rows[6][1]).toContain('Other Insurance · GL-999 · Effective date not provided · Expires 2099-06-01');
});

it('rechecks the manually supplied expiration if a preview is open overnight', async () => {
  const user = userEvent.setup();
  const legacy = { ...policy, expirationDate: null };
  vi.setSystemTime(new Date('2098-12-02T16:00:00Z'));
  services.policy.mockResolvedValue({ data: legacy });
  open([legacy]);
  fireEvent.change(await screen.findByLabelText('Expiration date'), { target: { value: '2098-12-03' } });
  await user.selectOptions(screen.getByLabelText('General liability'), 'Not provided');
  await user.selectOptions(screen.getByLabelText('Directors and officers'), 'Not provided');
  await user.click(screen.getByRole('button', { name: /Mark unavailable for Sewer/ }));
  await user.click(screen.getByRole('button', { name: 'Review PDF' }));
  const save = await screen.findByRole('button', { name: 'Save PDF to Documents' });
  vi.setSystemTime(new Date('2098-12-03T16:00:00Z'));
  await user.click(save);
  expect(await screen.findByRole('alert')).toHaveTextContent(/expired/);
  expect(services.upload).not.toHaveBeenCalled();
});
