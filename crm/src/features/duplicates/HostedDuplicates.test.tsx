import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { blank } from './model';
import { useDuplicates } from './integration';
import { HostedDuplicates } from './HostedDuplicates';

const mocks = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('../../lib/client', () => ({ client: {} }));
vi.mock('../../lib/communications', () => ({ communicationRequest: mocks.request }));

const account = {
  ...blank(),
  name: 'Fictional Arbor Place',
  address: '15 Arboretum Road',
  stage: 'CLIENT',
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
