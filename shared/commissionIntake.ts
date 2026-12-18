import {
  day,
  integer,
  MONEY_MAX,
  required,
  sum,
  type CommissionPolicy,
  type CommissionStatement,
} from "./commissions";
import { importedMoney, statementBusinessType, type StatementImportMapping } from "./commissionImport";

import { formattedPolicy } from './commissionLinking';
import { accountKey, checkStatementColumns, readSourceDetails, suggestInvoiceReferences, originalReference, travelersEvidence, validatedDetails, type SourceDetails } from "./commissionSource";

export const INTAKE_ROW_LIMIT = 1000;
export const INTAKE_EDIT_LIMIT = 20;
export const INTAKE_POST_LIMIT = 5;
export interface StatementIntake {
  id: string;
  version: number;
  carrierId: string;
  carrierName: string;
  reference: string;
  source: string;
  filename: string;
  fileHash: string;
  documentReceivedOn: string;
  /** Follow-up only. This flag is never payment evidence or a payroll date. */
  pendingBankActivity?: { at: string; by: string };
  statementDate?: string;
  /** Period printed by the carrier. Independent from receipt dates and payroll scope. */
  statementPeriod?: string;
  totalCents?: number;
  createdAt: string;
  createdBy: string;
  status: "OPEN" | "VOID";
  voidReason?: string;
  rowCount: number;
  rowTotalCents: number;
  needsReview: number;
  unmatched: number;
  postedCents: number;
  completedRows: number;
  extractionJobId?: string;
}
export const exclusionReasons = {
  layout: 'Header, footer or blank row',
  total: 'Total or subtotal',
  balance: 'Prior balance or year-to-date summary',
  information: 'Informational only',
  duplicate: 'Duplicate extraction',
  other: 'Other',
} as const;
export type ExclusionCode = keyof typeof exclusionReasons;
export type RowExclusion = {code: ExclusionCode; label: string; custom?: string};

export function rowExclusion(code: ExclusionCode, custom?: string): RowExclusion {
  if (typeof code !== 'string' || !Object.hasOwn(exclusionReasons, code))
    throw new Error('Choose a reason for excluding this source row.');
  return {
    code, label: exclusionReasons[code],
    ...(code === 'other' ? {custom: required(custom, 'a custom exclusion reason', 1000)} : {}),
  };
}

export interface IntakeRow {
  id: string;
  version: number;
  intakeId: string;
  sourceRow?: number;
  policyNumber: string;
  effectiveDate: string;
  lineRef: string;
  policyId: string;
  agencyCents?: number;
  transactionType: "RECEIPT" | "REVERSAL" | "RESTORATION";
  originalId?: string;
  reviewStatus: "PENDING" | "ELIGIBLE" | "INELIGIBLE";
  note: string;
  postedCents: number;
  /** Policy facts captured by the server when this row was explicitly reviewed. */
  reviewedPolicyFact?: string;
  /** Explicit review of a carrier / CRM business type difference on this receipt only. */
  businessTypeReview?: string;
  reviewedAt?: string;
  reviewedBy?: string;
  reviewEvidence?: string;
  deleted?: boolean;
  exclusion?: RowExclusion;
  raw?: string[];
  sourceDetails?: SourceDetails;
  importIssue?: string;
  /** Suggestion only; summaries remain included until a person explicitly excludes them. */
  summaryLabel?: string;
}
export interface IntakeAllocation {
  rowId: string;
  amountCents: number;
}
export interface IntakeSettlement {
  depositId?: string;
  bankReference?: string;
  correction?: {
    at: string; by: string; reason: string;
    previous: Pick<IntakeSettlement,'id'|'version'|'reference'|'receivedOn'|'totalCents'|'settlementType'|'evidence'>;
  };
  id: string;
  version: number;
  intakeId: string;
  carrierId: string;
  reference: string;
  receivedOn: string;
  totalCents: number;
  settlementType: CommissionStatement["settlementType"];
  evidence: string;
  status: "RECORDED" | "POSTING" | "POSTED" | "VOID";
  voidReason?: string;
  allocations: IntakeAllocation[];
  review?: {
    token: string;
    policyVersions: Record<string, number>;
    /** Compact fingerprints of the policy facts confirmed during financial review. */
    policyFactHashes?: Record<string, string>;
    records: { id: string; hash: string; rowIds: string[] }[];
    approvedAt: string;
    approvedBy: string;
  };
  postedRows: string[];
  statementIds: string[];
  createdAt: string;
  createdBy: string;
}
export function settlementAmountIssue(type: string, cents: number) {
  if (type !== 'NET_SETTLEMENT' && cents <= 0)
    return 'Enter a positive deposit or retained commission. Use a net settlement for offsets.';
}

/** Only a direct payment which has not entered allocation or posting can be edited in place. */
export function canCorrectReceipt(s: IntakeSettlement) {
  return s.status==='RECORDED' && !s.depositId && !s.bankReference && !s.review &&
    s.allocations?.length===0 && s.postedRows?.length===0 && s.statementIds?.length===0;
}
export interface CarrierImportTemplate {
  id: string;
  version: number;
  carrierId: string;
  headers: string[];
  mapping: StatementImportMapping;
}
export interface IntakeWorkspace {
  historyCursor?: string;
  receiptTotals?: Record<string, number>;
  deposits?: import("./commissionDeposits").CommissionDeposit[];
  intakes: StatementIntake[];
  settlements: IntakeSettlement[];
  templates: CarrierImportTemplate[];
}
/** Private working copies never participate in reconciliation or payroll. */
export interface IntakeWorkingDraft<T = Record<string, unknown>> {
  id: string;
  version: number;
  baseVersion: number;
  savedAt: string;
  data: T | null;
}
export const intakeRowsKind = (id: string) => "INTAKE_ROWS#" + id;
export const normalizePolicyNumber = (value: string) =>
  value.trim().toUpperCase();
export function exactPolicyMatches(
  row: Pick<IntakeRow, "policyNumber" | "effectiveDate" | "sourceDetails">,
  carrierId: string,
  policies: CommissionPolicy[],
) {
  if (!row.policyNumber.trim() || /^(?:bound-|policy number pending$)/i.test(row.policyNumber.trim())) return [];
  const exact = policies.filter(
    (p) =>
      p.policyNumber!==p.id && p.carrierId === carrierId &&
      normalizePolicyNumber(p.policyNumber) ===
        normalizePolicyNumber(row.policyNumber) &&
      (!row.effectiveDate || p.effectiveDate === row.effectiveDate),
  );
  if (exact.length) {
    const insured = accountKey(row.sourceDetails?.insured ?? "");
    if (insured && exact.length===1 && accountKey(exact[0].accountName)!==insured &&
        policies.some(p=>p.carrierId===carrierId && p.accountId!==exact[0].accountId && accountKey(p.accountName)===insured)) return [];
    return exact;
  }
  const formatted = travelersEvidence(row, carrierId, policies)?.match ?? formattedPolicy(row,carrierId,policies);
  return formatted ? [formatted] : [];
}
const optionalText = (value: unknown, label: string, max = 200) =>
  value === undefined || value === "" ? "" : required(value, label, max);
export function validateIntakeRow(
  input: IntakeRow,
  intakeId: string,
  previous?: IntakeRow,
): IntakeRow {
  const id = required(input.id, "a statement row ID", 100);
  if (!/^[A-Za-z0-9_-]+$/.test(id))
    throw new Error("Invalid statement row ID.");
  if (!["RECEIPT", "REVERSAL", "RESTORATION"].includes(input.transactionType))
    throw new Error("Choose a transaction type.");
  if (!["PENDING", "ELIGIBLE", "INELIGIBLE"].includes(input.reviewStatus))
    throw new Error("Choose a review decision.");
  const row: IntakeRow = {
    id,
    version: integer(input.version, 0, Number.MAX_SAFE_INTEGER, "row version"),
    intakeId,
    policyNumber: optionalText(input.policyNumber, "the policy number"),
    effectiveDate: input.effectiveDate ? day(input.effectiveDate) : "",
    lineRef: optionalText(
      input.lineRef,
      "the carrier transaction reference",
      200,
    ),
    policyId: optionalText(input.policyId, "the policy ID", 128),
    transactionType: input.transactionType,
    reviewStatus: input.reviewStatus,
    note: optionalText(input.note, "review notes", 2000),
    postedCents: previous?.postedCents ?? 0,
    ...(input.businessTypeReview && input.reviewStatus !== 'PENDING' && !input.deleted && input.transactionType === 'RECEIPT'
      ? {businessTypeReview: required(input.businessTypeReview, 'the business type review', 2000)} : {}),
    ...(input.agencyCents !== undefined && input.agencyCents !== null
      ? {
          agencyCents: integer(
            input.agencyCents,
            -MONEY_MAX,
            MONEY_MAX,
            "agency commission",
          ),
        }
      : {}),
    ...(input.sourceRow !== undefined
      ? { sourceRow: integer(input.sourceRow, 1, 10000, "source row") }
      : {}),
    ...(input.originalId
      ? { originalId: required(input.originalId, "the original receipt", 500) }
      : {}),
    ...(input.deleted ? { deleted: true } : {}),
    ...(input.deleted && input.exclusion ? {exclusion:rowExclusion(input.exclusion.code, input.exclusion.custom)} : {}),
    ...validatedDetails(previous?.sourceDetails ?? input.sourceDetails),
    ...(input.raw
      ? { raw: input.raw.slice(0, 5).map((v) => String(v).slice(0, 500)) }
      : {}),
    ...(input.summaryLabel
      ? { summaryLabel: required(input.summaryLabel, "source summary label", 300) }
      : {}),
    ...(input.importIssue
      ? { importIssue: required(input.importIssue, "import review note", 500) }
      : {}),
  };
  if (row.deleted && !row.note && !row.exclusion)
    throw new Error("Explain why this source row is excluded.");
  return row;
}
// The term may legitimately predate the assignment (for example, a later bind).
// Such approvals belong to the reviewed receipt and must never change the plan.
export function termBeforeAssignment(policy: CommissionPolicy) {
  return !!policy.assignment?.from && policy.effectiveDate < policy.assignment.from;
}
export const earlyTermReason = 'Explain why this receipt is eligible despite the earlier policy start.';

export const ownerWrittenReason = 'Owner-written business. No employee commission.';

/** Only explicit carrier classifications count. Generic receipts imply no business type. */
export function businessTypeConflict(row: IntakeRow, policy?: CommissionPolicy) {
  if (!policy || row.deleted || row.transactionType !== 'RECEIPT' ||
      (row.postedCents && row.postedCents === row.agencyCents)) return;
  const source = statementBusinessType(row.raw?.[4]);
  if (!source || source === policy.transaction) return;
  const label = (kind: CommissionPolicy['transaction']) => kind === 'NEW' ? 'new business' : 'renewal';
  const rate = policy.ownerWritten ? 'agency only' : policy.allocations?.length ? 'shared commission' : policy.producerBps / 100 + '%';
  const message = 'The statement says ' + label(source) + '. The CRM lists ' + label(policy.transaction) + ' (' + rate + ').';
  const key = JSON.stringify([row.intakeId, row.id, source, policy.id, policy.transaction, policy.producerId, policy.producerBps, row.reviewStatus]);
  return {message, key};
}

/** These conflicts cannot be resolved with a generic exception note. */
export function sourcePolicyConflict(row:IntakeRow, policy:CommissionPolicy, policies:CommissionPolicy[]) {
  const number = normalizePolicyNumber(row.policyNumber);
  const expected = normalizePolicyNumber(policy.policyNumber);
  const insured = accountKey(row.sourceDetails?.insured ?? "");
  if (insured && insured !== accountKey(policy.accountName)) {
    const other = policies.find(p => p.carrierId === policy.carrierId && p.accountId !== policy.accountId && insured === accountKey(p.accountName));
    if (other) return "The statement names "+other.accountName+" but the selected policy belongs to "+policy.accountName+". Check the insured and policy.";
  }
  if (!number || number === expected) return;
  const other = policies.find(p=>p.carrierId===policy.carrierId && p.accountId!==policy.accountId &&
    normalizePolicyNumber(p.policyNumber)===number);
  if (other) return policy.accountName+' is matched to '+policy.policyNumber+'. '+row.policyNumber+' belongs to '+other.accountName+'. Check the policy number and account.';
  if (number===normalizePolicyNumber(row.lineRef) || (expected && /[-_/]20\d{4}[-_/]/.test(number) && number.endsWith(expected)))
    return 'This looks like a transaction reference. Check the policy number against '+policy.policyNumber+' and put the reference in its own field.';
}

export type ReviewField = 'reference' | 'amount' | 'match' | 'effective' | 'policy' | 'eligibility' | 'original' | 'note';
export function rowProblems(
  row: IntakeRow,
  carrierId: string,
  policies: CommissionPolicy[],
  allRows: IntakeRow[] = [row],
): {field: ReviewField; message: string}[] {
  if (row.deleted) return [];
  const problems: {field: ReviewField; message: string}[] = [];
  const add = (field: ReviewField, message: string) => problems.push({field, message});
  const policy = policies.find((p) => p.id === row.policyId);
  const reference = accountKey(row.lineRef);
  const insured = accountKey(row.sourceDetails?.insured ?? "");
  const account = accountKey(policy?.accountName ?? "");
  const entered = row.lineRef.trim().toLowerCase();
  const original = originalReference(row)?.toLowerCase();
  // Fixed-width remittances may truncate the insured's name in the middle of a word.
  if (reference && (reference === insured || reference === account ||
      (reference.length >= 20 && reference.includes(" ") && account.startsWith(reference))))
    add('reference', "An insured name cannot identify a transaction. Use the carrier transaction ID or verify an invoice and policy reference.");
  if (!row.lineRef.trim()) add('reference', "Missing transaction reference");
  else if (
    allRows.some(r => {
      if (r.deleted || r.id === row.id) return false;
      const current = r.lineRef.trim().toLowerCase();
      const source = originalReference(r)?.toLowerCase();
      return current===entered || source===entered || (!!original && (current===original || source===original));
    })
  )
    add('reference', "Duplicate transaction reference");
  if (
    row.agencyCents === undefined ||
    row.agencyCents === 0 ||
    (row.transactionType === "REVERSAL"
      ? row.agencyCents > 0
      : row.agencyCents < 0)
  )
    add('amount', "Review agency amount and sign");
  if (!policy || policy.carrierId !== carrierId)
    add('match', "Match a policy for this carrier");
  else {
    if (policy.ownerWritten && row.transactionType === 'RECEIPT' && !row.postedCents && row.reviewStatus === 'ELIGIBLE')
      add('eligibility','This term is owner-written. Choose agency only or review the term designation.');
    if (row.effectiveDate && row.effectiveDate !== policy.effectiveDate)
      add('effective', "Policy term does not match. Source effective date "+row.effectiveDate+", CRM effective date "+policy.effectiveDate+". Check the policy start date on the statement.");
    const difference = businessTypeConflict(row, policy);
    if (difference && (row.businessTypeReview !== difference.key || !row.note.trim() || row.note.trim() === ownerWrittenReason))
      add('note', difference.message + ' Check the policy term or confirm the CRM classification and explain why it applies to this receipt.');
    const conflict = sourcePolicyConflict(row,policy,policies);
    if (conflict) add('policy', conflict);
    else if (
      normalizePolicyNumber(row.policyNumber) !==
        normalizePolicyNumber(policy.policyNumber) &&
      !exactPolicyMatches(row, carrierId, policies).some(match => match.id === policy.id) &&
      (!row.note?.trim() || row.note.trim() === ownerWrittenReason)
    )
      add('policy', "Explain the source policy number difference");
  }
  if (row.reviewStatus === "ELIGIBLE" && row.note?.startsWith(ownerWrittenReason))
    add('eligibility', "Review the owner-written exception before making this receipt eligible.");
  if (row.importIssue) add('policy', "Extracted source values need review");
  if (row.transactionType !== "RECEIPT" && !row.originalId)
    add('original', "Link the original receipt or reversal");
  if (row.reviewStatus === "PENDING")
    add('eligibility', "Eligibility review required");
  if (
    (row.reviewStatus === "INELIGIBLE" || row.transactionType !== "RECEIPT") &&
    !row.note
  )
    add('note', "Explain this exception");
  return problems;
}
export function rowIssues(row: IntakeRow, carrierId: string, policies: CommissionPolicy[], allRows: IntakeRow[] = [row]): string[] {
  return rowProblems(row,carrierId,policies,allRows).map(problem=>problem.message);
}
export function intakeSummary(
  rows: IntakeRow[],
  carrierId: string,
  policies: CommissionPolicy[],
) {
  const active = rows.filter((r) => !r.deleted);
  return {
    rowCount: active.length,
    rowTotalCents: sum(active.map((r) => r.agencyCents ?? 0)),
    unmatched: active.filter(
      (r) =>
        !policies.some((p) => p.id === r.policyId && p.carrierId === carrierId),
    ).length,
    needsReview: active.filter(
      (r) => rowIssues(r, carrierId, policies, active).length > 0,
    ).length,
    postedCents: sum(active.map((r) => r.postedCents)),
    completedRows: active.filter(
      (r) =>
        r.agencyCents !== undefined &&
        r.agencyCents !== 0 &&
        r.postedCents === r.agencyCents,
    ).length,
  };
}
export function reservedCents(
  rowId: string,
  settlements: IntakeSettlement[],
  exceptId?: string,
) {
  return sum(
    settlements
      .filter((s) => s.id !== exceptId && s.status !== "VOID")
      .flatMap((s) =>
        s.allocations
          .filter((a) => a.rowId === rowId)
          .map((a) => a.amountCents),
      ),
  );
}
export function validateSettlementAllocations(
  intake: StatementIntake,
  rows: IntakeRow[],
  settlements: IntakeSettlement[],
  settlement: IntakeSettlement,
  allocations: IntakeAllocation[],
  policies: CommissionPolicy[],
) {
  const amountIssue = settlementAmountIssue(settlement.settlementType, settlement.totalCents);
  if (amountIssue) throw new Error(amountIssue);
  const active = rows.filter((r) => !r.deleted);
  if (
    !active.length ||
    active.some((r) => r.agencyCents === undefined) ||
    intake.totalCents === undefined ||
    sum(active.map((r) => r.agencyCents!)) !== intake.totalCents
  )
    throw new Error(
      "Complete the statement rows and reconcile their total to the original statement before posting.",
    );
  if (Array.isArray(allocations)&&!allocations.length) {
    if (active.some(row=>row.reviewStatus==='PENDING')) throw new Error("Choose employee eligibility for this receipt before allocating it.");
    throw new Error("No reviewed rows are available. Check the policy matches and remaining receipt balance.");
  }
  if (
    !Array.isArray(allocations) ||
    allocations.length > INTAKE_ROW_LIMIT ||
    new Set(allocations.map((a) => a.rowId)).size !== allocations.length
  )
    throw new Error("Allocate each statement row once per settlement.");
  for (const allocation of allocations) {
    const row = active.find((r) => r.id === allocation.rowId);
    if (!row)
      throw new Error("The allocated source row is no longer available.");
    const issues = rowIssues(row, intake.carrierId, policies, active);
    if (issues.length)
      throw new Error(
        "Row " + (row.sourceRow ?? row.id) + ": " + issues.join("; "),
      );
    integer(allocation.amountCents, -MONEY_MAX, MONEY_MAX, "allocated amount");
    const remaining =
      row.agencyCents! - reservedCents(row.id, settlements, settlement.id);
    if (
      !allocation.amountCents ||
      Math.sign(allocation.amountCents) !== Math.sign(remaining) ||
      Math.abs(allocation.amountCents) > Math.abs(remaining)
    )
      throw new Error(
        "An allocation exceeds the unallocated amount on its source row.",
      );
  }
  if (sum(allocations.map((a) => a.amountCents)) !== settlement.totalCents)
    throw new Error(
      "Allocated rows must equal this settlement’s verified agency commission total.",
    );
}
/** Only recorded cash/retained commission blocks payroll; an unpaid inbox item never does. */
export function intakePayrollStatements(
  settlements: IntakeSettlement[],
): CommissionStatement[] {
  return settlements
    .filter((s) => s.status === "RECORDED" || s.status === "POSTING")
    .map((s) => ({
      id: s.id,
      version: s.version,
      carrierId: s.carrierId,
      reference: "settlement " + s.reference + " (statement inbox)",
      source: "",
      receivedOn: s.receivedOn,
      settlementRef: s.reference,
      settlementType: s.settlementType,
      totalCents: s.totalCents,
      lines: [],
      status: "DRAFT",
    }));
}
export function reuseImportMapping(
  headers: string[],
  template?: CarrierImportTemplate,
): StatementImportMapping {
  const result: StatementImportMapping = {
    policy: -1,
    reference: -1,
    amount: -1,
    effective: -1,
    transaction: -1,
  };
  if (!template) return result;
  for (const key of Object.keys(result) as (keyof StatementImportMapping)[]) {
    const old = template.headers[template.mapping[key]]?.trim().toLowerCase();
    const matches = headers
      .map((h, i) => (h.trim().toLowerCase() === old ? i : -1))
      .filter((i) => i >= 0);
    if (old && matches.length === 1) result[key] = matches[0];
  }
  return result;
}
export function isDatedSummaryReference(label: string, value: string) {
  if (!/^(agent|report) totals?$/i.test(label) || !/^\d{1,2}\/\d{1,2}\/(?:\d{2}|\d{4})$/.test(value)) return false;
  try { importedPolicyDate(value); return true; } catch { return false; }
}

/** Recognize narrowly named financial summaries without guessing from a missing policy alone. */
export function statementSummaryLabel(source: string[], mapping: StatementImportMapping, insured?:string): string | undefined {
  // Some remittances put the coverage in the policy field and TOTALS under the
  // insured. A wrapped direct-bill footer can contain two amounts in one cell.
  const name=insured?.trim().replace(/\s+/g,' ');
  if (!source[mapping.reference]?.trim() && !source[mapping.effective]?.trim() && !source[mapping.transaction]?.trim()) {
    if (/^GEN\.? LIABILITY$/i.test(source[mapping.policy]?.trim()) && /^TOTALS$/i.test(name??''))
      return 'Gen. Liability totals';
    if (!source[mapping.policy]?.trim() && /^TOTAL COMMISSION ACTIVITY DIRECT BILL YEAR TO DATE COMMISSION$/i.test(name??''))
      return name;
  }
  const summary = /^(?:(?:for\s+)?information(?:al)?\s+only|non[ -]transaction(?:\s+row)?|page\s+\d+\s+of\s+\d+|statement\s+footer|prior\s+balance|balance\s+forward|(?:agent|report)\s+totals?|(?:grand\s+)?total(?:\s+comm(?:ission)?\.?\s+activity(?:\s+direct\s+bill)?|\s+commission(?:\s+due)?)?|sub[ -]?total|(?:year\s+to\s+date|ytd)\s+comm(?:ission)?\.?|(?:(?:january|february|march|april|may|june|july|august|september|october|november|december)\s+)?commission\s+payable)\s*:?$/i;
  const label = source.map(cell => cell.trim().replace(/\s+/g, ' ')).find(cell => summary.test(cell));
  if (!label || source[mapping.transaction]?.trim() && !summary.test(source[mapping.transaction].trim())) return;
  // A summary label in an insured name is not enough to exclude a transaction candidate.
  if ([mapping.policy, mapping.reference].some(index => {
    const value = source[index]?.trim().replace(/\s+/g, ' ');
    // A GNY agent total can carry the statement date in the reference column.
    if (index === mapping.reference && isDatedSummaryReference(label, value)) return false;
    return value && value !== label;
  })) return;
  return label.slice(0, 300);
}
/** US carrier dates; two-digit years are shown as 20xx for explicit source review. */
export function importedPolicyDate(value: string): string {
  const text = value.trim();
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})$/.exec(text);
  return day(us ? `${us[3].length === 2 ? '20' : ''}${us[3]}-${us[1].padStart(2, '0')}-${us[2].padStart(2, '0')}` : text);
}
// Explicit pending-only choice for documents with no reference column. Never persisted in a template.
export const INDIVIDUAL_REFERENCE = -2;
/** Preserve invalid source rows for correction; never silently drop money from an import. */
export function prepareIntakeRows(
  table: string[][],
  mapping: StatementImportMapping,
  intakeId: string,
  sheet: number,
  policies: CommissionPolicy[],
  carrierId: string,
  headerOffset = 0,
): IntakeRow[] {
  if (table.length < 2 || table.length > INTAKE_ROW_LIMIT + 1)
    throw new Error("Import a header and up to 1,000 transaction rows.");
  const selected = Object.values(mapping).filter((i) => i >= 0);
  if (
    [mapping.policy,mapping.amount].some(i=>!Number.isInteger(i) || i<0) ||
    (mapping.reference !== INDIVIDUAL_REFERENCE && (!Number.isInteger(mapping.reference) || mapping.reference<0)) ||
    new Set(selected).size !== selected.length ||
    selected.some((i) => !Number.isInteger(i) || i >= table[0].length)
  )
    throw new Error(
      "Map distinct policy, transaction reference, and agency commission columns.",
    );
  const columns = checkStatementColumns(table[0], mapping);
  const rows = table.slice(1).flatMap((source, index) => {
    if (!source.some((c) => c.trim())) return [];
    const cell = (key: keyof StatementImportMapping) =>
      mapping[key] >= 0 ? source[mapping[key]]?.trim() ?? "" : "";
    const details = readSourceDetails(columns, source);
    const summaryLabel = statementSummaryLabel(source, mapping, details.sourceDetails?.insured);
    const row: IntakeRow = {
      id: "import-" + sheet + "-" + (index + 2),
      version: 0,
      intakeId,
      // Keep the import ID stable for remapping. Display the original worksheet row.
      sourceRow: headerOffset + index + 2,
      ...details,
      policyNumber: cell("policy"),
      effectiveDate: "",
      lineRef: cell("reference"),
      policyId: "",
      transactionType: "RECEIPT",
      reviewStatus: "PENDING",
      note: "",
      postedCents: 0,
      ...(summaryLabel ? {summaryLabel} : {}),
      raw: [
        cell("policy"),
        cell("reference"),
        cell("amount"),
        cell("effective"),
        cell("transaction"),
      ],
    };
    const issues: string[] = [];
    try {
      row.agencyCents = importedMoney(cell("amount"));
    } catch {
      issues.push("Correct the imported agency amount");
    }
    try {
      row.effectiveDate = cell("effective") ? importedPolicyDate(cell("effective")) : "";
    } catch {
      issues.push("Confirm the policy effective date");
    }
    const type = cell("transaction").toUpperCase();
    if (type === "REVERSAL" || type === "RESTORATION")
      row.transactionType = type;
    else if (
      mapping.transaction >= 0 &&
      !["RECEIPT", "COMMISSION"].includes(type) && !statementBusinessType(type)
    )
      issues.push("Confirm the imported transaction type");
    const matches = exactPolicyMatches(row, carrierId, policies);
    if (matches.length === 1 && !issues.length && !sourcePolicyConflict(row, matches[0], policies)) row.policyId = matches[0].id;
    if (issues.length) row.importIssue = issues.join("; ");
    return [row];
  });
  const candidates = suggestInvoiceReferences(rows);
  for (const row of rows) {
    const invoiceLine = candidates.get(row.id);
    if (invoiceLine && row.sourceDetails) row.sourceDetails.invoiceLine = invoiceLine;
  }
  return rows;
}
