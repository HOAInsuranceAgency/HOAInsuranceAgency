import type { SalesWorkflowSettings } from './salesWorkflowSettings';
import { agencyClock, agencyInstant, calendarRenewalNeeded, escalationLevel } from './salesWorkflowCalendar';
import { handoffTaskActionAt, handoffTaskBlocked, type HandoffTask, type HandoffView, type PolicyHandoff } from './policyHandoff';

export function taskRouting(handoff: PolicyHandoff, task: HandoffTask, now: string, settings: SalesWorkflowSettings, eligible?: ReadonlySet<string>) {
  if (task.status === 'DONE' || handoffTaskBlocked(handoff, task)) return;
  const dueAt = task.payment?.dueOn ? agencyInstant(task.payment.dueOn, '23:59', settings) : handoffTaskActionAt(task);
  if (!dueAt) return;
  const urgent = task.payment?.needsAttention === true || task.id === 'discrepancyTriage' ||
    (!!task.carrierPromisedAt && Date.parse(task.carrierPromisedAt) <= Date.parse(now));
  const level = escalationLevel(dueAt, now, settings, urgent);
  const admin = settings.owners.administrator;
  const available = (id:string) => !!id && (!eligible || eligible.has(id));
  const administrators = [admin.primaryUserId, ...admin.backupUserIds].filter(available);
  const owners = [task.ownerId, ...task.backupIds].filter(available);
  const candidates = owners.length ? owners : administrators;
  const manager = settings.managers.find(m => m.userId === candidates[0] && available(m.managerId))?.managerId;
  const targets = level === 'MANAGER' && manager ? [manager, ...administrators]
    : level === 'ADMINISTRATOR' || level === 'MANAGER' ? administrators : candidates;
  return { dueAt, urgent, level, candidates, targets };
}

export function handoffView(handoff: PolicyHandoff, version: number, now: string, settings: SalesWorkflowSettings, eligible?: ReadonlySet<string>): HandoffView {
  const escalations: HandoffView['escalations'] = {};
  const escalationTargets: Record<string, string> = {};
  for (const task of handoff.tasks) {
    const route = taskRouting(handoff, task, now, settings, eligible);
    escalations[task.id] = route?.level ?? 'NONE';
    if (route && route.level !== 'NONE') escalationTargets[task.id] = route.targets[0] ?? '';
  }
  return { ...handoff, version, escalations, escalationTargets, calendarReviewNeeded: calendarRenewalNeeded(now, settings) || agencyClock(now, settings).date < settings.calendarFrom };
}
