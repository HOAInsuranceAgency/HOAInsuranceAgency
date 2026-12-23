/** Public, credential-free workflow contracts shared by the CRM and workers. */
/** CHAMPION is accepted only when reading records written before salesperson ownership. */
export type Responsibility = "SALESPERSON" | "CHAMPION";
export type TaskKind = "FOLLOW_UP" | "RESPONSE" | "CALLBACK" | "CARRIER" | "DOCUMENTS" | "CORRECTION" | "TRIAGE" | "FIRST_CONTACT" | "ANNUAL_RETURN" | "PROSPECT_UPDATE" | "RENEWAL_START" | "SUBMISSION" | "QUOTE_TARGET" | "QUOTE_PRESENTATION" | "BIND" | "SERVICE";
export type WorkDomain = "CLIENT" | "CARRIER";
export type BusinessContext = "LEAD" | "RENEWAL" | "SERVICE";
/** Operational delivery contacts; legacy relationships never grant access or route work. */
export interface TeamRouting {
  version: number; ownerId?: string; /** @deprecated Legacy storage only. */ marketingManagerId?: string; intakeOwnerId?: string; integrationOwnerId?: string;
  reportChannelId?: string;
  /** @deprecated Legacy storage only. Sanitized to an empty array on read/write. */
  members: { userId: string; salesManager?: boolean; marketingManager?: boolean; salesManagerId?: string; coverId?: string; away?: boolean; coverFrom?: string; coverThrough?: string }[];
}
export interface TeamEligibility {
  userId: string; name: string; email: string; enabled: boolean;
  /** Response-only hint; never used as an authorization source. */
  canAccessAccount?: boolean;
  /** Display-only. Requesting a handoff grants no account access. */
  handoffEligible?: boolean;
  /** Response-only display hint from the eligibility snapshot. Assignment and
   * delivery always validate current Cognito membership and access separately. */
  available?: boolean;
  /** Derived from current Producer membership, never an editable grant. */
  salesperson: boolean;
  /** Producer's preference for automatic website leads; manual ownership stays available. */
  receiveNewLeads?: boolean;
  /** Initial automated website lead emails; omitted preserves the existing enabled behavior. */
  autoRepliesEnabled?: boolean;
  /** @deprecated Legacy storage only. */ champion?: boolean; frontId?: string; dialpadId?: string; version?: number;
  /** Optional choices when the mapped Front teammate has multiple sending identities. */
  frontChannelId?: string; frontSignatureId?: string;
}
export interface LeadWorkflow {
  leadProgress?: import("./leadProgress").LeadProgress | import("./leadProgress").LegacyLeadProgress;
  accountId: string; name: string; salespersonId?: string; /** @deprecated Legacy storage only. */ championId?: string;
  disposition: "ACTIVE" | "BOUND" | "LOST" | "DISQUALIFIED";
  conversationId?: string; assignmentIssue?: string; humanTakeover?: boolean;
  version: number; updatedAt: string; ownershipModel?: "SALESPERSON";
  deferredUntil?: string; deferredExpiration?: string; deferredAt?: string;
  /** Retain acquisition work for unbound coverage after an account partially binds. */
  openLeadQuoteIds?: string[];
}
export interface LeadTask {
  id: string; accountId: string; title: string; kind: TaskKind; role: Responsibility;
  dueAt: string; status: "OPEN" | "COMPLETE" | "CANCELLED";
  /** @deprecated Legacy clocks are ignored; reminders stay with the assigned person. */
  escalationAt?: string;
  /** Morning reminder is separate from the team's actual commitment. */
  reminderAt?: string;
  episode?: string; conversationId?: string; sourceAt?: string; custom?: boolean;
  sourceIds?: string[];
  reason?: string; notifiedAt?: string; escalatedAt?: string; version: number;
  notifiedRecipientId?: string; escalatedRecipientId?: string;
  completedByCommunicationId?: string;
  domain?: WorkDomain; context?: BusinessContext; policyId?: string; quoteId?: string; marketingTaskId?: string;
  term?: string; lines?: string[]; carrierId?: string;
  /** Milestones require business records; outreach alone cannot close them. */
  milestone?: boolean; specialistId?: string;
  /** @deprecated Legacy helper assignments are ignored and removed on normalization. */
  helperId?: string; helperRequestedBy?: string; helperReason?: "SALES_ASSIST" | "MANAGER_COVER";
  accountableRole?: Responsibility; waitingOn?: "PROSPECT" | "CARRIER" | "CLIENT";
  followUpCount?: number; attemptAt?: string; requirementSourceIds?: string[];
  nextReminderAt?: string; lastReminderAt?: string; ownerEscalationAt?: string; ownerNotifiedAt?: string;
  managerRecipientId?: string; ownerRecipientId?: string; obligationKey?: string; sourceUrl?: string;
  shortTimeline?: boolean; businessDueAt?: string; serviceProgressAt?: string; serviceType?: "CERTIFICATE" | "DOCUMENT" | "GENERAL"; parentTaskId?: string;
  /** An explicit obstacle, never a snooze or evidence of completed business work. */
  blocker?: { reason: string; detail?: string; ownerId: string; reviewAt: string; recordedAt: string; recordedBy: string };
}
export interface Communication {
  id: string; accountId?: string; channel: "EMAIL" | "CALL" | "SMS" | "NOTE";
  provider: "front" | "dialpad" | "crm"; providerId: string; conversationId?: string;
  direction: "INBOUND" | "OUTBOUND" | "INTERNAL"; at: string; subject?: string;
  text?: string; from?: string; to?: string[]; actorId?: string; status: string;
  summary?: string; sourceUrl?: string; seenAt?: string; seenCheckedAt?: string; seenRequestedAt?: string;
  seenError?: string; classification?: "SUBSTANTIVE" | "AUTOMATIC" | "REVIEW";
  resolved?: boolean; workflowApplied?: boolean; version: number;
  attachments?: { id: string; filename: string; content_type: string; size: number }[];
  outcome?: string; outcomeBy?: string; outcomeAt?: string; enrichment?: string;
  endedAt?: string; purpose?: "PROSPECT" | "CARRIER";
  contactApplied?: boolean; resolvedByCommunicationId?: string;
  contactAppliedKind?: "CONTACT" | "ATTEMPT";
  frontDraft?: boolean;
  domain?: WorkDomain; context?: BusinessContext; policyId?: string; quoteId?: string;
  outreachAt?: string; outreachByCommunicationId?: string;
  internalReport?: boolean;
}
export interface IntegrationConfig {
  environment: string; defaultUserId?: string; defaultSalespersonId?: string; defaultChampionId?: string; holidays: string[]; paused: boolean;
  frontCompanyId?: string; frontInboxId?: string; frontChannelId?: string;
  frontSender: string; allowedInboxIds: string[]; testRecipients: string[];
  dialpadCompanyId?: string; dialpadOfficeId?: string; dialpadNumbers: string[];
  sharedSmsNumber: string; frontSmsChannelId?: string;
  activatedAt?: string; version: number;
}
export interface WorkflowContext {
  frontHandoff?: import('./frontLead').FrontHandoff;
  snooze?: import('./leadSnooze').LeadSnooze;
  actorId?: string;
  /** Positive confirmation that automatic tracking is active and recently healthy. */
  trackingHealthy?: boolean;
  frontContext?: { conversationId: string; sharedAccess?: { collaborate: boolean; send: boolean }; assigneeId?: string; routing?: string; purpose?: "PROSPECT" | "CARRIER"; context?: BusinessContext; policyId?: string };
  workflow: LeadWorkflow | null; tasks: LeadTask[]; communications: Communication[];
  team: TeamEligibility[]; issues: { id: string; message: string; at: string }[];
  nextToken?: string; communicationNextToken?: string;
}

export function normalizePhone(value: string): string | null {
  const digits = value.replace(/\D/g, "");
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  return value.trim().startsWith("+") && digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
}

const zone = "America/New_York";
const formatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});
function parts(ms: number) {
  const p = Object.fromEntries(formatter.formatToParts(ms).map(x => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hour: +p.hour, minute: +p.minute };
}
export function businessDate(day: string, holidays: readonly string[]) {
  const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
  return weekday !== 0 && weekday !== 6 && !holidays.includes(day);
}
export function localHour(day: string, hour: number): number {
  const target = Date.parse(`${day}T${String(hour).padStart(2, "0")}:00:00Z`);
  let at = target;
  for (let i = 0; i < 3; i++) {
    const p = parts(at);
    const wall = Date.parse(`${p.day}T${String(p.hour).padStart(2, "0")}:${String(p.minute).padStart(2, "0")}:00Z`);
    at += target - wall;
  }
  return at;
}
function nextDate(day: string): string { return new Date(Date.parse(`${day}T12:00:00Z`) + 86400_000).toISOString().slice(0, 10); }
/** Eight staffed hours per business day, with exact seconds, holidays and DST. */
export function businessDeadline(from: string, days = 1, holidays: readonly string[] = []): string {
  let at = Date.parse(from), remaining = days * 8 * 3600_000;
  if (!Number.isFinite(at) || !Number.isInteger(days) || days < 1 || days > 30) throw new Error("Invalid business deadline");
  let day = parts(at).day;
  for (let i = 0; i < 120; i++, day = nextDate(day)) {
    if (!businessDate(day, holidays)) continue;
    const start = Math.max(at, localHour(day, 9)), end = localHour(day, 17);
    if (start >= end) continue;
    if (remaining <= end - start) return new Date(start + remaining).toISOString();
    remaining -= end - start;
  }
  throw new Error("Agency calendar has no available business time");
}
/** 9am on the Nth business date after the source date. */
export function followUpDeadline(from: string, days = 2, holidays: readonly string[] = []): string {
  if (!Number.isFinite(Date.parse(from)) || !Number.isInteger(days) || days < 1 || days > 30) throw new Error("Invalid follow-up date");
  let day = parts(Date.parse(from)).day, remaining = days;
  for (let i = 0; i < 120; i++) {
    day = nextDate(day);
    if (businessDate(day, holidays) && --remaining === 0) return new Date(localHour(day, 9)).toISOString();
  }
  throw new Error("Agency calendar has no available follow-up date");
}

/** Remind at 9am on the due date, or the last business morning before it. */
export function morningReminderAt(dueAt: string, holidays: readonly string[] = []): string {
  const ms = Date.parse(dueAt);
  if (!Number.isFinite(ms)) throw new Error("Invalid reminder date");
  let day = parts(ms).day;
  for (let i = 0; i < 120; i++) {
    if (businessDate(day, holidays) && localHour(day, 9) <= ms) return new Date(localHour(day, 9)).toISOString();
    day = new Date(Date.parse(`${day}T12:00:00Z`) - 86400_000).toISOString().slice(0, 10);
  }
  throw new Error("Agency calendar has no available reminder date");
}
/** The 9am batch allows a short processing window, never an afternoon catch-up. */
export function reminderWindow(now: string, holidays: readonly string[] = []): boolean {
  const p = parts(Date.parse(now));
  return businessDate(p.day, holidays) && p.hour === 9 && p.minute < 10;
}
export function nextReminderMorning(now: string, holidays: readonly string[] = []): string {
  const ms = Date.parse(now), p = parts(ms);
  return businessDate(p.day, holidays) && ms <= localHour(p.day, 9)
    ? new Date(localHour(p.day, 9)).toISOString() : followUpDeadline(now, 1, holidays);
}
export function scheduleReminders<T extends LeadTask>(task: T, holidays: readonly string[] = []): T {
  const scheduled = { ...task, reminderAt: morningReminderAt(task.dueAt, holidays) };
  delete scheduled.escalationAt; delete scheduled.ownerEscalationAt;
  delete scheduled.escalatedAt; delete scheduled.escalatedRecipientId; delete scheduled.ownerNotifiedAt;
  delete scheduled.managerRecipientId; delete scheduled.ownerRecipientId;
  return scheduled;
}
export function taskWakeAt(task: LeadTask): string | undefined {
  if (task.status !== "OPEN") return undefined;
  const lastReminder = task.lastReminderAt ?? task.notifiedAt;
  const wake = task.nextReminderAt ?? (lastReminder ? followUpDeadline(lastReminder, 1) : task.reminderAt ?? morningReminderAt(task.dueAt));
  return task.blocker && task.blocker.reviewAt > (task.lastReminderAt ?? "") && task.blocker.reviewAt < wake ? task.blocker.reviewAt : wake;
}

export function mergeInboundDeadline(existing: LeadTask | undefined, incoming: LeadTask): LeadTask {
  if (!existing || existing.status !== "OPEN") return incoming;
  if (existing.custom) return existing;
  return { ...existing, dueAt: existing.dueAt < incoming.dueAt ? existing.dueAt : incoming.dueAt };
}
export function canArchive(workflow: LeadWorkflow, tasks: LeadTask[], unresolved: boolean, unhealthy: boolean): boolean {
  if (!workflow.salespersonId || workflow.assignmentIssue || unresolved || unhealthy) return false;
  const open = tasks.filter(t => t.status === "OPEN");
  if (open.some(t => t.dueAt <= new Date().toISOString() || ["RESPONSE", "CALLBACK", "CORRECTION"].includes(t.kind))) return false;
  return workflow.disposition !== "ACTIVE" || open.length > 0;
}
