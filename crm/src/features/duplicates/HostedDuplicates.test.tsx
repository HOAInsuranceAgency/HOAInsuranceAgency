import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useEffect } from 'react';
import { blank, type Review } from './model';
import { call, changedEvent } from './service';
import { AddAccount, ReviewData } from './ReviewTools';
import { CheckPanel } from './checks';
import { useDuplicates } from './integration';
import { HostedDuplicates } from './HostedDuplicates';

const mocks = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('../../lib/client', () => ({ client: {} }));
vi.mock('../../lib/communications', () => ({ communicationRequest: mocks.request }));

const account = {
  ...blank(),
  name: 'Fictional Arbor Place',
  address: '15 Arboretum Road',
  stage: 'CLIENT' as const,
  id: 'example',
  version: 1,
};
const save = vi.fn();
function Example() {
  const duplicates = useDuplicates();
  const values = { name: 'Fictional Abor Place', leadSource: 'PHONE' };
  return duplicates ? (
    <>
      {duplicates.notice}
      {duplicates.check(undefined, values, 'new-test-session')}
      <button onClick={() => void duplicates.beforeCreate(values, '', 'new-test-session').then(save)}>
        Create
      </button>
    </>
  ) : (
    <p>Standard CRM</p>
  );
}
const mount = () =>
  render(
    <MemoryRouter initialEntries={['/leads/new']}>
      <HostedDuplicates>
        <Example />
      </HostedDuplicates>
    </MemoryRouter>,
  );
function respond(reason: 'name' | 'fein') {
  mocks.request.mockImplementation(async (operation, request, write) => {
    expect(operation).toBe('duplicateReview');
    expect(write).toBe(true);
    if (request.op === 'summary') return { result: { reviews: [], flagged: [], accounts: [account] } };
    if (request.op === 'check')
      return {
        result: {
          changed: true,
          proof: 'test-proof',
          matches: [
            {
              reason,
              priority: reason === 'fein' ? 'blocked' : 'likely',
              record: account,
              token: 'fictional',
              basis: 'Test match',
            },
          ],
        },
      };
    if (request.op === 'propose') return { result: { message: 'Sent to the Owner' } };
    if (request.op === 'report')
      return { result: { blocked: true, message: 'FEIN already belongs to another account.' } };
    throw Error('Unexpected operation');
  });
}
beforeEach(() => {
  mocks.request.mockReset();
  save.mockReset();
});
afterEach(() => {
  vi.unstubAllEnvs();
});
it('does not run duplicate operations in a read-only migration preview', () => {
  vi.stubEnv('VITE_HOA_MIGRATION_PREVIEW', 'true');

  mount();
  expect(screen.getByText('Standard CRM')).toBeInTheDocument();
  expect(mocks.request).not.toHaveBeenCalled();
});
it('opens the comparison, sends a proposal, and requires confirmation before saving separately', async () => {
  respond('name');
  mount();
  fireEvent.click(await screen.findByRole('button', { name: account.name }));
  const dialog = within(await screen.findByRole('dialog'));
  expect(dialog.getByText(/Merging is disabled/)).toBeInTheDocument();
  fireEvent.click(dialog.getByRole('button', { name: 'Submit for Owner review' }));
  expect(await screen.findByText('Sent to the Owner')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Create' }));
  const warning = within(await screen.findByRole('dialog'));
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(warning.getByRole('button', { name: 'Create separate lead' }));
  await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({ proof: 'test-proof' })));
});
it('reports a duplicate FEIN and never offers a bypass', async () => {
  respond('fein');
  mount();
  fireEvent.click(screen.getByRole('button', { name: 'Create' }));
  const blocked = within(await screen.findByRole('dialog'));
  expect(blocked.getByText('FEIN already belongs to another account.')).toBeInTheDocument();
  expect(blocked.queryByText('Create separate lead')).toBeNull();
  fireEvent.click(blocked.getByRole('button', { name: 'Return to editing' }));
  await waitFor(() => expect(save).toHaveBeenCalledWith(null));
});

it('fetches visible badges once without broadcasting any change until a write', async () => {
  function Badges() {
    const duplicates = useDuplicates();
    const watch = duplicates?.watchAccounts;
    useEffect(() => watch?.(['example']), [watch]);
    return <p>{duplicates?.flagged.has('example') ? 'Flagged' : 'Waiting'}</p>;
  }
  const notify = vi.fn();
  window.addEventListener(changedEvent, notify);
  try {
    mocks.request
      .mockResolvedValueOnce({ result: ['example'] })
      .mockRejectedValueOnce(new Error('Unexpected repeat read'));
    const view = render(
      <MemoryRouter initialEntries={['/clients']}>
        <HostedDuplicates>
          <Badges />
        </HostedDuplicates>
      </MemoryRouter>,
    );
    expect(await screen.findByText('Flagged')).toBeInTheDocument();
    expect(mocks.request).toHaveBeenCalledTimes(1);
    expect(mocks.request).toHaveBeenCalledWith('duplicateReview', { op: 'flags', ids: ['example'] }, true);
    expect(notify).not.toHaveBeenCalled();
    view.unmount();
    mocks.request.mockReset().mockResolvedValue({ result: {} });
    await call({ op: 'scan' });
    expect(notify).toHaveBeenCalledTimes(1);
  } finally {
    window.removeEventListener(changedEvent, notify);
  }
});

it('lets an Owner page beyond the loaded review, fetch a third account and submit its current version', async () => {
  const a = { ...account, stage: 'CLIENT' as const },
    b = { ...a, id: 'b', name: 'Second' },
    c = { ...a, id: 'third', name: 'Other Fictional Account', version: 33 };
  const review = { id: 'pair', a, b, version: 3, status: 'Pending', reason: 'both' } as Review;
  const added = vi.fn();
  mocks.request.mockImplementation(async (op, input) => {
    if (op === 'searchAccounts')
      return input.nextToken === 'second'
        ? { items: [{ id: c.id, name: c.name }] }
        : { items: [], nextToken: 'second' };
    if (input.op === 'summary') return { result: { accounts: [c], reviews: [], flagged: [] } };
    if (input.op === 'extend') return { result: { group: [review] } };
    throw Error('Unexpected operation');
  });
  render(
    <MemoryRouter initialEntries={['/leads/new']}>
      <HostedDuplicates>
        <ReviewData.Provider value={{ accounts: [a, b], reviews: [review], flagged: [] }}>
          <AddAccount items={[review]} call={call} onAdded={added} disabled={false} />
        </ReviewData.Provider>
      </HostedDuplicates>
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByText('Add account to review'));
  fireEvent.change(screen.getByRole('textbox', { name: /Find insured account/ }), {
    target: { value: c.id },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Search accounts' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Continue searching accounts' }));
  const option = await screen.findByRole('option', { name: c.name });
  fireEvent.change(option.closest('select')!, { target: { value: c.id } });
  fireEvent.change(await screen.findByLabelText(/Reason for adding/), {
    target: { value: 'Owner checked filing' },
  });
  expect(mocks.request).toHaveBeenCalledWith(
    'duplicateReview',
    { op: 'summary', queue: false, focus: [c.id] },
    true,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Add to group' }));
  await waitFor(() => expect(added).toHaveBeenCalledWith([review]));
  expect(mocks.request).toHaveBeenCalledWith(
    'duplicateReview',
    expect.objectContaining({ op: 'extend', accountId: c.id, accountVersion: 33 }),
    true,
  );
});

it('keeps the warning mounted during background checks and replaces it when the match clears', async () => {
  const hit = {
    record: { ...account, id: 'candidate', name: 'Fictional Arbor Place HOA' },
    priority: 'likely',
    reason: 'both',
    basis: 'Same property and similar name',
  };
  let checks = 0;
  let finish!: () => void;
  mocks.request.mockImplementation(async (_, request) => {
    if (request.op === 'summary') return { result: { accounts: [account], flagged: [], reviews: [] } };
    if (request.op !== 'check') throw Error('Unexpected operation');
    checks++;
    if (checks === 2)
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
    return {
      result: {
        matches: checks > 2 ? [] : [{ ...hit, token: String(checks), alreadyPending: checks === 2 }],
      },
    };
  });
  function RecordPanel() {
    return <>{useDuplicates()?.check(account.id)}</>;
  }
  render(
    <MemoryRouter initialEntries={['/accounts/example']}>
      <HostedDuplicates>
        <RecordPanel />
      </HostedDuplicates>
    </MemoryRouter>,
  );
  const compare = await screen.findByRole('button', { name: 'Compare' });
  compare.focus();
  fireEvent(window, new Event(changedEvent));
  await waitFor(() => expect(checks).toBe(2));
  expect(compare).toHaveFocus();
  finish();
  expect(await screen.findByText(/In Owner review/)).toBeInTheDocument();
  expect(compare).toHaveFocus();
  fireEvent(window, new Event(changedEvent));
  await waitFor(() => expect(compare).not.toBeInTheDocument());
  expect(checks).toBe(3);
  expect(screen.queryByText(hit.record.name)).not.toBeInTheDocument();
});

it('hides a stale result immediately on an edit and drops it if a refresh fails', async () => {
  respond('name');
  const panel = (name: string, revision: number) => (
    <CheckPanel
      call={call}
      draft={{ ...account, id: 'editing', name }}
      accounts={[account]}
      editing
      revision={revision}
      select={vi.fn()}
      feedback={vi.fn()}
    />
  );
  const { rerender } = render(panel('Arbor', 0));
  const match = await screen.findByRole('button', { name: account.name });
  rerender(panel('Oak', 0));
  expect(match).not.toBeInTheDocument();
  const next = await screen.findByRole('button', { name: account.name });
  mocks.request.mockRejectedValueOnce(Error('Check unavailable'));
  rerender(panel('Oak', 1));
  expect(next).toBeInTheDocument();
  expect(await screen.findByRole('alert')).toHaveTextContent('Check unavailable');
  expect(next).not.toBeInTheDocument();
});

it('clears a manual comparison when opening another record', async () => {
  respond('name');
  const panel = (id: string) => (
    <CheckPanel
      call={call}
      draft={{ ...account, id }}
      accounts={[account]}
      editing={false}
      revision={1}
      select={vi.fn()}
      feedback={vi.fn()}
    />
  );
  const { rerender } = render(panel('a'));
  fireEvent.click(screen.getByText('Compare with another lead or client'));
  const select = screen.getByLabelText('Choose account to compare');
  fireEvent.change(select, { target: { value: account.id } });
  expect(await screen.findByText('Compare records')).toBeInTheDocument();
  rerender(panel('b'));
  expect(screen.getByLabelText('Choose account to compare')).toHaveValue('');
  expect(screen.queryByText('Compare records')).not.toBeInTheDocument();
  expect(await screen.findByText('Likely duplicate')).toBeInTheDocument();
});
