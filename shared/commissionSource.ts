import type { StatementImportMapping } from "./commissionImport";
import type { IntakeRow } from "./commissionIntake";
import type { CommissionPolicy } from "./commissions";

// These fields are evidence from the original document. They never establish a payment.
const headings = {
  insured: ["insured", "insured name", "name of insured", "named insured", "policyholder name"],
  invoice: ["invoice", "invoice number", "invoice no", "invoice #", "invoice id"],
  invoiceDate: ["invoice date", "invoice dt", "date invoiced"],
  paymentDate: ["payment date", "date paid", "paid date", "check date", "settlement date"],
  transactionId: ["transaction id", "transaction identifier", "transaction number", "transaction no", "transaction #", "carrier transaction id"],
  policyDate: ["policy effective date", "policy eff date", "policy start date", "term effective date"],
};
type Heading = keyof typeof headings;
export type SourceDetails = Partial<Record<Exclude<Heading, 'policyDate'> | 'invoiceLine', string>>;
const fields: Exclude<keyof SourceDetails, 'invoiceLine'>[] = ["insured", "invoice", "invoiceDate", "paymentDate", "transactionId"];
export function statementColumns(headers: string[]) {
  const names = headers.map(h => h.toLowerCase().trim().replace(/[._-]/g, " ").replace(/#/g, " #").replace(/\s+/g, " ").trim());
  const columns = {} as Record<Heading, number[]>;
  for (const key of Object.keys(headings) as Heading[]) {
    columns[key] = names.flatMap((h, i) => headings[key].includes(h) ? [i] : []);
  }
  return columns;
}

export function checkStatementColumns(headers: string[], mapping: StatementImportMapping) {
  const columns = statementColumns(headers);
  if ([...columns.invoiceDate, ...columns.policyDate, ...columns.paymentDate].includes(mapping.reference))
    throw new Error("A date cannot identify the transaction. Choose a transaction ID or review references individually.");
  if (columns.insured.includes(mapping.reference))
    throw new Error("Insured name identifies the account. Choose a transaction ID, an invoice number or individual reference review.");
  if (columns.invoiceDate.includes(mapping.effective) || columns.paymentDate.includes(mapping.effective))
    throw new Error("Invoice and payment dates cannot establish a policy term. Choose the policy effective date or select Not supplied.");
  if (columns.transactionId.includes(mapping.policy) || columns.invoice.includes(mapping.policy) || columns.insured.includes(mapping.policy))
    throw new Error("Choose the carrier policy number. The selected column identifies an invoice, transaction or insured.");
  return columns;
}

export function readSourceDetails(columns: ReturnType<typeof statementColumns>, source: string[]) {
  const details: SourceDetails = {};
  for (const key of fields) {
    const values = columns[key];
    const value = values.length === 1 ? source[values[0]]?.trim() : undefined;
    if (value) details[key] = value;
  }
  return Object.keys(details).length ? {sourceDetails: details} : {};
}

export function validatedDetails(input?: SourceDetails) {
  if (!input) return {};
  const details: SourceDetails = {};
  for (const key of [...fields, 'invoiceLine'] as const) {
    const value = input[key];
    if (value === undefined || value === "") continue;
    if (typeof value !== "string" || !value.trim() || value.length > 500)
      throw new Error("Check the original statement values before saving.");
    details[key] = value.trim();
  }
  return Object.keys(details).length ? {sourceDetails: details} : {};
}

export const accountKey = (value: string) => value.toUpperCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
type SourceTerm = Pick<IntakeRow, "policyNumber" | "effectiveDate" | "sourceDetails">;
const travelersCore = (number: string, short: boolean) =>
  (short ? /^([A-Z]\d{7})\s+BIP$/ : /^BIP-([A-Z]\d{7})-\d{2}-\d{2}$/).exec(number.trim().toUpperCase())?.[1];

/** Only the observed Travelers BIP layout qualifies. Never strip suffixes globally. */
export function travelersEvidence(row: SourceTerm, carrierId: string, policies: CommissionPolicy[]) {
  const core = travelersCore(row.policyNumber, true);
  if (!core) return;
  const candidates = policies.filter(p => p.carrierId === carrierId && /^travelers$/i.test(p.carrierName?.trim()) &&
    travelersCore(p.policyNumber, false) === core && (!row.effectiveDate || row.effectiveDate === p.effectiveDate));
  if (!candidates.length || policies.some(p=>p.carrierId===carrierId && p.policyNumber.trim().toUpperCase()===row.policyNumber.trim().toUpperCase()
    && (!row.effectiveDate || row.effectiveDate===p.effectiveDate))) return;
  const insured = accountKey(row.sourceDetails?.insured ?? "");
  const candidate = candidates[0];
  const unique = candidates.length === 1 && row.effectiveDate && insured && insured === accountKey(candidate.accountName);
  // A shortened insured is useful for a human comparison only. Keep it out of
  // exactPolicyMatches and never infer a term from an address alone.
  const abbreviated = !unique && candidates.length===1 && row.effectiveDate &&
    /^\d+\s+\S+.*\s+\S+$/.test(insured) &&
    ['CONDOMINIUM ASSOCIATION','CONDOMINIUM TRUST','CONDOMINIUM'].some(suffix=>accountKey(candidate.accountName)===insured+' '+suffix) &&
    !policies.some(p=>p.carrierId===carrierId && p.accountId!==candidate.accountId &&
      p.effectiveDate===row.effectiveDate && (accountKey(p.accountName)===insured || accountKey(p.accountName).startsWith(insured+' ')));
  const message = unique
    ? "Travelers BIP · "+row.policyNumber+" and "+candidate.policyNumber+" share "+core+". Insured and policy start match "+candidate.accountName+" · "+row.effectiveDate+"."
    : "Travelers BIP · "+core+" needs review. "+(candidates.length > 1 ? "Multiple CRM terms share this number." :
      !row.effectiveDate ? "Verify the policy start date." : "Verify the insured against "+candidate.accountName+".");
  return {match: unique ? candidate : undefined, comparison:abbreviated ? candidate : undefined, message};
}

export function invoicePolicyReference(invoice: string, policy: string) {
  return invoice.trim() + " / " + policy.trim().toUpperCase();
}

/** A repeated invoice can describe multiple policies. Never number lines by display order. */
export function suggestInvoiceReferences(rows: IntakeRow[]) {
  const groups = new Map<string, IntakeRow[]>();
  const suggestions = new Map<string, string>();
  for (const row of rows) {
    const invoice = row.sourceDetails?.invoice?.toLowerCase();
    if (!invoice || row.deleted || row.summaryLabel) continue;
    const group = groups.get(invoice) ?? [];
    group.push(row);
    groups.set(invoice, group);
  }
  for (const [invoice, group] of groups) {
    if (group.length < 2 || group.some(r => r.sourceDetails?.transactionId || r.lineRef.trim().toLowerCase() !== invoice ||
      !r.policyNumber.trim() || r.importIssue || !r.agencyCents || r.transactionType !== "RECEIPT" || r.agencyCents < 0)) continue;
    const refs = group.map(r => invoicePolicyReference(r.sourceDetails!.invoice!, r.policyNumber));
    if (new Set(refs.map(r=>r.toLowerCase())).size !== group.length || refs.some(ref=>ref.length>200)) continue;
    group.forEach((row, i) => suggestions.set(row.id, refs[i]));
  }
  return suggestions;
}

/** Retain the original carrier ID or a qualified shared-invoice line across reference edits. */
export function originalReference(row: IntakeRow) {
  return row.sourceDetails?.transactionId || row.sourceDetails?.invoiceLine;
}
export function transactionReferences(row: IntakeRow) {
  const original = originalReference(row);
  const current = row.lineRef.trim();
  return original && original.toLowerCase() !== current.toLowerCase() ? [current, original] : [current];
}
