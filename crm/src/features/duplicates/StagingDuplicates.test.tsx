import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { blank } from './model';
import { CheckPanel } from './checks';
import { useDuplicates } from './integration';
import { StagingDuplicates } from './StagingDuplicates';

const mocks = vi.hoisted(() => ({ endpoint: '', request: vi.fn() }));
vi.mock('aws-amplify', () => ({
  Amplify: { getConfig: () => ({ API: { GraphQL: { endpoint: mocks.endpoint } } }) },
}));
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
      <StagingDuplicates>
        <Example />
      </StagingDuplicates>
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
  mocks.endpoint = 'https://6ibyan35zrfixjwpspnoi6dc2q.appsync-api.us-east-1.amazonaws.com/graphql';
});
it('does not load any duplicate data outside the retained staging endpoint', () => {
  mocks.endpoint = 'https://example.invalid/graphql';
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
      <StagingDuplicates>
        <RecordPanel />
      </StagingDuplicates>
    </MemoryRouter>,
  );
  const compare = await screen.findByRole('button', { name: 'Compare' });
  compare.focus();
  fireEvent(window, new Event('focus'));
  await waitFor(() => expect(checks).toBe(2));
  expect(compare).toHaveFocus();
  finish();
  expect(await screen.findByText(/In Owner review/)).toBeInTheDocument();
  expect(compare).toHaveFocus();
  fireEvent(window, new Event('focus'));
  await waitFor(() => expect(compare).not.toBeInTheDocument());
  expect(checks).toBe(3);
  expect(screen.queryByText(hit.record.name)).not.toBeInTheDocument();
});

it('hides a stale result immediately on an edit and drops it if a refresh fails', async () => {
  respond('name');
  const panel = (name: string, revision: number) => (
    <CheckPanel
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
