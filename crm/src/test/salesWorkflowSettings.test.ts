// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import { DEFAULT_SALES_WORKFLOW_SETTINGS as settings } from '../../../shared/salesWorkflowSettings';
const store = vi.hoisted(() => ({ get: vi.fn(), commit: vi.fn(), put: vi.fn((record, previous) => ({ record, previous })), row: vi.fn((kind, id, data, opts = {}) => ({ kind, id, data, version: ((opts as { previous?: { version: number } }).previous?.version ?? 0) + 1 })) }));
vi.mock('../../amplify/functions/communications/store', () => store);
import { readWorkflowSettings, workflowSettingsOperation } from '../../amplify/functions/communications/salesWorkflowSettings';
const available = vi.fn(async () => ({enabled:new Set(['finance','rep','manager']),globalIds:new Set(['finance','manager']),ownerIds:new Set(['manager']),accountIds:new Set<string>(),workflow:undefined}));
beforeEach(() => { vi.clearAllMocks(); store.get.mockResolvedValue(undefined); store.commit.mockResolvedValue(undefined); });
it('denies nonadministrators before reading operational assignments', async () => {
  await expect(workflowSettingsOperation('salesWorkflowSettings', {}, 'rep', false, available)).rejects.toThrow('administrator');
  expect(store.get).not.toHaveBeenCalled();
});
it('returns defaults without writing or inventing assigned users', async () => {
  expect(await workflowSettingsOperation('salesWorkflowSettings', {}, 'owner', true, available)).toMatchObject({ settings, version: 0 });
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
  expect(result).toMatchObject({ settings: next, version: 1 });
  expect(store.commit).toHaveBeenCalledTimes(1);
  const writes = store.commit.mock.calls[0][0];
  expect(writes).toHaveLength(2);
  expect(writes[0].record.data.updatedBy).toBe('owner');
  expect(writes[1].record.data).toEqual({ actor: 'owner', before: settings, after: next });
});

it('blocks account-wide assignments, backups, escalation, payroll and approvals without the required role', async()=>{
  for(const field of ['billing','backup','manager','approver','payroll']){
    const draft=structuredClone(settings);
    if(field==='billing')draft.owners.billing.primaryUserId='rep';
    if(field==='backup')draft.owners.servicing.backupUserIds=['rep'];
    if(field==='manager')draft.managers=[{userId:'finance',managerId:'rep'}];
    if(field==='approver')draft.policyNumberApproverIds=['rep'];
    if(field==='payroll')draft.owners.payrollCalendar.primaryUserId='finance';
    await expect(workflowSettingsOperation('saveSalesWorkflowSettings',{settings:draft,version:0},'admin',true,available)).rejects.toThrow('Owner');
  }
  expect(store.commit).not.toHaveBeenCalled();
});

it('keeps legacy settings readable for handoffs and requires an administrator to correct a late digest on save',async()=>{
  const legacy = {...settings,digestAt:'12:00'};
  store.get.mockResolvedValue({version:3,data:{settings:legacy}});
  expect((await readWorkflowSettings()).settings).toEqual(legacy);
  expect(await workflowSettingsOperation('salesWorkflowSettings',{},'admin',true,available)).toMatchObject({settings:legacy,version:3});
  await expect(workflowSettingsOperation('saveSalesWorkflowSettings',{settings:legacy,version:3},'admin',true,available)).rejects.toThrow('early closing');
  expect(store.commit).not.toHaveBeenCalled();
  expect(await workflowSettingsOperation('saveSalesWorkflowSettings',{settings,version:3},'admin',true,available)).toMatchObject({version:4,settings});
  expect(store.commit.mock.calls[0][0][1].record.data).toMatchObject({before:legacy,after:settings});
});
