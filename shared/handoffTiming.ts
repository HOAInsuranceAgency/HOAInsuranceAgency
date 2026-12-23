import { internalDeadline } from './salesWorkflowCalendar';
import type { SalesWorkflowSettings } from './salesWorkflowSettings';
import type { HandoffTask, PolicyHandoff, DeadlineChange } from './policyHandoff';

export function startTarget(task: HandoffTask, from: string, settings: SalesWorkflowSettings, days = settings.deadlines[task.id]) {
  const {dueAt, provisional} = internalDeadline(from, days, settings);
  task.startedAt = from;
  task.targetDays = days;
  task.internalDueAt = dueAt;
  task.provisional = provisional;
  delete task.awaitingStart;
  task.dueAt = task.carrierPromisedAt && Date.parse(task.carrierPromisedAt) < Date.parse(dueAt)
    ? task.carrierPromisedAt : dueAt;
}

// Legacy records have no clock origin. Use only recorded facts, never infer
// receipt of a binder or readiness to invoice from the bind timestamp.
export function provisionalChanges(h: PolicyHandoff, settings: SalesWorkflowSettings, stored: PolicyHandoff) {
  const changes: DeadlineChange[] = [];
  for (const t of h.tasks) {
    if (stored.tasks.find(original=>original.id===t.id)?.status==='DONE') continue;
    if (!t.provisional || t.status === 'DONE' || t.payment || t.awaitingStart) continue;
    const prior = h.tasks.find(p => p.id === (t.id === 'policyReview' ? 'policyCollection' : 'policyReview'));
    const from = t.startedAt ?? (t.id === 'policyReview' || t.id === 'policyDelivery' ? prior?.completedAt
      : t.id === 'discrepancyTriage' ? h.discrepancy?.reportedAt
      : t.id === 'policyCollection' || t.id === 'commissionSetup' ? h.createdAt : undefined);
    if (!from || !Number.isFinite(Date.parse(from))) continue;
    const days = t.targetDays ?? settings.deadlines[t.id];
    const target = internalDeadline(from, days, settings);
    if (!target.provisional) changes.push({id:t.id, previous:t.internalDueAt ?? t.dueAt, proposed:target.dueAt, from, days});
  }
  return changes;
}
