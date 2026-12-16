import { randomUUID } from 'node:crypto';
import { DEFAULT_SALES_WORKFLOW_SETTINGS, OWNER_ROLES, parseSalesWorkflowSettings, SALES_WORKFLOW_SETTINGS_KEY, type SalesWorkflowSettings } from '../../../../shared/salesWorkflowSettings';
import { commit, get, put, row } from './store';

export async function readWorkflowSettings() {
  const saved = await get<{settings: SalesWorkflowSettings; updatedBy: string}>(SALES_WORKFLOW_SETTINGS_KEY);
  return {saved, settings: saved ? parseSalesWorkflowSettings(saved.data.settings) : structuredClone(DEFAULT_SALES_WORKFLOW_SETTINGS)};
}
export async function workflowSettingsOperation(operation: string, input: Record<string, unknown>, actor: string, admin: boolean, availableUsers: () => Promise<ReadonlySet<string>>) {
  if (!admin) throw new Error('Only an administrator can manage workflow settings.');
  const previous = await get<{ settings: SalesWorkflowSettings; updatedBy: string }>(SALES_WORKFLOW_SETTINGS_KEY);
  const settings = previous ? parseSalesWorkflowSettings(previous.data.settings) : structuredClone(DEFAULT_SALES_WORKFLOW_SETTINGS);
  if (operation === 'salesWorkflowSettings') return { settings, version: previous?.version ?? 0 };
  if (operation !== 'saveSalesWorkflowSettings') throw new Error('Unknown workflow settings operation.');
  if (!Number.isInteger(input.version) || input.version !== (previous?.version ?? 0)) throw new Error('Workflow settings changed. Reload before saving.');
  const nextSettings = parseSalesWorkflowSettings(input.settings);
  const available = await availableUsers();
  const selected = [
    ...OWNER_ROLES.flatMap(role => [nextSettings.owners[role].primaryUserId, ...nextSettings.owners[role].backupUserIds]),
    ...nextSettings.managers.flatMap(m => [m.userId, m.managerId]), ...nextSettings.policyNumberApproverIds,
  ].filter(Boolean);
  if (selected.some(id => !available.has(id))) throw new Error('One or more selected users are unavailable. Update their assignment before saving.');
  const next = row('SALES_WORKFLOW_SETTINGS', SALES_WORKFLOW_SETTINGS_KEY, { settings: nextSettings, updatedBy: actor }, { previous });
  await commit([put(next, previous), put(row('SALES_WORKFLOW_SETTINGS_AUDIT', `sales-workflow-settings-audit:${randomUUID()}`, { actor, before: settings, after: nextSettings }))]);
  return { settings: nextSettings, version: next.version };
}
