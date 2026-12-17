import { matchingLayout } from '../../../shared/commissionAutomation';
import { checkStatementColumns, statementColumns } from "../../../shared/commissionSource";
import { formatUsdCents } from "../../../shared/money";
import { importedMoney, type StatementImportMapping } from "../../../shared/commissionImport";
import { reuseImportMapping, prepareIntakeRows, type CarrierImportTemplate } from "../../../shared/commissionIntake";
import type {CommissionPolicy} from "../../../shared/commissions";

export const importColumnLabels: Record<keyof StatementImportMapping, string> = {
  policy: "Policy number", reference: "Transaction reference", amount: "Agency commission amount",
  effective: "Policy effective date", transaction: "Transaction type",
};
const aliases: Record<keyof StatementImportMapping, string[]> = {
  policy: ["policy", "policy number", "policy no", "policy #"],
  reference: ["reference", "transaction reference", "transaction ref", "line reference"],
  amount: ["amount", "agency commission amount", "agency commission", "commission amount"],
  effective: ["effective", "effective date", "policy effective date"],
  transaction: ["transaction", "transaction type"],
};
// Suggestions never approve a mapping. Ambiguous headings require an explicit choice.
// A saved carrier format remains authoritative, including intentionally omitted fields.
export function suggestImportMapping(headers: string[], template?: CarrierImportTemplate): StatementImportMapping {
  const mapping = reuseImportMapping(headers, template);
  const columns = statementColumns(headers);
  if (template) return mapping;
  const normalized = headers.map(h => h.trim().toLowerCase().replace(/\s+/g, " "));
  for (const key of Object.keys(mapping) as (keyof StatementImportMapping)[]) {
    const matches = normalized.flatMap((h, i) => aliases[key].includes(h) ? [i] : []);
    if (matches.length === 1) mapping[key] = matches[0];
  }
  if (columns.transactionId.length) mapping.reference = columns.transactionId.length === 1 ? columns.transactionId[0] : -1;
  else if (mapping.reference === -1 && columns.invoice.length === 1 && !normalized.some(h => aliases.reference.includes(h))) mapping.reference = columns.invoice[0];
  if (columns.policyDate.length) mapping.effective = columns.policyDate.length === 1 ? columns.policyDate[0] : -1;
  return mapping;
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
    if (mapping.policy >= 0 && mapping.reference >= 0 && mapping.amount >= 0 && header < table.rows.length - 1) candidates.push({sheet, header});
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
  // Old templates may conflate a name with a reference or use an invoice date for a term.
  try {
    const columns = checkStatementColumns(headers, mapping);
    if ((columns.transactionId.length && !columns.transactionId.includes(mapping.reference)) ||
        (columns.policyDate.length && !columns.policyDate.includes(mapping.effective))) return undefined;
  } catch { return undefined; }
  return prepareIntakeRows(table,mapping,intakeId,choice.sheet*10000+choice.header,policies,carrierId,choice.header);
}
