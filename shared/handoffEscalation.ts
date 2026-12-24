import type { SalesWorkflowSettings } from './salesWorkflowSettings';
import { agencyClock, agencyInstant, calendarRenewalNeeded, escalationLevel } from './salesWorkflowCalendar';
import { handoffTaskActionAt, handoffTaskBlocked, type HandoffTask, type HandoffView, type PolicyHandoff } from './policyHandoff';

export function taskRouting(handoff: PolicyHandoff, task: HandoffTask, now: string, settings: SalesWorkflowSettings, eligible?: ReadonlySet<string>) {
  if (task.status === 'DONE' || handoffTaskBlocked(handoff, task)) return;
  // An exception on an invoice due upon receipt needs review now. Its old
  // preparation deadline is never a payment deadline.
  const dueAt = task.payment
    ? task.payment.dueOn ? agencyInstant(task.payment.dueOn, '23:59', settings) : undefined
    : handoffTaskActionAt(task);
  const issuedAt = task.payment?.issuedAt;
  const actionAt = issuedAt && (!dueAt || Date.parse(issuedAt) < Date.parse(dueAt)) ? issuedAt : dueAt;
  if (!actionAt && !task.payment?.needsAttention) return;
  const urgent = task.payment?.needsAttention === true || task.id === 'discrepancyTriage' ||
    (!!task.carrierPromisedAt && Date.parse(task.carrierPromisedAt) <= Date.parse(now));
  const level: ReturnType<typeof escalationLevel> = actionAt ? escalationLevel(actionAt, now, settings, urgent) : 'MANAGER';
  const admin = settings.owners.administrator;
  const available = (id:string) => !!id && (!eligible || eligible.has(id));
  const administrators = [admin.primaryUserId, ...admin.backupUserIds].filter(available);
  const owners = [task.ownerId, ...task.backupIds].filter(available);
  const candidates = owners.length ? owners : administrators;
  const manager = settings.managers.find(m => m.userId === candidates[0] && available(m.managerId))?.managerId;
  const targets = level === 'MANAGER' && manager ? [manager, ...administrators]
    : level === 'ADMINISTRATOR' || level === 'MANAGER' ? administrators : candidates;
  return { dueAt: actionAt === issuedAt ? undefined : dueAt, actionAt, urgent, level, candidates, targets };
}

// Keep the single billing task in storage. Derive an independent follow-up
// for unpaid issued invoices while other charges still need preparation.
export function taskFollowUps(task:HandoffTask):HandoffTask[] {
  if(!task.concurrentPaymentIssue)return [task];
  const {concurrentPaymentIssue, ...original}=task;
  const label=concurrentPaymentIssue.needsAttention ? 'Review payment issue' : 'Track invoice payment';
  return [task,{...original,label,payment:concurrentPaymentIssue,awaitingStart:undefined}];
}

export function handoffView(handoff: PolicyHandoff, version: number, now: string, settings: SalesWorkflowSettings, eligible?: ReadonlySet<string>): HandoffView {
  const escalations: HandoffView['escalations'] = {};
  const escalationTargets: Record<string, string> = {};
  for (const task of handoff.tasks) {
    const routes = taskFollowUps(task).map(item=>taskRouting(handoff, item, now, settings, eligible));
    const route = routes.find(r=>r?.level==='ADMINISTRATOR') ?? routes.find(r=>r?.level==='MANAGER')
      ?? routes.find(r=>r?.level==='OWNER') ?? routes[0];
    escalations[task.id] = route?.level ?? 'NONE';
    if (route && route.level !== 'NONE') escalationTargets[task.id] = route.targets[0] ?? '';
  }
  return { ...handoff, version, escalations, escalationTargets, calendarReviewNeeded: calendarRenewalNeeded(now, settings) || agencyClock(now, settings).date < settings.calendarFrom };
}
