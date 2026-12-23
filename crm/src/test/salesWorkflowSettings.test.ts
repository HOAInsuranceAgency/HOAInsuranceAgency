// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import { DEFAULT_SALES_WORKFLOW_SETTINGS as settings } from '../../../shared/salesWorkflowSettings';
const store = vi.hoisted(() => ({ get: vi.fn(), commit: vi.fn(), put: vi.fn((record, previous) => ({ record, previous })), row: vi.fn((kind, id, data, opts = {}) => ({ kind, id, data, version: ((opts as { previous?: { version: number } }).previous?.version ?? 0) + 1 })) }));
vi.mock('../../amplify/functions/communications/store', () => store);
import { workflowSettingsOperation } from '../../amplify/functions/communications/salesWorkflowSettings';
const available = vi.fn(async () => new Set(['finance', 'rep', 'manager']));
beforeEach(() => { vi.clearAllMocks(); store.get.mockResolvedValue(undefined); store.commit.mockResolvedValue(undefined); });
it('denies nonadministrators before reading operational assignments', async () => {
  await expect(workflowSettingsOperation('salesWorkflowSettings', {}, 'rep', false, available)).rejects.toThrow('administrator');
  expect(store.get).not.toHaveBeenCalled();
});
it('returns defaults without writing or inventing assigned users', async () => {
  expect(await workflowSettingsOperation('salesWorkflowSettings', {}, 'owner', true, available)).toEqual({ settings, version: 0 });
  expect(store.commit).not.toHaveBeenCalled();
});
it('rejects stale settings and unavailable users', async () => {
  await expect(workflowSettingsOperation('saveSalesWorkflowSettings', { settings, version: 1 }, 'owner', true, available)).rejects.toThrow('Reload');
  const next = structuredClone(settings); next.owners.billing.primaryUserId = 'deleted-user';
  await expect(workflowSettingsOperation('saveSalesWorkflowSettings', { settings: next, version: 0 }, 'owner', true, available)).rejects.toThrow('unavailable');
  expect(store.commit).not.toHaveBeenCalled();
});
it('atomically persists the settings and before/after audit', async () => {
  const next = structuredClone(settings); next.owners.billing.primaryUserId = 'finance';
  const result = await workflowSettingsOperation('saveSalesWorkflowSettings', { settings: next, version: 0 }, 'owner', true, available);
  expect(result).toEqual({ settings: next, version: 1 });
  expect(store.commit).toHaveBeenCalledTimes(1);
  const writes = store.commit.mock.calls[0][0];
  expect(writes).toHaveLength(2);
  expect(writes[0].record.data.updatedBy).toBe('owner');
  expect(writes[1].record.data).toEqual({ actor: 'owner', before: settings, after: next });
});
