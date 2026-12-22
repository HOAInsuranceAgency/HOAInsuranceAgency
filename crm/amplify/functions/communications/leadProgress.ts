import { parseLeadProgress, leadProgressRequiresFollowUp } from '../../../../shared/leadProgress';
import { agencyDay } from '../../../../shared/agencyTime';
import { validateLeadSnooze, type LeadSnooze } from '../../../../shared/leadSnooze';
import type { LeadWorkflow } from '../../../../shared/leadWorkflow';
import { audit, commit, get, put, row, absent, conflict, type Write } from './store';
import { dataClient } from './data';
import { defaultWorkflow } from './workflow';

type FollowUpInput = { followUpOn?: unknown; snoozeVersion?: unknown; note?: unknown; admin?: boolean };

/** The resolver enforces account edit access. Date changes also retain the existing owner/admin rule. */
export async function saveLeadProgress(accountId: string, progress: unknown, version: unknown, actor: string, followUp: FollowUpInput = {}) {
  const leadProgress = parseLeadProgress(progress);
  if (leadProgress === 'BOUND') throw new Error('Complete the binding workflow to mark this lead Bound.');
  const previous = await get<LeadWorkflow>(`workflow:${accountId}`);
  if (!Number.isInteger(version) || version !== (previous?.version ?? 0))
    throw new Error('This lead changed. Refresh before saving its status.');
  const account = await (await dataClient()).models.Account.get({ id: accountId });
  if (account.errors?.length || !account.data || account.data.stage !== 'LEAD')
    throw new Error('Only an active lead can change sales status.');
  const workflow = previous?.data ?? await defaultWorkflow(accountId, account.data.name);
  if (workflow.disposition !== 'ACTIVE') throw new Error('Reopen the lead before changing its sales status.');
  const at = new Date().toISOString(), writes: Write[] = [];
  if (leadProgressRequiresFollowUp(leadProgress)) {
    if (!followUp.admin && workflow.salespersonId !== actor)
      throw new Error('Only the assigned salesperson or an administrator can schedule this lead’s follow-up.');
    const old = await get<LeadSnooze>(`lead-snooze:${accountId}`);
    if (!Number.isInteger(followUp.snoozeVersion) || followUp.snoozeVersion !== (old?.version ?? 0))
      throw new Error('This follow-up changed. Refresh before saving.');
    if (!followUp.followUpOn) throw new Error('Declined and Follow Up require a future follow-up date.');
    const values = validateLeadSnooze(followUp.followUpOn, followUp.note ?? old?.data.note ?? '', agencyDay(at));
    const nextSnooze = row<LeadSnooze>('LEAD_SNOOZE', `lead-snooze:${accountId}`, {
      accountId, ...values, ...(old?.data.action ? { action: old.data.action } : {}),
      version: (old?.version ?? 0) + 1, updatedAt: at, updatedBy: actor,
    }, { accountId, previous: old });
    writes.push(put(nextSnooze, old), audit(accountId, actor, 'Lead follow-up scheduled with status', {
      from: old?.data.followUpOn ?? null, to: values.followUpOn, status: leadProgress,
    }));
  } else if (followUp.followUpOn !== undefined || followUp.snoozeVersion !== undefined) {
    throw new Error('Use the follow-up control to change a date for this status.');
  }
  const next = row('WORKFLOW', `workflow:${accountId}`, {
    ...workflow, leadProgress, version: (previous?.version ?? 0) + 1, updatedAt: at,
  }, { accountId, previous });
  try {
    await commit([
      put(next, previous), ...writes, absent(`deleted-account:${accountId}`),
      { ConditionCheck: {
        TableName: process.env.ACCOUNT_TABLE!, Key: { id: accountId }, ConditionExpression: '#stage = :lead',
        ExpressionAttributeNames: { '#stage': 'stage' }, ExpressionAttributeValues: { ':lead': 'LEAD' },
      } },
      audit(accountId, actor, 'Lead sales status changed', { from: workflow.leadProgress ?? 'NEW', to: leadProgress }),
    ]);
  } catch (error) {
    if (conflict(error)) throw new Error('This lead or follow-up changed. Refresh before saving.');
    throw error;
  }
  return next.data;
}
