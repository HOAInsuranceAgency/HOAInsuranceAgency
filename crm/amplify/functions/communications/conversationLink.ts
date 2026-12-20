import type { TeamEligibility } from '../../../../shared/leadWorkflow';
import { isIndividualThread, sidebarLinkKey } from '../../../../shared/frontLead';
import { permittedConversation } from './providers';
import type { ConversationLink } from './events';
import { historyStopped, restartHistory, type HistoryJob } from './history';
import { operationRow } from './outbox';
import { audit, check, get, put, row, type Row, type Write } from './store';

/** Only sidebar operations accept bookmarks. Provider operations still require
 * a real Front conversation in an explicitly configured inbox. */
export async function sidebarThread(id: string) {
  if (isIndividualThread(id)) return { id, assignee: undefined };
  return permittedConversation(id);
}

/** Shared by linking an existing account and creating an already-linked lead.
 * Commit these together with the workflow so racers cannot leave orphan leads. */
export async function conversationLinkWrites(
  link: ConversationLink, old: Row<ConversationLink> | undefined, salespersonId: string | undefined, actor: string,
  repairPrimary = false,
): Promise<Write[]> {
  const { accountId, conversationId: cnv, purpose, context, policyId } = link;
  const changed = old?.data.purpose !== purpose || old?.data.context !== context || old?.data.policyId !== policyId;
  if (isIndividualThread(cnv)) {
    if (old && old.kind !== 'FRONT_BOOKMARK') throw new Error('Refresh this conversation before linking it.');
    if (!changed) return [];
    // Never create a LINK, primary conversation, backfill or Front side effect.
    return [
      put(row('FRONT_BOOKMARK', sidebarLinkKey(actor, cnv), { accountId, conversationId: cnv, purpose, context, policyId },
        { accountId, previous: old }), old),
      audit(accountId, actor, 'Individual Front conversation linked', { purpose }),
    ];
  }
  const writes: Write[] = [];
  if (changed) {
    writes.push(put(row("LINK", `front-link:${cnv}`, {
      accountId, conversationId: cnv, purpose, context, policyId,
      routing: old?.data.routing === "MANUAL" ? "MANUAL" : "SALESPERSON",
    }, { accountId, previous: old }), old));
    writes.push(put(row("LIFECYCLE", `lifecycle:conversation-context:${cnv}:${old?.version ?? 0}`, { accountId }, { accountId, dueAt: new Date().toISOString() })));
    const handler = salespersonId ? await get<TeamEligibility>(`eligibility:${salespersonId}`) : undefined;
    if (handler?.data.frontId) writes.push(put(operationRow(`op:link-route:${cnv}:${old?.version ?? 0}`, { type: "ASSIGN", accountId, conversationId: cnv, assigneeId: handler.data.frontId })));
  }
  const backfillId = `conversation-backfill:${cnv}`, backfill = await get<HistoryJob>(backfillId);
  if (changed || !backfill || historyStopped(backfill)) writes.push(put(restartHistory(backfillId, cnv, accountId, backfill), backfill));
  if (writes.length || repairPrimary) {
    if (!changed && old) writes.push(check(old));
    writes.push(audit(accountId, actor, changed ? "Conversation linked" : "Conversation link repaired", { cnv, purpose }));
  }
  return writes;
}
