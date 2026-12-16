import type { SalesWorkflowSettings } from './salesWorkflowSettings';
import { calendarRenewalNeeded, escalationLevel } from './salesWorkflowCalendar';
import { handoffTaskActionAt, handoffTaskBlocked, type HandoffTask, type HandoffView, type PolicyHandoff } from './policyHandoff';

export function taskRouting(handoff: PolicyHandoff, task: HandoffTask, now: string, settings: SalesWorkflowSettings) {
  if (task.status === 'DONE' || handoffTaskBlocked(handoff, task)) return;
  const dueAt = handoffTaskActionAt(task);
  const urgent = task.id === 'discrepancyTriage' ||
    (!!task.carrierPromisedAt && Date.parse(task.carrierPromisedAt) <= Date.parse(now));
  const level = escalationLevel(dueAt, now, settings, urgent);
  const admin = settings.owners.administrator;
  const administrators = [admin.primaryUserId, ...admin.backupUserIds].filter(Boolean);
  const owners = [task.ownerId, ...task.backupIds].filter(Boolean);
  const candidates = owners.length ? owners : administrators;
  const manager = settings.managers.find(m => m.userId === task.ownerId)?.managerId;
  const targets = level === 'MANAGER' && manager ? [manager, ...administrators]
    : level === 'ADMINISTRATOR' || level === 'MANAGER' ? administrators : candidates;
  return { dueAt, urgent, level, candidates, targets };
}

export function handoffView(handoff: PolicyHandoff, version: number, now: string, settings: SalesWorkflowSettings): HandoffView {
  const escalations: HandoffView['escalations'] = {};
  const escalationTargets: Record<string, string> = {};
  for (const task of handoff.tasks) {
    const route = taskRouting(handoff, task, now, settings);
    escalations[task.id] = route?.level ?? 'NONE';
    if (route && route.level !== 'NONE') escalationTargets[task.id] = route.targets[0] ?? '';
  }
  return { ...handoff, version, escalations, escalationTargets, calendarReviewNeeded: calendarRenewalNeeded(now, settings) };
}
