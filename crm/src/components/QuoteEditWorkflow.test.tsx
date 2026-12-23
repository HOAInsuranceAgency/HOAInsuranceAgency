import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Policy, Quote } from '../lib/client';
import { quoteExtractionStorageValues } from '../../../shared/quoteExtractionFields';

const h = vi.hoisted(() => ({ update: vi.fn(), create: vi.fn(), policies: vi.fn(), sync: vi.fn() }));
// Replace the whole API boundary: these regression cases cannot initialize
// Amplify, authentication, monitoring or a real save operation.
vi.mock('../lib/commissions', () => ({ commissionAction: h.sync }));
vi.mock('../lib/client', () => ({
  client: { models: { Quote: { update: h.update, create: h.create }, Policy: { list: h.policies, update: h.update } } },
  LINES_OF_BUSINESS: ['Commercial Property', 'D&O'],
  friendlyError: (error: unknown, fallback: string) => error instanceof Error ? error.message : fallback,
  fmtNum: (value: number | null | undefined) => value == null ? '—' : value.toLocaleString('en-US'),
  normalizePhone: (value: string) => value,
}));
import CoverageForm from './CoverageForm';

const charges = [{ id: 'retained-tax', kind: 'TAX', description: 'Supplier tax', amountCents: 503 }];
const stored = quoteExtractionStorageValues({ quoteReference: 'LOCAL-IMPORT', directorsLimit: '$1,000,000', premium: 100 });
const draft = { id: 'local-quote', status: 'DRAFT', lines: ['D&O'], premium: 100, coverageDetails: JSON.stringify(stored.coverageDetails), passThroughCharges: JSON.stringify(JSON.stringify(charges)) } as Quote;

beforeEach(() => {
  h.sync.mockReset().mockResolvedValue({ ok: true, policyUpdatedAt: 'v2' });
  h.update.mockReset().mockResolvedValue({ data: {} });
  h.create.mockReset().mockResolvedValue({ data: {} });
  h.policies.mockReset().mockResolvedValue({ data: [] });
});

it('opens and saves the imported quote without losing its coverage or fee values', async () => {
  const saved = vi.fn();
  render(<CoverageForm kind="quote" accountId="local-account" carriers={[]} existing={draft} onSaved={saved} onCancel={vi.fn()} />);
  expect(screen.getByLabelText('Carrier quote reference')).toHaveValue('LOCAL-IMPORT');
  expect(screen.getByLabelText('D&O limit')).toHaveValue('$1,000,000');
  expect(screen.getByLabelText('Charge 1 amount')).toHaveValue('5.03');
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save changes' })));
  expect(h.update).toHaveBeenCalledOnce();
  const update = h.update.mock.calls[0][0];
  expect(JSON.parse(update.coverageDetails)).toMatchObject({ quoteReference: 'LOCAL-IMPORT', terms: { directors: { limit: '$1,000,000' } } });
  expect(JSON.parse(update.passThroughCharges)).toEqual(charges);
  expect(saved).toHaveBeenCalledOnce();
});

it.each([{ commissionSetupPending: true }, { commissionSnapshotId: 'policy' }])(
  'keeps imported terms read-only and number changes separate for managed policies %j', async tracking => {
    const policy = {
      id: 'policy', accountId: 'local-account', updatedAt: 'v1', status: 'ACTIVE', policyNumber: 'OLD-1',
      lines: draft.lines, coverageDetails: draft.coverageDetails, passThroughCharges: draft.passThroughCharges,
      ...tracking,
    } as Policy;
    const saved = vi.fn();
    render(<CoverageForm kind="policy" accountId="local-account" carriers={[]} existing={policy}
      linkedNumberEdit={{ policy, saved, refresh: vi.fn() }} onSaved={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByLabelText('Carrier quote reference')).toHaveValue('LOCAL-IMPORT');
    expect(screen.getByLabelText('Carrier quote reference')).toBeDisabled();
    expect(screen.getByLabelText('Charge 1 amount')).toHaveValue('5.03');
    fireEvent.change(screen.getByLabelText('Policy number'), { target: { value: 'NEW-2' } });
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save policy number' })));
    expect(h.sync).toHaveBeenCalledWith('updatePolicyNumber', {
      id: 'policy', accountId: 'local-account', policyUpdatedAt: 'v1', policyNumber: 'NEW-2',
    });
    expect(saved).toHaveBeenCalledWith('NEW-2', 'v2');
    expect(h.update).not.toHaveBeenCalled();
  },
);

it.each([{ coverageDetails: 'unreadable' }, { coverageDetails: 'null' }, { passThroughCharges: JSON.stringify(JSON.stringify([{ ...charges[0], amountCents: -1 }])) }])('keeps unreadable saved terms out of the editable form %j', patch => {
  const cancel = vi.fn();
  render(<CoverageForm kind="quote" accountId="local-account" carriers={[]} existing={{ ...draft, ...patch } as Quote} onSaved={vi.fn()} onCancel={cancel} />);
  expect(screen.getByRole('alert')).toHaveTextContent('No changes were made');
  expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
  expect(screen.queryByLabelText('Carrier quote reference')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(cancel).toHaveBeenCalledOnce();
  expect(h.update).not.toHaveBeenCalled();
  expect(h.create).not.toHaveBeenCalled();
});

it.each([null, undefined])('keeps absent new quote values distinct from invalid saved terms %s', existing => {
  render(<CoverageForm kind="quote" accountId="local-account" carriers={[]} existing={existing as null} onSaved={vi.fn()} onCancel={vi.fn()} />);
  expect(screen.getByRole('button', { name: 'Save quote' })).toBeVisible();
  expect(screen.getByLabelText('Carrier quote reference')).toHaveValue('');
  expect(screen.queryByRole('alert')).toBeNull();
});
