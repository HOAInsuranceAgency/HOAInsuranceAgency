import { isDuplicateLookup } from '../../../shared/apiOperations';
import { formatUsdDollars } from '../../../shared/money';
import { liveUpdates } from "./liveUpdates";
import { assertGraphqlErrors } from './apiResponse';
import { generateClient } from "aws-amplify/data";
import { getCurrentUser } from "aws-amplify/auth";
import type { Schema } from "../../amplify/data/resource";
import { urgencyBadge, LICENSE_EXPIRY_SCALE, type BadgeClass } from "./badges";
import { LICENSE_STATUS_LABELS } from "../../../shared/enums";
import { activeRoleHeaders } from "./activeRole";

/**
 * Models that carry `lastWriteBy`, and therefore get an actor stamped on
 * every create and update.
 *
 * Kept in step with `STREAMED_MODELS` in `amplify/backend.ts` — a model
 * streamed without the column is attributed to "system" forever, and a model
 * with the column but no stream just carries an unread value. The enums test
 * asserts the two lists match, which is cheaper than finding out from an
 * activity log that says "System" for everything.
 */
export const ATTRIBUTED_MODELS: ReadonlySet<string> = new Set([
  "Account",
  "Contact",
  "PriorCarrier",
  "Building",
  "Blanket",
  "GlApplication",
  "GlClassCode",
  "DoApplication",
  "DoCoveragePart",
  "Loss",
  "Quote",
  "Policy",
  "Certificate",
  "Invoice",
  "Document",
]);

/**
 * The signed-in user's Cognito sub, cached for the tab's lifetime.
 *
 * One `getCurrentUser()` per session rather than per write. The sub does not
 * change while a session lasts, and a failed lookup resolves to `null` — the
 * write then carries no actor and the stream handler calls it "system",
 * which is the honest answer rather than a blocked save.
 */
let actorPromise: Promise<string | null> | undefined;
/** Exported for write sites that stamp an explicit by/at pair (producer of
 * record confirmation) in addition to the proxy's lastWriteBy. */
export function currentActor(): Promise<string | null> {
  actorPromise ??= getCurrentUser()
    .then((u) => u.userId)
    .catch(() => null);
  return actorPromise;
}

/**
 * Stamp `lastWriteBy` on every create and update, once, here.
 *
 * ## Why a proxy and not a helper at each call site
 *
 * The spec's sketch was a `write()` wrapper that each mutation calls. There
 * are around forty write sites, and the ones that matter most are the ones
 * somebody adds next year — a wrapper you have to remember is a wrapper that
 * gets forgotten, and the symptom is an activity log that says "System" for a
 * change a person made. Nobody would notice for months.
 *
 * Wrapping the client instead makes attribution a property of writing at all.
 * A new screen gets it without knowing it exists, and the only way to write
 * without an actor is to reach past `client`, which nothing does.
 *
 * The cost is one cast: `generateClient` returns a deeply generic type that
 * a `Proxy` cannot preserve structurally. The proxy adds a key to an
 * argument object and changes nothing else, so the cast is describing what is
 * true rather than papering over what isn't.
 *
 * Only `create` and `update` receive attribution. All writes also hold a
 * live-update barrier and publish metadata-only invalidations. A `delete` takes `{ id }` and has
 * nowhere to put an actor — the stream still sees the removal, and the row it
 * writes is attributed to "system". That is a real gap in attribution and it
 * is called out in the Activity tab rather than hidden.
 */
/** A few legacy read APIs use GraphQL mutation fields. They must not create
 * write barriers or invalidate themselves when polled. Unknown operations
 * remain writes; this allowlist grants no API permissions. */
function isReadOnlyMutation(field: string, argument: unknown): boolean {
  const input = argument && typeof argument === 'object' ? argument as Record<string, unknown> : {};
  if (field === 'commissionAction') return ['intakeWorkspace', 'getStatementIntake', 'previewIntakeSettlement', 'policyIntakeContext', 'getIntakeWorkingDraft', 'payrollWorkspace', 'payrollAudit', 'commissionExceptions', 'commissionRunWorkspace', 'commissionRunReceiptChoices'].includes(String(input.operation));
  if (field === 'crmFile') return input.operation === 'read' || input.operation === 'list';
  if (field === 'brokerFeeAction' || (field === 'communicationWrite' && input.operation === 'duplicateReview')) {
    try {
      const value = typeof input.input === 'string' ? JSON.parse(input.input) : input.input;
      return field === 'brokerFeeAction' ? value?.op === 'status' : isDuplicateLookup(value?.op);
    } catch { return false; }
  }
  return false;
}

function withActor<T extends object>(raw: T): T {
  const models = (raw as { models: Record<string, Record<string, unknown>> }).models;
  const wrapped = new Proxy(models, {
    get(target, modelName: string) {
      const model = target[modelName];
      if (!model) return model;
      return new Proxy(model, {
        get(m, op: string) {
          const fn = m[op];
          if (typeof fn !== "function" || (op !== "create" && op !== "update" && op !== "delete")) {
            return fn;
          }
          return async (input: Record<string, unknown>, ...rest: unknown[]) => {
            const release = liveUpdates.acquireBlock("write");
            try {
              const actor = op !== "delete" && ATTRIBUTED_MODELS.has(modelName) ? await currentActor() : null;
              const stamped = actor ? { ...input, lastWriteBy: actor } : input;
              return await (fn as (...a: unknown[]) => unknown).call(m, stamped, ...rest);
            } finally { release(); liveUpdates.invalidate(); }
          };
        },
      });
    },
  });
  const mutations = (raw as { mutations?: Record<string, unknown> }).mutations;
  const wrappedMutations = mutations && new Proxy(mutations, {
    get(target, prop: string) {
      const fn = target[prop];
      if (typeof fn !== 'function') return fn;
      return async (...args: unknown[]) => {
        if (isReadOnlyMutation(prop, args[0])) return fn.apply(target, args);
        const release = liveUpdates.acquireBlock("write");
        try { return await fn.apply(target, args); }
        finally { release(); liveUpdates.invalidate(); }
      };
    },
  });
  return new Proxy(raw, {
    get(target, prop: string) {
      if (prop === "models") return wrapped;
      if (prop === "mutations") return wrappedMutations;
      return (target as Record<string, unknown>)[prop];
    },
  }) as T;
}

export const client = withActor(generateClient<Schema>({ headers: activeRoleHeaders }));

export type Account = Schema["Account"]["type"];
export type Building = Schema["Building"]["type"];
export type Contact = Schema["Contact"]["type"];
export type PriorCarrier = Schema["PriorCarrier"]["type"];
export type Blanket = Schema["Blanket"]["type"];
export type Loss = Schema["Loss"]["type"];
export type Activity = Schema["Activity"]["type"];
export type GlApplication = Schema["GlApplication"]["type"];
export type GlClassCode = Schema["GlClassCode"]["type"];
export type DoApplication = Schema["DoApplication"]["type"];
export type DoCoveragePart = Schema["DoCoveragePart"]["type"];
export type Quote = Schema["Quote"]["type"];
export type Policy = Schema["Policy"]["type"];
export type Carrier = Schema["Carrier"]["type"];
export type AppetiteGuide = Schema["AppetiteGuide"]["type"];
export type CrmDocument = Schema["Document"]["type"];
export type Certificate = Schema["Certificate"]["type"];
export type Invoice = Schema["Invoice"]["type"];
export type InvoiceLine = Schema["InvoiceLine"]["type"];
export type UserProfile = Schema["UserProfile"]["type"];
export type License = Schema["License"]["type"];
export type AgencySettings = Schema["AgencySettings"]["type"];
export type MarketingTask = Schema["MarketingTask"]["type"];


// Lines of authority are the licensing counterpart to lines of business —
// they're what a state license actually grants. Alphabetical.
export const LINES_OF_AUTHORITY = [
  "Adjuster",
  "Casualty",
  "Health",
  "Life",
  "Personal Lines",
  "Property",
  "Surplus Lines",
  "Variable Products",
];

/**
 * Licensing's own vocabulary for where a licence sits.
 *
 * Deliberately not `UrgencyLevel`: a licence that has run out is "expired",
 * not "overdue" (nothing is late — the permission is simply gone), and a
 * licence with months left is "ok" rather than "calm". `Licensing` branches on
 * these words in seven places.
 */
export type LicenseLevel = "ok" | "soon" | "urgent" | "expired" | "unknown";

/**
 * Compliance state of a license, derived from its expiration date and
 * overlaid on the manually-set status. Expiry is the thing that actually
 * stops you writing business, so a past date always wins over a stale
 * "ACTIVE" flag.
 *
 * A wrapper around `urgencyBadge`, not a replacement for it, for two reasons
 * the ladder cannot express:
 *
 *  1. The status override runs *before* the ladder. A LAPSED licence is red
 *     and reads "Lapsed" however far off its expiration date is, so this is a
 *     branch above the arithmetic rather than another rung on it.
 *  2. The level is renamed at this boundary — see `LicenseLevel`.
 *
 * The cutoffs themselves live in `LICENSE_EXPIRY_SCALE`.
 */
export function licenseHealth(l: {
  status?: string | null;
  expirationDate?: string | null;
}): { level: LicenseLevel; label: string; cls: BadgeClass } {
  if (l.status && l.status !== "ACTIVE" && l.status !== "PENDING") {
    const label = LICENSE_STATUS_LABELS[l.status] ?? l.status;
    return { level: "expired", label, cls: "red" };
  }
  const { cls, label, level } = urgencyBadge(
    daysUntil(l.expirationDate),
    LICENSE_EXPIRY_SCALE
  );
  return {
    cls,
    label,
    level: level === "overdue" ? "expired" : level === "calm" ? "ok" : level,
  };
}

// Alphabetical.
export const LINES_OF_BUSINESS = [
  /**
   * Bare "Property" retired 2026-08-24 (Jake's call): two overlapping
   * names for one line is how paper gets mislabeled. Property is either
   * "Commercial Property" — the canonical, financeable form on the signed
   * allow-list — or "Residential Property", which is on neither signed
   * list and so never finances. Existing rows were data-migrated to
   * "Commercial Property"; the ACORD prior-coverage mapping accepts both
   * spellings for its Property row. ("D&O", "Workers Comp" and
   * "Crime/Fidelity" still have a canonicalization gap vs the allow-list;
   * renaming them touches ACORD mappings and is tracked separately.)
   */
  "Commercial Property",
  "Crime/Fidelity",
  "D&O",
  "Earthquake",
  "Flood",
  "General Liability",
  "HO-6",
  "Professional Liability",
  "Residential Property",
  "Umbrella",
  "Workers Comp",
];

/**
 * What a carrier programme is *good at*, as the office describes it.
 *
 * A hand-written vocabulary rather than a schema enum, same as
 * `LINES_OF_BUSINESS` and for the reason PATTERNS gives under "where the rule
 * does not apply": these are judgement labels the agency expects to reword as
 * its book changes, and an `a.enum` would freeze them into a migration.
 *
 * They are read, sorted and eyeballed — never matched. `AppetiteGuide.
 * bestFitBusiness` explains why: nothing on an account says whether it is a
 * clean condo or a difficult one, so filtering on these would drop carriers
 * silently instead of ranking them. The typed restriction columns beside them
 * are what decide a match.
 *
 * Alphabetical.
 */
export const BEST_FIT_BUSINESS = [
  "Clean condo",
  "Coastal",
  "Contractor",
  "Difficult condo",
  "High-loss",
  "Property manager",
  "Small commercial",
];

/** Whole numbers with thousands separators: 11000 -> "11,000". */
export function fmtNum(n: number | null | undefined): string {
  if (n == null) return "—";
  return n.toLocaleString("en-US");
}

export function fmtMoney(n: number | null | undefined): string {
  if (n == null) return "—";
  if (typeof n === "number") return formatUsdDollars(n, "whole");
  return (n as number).toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
}

export function fmtDate(d: string | null | undefined): string {
  if (!d) return "—";
  return new Date(d + (d.length === 10 ? "T00:00:00" : "")).toLocaleDateString("en-US");
}

/**
 * A phone number as this agency writes it: `(555) 123-4567` for a plain
 * 10-digit US entry, and **the input verbatim** for everything else.
 *
 * The verbatim half is the important half. `Account.contactPhone` and friends
 * are freeform `a.string()` columns — the schema comment at
 * `amplify/data/resource.ts:118` explains that `a.phone()` only accepts E.164,
 * which this agency's data is not — so the column legitimately holds
 * `+44 20 7123 4567`, `(555) 123-4567 x212`, and a 7-digit local number an
 * office manager gave over the phone. A formatter that reshaped those would be
 * corrupting data, not tidying it, so three things opt out of reformatting:
 *
 *  - a leading `+`, which is the caller saying "this is an E.164/international
 *    number, the digits after me are not an area code";
 *  - any letter, which means an extension (`x212`) or a vanity number;
 *  - a digit count that isn't exactly 10 — 7 digits has no area code to place
 *    and 11+ has something in front of one, and inventing either is a guess.
 *
 * Punctuation is otherwise ignored, so `555.123.4567`, `555-123-4567` and
 * `(555) 123-4567` all land on the same rendering, and applying this to its
 * own output is a no-op. That idempotence is what lets `PhoneInput` store the
 * formatted string and this function render it again on read.
 */
export function normalizePhone(v: string): string {
  const s = v.trim();
  if (s.startsWith("+") || /[A-Za-z]/.test(s)) return s;
  const digits = s.replace(/\D/g, "");
  if (digits.length !== 10) return s;
  return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
}

/**
 * The display counterpart of `normalizePhone`, in the shape of `fmtMoney` and
 * `fmtDate`: `"—"` for a value that isn't there. Every read-only phone render
 * goes through this.
 */
export function fmtPhone(v: string | null | undefined): string {
  if (blank(v)) return "—";
  return normalizePhone(String(v));
}

/** Display a provider's exact North American E.164 number using our usual
 * phone style. This is display-only; freeform contact input remains unchanged. */
export function fmtProviderPhone(v: string | null | undefined): string {
  return fmtPhone(v?.replace(/^\+1(\d{10})$/, "$1"));
}

/**
 * Throws on GraphQL errors or a null payload; returns the data.
 *
 * Amplify **resolves** a failed mutation rather than rejecting it, so every
 * write has to check `{ data, errors }` by hand. INVENTORY §1.2 counts 36 such
 * checks across 24 files in three mutually inconsistent spellings, ten of
 * which do not throw at all — a rejected create that clears the form and says
 * nothing. Two details this fixes rather than merely centralises:
 *
 *  - **The null-data message is not empty.** The most common spelling,
 *    `if (errors?.length || !data) throw new Error(errors?.[0]?.message)`,
 *    constructs `new Error(undefined)` whenever `data` is null and `errors` is
 *    empty, and is rescued only by `friendlyError`'s `msg || fallback`. Here
 *    that case has its own sentence.
 *  - **Every error is reported, not just the first.** AppSync returns one
 *    entry per failed field; `errors[0].message` throws the rest away.
 *    `friendlyError`'s rules are substring tests, so they still classify a
 *    joined message.
 *
 * For mutations and for reads that must find something. A `get` whose miss is
 * a legitimate outcome (`data: null`, no errors) should branch on `data`
 * itself — this would turn "not found" into a thrown failure.
 */
export function unwrap<T>(r: {
  data: T | null;
  errors?: { message: string }[];
}): T {
  assertNoErrors(r);
  if (r.data == null) {
    throw new Error("The server accepted that but returned nothing.");
  }
  return r.data;
}

/**
 * `unwrap` without the payload check: throws on GraphQL errors and returns
 * nothing.
 *
 * For a **delete**, and for the writes whose result is genuinely unused. A
 * delete resolves with `data: null` and no errors when the row was already
 * gone — two tabs open, or two people on the same account — and that is the
 * state the caller was asking for, not a failure. Putting `unwrap` there would
 * report "couldn't remove that" about a row that does not exist, and keep
 * reporting it on every retry.
 */
export function assertNoErrors(r: { errors?: { message: string }[] }): void {
  assertGraphqlErrors(r);
}

// Keep the existing form API while previews import the pure module directly.
export { validateAccountFields } from "./accountValidation";

/**
 * The one message for "the ACORD template isn't in S3". `AccountDetail` and
 * `FormsTab` each had their own wording for it; both now come from here so
 * the advice can only be changed in one place. Exported so those two can
 * tell a classified template failure from an unclassified one and keep their
 * own "Generation failed: …" prefix off it — see `friendlyError`.
 */
export const TEMPLATE_MISSING_MESSAGE =
  "That ACORD template hasn't been uploaded yet. Go to Settings → ACORD " +
  "templates, upload the fillable PDF, then try again — nothing you entered was lost.";

/**
 * Only `fetchTemplate` (`lib/acordPdf.ts`) produces this string, and it only ever
 * fetches templates, so the token cannot appear on any other code path.
 *
 * The two regexes this replaces also matched a bare `403|404`, and
 * `AccountDetail`'s also matched `NoSuchKey`. Both are dropped deliberately:
 *
 *  - Neither can occur on the template path. `fetchTemplate` calls `getUrl`
 *    without `validateObjectExistence`, so a missing object never surfaces as
 *    `NoSuchKey` — the presigned URL resolves and the `fetch` 404s, which is
 *    already reported as "Template fetch failed (404)".
 *  - Both are unsafe as substring tests now that this helper runs at every
 *    call site: `NoSuchKey` is exactly what a genuinely deleted *document*
 *    raises in `FilePreview`/`DocumentsPanel`, and `404` matches any message
 *    that merely contains those three digits (an id, an amount, a field name).
 */
const TEMPLATE_MISSING_RE = /Template fetch failed/;

/** Turn raw GraphQL/AppSync errors into something a human can act on. */
export function friendlyError(err: unknown, fallback: string): string {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  if (msg.includes("Conversation is unavailable within the Front token's inbox scope")
    || msg.includes("Conversation is outside the configured inboxes"))
    return "Move this conversation to HOA Sales or Insurance to enable CRM tracking.";
  if (TEMPLATE_MISSING_RE.test(msg)) return TEMPLATE_MISSING_MESSAGE;
  const varMatch = msg.match(/Variable '(\w+)' has an invalid value/);
  if (varMatch) return `"${varMatch[1]}" has an invalid value — please check that field.`;
  if (/Not Authorized|Unauthorized/i.test(msg))
    return "You don't have permission to do that.";
  if (/Network(Error| error)|Failed to fetch/i.test(msg))
    return "Network problem — check your connection and try again.";
  return msg || fallback;
}

// ── Field-level validators ───────────────────────────────────────────
// Same contract as validateAccountFields: return a list of human-readable
// problems, empty = valid, so callers compose by concatenation:
//
//   const problems = [
//     ...validateAccountFields(form),
//     ...validateYear(form.roofUpdatedYear, "Roof updated year", { maxYearsAhead: 1 }),
//   ];
//
// Absent values are always "not provided, skip" — every existing call site
// guards with `if (field)` before checking, and required-ness is asserted
// separately (e.g. NewLead's `if (!form.name.trim())`). Validators here must
// never make an optional field fail just for being blank.

/**
 * Email shape check. Two variants existed: client.ts's `[^\s@]+` TLD and
 * QuoteApp's `[^\s@]{2,}`. The `{2,}` form wins — the root zone has no
 * single-character TLDs, so it rejects "a@b.c" typos without rejecting any
 * real address. Exported so `web` can drop its private copy.
 */
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** "" / whitespace / null / undefined all mean "not provided". `0` does not. */
function blank(v: string | number | null | undefined): boolean {
  return v == null || String(v).trim() === "";
}

const ISO_DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Real calendar day, decided by arithmetic only — no `new Date()`, so no
 *  timezone can shift it (see §1.7's UTC-vs-local split). */
function isIsoDay(v: string): boolean {
  const m = ISO_DAY_RE.exec(v);
  if (!m) return false;
  const [, y, mo, d] = m;
  const year = Number(y);
  const month = Number(mo);
  const day = Number(d);
  if (month < 1 || month > 12 || day < 1) return false;
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const lengths = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day <= lengths[month - 1];
}

/**
 * Start-before-end for a pair of ISO day strings. Compared with `<=` on the
 * raw strings — correct for ISO-8601 and free of any timezone question.
 * Equal dates are valid: a one-day term is legitimate, and both existing
 * implementations (CoverageForm, Licensing) only reject `start > end`.
 *
 * Either side absent → no ordering problem. A present-but-malformed side is
 * reported on its own; ordering is only checked once both parse.
 */
export function validateDateRange(
  start: string | null | undefined,
  end: string | null | undefined,
  startLabel = "Effective date",
  endLabel = "expiration date"
): string[] {
  const problems: string[] = [];
  const s = blank(start) ? "" : String(start).trim();
  const e = blank(end) ? "" : String(end).trim();
  if (s && !isIsoDay(s)) problems.push(`${startLabel} isn't a valid date.`);
  if (e && !isIsoDay(e)) problems.push(`${endLabel} isn't a valid date.`);
  if (problems.length) return problems;
  if (s && e && s > e) {
    problems.push(`${startLabel} can't be after the ${endLabel}.`);
  }
  return problems;
}

/**
 * Four-digit year within a plausible window. The two ranges in the codebase
 * are not drift — `yearBuilt` allows +5 (construction can be scheduled ahead
 * of today) while the roof/HVAC/electrical/plumbing "updated" years allow +1,
 * because work already done can't be years in the future. So the upper bound
 * is a parameter, not a constant.
 */
export function validateYear(
  value: string | number | null | undefined,
  label: string,
  opts: { min?: number; maxYearsAhead?: number } = {}
): string[] {
  if (blank(value)) return [];
  const min = opts.min ?? 1600;
  const max = new Date().getFullYear() + (opts.maxYearsAhead ?? 5);
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) {
    return [`${label} should be between ${min} and ${max}.`];
  }
  return [];
}

/**
 * Whole number, `min` (default 0) and up. Named for the common case; the
 * default bound is "not negative", matching validateAccountFields's unit
 * count. Form state holds numerics as strings, so string input is expected —
 * coercion is `Number()`, same as every existing check.
 */
export function validatePositiveInt(
  value: string | number | null | undefined,
  label: string,
  opts: { min?: number; max?: number } = {}
): string[] {
  if (blank(value)) return [];
  const min = opts.min ?? 0;
  const { max } = opts;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || (max != null && n > max)) {
    return [
      max != null
        ? `${label} should be a whole number between ${min} and ${max}.`
        : `${label} should be a whole number of at least ${min}.`,
    ];
  }
  return [];
}

// ── Calendar-day arithmetic and date+time rendering ──────────────────

/**
 * Midnight UTC for a civil (Y, M, D) triple, as epoch ms.
 *
 * Only ever used to subtract one of these from another, so the zone it pins
 * them to is arbitrary — UTC is chosen because it has no DST, which makes the
 * difference an exact multiple of 86_400_000. `Date.UTC` would do, except it
 * remaps years 0-99 onto 1900-1999; `setUTCFullYear` does not.
 */
function utcDayMs(year: number, month: number, day: number): number {
  const t = new Date(0);
  t.setUTCFullYear(year, month - 1, day);
  t.setUTCHours(0, 0, 0, 0);
  return t.getTime();
}

/**
 * Whole days from today until `d` — negative once it is past, `0` today.
 * Null-safe; `null` for anything that isn't a real calendar day.
 *
 * ## Which calendar "today" comes from, and why it is the local one
 *
 * §1.7 of the audit lists three implementations of this, disagreeing about
 * where "today" starts: `daysUntilDate` (local midnight via `toDateString()`),
 * `Dashboard.tsx`'s `daysUntil` (local midnight via `setHours`), and the
 * `isoDay`/`addDays` pair in `renewal-tasks/handler.ts` (UTC). This function
 * takes the **local** calendar, for the three sites that render a number to a
 * person.
 *
 * That is not a contradiction of PATTERNS §6 ("a rule shared with a Lambda
 * matches the Lambda"). §6's justification is about the *operand*: UTC wins
 * for the settle rule because the right-hand side is a server-assigned
 * `createdAt` instant. Every operand here is the opposite kind of value — a
 * bare `a.date()` day-string with no zone attached (`License.expirationDate`,
 * `Policy.expirationDate`, `Account.currentPolicyExpiration`), or a
 * `MarketingTask.submitBy` the Lambda derived from one by pure calendar
 * arithmetic. And the Lambda never computes a days-until number at all: it
 * builds day strings and compares them lexicographically, so there is no
 * handler-side counterpart of this rule to mirror. The one thing left that
 * could differ is whose midnight ends "today", and the answer for a badge
 * reading "1d left" is the reader's. At 17:00 in Los Angeles, a licence
 * expiring tomorrow must not already say `0d`.
 *
 * ## What the string is read as
 *
 * The leading `YYYY-MM-DD` is taken **literally** — the day as written, never
 * parsed through `new Date`. A datetime string is therefore downcast to its
 * nominal day, the same downcast the `.slice(0, 10)` sites already perform,
 * and a UTC `createdAt` keeps its UTC day rather than sliding a day west of
 * Greenwich. Anything after position 10 is ignored.
 *
 * Differences from the `daysUntilDate` this replaced in Wave 4 (removed in the
 * same commit that migrated its last two call sites):
 * - Malformed input returns `null`, not `NaN`. `NaN` slipped through
 *   `licenseHealth`'s `days == null` guard and rendered "NaNd left" in a
 *   green pill; `null` lands in the "No expiration on file" branch.
 * - Exact civil-day subtraction rather than `Math.round` over a local-midnight
 *   difference, so a span containing a DST transition cannot be off by one.
 */
export function daysUntil(d: string | null | undefined): number | null {
  if (blank(d)) return null;
  const day = String(d).trim().slice(0, 10);
  if (!isIsoDay(day)) return null;
  const [y, mo, dd] = day.split("-").map(Number);
  const now = new Date();
  const todayMs = utcDayMs(now.getFullYear(), now.getMonth() + 1, now.getDate());
  return (utcDayMs(y, mo, dd) - todayMs) / 86_400_000;
}

/**
 * A stored timestamp rendered as date + time, en-US. The counterpart of
 * `fmtDate`, and the shared version of the lone `toLocaleString` at
 * `FormsTab.tsx:214`. Same `"—"` for absent input.
 *
 * Two deliberate differences from that call site's current output:
 *
 * 1. **Seconds are dropped.** `7/31/2026, 3:04:05 PM` becomes
 *    `7/31/2026, 3:04 PM`. The second an upload landed is noise in a table,
 *    and the date half stays byte-identical to `fmtDate`'s, which the raw
 *    `toLocaleString` default is not guaranteed to keep across ICU versions.
 * 2. **An unparseable string renders `"—"`,** not the literal `Invalid Date`.
 *
 * A **date-only** string (`length === 10`, `fmtDate`'s own discriminator —
 * see §4.3) is delegated to `fmtDate` rather than being shown as
 * `12:00 AM`. There is no time in the data, so inventing midnight and
 * printing it would be a fabricated fact — and which midnight it was would
 * depend on the reader's zone. A 10-character string that is not a real
 * calendar day is `"—"`; `fmtDate` is looser here and is left alone.
 */
export function fmtDateTime(d: string | null | undefined): string {
  if (blank(d)) return "—";
  const s = String(d).trim();
  if (s.length === 10) return isIsoDay(s) ? fmtDate(s) : "—";
  const parsed = new Date(s);
  if (Number.isNaN(parsed.getTime())) return "—";
  return parsed.toLocaleString("en-US", {
    month: "numeric",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}
