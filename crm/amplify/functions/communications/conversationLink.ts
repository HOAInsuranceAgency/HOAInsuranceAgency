import type { TeamEligibility } from '../../../../shared/leadWorkflow';
import type { ConversationLink } from './events';
import { historyStopped, restartHistory, type HistoryJob } from './history';
import { operationRow } from './outbox';
import { audit, check, get, put, row, type Row, type Write } from './store';

/** Shared by linking an existing account and creating an already-linked lead.
 * Commit these together with the workflow so racers cannot leave orphan leads. */
export async function conversationLinkWrites(
  link: ConversationLink, old: Row<ConversationLink> | undefined, salespersonId: string | undefined, actor: string,
  repairPrimary = false,
): Promise<Write[]> {
  const { accountId, conversationId: cnv, purpose, context, policyId } = link;
  const changed = old?.data.purpose !== purpose || old?.data.context !== context || old?.data.policyId !== policyId;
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
