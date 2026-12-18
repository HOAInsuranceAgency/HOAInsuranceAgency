import { matchingLayout } from '../../../shared/commissionAutomation';
import { checkStatementColumns, statementColumns } from "../../../shared/commissionSource";
import { formatUsdCents } from "../../../shared/money";
import { importedMoney, type StatementImportMapping } from "../../../shared/commissionImport";
import { INDIVIDUAL_REFERENCE, reuseImportMapping, prepareIntakeRows, type CarrierImportTemplate, type IntakeRow } from "../../../shared/commissionIntake";
import type {CommissionPolicy} from "../../../shared/commissions";

export const importColumnLabels: Record<keyof StatementImportMapping, string> = {
  policy: "Policy number", reference: "Transaction reference", amount: "Agency commission amount",
  effective: "Policy effective date", transaction: "Transaction type",
};
const aliases: Record<keyof StatementImportMapping, string[]> = {
  policy: ["policy", "policy number", "policy no", "policy #"],
  reference: ["reference", "transaction reference", "transaction ref", "line reference"],
  amount: ["amount", "agency commission amount", "agency commission", "commission amount", "commission amount this period", "comm. due"],
  effective: ["effective", "effective date", "policy effective date"],
  transaction: ["transaction", "transaction type"],
};
// Suggestions never approve a mapping. Ambiguous headings require an explicit choice.
// A saved carrier format remains authoritative, including intentionally omitted fields.
export function suggestImportMapping(headers: string[], template?: CarrierImportTemplate): StatementImportMapping {
  const mapping = reuseImportMapping(headers, template);
  const columns = statementColumns(headers);
  const normalized = headers.map(h => h.trim().toLowerCase().replace(/\s+/g, " "));
  const has = (...fields:string[]) => fields.every(field => normalized.includes(field));
  const noLineId = has("commission amount this period","commission previously paid","insured name") ||
    has("gross due","comm","commission amount","insured name");
  if (template) {
    // Never preselect an old account-name mapping as a transaction ID.
    if (columns.insured.includes(mapping.reference)) mapping.reference = noLineId ? INDIVIDUAL_REFERENCE : -1;
    // In this remittance layout the unlabeled date belongs to the invoice.
    if (normalized[mapping.effective] === "date" && has("invoice no. & description","payment amount","policy number","insured name"))
      mapping.effective = -1;
    return mapping;
  }
  for (const key of Object.keys(mapping) as (keyof StatementImportMapping)[]) {
    const matches = normalized.flatMap((h, i) => aliases[key].includes(h) ? [i] : []);
    if (matches.length === 1) mapping[key] = matches[0];
  }
  if (columns.transactionId.length) mapping.reference = columns.transactionId.length === 1 ? columns.transactionId[0] : -1;
  else if (mapping.reference === -1 && columns.invoice.length === 1 && !normalized.some(h => aliases.reference.includes(h))) mapping.reference = columns.invoice[0];
  if (columns.policyDate.length) mapping.effective = columns.policyDate.length === 1 ? columns.policyDate[0] : -1;
  // Use the surrounding headings to distinguish commission dollars from rates or premiums.
  if (!normalized.some(h => aliases.amount.includes(h))) {
    const amounts = normalized.flatMap((h,i) =>
      (h === "commission" && has("premium received","comm %")) ||
      (h === "payment amount" && has("invoice no. & description","policy number","insured name")) ? [i] : []);
    if (amounts.length === 1) mapping.amount = amounts[0];
  }
  if (!columns.transactionId.length && !columns.invoice.length && !normalized.some(h => aliases.reference.includes(h))) {
    if (noLineId) mapping.reference = INDIVIDUAL_REFERENCE;
    else if (has("invoice no. & description","payment amount","policy number","insured name") &&
      normalized.indexOf("invoice no. & description") === normalized.lastIndexOf("invoice no. & description"))
      mapping.reference = normalized.indexOf("invoice no. & description");
    else if (has("account number","name of insured","comm. due","transaction premium","transaction type") &&
      normalized.indexOf("account number") === normalized.lastIndexOf("account number"))
      mapping.reference = normalized.indexOf("account number");
  }
  return mapping;
}
/** Optional references for the reviewed document only. Never create an ID from a
 * filename, an insured name or a row position. Require one unambiguous source. */
export function statementReferenceProposal(headers:string[], mapping:StatementImportMapping, text:string, rows:IntakeRow[], carrierName:string) {
  const names=headers.map(h=>h.trim().toLowerCase().replace(/\s+/g,' '));
  const invoice=names[mapping.reference]==='invoice no. & description' && names[mapping.amount]==='payment amount';
  const gny=/^(?:Greater New York|GNY)\b/i.test(carrierName.trim()) &&
    names[mapping.amount]==='commission amount this period' && names.includes('commission previously paid');
  const vermont=/^Vermont Mutual\b/i.test(carrierName.trim()) &&
    names[mapping.amount]==='commission amount' && names.includes('gross due') && names.includes('comm');
  let prefix='';
  if(!invoice) {
    if(mapping.reference!==INDIVIDUAL_REFERENCE || gny===vermont) return;
    const pattern=gny
      ? /\bProducer:\s*(\d{3,10})\s+Commissions Through:\s*(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})\b/gi
      : /\bTO\s+(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})\s+AGENT\s+(\d{3,10})\b/gi;
    const matches=Array.from(text.matchAll(pattern));
    if(matches.length!==1) return;
    const [,a,b,c,d]=matches[0];
    const [agent,month,day,year]=gny?[a,b,c,d]:[d,a,b,c];
    const end=new Date(Date.UTC(Number(year.length===2?'20'+year:year),Number(month),0));
    if(Number(month)<1 || Number(month)>12 || Number(day)!==end.getUTCDate()) return;
    prefix=(gny?'GNY-':'VM-')+agent+'-'+end.getUTCFullYear()+month.padStart(2,'0')+'/';
  }
  const suggestions=new Map<string,string>();
  const seen=new Set<string>();
  for(const row of rows) {
    if(row.summaryLabel) continue;
    const policy=row.policyNumber.trim().toUpperCase();
    if(!policy || row.sourceDetails?.transactionId || row.sourceDetails?.invoice || row.importIssue ||
      row.transactionType!=='RECEIPT' || !row.agencyCents || row.agencyCents<0) return;
    const ref=invoice ? /^([A-Z]{2,8}\d{4,})\s+(?:New|Renewal)$/i.exec(row.lineRef)?.[1]
      : !row.lineRef && row.effectiveDate && /^[A-Z0-9-]+$/.test(policy) ? prefix+policy : undefined;
    if(!ref || ref.length>200 || seen.has(ref.toUpperCase())) return;
    seen.add(ref.toUpperCase());
    suggestions.set(row.id,ref);
  }
  if(!suggestions.size) return;
  return {suggestions, label:invoice?'Use invoice numbers without descriptions':'Use agent, period and policy as the reference'};
}

// Format only valid cents. Preserve invalid and unfinished input verbatim for correction.
export function displayCommissionAmount(value: string): string {
  if (!value.trim()) return value;
  try {
    const cents = importedMoney(value);
    return cents < 0 ? `(${formatUsdCents(-cents)})` : formatUsdCents(cents);
  } catch { return value; }
}

/** Choose a worksheet/header only when exactly one candidate has every required column. */
export function suggestImportTable(tables: { rows: string[][] }[], template?: CarrierImportTemplate | CarrierImportTemplate[]) {
  const candidates: { sheet: number; header: number }[] = [];
  tables.forEach((table, sheet) => table.rows.slice(0, 20).forEach((row, header) => {
    const exact = Array.isArray(template) ? matchingLayout(template,template[0]?.carrierId,row) : template;
    const mapping = suggestImportMapping(row,exact);
    if (mapping.policy >= 0 && mapping.reference !== -1 && mapping.amount >= 0 && header < table.rows.length - 1) candidates.push({sheet, header});
  }));
  return candidates.length === 1 ? candidates[0] : undefined;
}

/** Preparation only: exact saved headings may carry forward without reconfirming
 * the format. Unknown/ambiguous tables and all financial decisions remain reviewable. */
export function prepareSavedStatementFormat(tables:{rows:string[][]}[],saved:CarrierImportTemplate|CarrierImportTemplate[]|undefined,intakeId:string,carrierId:string,policies:CommissionPolicy[]) {
  const formats=(Array.isArray(saved)?saved:saved?[saved]:[]).filter(t=>t.carrierId===carrierId);
  if(!formats.length) return;
  const choice=suggestImportTable(tables,formats);
  if(!choice)return undefined;
  const table=tables[choice.sheet].rows.slice(choice.header),headers=table[0];
  const template=matchingLayout(formats,carrierId,headers);
  if(!template)return undefined;
  const mapping = suggestImportMapping(headers,template);
  // A saved reference containing a description or a recurring account number
  // must still go through document-specific review.
  if (mapping.reference < 0 || ['account number','invoice no. & description'].includes(
    headers[mapping.reference]?.trim().toLowerCase().replace(/\s+/g,' '))) return undefined;
  // Old templates may conflate a name with a reference or use an invoice date for a term.
  try {
    const columns = checkStatementColumns(headers, mapping);
    if ((columns.transactionId.length && !columns.transactionId.includes(mapping.reference)) ||
        (columns.policyDate.length && !columns.policyDate.includes(mapping.effective))) return undefined;
  } catch { return undefined; }
  return prepareIntakeRows(table,mapping,intakeId,choice.sheet*10000+choice.header,policies,carrierId,choice.header);
}
