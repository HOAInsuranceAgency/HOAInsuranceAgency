import { calendarDate, type SalesWorkflowSettings } from './salesWorkflowSettings';

export function agencyClock(at: string, settings: SalesWorkflowSettings) {
  const instant = Date.parse(at);
  if (!Number.isFinite(instant)) throw new Error('Choose a valid timestamp.');
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: settings.timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(instant).map(p => [p.type, p.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}
function shiftDate(date: string, days: number) {
  if (!calendarDate(date)) throw new Error('Choose a valid calendar date.');
  return new Date(Date.parse(`${date}T12:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
}
/** No inferred observed holidays. Dates beyond the published calendar are provisional. */
export function businessDay(date: string, settings: SalesWorkflowSettings) {
  if (!calendarDate(date)) throw new Error('Choose a valid calendar date.');
  const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
  const closure = settings.closures.find(c => c.date === date);
  const open = weekday !== 0 && weekday !== 6 && closure?.closeAt !== null;
  return { open, closeAt: open ? closure?.closeAt ?? settings.closeAt : null,
    early: open && !!closure?.closeAt, provisional: date < settings.calendarFrom || date > settings.calendarThrough };
}
/** Converts a local wall clock to UTC, accounting for DST, without machine timezone assumptions. */
export function agencyInstant(date: string, time: string, settings: SalesWorkflowSettings) {
  if (!calendarDate(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error('Choose a valid local date and time.');
  const target = Date.parse(`${date}T${time}:00Z`);
  let candidate = target;
  for (let attempt = 0; attempt < 4; attempt++) {
    const local = agencyClock(new Date(candidate).toISOString(), settings);
    const delta = target - Date.parse(`${local.date}T${local.time}:00Z`);
    if (!delta) return new Date(candidate).toISOString();
    candidate += delta;
  }
  throw new Error('This time does not exist in the agency timezone. Choose another time.');
}
export function nextBusinessDate(date: string, settings: SalesWorkflowSettings, count = 1) {
  if (!Number.isInteger(count) || count < 1 || count > 60) throw new Error('Choose 1–60 business days.');
  let next = date;
  let provisional = false;
  for (let i = 0; i < 800; i++) {
    next = shiftDate(next, 1);
    const day = businessDay(next, settings);
    provisional ||= day.provisional;
    if (day.open && --count === 0) return { date: next, provisional };
  }
  throw new Error('The calendar has no available business date.');
}
/** Internal target only. Carrier promises and payment terms must use externalDeadline instead. */
export function internalDeadline(from: string, days: number, settings: SalesWorkflowSettings) {
  const start = agencyClock(from, settings);
  const target = nextBusinessDate(start.date, settings, days);
  return { dueAt: agencyInstant(target.date, businessDay(target.date, settings).closeAt!, settings), provisional: target.provisional || businessDay(start.date, settings).provisional };
}
export function externalDeadline(exactTimestamp: string) {
  if (!/^\d{4}-\d{2}-\d{2}T.+(?:Z|[+-]\d{2}:\d{2})$/.test(exactTimestamp) || !calendarDate(exactTimestamp.slice(0, 10)) || !Number.isFinite(Date.parse(exactTimestamp))) throw new Error('Include a valid date and timezone in the external deadline.');
  return { dueAt: new Date(exactTimestamp).toISOString(), external: true as const };
}
export function bindingWindow(now: string, settings: SalesWorkflowSettings) {
  const local = agencyClock(now, settings), day = businessDay(local.date, settings);
  const cutoff = day.early ? settings.earlyClosureCutoff : settings.bindingCutoff;
  const withinHours = day.open && local.time >= settings.openAt && local.time < day.closeAt!;
  const beforeCutoff = day.open && local.time < cutoff;
  const next = !day.open || local.time >= day.closeAt! ? nextBusinessDate(local.date, settings) : { date: local.date, provisional: day.provisional };
  return { withinHours, beforeCutoff, cutoff, provisional: day.provisional || next.provisional,
    nextStaffedAt: withinHours ? now : agencyInstant(next.date, settings.openAt, settings),
    urgentReview: !beforeCutoff, staffedAfterHours: false as const };
}
export function calendarRenewalNeeded(now: string, settings: SalesWorkflowSettings) {
  return agencyClock(now, settings).date >= shiftDate(settings.calendarThrough, -60);
}
export function escalationLevel(dueAt: string, now: string, settings: SalesWorkflowSettings, urgent = false): 'NONE' | 'OWNER' | 'MANAGER' | 'ADMINISTRATOR' {
  const current = Date.parse(now), due = Date.parse(dueAt);
  if (!Number.isFinite(current) || !Number.isFinite(due)) throw new Error('Choose valid task timestamps.');
  if (current <= due) return urgent ? 'MANAGER' : 'NONE';
  const limits = settings.escalations;
  for (const [level, days] of [['ADMINISTRATOR', limits.administratorDays], ['MANAGER', limits.managerDays], ['OWNER', limits.ownerDays]] as const) {
    // Urgency sets a minimum level. Long-running exceptions still reach the administrator.
    if (urgent && level === 'MANAGER') return level;
    if (current >= Date.parse(internalDeadline(dueAt, days, settings).dueAt)) return level;
  }
  return 'NONE';
}
