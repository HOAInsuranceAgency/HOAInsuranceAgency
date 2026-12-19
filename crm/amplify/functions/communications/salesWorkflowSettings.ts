import { workflowAccess } from './workflowAccess';
import { randomUUID } from 'node:crypto';
import { DEFAULT_SALES_WORKFLOW_SETTINGS, OWNER_ROLES, parseSalesWorkflowSettings, parseStoredWorkflowSettings, SALES_WORKFLOW_SETTINGS_KEY, type SalesWorkflowSettings } from '../../../../shared/salesWorkflowSettings';
import { commit, get, put, row } from './store';

export async function readWorkflowSettings() {
  const saved = await get<{settings: SalesWorkflowSettings; updatedBy: string}>(SALES_WORKFLOW_SETTINGS_KEY);
  return {saved, settings: saved ? parseStoredWorkflowSettings(saved.data.settings) : structuredClone(DEFAULT_SALES_WORKFLOW_SETTINGS)};
}
export async function workflowSettingsOperation(operation: string, input: Record<string, unknown>, actor: string, admin: boolean, directory: () => Promise<Pick<Awaited<ReturnType<typeof workflowAccess>>, "enabled" | "globalIds" | "ownerIds">> = workflowAccess) {
  if (!admin) throw new Error('Only an administrator can manage workflow settings.');
  const previous = await get<{ settings: SalesWorkflowSettings; updatedBy: string }>(SALES_WORKFLOW_SETTINGS_KEY);
  const settings = previous ? parseStoredWorkflowSettings(previous.data.settings) : structuredClone(DEFAULT_SALES_WORKFLOW_SETTINGS);
  const {enabled, globalIds, ownerIds} = await directory();
  const choices = {globalIds: [...globalIds], ownerIds: [...ownerIds], enabledIds: [...enabled]};
  if (operation === 'salesWorkflowSettings') return { settings, version: previous?.version ?? 0, ...choices };
  if (operation !== 'saveSalesWorkflowSettings') throw new Error('Unknown workflow settings operation.');
  if (!Number.isInteger(input.version) || input.version !== (previous?.version ?? 0)) throw new Error('Workflow settings changed. Reload before saving.');
  const nextSettings = parseSalesWorkflowSettings(input.settings);
  const selected = [
    ...OWNER_ROLES.flatMap(role => [nextSettings.owners[role].primaryUserId, ...nextSettings.owners[role].backupUserIds]),
    ...nextSettings.managers.flatMap(m => [m.userId, m.managerId]), ...nextSettings.policyNumberApproverIds,
  ].filter(Boolean);
  if (selected.some(id => !enabled.has(id))) throw new Error('One or more selected users are unavailable. Update their assignment before saving.');
  for (const role of OWNER_ROLES) {
    const rule = nextSettings.owners[role], ids = [rule.primaryUserId, ...rule.backupUserIds].filter(Boolean);
    if (role === 'payrollCalendar' && ids.some(id => !ownerIds.has(id)))
      throw new Error('Choose an Owner with payroll access for the payroll calendar and backups.');
    if (ids.some(id => !globalIds.has(id)))
      throw new Error('Agency-wide owners and backups need existing access to all accounts. Choose an Owner or Administrator.');
  }
  if (nextSettings.managers.some(pair => !globalIds.has(pair.managerId)) ||
      nextSettings.policyNumberApproverIds.some(id => !globalIds.has(id)))
    throw new Error('Choose an Owner or Administrator for escalation managers and policy-number approvals.');
  const next = row('SALES_WORKFLOW_SETTINGS', SALES_WORKFLOW_SETTINGS_KEY, { settings: nextSettings, updatedBy: actor }, { previous });
  await commit([put(next, previous), put(row('SALES_WORKFLOW_SETTINGS_AUDIT', `sales-workflow-settings-audit:${randomUUID()}`, { actor, before: settings, after: nextSettings }))]);
  return { settings: nextSettings, version: next.version, ...choices };
}
