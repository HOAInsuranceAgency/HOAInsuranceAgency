import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { object } from '../../../amplify/functions/api-input';
import { PoliciesTab } from './PoliciesTab';

const api = vi.hoisted(() => ({ list: vi.fn(), review: vi.fn(), read: vi.fn() }));
vi.mock('aws-amplify/data', () => ({ generateClient: () => ({
  models: { Policy: { list: api.list }, Carrier: { list: async () => ({ data: [] }) } },
  mutations: { reviewPolicyNumber: api.review },
}) }));
vi.mock('aws-amplify/auth', () => ({ getCurrentUser: async () => ({ userId: 'reviewer' }) }));
vi.mock('../../lib/communications', () => ({ communicationRequest: api.read }));
vi.mock('../../components/QuotesPanel', () => ({ commissionCell: () => '—', termsSummary: () => '—' }));
vi.mock('../../components/CoverageForm', () => ({ default: () => null }));

it('returns, corrects and approves a missing number through the real form and client, refreshing the policy table', async () => {
  const policy = { id: 'p', accountId: 'a', status: 'ACTIVE', policyNumber: '' };
  const handoff = { accountId: 'a', policyId: 'p', ownerId: 'rep', version: 1, escalations: {},
    policyNumberChange: { id: 'r1', previousNumber: '', proposedNumber: 'WRONG', status: 'PENDING', evidence: 'Binder' },
    tasks: [{ id: 'policyCollection', label: 'Collect', status: 'DONE', ownerId: 'rep', backupIds: [] },
      { id: 'policyReview', label: 'Review policy', status: 'OPEN', ownerId: 'rep', backupIds: [], dueAt: '2027-02-10T16:00:00Z' }] };
  api.list.mockResolvedValueOnce({ data: [{ ...policy }] }).mockImplementation(async () => ({ data: [{ ...policy }] }));
  api.read.mockImplementation(async (operation, input) => {
    if (operation === 'team') return { team: [] };
    if (operation === 'handoffResources') return { policies: [] };
    if (operation === 'policyHandoffs') return { handoffs: [structuredClone(handoff)], administrator: true, canApprovePolicyNumber: true, actorId: 'reviewer' };
    if (operation !== 'updatePolicyHandoff' || input.action !== 'PROPOSE_POLICY_NUMBER') throw Error('Unexpected action');
    handoff.policyNumberChange = { id: 'r2', previousNumber: '', status: 'PENDING', proposedNumber: input.policyNumber, evidence: input.evidence };
    return { version: ++handoff.version };
  });
  api.review.mockImplementation(async ({ input }) => {
    if (typeof input !== 'string') throw Error('Expected AWSJSON');
    const decision = object(input);
    if (decision.version !== handoff.version || decision.requestId !== handoff.policyNumberChange.id) throw Error('Stale request');
    const approve = decision.decision === 'APPROVE';
    if (approve) policy.policyNumber = handoff.policyNumberChange.proposedNumber;
    handoff.policyNumberChange.status = approve ? 'APPLIED' : 'REJECTED';
    return { data: JSON.stringify({ ok: true, version: ++handoff.version }) };
  });
  render(<PoliciesTab accountId="a" />);
  const summary = await screen.findByLabelText('Policy work summary');
  expect(await within(summary).findByText(/awaiting review/)).toBeVisible();
  const click = async (name:string) => userEvent.click(await screen.findByRole('button',{name}));
  const fill = (label:RegExp, value:string) => fireEvent.change(screen.getByLabelText(label),{target:{value}});
  await click('Review policy number');
  fill(/Review evidence/, 'Wrong number');
  await click('Return for correction');
  expect(await screen.findByText('Policy number returned for correction')).toBeVisible();
  expect(screen.getByRole('cell',{name:'Policy number pending'})).toBeVisible();
  expect(api.list).toHaveBeenCalledTimes(1);
  await click('Propose final policy number');
  expect(screen.getByLabelText('Carrier policy number')).toHaveValue('');
  fill(/Carrier policy number/,'FINAL-42');
  fill(/Issued policy or carrier/,'Declarations');
  await click('Submit for review');
  await click('Review policy number');
  fill(/Review evidence/, 'Confirmed');
  await click('Approve & synchronize');
  expect(await screen.findByRole('cell',{name:'FINAL-42'})).toBeVisible();
  expect(within(summary).queryByText(/awaiting review|Obtain missing/)).toBeNull();
  expect(api.list).toHaveBeenCalledTimes(2);
  expect(api.review.mock.calls.map(([args])=>object(args.input).decision)).toEqual(['REJECT','APPROVE']);
});
