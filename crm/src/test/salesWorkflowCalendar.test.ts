import { describe, expect, it } from 'vitest';
import { DEFAULT_SALES_WORKFLOW_SETTINGS as defaults, parseSalesWorkflowSettings, resolveWorkflowOwner } from '../../../shared/salesWorkflowSettings';
import { agencyInstant, bindingWindow, businessDay, calendarRenewalNeeded, escalationLevel, externalDeadline, internalDeadline } from '../../../shared/salesWorkflowCalendar';

describe('approved operational calendar', () => {
  it('accepts the approved defaults and keeps named users unassigned', () => {
    expect(parseSalesWorkflowSettings(defaults)).toEqual(defaults);
    expect(resolveWorkflowOwner(defaults, 'billing', 'rep', new Set(['rep']))).toMatchObject({ userId: null, needsAssignment: true });
    expect(resolveWorkflowOwner(defaults, 'servicing', 'rep', new Set(['rep']))).toMatchObject({ userId: 'rep', needsAssignment: false });
  });
  it('uses configured backup only when the primary is unavailable', () => {
    const settings = structuredClone(defaults);
    settings.owners.billing = { primaryUserId: 'finance', backupUserIds: ['backup'] };
    expect(resolveWorkflowOwner(settings, 'billing', '', new Set(['backup']))).toMatchObject({ userId: 'backup', usedBackup: true });
  });
  it('preserves the Thanksgiving long weekend and the noon-closing cutoff', () => {
    expect(internalDeadline('2027-11-24T15:00:00Z', 1, defaults)).toEqual({ dueAt: '2027-11-29T22:00:00.000Z', provisional: false });
    expect(bindingWindow('2027-11-24T14:59:00Z', defaults)).toMatchObject({ withinHours: true, beforeCutoff: true, cutoff: '10:00' });
    expect(bindingWindow('2027-11-24T15:00:00Z', defaults)).toMatchObject({ withinHours: true, beforeCutoff: false, urgentReview: true });
    expect(bindingWindow('2027-11-24T17:00:00Z', defaults)).toMatchObject({ withinHours: false, nextStaffedAt: '2027-11-29T14:00:00.000Z', staffedAfterHours: false });
  });
  it('uses Eastern daylight saving offsets and never invents observed holidays', () => {
    expect(agencyInstant('2027-03-12', '09:00', defaults)).toBe('2027-03-12T14:00:00.000Z');
    expect(agencyInstant('2027-03-15', '09:00', defaults)).toBe('2027-03-15T13:00:00.000Z');
    expect(businessDay('2027-12-27', defaults)).toMatchObject({ open: true, provisional: false });
    expect(businessDay('2028-01-03', defaults)).toMatchObject({ open: true, provisional: true });
    expect(calendarRenewalNeeded('2027-11-02T14:00:00Z', defaults)).toBe(true);
  });
  it('leaves external deadlines on the exact holiday instant', () => {
    expect(externalDeadline('2027-11-25T10:00:00-05:00')).toEqual({ dueAt: '2027-11-25T15:00:00.000Z', external: true });
    expect(() => externalDeadline('2027-11-25T10:00:00')).toThrow('timezone');
    expect(() => externalDeadline('2027-02-30T10:00:00Z')).toThrow('valid date');
  });
  it('escalates only after business-day targets and immediately flags urgent exceptions', () => {
    expect(escalationLevel('2027-11-24T17:00:00Z', '2027-11-29T22:00:00Z', defaults)).toBe('OWNER');
    expect(escalationLevel('2027-11-24T17:00:00Z', '2027-11-30T22:00:00Z', defaults)).toBe('MANAGER');
    expect(escalationLevel('2027-11-24T17:00:00Z', '2027-12-03T22:00:00Z', defaults)).toBe('ADMINISTRATOR');
    expect(escalationLevel('2027-11-24T17:00:00Z', '2027-11-24T16:00:00Z', defaults, true)).toBe('MANAGER');
  });
  it('rejects invalid dates, unsafe cutoffs, duplicate holidays and self escalation', () => {
    for (const patch of [
      { calendarThrough: '2027-02-30' }, { earlyClosureCutoff: '12:00' }, { bindingCutoff: '18:00' }, { digestAt: '18:00' }, { digestAt: '12:00' },
      { closures: [...defaults.closures, defaults.closures[0]] }, { managers: [{ userId: 'rep', managerId: 'rep' }] }, { afterHours: 'STAFFED' },
    ]) expect(() => parseSalesWorkflowSettings({ ...defaults, ...patch })).toThrow();
  });
});
