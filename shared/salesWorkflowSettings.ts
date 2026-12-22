/** Operational routing preferences never grant account access or payroll authority. */
export const SALES_WORKFLOW_SETTINGS_KEY = 'settings:sales-workflow:v1';
export const OWNER_ROLES = ['servicing', 'billing', 'commission', 'administrator', 'payrollCalendar'] as const;
export type OwnerRole = typeof OWNER_ROLES[number];
export const DEADLINE_KINDS = ['bindingFollowUp', 'binderDelivery', 'policyCollection', 'policyReview', 'policyDelivery', 'discrepancyTriage', 'invoicePreparation', 'commissionSetup'] as const;
export type DeadlineKind = typeof DEADLINE_KINDS[number];
export interface WorkflowOwner { primaryUserId: string; backupUserIds: string[] }
export interface SalesWorkflowSettings {
  timezone: string;
  openAt: string; closeAt: string; digestAt: string; bindingCutoff: string; earlyClosureCutoff: string;
  afterHours: 'UNSTAFFED';
  calendarFrom: string; calendarThrough: string;
  closures: { date: string; closeAt: string | null; label: string }[];
  owners: Record<OwnerRole, WorkflowOwner>;
  managers: { userId: string; managerId: string }[];
  deadlines: Record<DeadlineKind, number>;
  escalations: { ownerDays: number; managerDays: number; administratorDays: number; upcomingDays: number; payrollAlertDays: number };
  policyNumberApproverIds: string[];
}
export const DEFAULT_SALES_WORKFLOW_SETTINGS: SalesWorkflowSettings = {
  timezone: 'America/New_York', openAt: '09:00', closeAt: '17:00', digestAt: '08:15', bindingCutoff: '15:00', earlyClosureCutoff: '10:00', afterHours: 'UNSTAFFED',
  calendarFrom: '2026-12-31', calendarThrough: '2028-01-01',
  closures: [
    { date: '2026-12-31', closeAt: '12:00', label: 'New Year’s Eve' },
    { date: '2027-01-01', closeAt: null, label: 'New Year’s Day' },
    { date: '2027-01-18', closeAt: null, label: 'Martin Luther King Jr. Day' },
    { date: '2027-02-15', closeAt: null, label: 'Presidents Day' },
    { date: '2027-05-31', closeAt: null, label: 'Memorial Day' },
    { date: '2027-07-05', closeAt: null, label: 'Independence Day observed' },
    { date: '2027-09-06', closeAt: null, label: 'Labor Day' },
    { date: '2027-10-11', closeAt: null, label: 'Columbus Day' },
    { date: '2027-11-11', closeAt: null, label: 'Veterans Day' },
    { date: '2027-11-24', closeAt: '12:00', label: 'Thanksgiving early closure' },
    { date: '2027-11-25', closeAt: null, label: 'Thanksgiving' },
    { date: '2027-11-26', closeAt: null, label: 'Day after Thanksgiving' },
    { date: '2027-12-24', closeAt: '12:00', label: 'Christmas Eve' },
    { date: '2027-12-31', closeAt: '12:00', label: 'New Year’s Eve' },
  ],
  owners: {
    servicing: { primaryUserId: '', backupUserIds: [] },
    billing: { primaryUserId: '', backupUserIds: [] },
    commission: { primaryUserId: '', backupUserIds: [] },
    administrator: { primaryUserId: '', backupUserIds: [] },
    payrollCalendar: { primaryUserId: '', backupUserIds: [] },
  },
  managers: [], policyNumberApproverIds: [],
  deadlines: { bindingFollowUp: 1, binderDelivery: 1, policyCollection: 5, policyReview: 2, policyDelivery: 1, discrepancyTriage: 1, invoicePreparation: 1, commissionSetup: 3 },
  escalations: { ownerDays: 1, managerDays: 2, administratorDays: 5, upcomingDays: 2, payrollAlertDays: 2 },
};
const record = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid workflow settings.');
  return value as Record<string, unknown>;
};
export function calendarDate(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(`${value}T12:00:00Z`)) && new Date(`${value}T12:00:00Z`).toISOString().slice(0, 10) === value;
}
function time(value: unknown): string {
  if (typeof value !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) throw new Error('Use a valid time.');
  return value;
}
function userId(value: unknown): string {
  if (typeof value !== 'string' || (value && !/^[a-zA-Z0-9_-]{1,128}$/.test(value))) throw new Error('Choose a valid user.');
  return value;
}
function userIds(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 50) throw new Error('Choose up to 50 users.');
  return [...new Set(value.map(userId).filter(Boolean))];
}
function days(value: unknown): number {
  if (!Number.isInteger(value) || Number(value) < 1 || Number(value) > 60) throw new Error('Choose 1–60 business days.');
  return Number(value);
}
/** Keep older records readable so an administrator can repair a digest that
 * was allowed on an early-closing day. New drafts and writes remain strict. */
export function parseSalesWorkflowSettings(value: unknown): SalesWorkflowSettings {
  const settings = parseStoredWorkflowSettings(value);
  validateDigestWindow(settings);
  return settings;
}

export function validateDigestWindow({digestAt, closeAt, closures}: SalesWorkflowSettings) {
  if (digestAt >= closeAt) throw new Error('Choose a morning digest before closing time.');
  const closure = closures.find(day => day.closeAt && digestAt >= day.closeAt);
  if (closure) throw new Error('Choose a digest before the early closing time on ' + closure.date + '.');
}

export function parseStoredWorkflowSettings(value: unknown): SalesWorkflowSettings {
  const raw = record(value);
  const timezone = raw.timezone;
  if (typeof timezone !== 'string' || timezone.length > 80) throw new Error('Choose a valid timezone.');
  try { new Intl.DateTimeFormat('en', { timeZone: timezone }).format(); } catch { throw new Error('Choose a valid timezone.'); }
  const openAt = time(raw.openAt), closeAt = time(raw.closeAt), digestAt = time(raw.digestAt), bindingCutoff = time(raw.bindingCutoff), earlyClosureCutoff = time(raw.earlyClosureCutoff);
  if (openAt >= closeAt || bindingCutoff < openAt || bindingCutoff >= closeAt || earlyClosureCutoff < openAt) throw new Error('Cutoff times must fall within business hours.');
  if (raw.afterHours !== 'UNSTAFFED') throw new Error('Staffed after-hours service is not configured.');
  if (!calendarDate(raw.calendarFrom) || !calendarDate(raw.calendarThrough) || raw.calendarThrough < raw.calendarFrom) throw new Error('Choose a valid calendar period.');
  if (!Array.isArray(raw.closures) || raw.closures.length > 366) throw new Error('Choose up to 366 closures.');
  const closures = raw.closures.map(value => {
    const c = record(value);
    if (!calendarDate(c.date) || c.date < String(raw.calendarFrom) || c.date > String(raw.calendarThrough)) throw new Error('Closures must fall within the calendar period.');
    const end = c.closeAt === null ? null : time(c.closeAt);
    if (end && (end <= openAt || end >= closeAt || earlyClosureCutoff >= end)) throw new Error('Early closure must follow opening and the early cutoff, and precede normal closing.');
    if (typeof c.label !== 'string' || !c.label.trim() || c.label.length > 120) throw new Error('Name each holiday or early closure.');
    return { date: c.date, closeAt: end, label: c.label.trim() };
  }).sort((a, b) => a.date.localeCompare(b.date));
  if (new Set(closures.map(c => c.date)).size !== closures.length) throw new Error('A date can only have one closure.');
  const owners = record(raw.owners), deadlines = record(raw.deadlines), escalations = record(raw.escalations);
  if (!Array.isArray(raw.managers) || raw.managers.length > 500) throw new Error('Invalid manager assignments.');
  const managers = raw.managers.map(value => {
    const m = record(value), id = userId(m.userId), managerId = userId(m.managerId);
    if (!id || !managerId || id === managerId) throw new Error('Assign a different user as manager.');
    return { userId: id, managerId };
  });
  if (new Set(managers.map(m => m.userId)).size !== managers.length) throw new Error('Assign only one escalation manager per user.');
  const parsedEscalations = Object.fromEntries(Object.keys(DEFAULT_SALES_WORKFLOW_SETTINGS.escalations).map(key => [key, days(escalations[key])])) as SalesWorkflowSettings['escalations'];
  if (parsedEscalations.ownerDays >= parsedEscalations.managerDays || parsedEscalations.managerDays >= parsedEscalations.administratorDays) throw new Error('Escalate to the owner, then manager, then administrator.');
  return { timezone, openAt, closeAt, digestAt, bindingCutoff, earlyClosureCutoff, afterHours: 'UNSTAFFED', calendarFrom: raw.calendarFrom, calendarThrough: raw.calendarThrough, closures, managers,
    policyNumberApproverIds: userIds(raw.policyNumberApproverIds),
    owners: Object.fromEntries(OWNER_ROLES.map(role => { const owner = record(owners[role]); return [role, { primaryUserId: userId(owner.primaryUserId), backupUserIds: userIds(owner.backupUserIds).filter(id => id !== owner.primaryUserId) }]; })) as SalesWorkflowSettings['owners'],
    deadlines: Object.fromEntries(DEADLINE_KINDS.map(key => [key, days(deadlines[key])])) as SalesWorkflowSettings['deadlines'], escalations: parsedEscalations };
}

/** Missing or unavailable people remain visible, never silently replaced by a role label. */
export function resolveWorkflowOwner(settings: SalesWorkflowSettings, role: OwnerRole, assignedRepId: string | undefined, availableUserIds: ReadonlySet<string>) {
  const rule = settings.owners[role];
  const candidates = [rule.primaryUserId || (role === 'servicing' ? assignedRepId : undefined), ...rule.backupUserIds, role === 'servicing' ? assignedRepId : undefined].filter((id): id is string => !!id);
  const userId = candidates.find(id => availableUserIds.has(id)) ?? null;
  return { userId, needsAssignment: !userId, usedBackup: !!userId && userId !== candidates[0] };
}
