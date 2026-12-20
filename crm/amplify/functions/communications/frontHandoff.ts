import { isIndividualThread, sidebarLinkKey, type FrontHandoff, type HandoffDetails, type HandoffQueueItem } from '../../../../shared/frontLead';
import type { LeadWorkflow } from '../../../../shared/leadWorkflow';
import { activeTeamUserCheck } from '../crm-access/user-status';
import type { ConversationLink } from './events';
import { sidebarThread } from './conversationLink';
import { absent, audit, batchGet, check, commit, get, put, query, row, type Write } from './store';
import { expected, setResponsibilities, validRole } from './workflow';

const key = (accountId: string) => 'front-handoff:' + accountId;
const changed = 'This handoff or account changed. Refresh before continuing.';

function required(value: unknown, label: string, limit: number) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > limit)
    throw new Error('Enter ' + label + ' using up to ' + limit + ' characters.');
  return value.trim();
}

function details(value: unknown): HandoffDetails {
  if (!value || typeof value !== 'object') throw new Error('Complete the handoff details.');
  const d = value as Record<string, unknown>;
  return {
    to: required(d.to, 'a teammate', 128),
    summary: required(d.summary, 'a short summary', 800),
    outstanding: required(d.outstanding, 'outstanding items or “None”', 800),
    nextAction: required(d.nextAction, 'the requested next action', 300),
  };
}

export async function readFrontHandoff(accountId: string) {
  const saved = await get<FrontHandoff>(key(accountId));
  if (saved && (saved.accountId !== accountId || saved.data.accountId !== accountId)) throw new Error(changed);
  return saved && { ...saved.data, version: saved.version };
}

/** Only admins can discover pending handoffs across accounts. Check the current
 * row because the kind index can lag a completion, cancellation or reassignment. */
export async function frontHandoffQueue(nextToken?: string) {
  const page = await query<FrontHandoff>('kind', 'FRONT_HANDOFF_PENDING', nextToken, 25);
  const records = await batchGet(page.items.flatMap(item =>
    [item.id, 'workflow:' + item.accountId, 'deleted-account:' + item.accountId]));
  const items: HandoffQueueItem[] = [];
  for (const item of page.items) {
    const { accountId, conversationId, at, from } = item.data;
    const current = records.get(key(accountId)), wf = records.get('workflow:' + accountId);
    if (item.accountId !== accountId || !wf || wf.data.salespersonId !== from || wf.data.disposition === 'BOUND' ||
        current?.version !== item.version || current.kind !== 'FRONT_HANDOFF_PENDING' ||
        records.has('deleted-account:' + accountId) || (!/^cnv_[a-z0-9]+$/.test(conversationId) && !isIndividualThread(conversationId))) continue;
    const { to, summary, outstanding, nextAction } = item.data;
    items.push({ accountId, conversationId, at, name: String(wf.data.name || 'Lead'),
      ...(isIndividualThread(conversationId) ? { review: { from, to, summary, outstanding, nextAction,
        version: wf.version, handoffVersion: current.version } } : {}) });
  }
  return { items, nextToken: page.nextToken };
}

/** The note and the owner change share one transaction. The existing role-sync
 * job routes automatic Front conversations and respects manually assigned ones. */
export async function frontHandoff(input: Record<string, unknown>, actor: string, admin: boolean) {
  const accountId = required(input.accountId, 'an account', 128);
  const decision = input.decision;
  if (!admin && decision !== 'REQUEST' && decision !== 'CANCEL')
    throw new Error('Only an admin can change the salesperson.');
  const { id: conversationId } = await sidebarThread(required(input.conversationId, 'a conversation', 100));
  const [wf, old] = await Promise.all([
    get<LeadWorkflow>('workflow:' + accountId), get<FrontHandoff>(key(accountId)),
  ]);
  // Admins review a pending CRM briefing without access to the rep's inbox.
  const review = admin && isIndividualThread(conversationId) && (decision === 'APPROVE' || decision === 'DECLINE');
  if (review && (!old || old.data.status !== 'PENDING' || old.data.conversationId !== conversationId ||
      old.data.requestedBy !== old.data.from)) throw new Error(changed);
  const link = await get<ConversationLink>(sidebarLinkKey(review ? old!.data.requestedBy : actor, conversationId));
  if (!link || link.accountId !== accountId || link.data.accountId !== accountId ||
      !wf || wf.data.accountId !== accountId || wf.data.disposition === 'BOUND' ||
      !wf.data.salespersonId || (!admin && wf.data.salespersonId !== actor) ||
      (old && (old.accountId !== accountId || old.data.accountId !== accountId)) ||
      (old?.version ?? 0) !== input.handoffVersion) throw new Error(changed);
  expected(wf, input.version);
  const from = wf.data.salespersonId;
  const pending = old?.data.status === 'PENDING' && old.data.from === from;
  const at = new Date().toISOString();
  const version = (old?.version ?? 0) + 1;
  let next: FrontHandoff;
  if (decision === 'REQUEST' || decision === 'TRANSFER') {
    if (pending) throw new Error('Review the pending handoff before starting another.');
    const fields = details(input.details);
    if (fields.to === from) throw new Error('Choose a different salesperson.');
    next = { ...fields, accountId, from, conversationId, at, requestedBy: actor, version,
      status: decision === 'REQUEST' ? 'PENDING' : 'COMPLETED' };
  } else {
    if (!pending || old.data.conversationId !== conversationId ||
        (decision !== 'APPROVE' && decision !== 'DECLINE' && decision !== 'CANCEL') ||
        (decision === 'CANCEL' && old.data.requestedBy !== actor)) throw new Error(changed);
    next = { ...old.data, at, version,
      status: decision === 'APPROVE' ? 'COMPLETED' : decision === 'DECLINE' ? 'DECLINED' : 'CANCELLED' };
  }
  const title = { PENDING: 'Handoff requested', COMPLETED: 'Handoff completed',
    DECLINED: 'Handoff declined', CANCELLED: 'Handoff cancelled' }[next.status];
  const noteId = 'note:front-handoff:' + accountId + ':' + version;
  const note = [title, next.summary, 'Outstanding items — ' + next.outstanding,
    'Requested next action — ' + next.nextAction].join('\n');
  const writes: Write[] = [
    check(link),
    { ConditionCheck: { TableName: process.env.ACCOUNT_TABLE!, Key: { id: accountId },
      ConditionExpression: '#stage = :lead', ExpressionAttributeNames: { '#stage': 'stage' },
      ExpressionAttributeValues: { ':lead': 'LEAD' } } },
    put(row(next.status === 'PENDING' ? 'FRONT_HANDOFF_PENDING' : 'FRONT_HANDOFF', key(accountId), next, { accountId, previous: old }), old),
    put(row('COMMUNICATION', noteId, { id: noteId, accountId, ...(isIndividualThread(conversationId) ? {} : { conversationId }), provider: 'crm', providerId: noteId,
      channel: 'NOTE', direction: 'INTERNAL', at, text: note, actorId: actor, status: 'SAVED', version: 1 }, { accountId })),
    audit(accountId, actor, title, { from, to: next.to, requestedBy: next.requestedBy, conversationId, version }),
  ];
  if (next.status === 'COMPLETED') {
    await setResponsibilities(accountId, next.to, wf.version, actor, writes);
  } else {
    if (next.status === 'PENDING') {
      await validRole(next.to, 'SALESPERSON');
      writes.push(activeTeamUserCheck(next.to));
    }
    await commit([...writes, check(wf), absent('deleted-account:' + accountId)]);
  }
  return { notice: title + '.' };
}
