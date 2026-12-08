// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({ get: vi.fn(), account: vi.fn(), commit: vi.fn(), defaults: vi.fn(), check: vi.fn(record => ({ check: record })), put: vi.fn((record, previous) => ({ record, previous })), row: vi.fn((kind, id, data) => ({ kind, id, data })), audit: vi.fn(() => ({ audit: true })), absent: vi.fn(id => ({ absent: id })), conflict: vi.fn(() => false) }));
vi.mock('../../amplify/functions/communications/store', () => h);
vi.mock('../../amplify/functions/communications/data', () => ({ dataClient: async () => ({ models: { Account: { get: h.account } } }) }));
vi.mock('../../amplify/functions/communications/workflow', () => ({ defaultWorkflow: h.defaults }));
import { saveLeadProgress } from '../../amplify/functions/communications/leadProgress';
import { saveLeadSnooze } from '../../amplify/functions/communications/snooze';
import { communicationOperationMode } from '../../../shared/apiOperations';
const workflow = { accountId: 'a', name: 'Association', disposition: 'ACTIVE', salespersonId: 'rep', version: 3 };
beforeEach(() => {
  vi.clearAllMocks();
  h.get.mockResolvedValue({ id: 'workflow:a', kind: 'WORKFLOW', version: 3, data: workflow });
  h.account.mockResolvedValue({ data: { id: 'a', stage: 'LEAD', name: 'Association' } });
  h.commit.mockResolvedValue(undefined); h.defaults.mockResolvedValue(workflow);
  h.conflict.mockReturnValue(false);
});

it.each(['DECLINED', 'FOLLOW_UP'])('commits %s and its required follow-up together with both version checks', async progress => {
  const old = { version: 2, data: { followUpOn: '2099-01-01', note: 'Keep this note' } };
  h.get.mockImplementation(async key => key === 'lead-snooze:a' ? old : { version: 3, data: workflow });
  await saveLeadProgress('a', progress, 3, 'rep', { followUpOn: '2099-02-01', snoozeVersion: 2 });
  expect(h.commit).toHaveBeenCalledTimes(1);
  const writes = h.commit.mock.calls[0][0];
  expect(writes).toEqual(expect.arrayContaining([
    expect.objectContaining({ record: expect.objectContaining({ id: 'workflow:a', data: expect.objectContaining({ leadProgress: progress, version: 4 }) }), previous: expect.objectContaining({ version: 3 }) }),
    expect.objectContaining({ record: expect.objectContaining({ id: 'lead-snooze:a', data: expect.objectContaining({ followUpOn: '2099-02-01', version: 3, note: 'Keep this note' }) }), previous: old }),
    { absent: 'deleted-account:a' },
    expect.objectContaining({ ConditionCheck: expect.objectContaining({ ConditionExpression: '#stage = :lead' }) }),
  ]));
});

it.each([undefined, '', '2000-01-01', '2099-02-30'])('rejects missing, past or invalid follow-up %s without saving status', async date => {
  h.get.mockImplementation(async key => key === 'lead-snooze:a' ? undefined : { version: 3, data: workflow });
  await expect(saveLeadProgress('a', 'FOLLOW_UP', 3, 'rep', { followUpOn: date, snoozeVersion: 0 })).rejects.toThrow();
  expect(h.commit).not.toHaveBeenCalled();
});

it('rejects another rep scheduling a follow-up but permits an administrator', async () => {
  h.get.mockImplementation(async key => key === 'lead-snooze:a' ? undefined : { version: 3, data: workflow });
  const followUp = { followUpOn: '2099-02-01', snoozeVersion: 0 };
  await expect(saveLeadProgress('a', 'DECLINED', 3, 'other', followUp)).rejects.toThrow('assigned salesperson');
  expect(h.commit).not.toHaveBeenCalled();
  await expect(saveLeadProgress('a', 'DECLINED', 3, 'admin', { ...followUp, admin: true })).resolves.toMatchObject({ leadProgress: 'DECLINED' });
});

it('rejects stale snooze versions and reports an atomic transaction conflict', async () => {
  h.get.mockImplementation(async key => key === 'lead-snooze:a' ? { version: 2, data: {} } : { version: 3, data: workflow });
  await expect(saveLeadProgress('a', 'FOLLOW_UP', 3, 'rep', { followUpOn: '2099-02-01', snoozeVersion: 1 })).rejects.toThrow('follow-up changed');
  expect(h.commit).not.toHaveBeenCalled();
  h.commit.mockRejectedValueOnce(new Error('conditional write failed')); h.conflict.mockReturnValue(true);
  await expect(saveLeadProgress('a', 'FOLLOW_UP', 3, 'rep', { followUpOn: '2099-02-01', snoozeVersion: 2 })).rejects.toThrow('lead or follow-up changed');
});

it.each(['DECLINED', 'FOLLOW_UP'])('does not clear a required %s follow-up through the older snooze endpoint', async progress => {
  h.get.mockImplementation(async key => key === 'workflow:a' ? { version: 3, data: { ...workflow, leadProgress: progress } } : undefined);
  await expect(saveLeadSnooze({ accountId: 'a', version: 0, followUpOn: null, note: '' }, 'rep', false)).rejects.toThrow('another lead status');
  expect(h.commit).not.toHaveBeenCalled();
});

it('registers separate read/write transports and rejects invalid status values', async () => {
  expect(communicationOperationMode('leadProgress')).toBe('read');
  expect(communicationOperationMode('saveLeadProgress')).toBe('write');
  await expect(saveLeadProgress('a', 'not-a-status', 3, 'rep')).rejects.toThrow('valid lead status');
  expect(h.commit).not.toHaveBeenCalled();
});
it('saves reviewed sales progress while preserving ownership and disposition', async () => {
  expect(await saveLeadProgress('a', 'SUBMITTED', 3, 'rep')).toMatchObject({ ...workflow, leadProgress: 'SUBMITTED', version: 4 });
  expect(h.commit.mock.calls[0][0]).toHaveLength(4);
  expect(h.audit).toHaveBeenCalledWith('a', 'rep', 'Lead sales status changed', { from: 'NEW', to: 'SUBMITTED' });
});
it('does not replace a concurrent workflow update', async () => {
  await expect(saveLeadProgress('a', 'CONTACTED', 2, 'rep')).rejects.toThrow('Refresh');
  expect(h.commit).not.toHaveBeenCalled();
});
it.each(['LOST', 'DISQUALIFIED', 'BOUND'])('does not reopen %s leads', async disposition => {
  h.get.mockResolvedValue({ version: 3, data: { ...workflow, disposition } });
  await expect(saveLeadProgress('a', 'NEW', 3, 'rep')).rejects.toThrow('Reopen');
  expect(h.commit).not.toHaveBeenCalled();
});
it('does not bypass binding or change a client back to a lead', async () => {
  await expect(saveLeadProgress('a', 'BOUND', 3, 'rep')).rejects.toThrow('binding workflow');
  h.account.mockResolvedValue({ data: { stage: 'CLIENT' } });
  await expect(saveLeadProgress('a', 'NEW', 3, 'rep')).rejects.toThrow('active lead');
  expect(h.commit).not.toHaveBeenCalled();
});
