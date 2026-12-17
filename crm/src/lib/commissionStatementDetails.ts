import { importedMoney, parseStatementCsv } from '../../../shared/commissionImport';
import { importedPolicyDate } from '../../../shared/commissionIntake';
import { carrierCandidates, nameKey } from '../../../shared/commissionAutomation';
import type { CommissionOverview } from '../../../shared/commissions';
import { readCommissionWorkbook } from './commissionWorkbook';

export type StatementDetails = {
  carrierId?: string;
  reference?: string;
  statementDate?: string;
  statementPeriod?: string;
  totalCents?: number;
  conflicts: string[];
};

const parseDay = (s:string) => {
  const date = s.match(/^([a-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})$/i);
  if (!date) return importedPolicyDate(s);
  const months = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
  return importedPolicyDate((months.indexOf(date[1].slice(0,3).toLowerCase())+1)+'/'+date[2]+'/'+date[3]);
};

// Only labeled source facts are eligible. The sum of the rows is a separate
// reconciliation check and never supplies the printed control total.
export function statementDetails(tables: {rows:string[][]}[], text:string, carriers:CommissionOverview['carriers'],
  aliases:CommissionOverview['carrierAliases']=[], filename=''): StatementDetails {
  const refs=new Set<string>(), dates=new Set<string>(), periods=new Set<string>(), totals=new Set<number>();
  const ids = new Set(carrierCandidates(filename,carriers,aliases).map(c=>c.id));
  const warnings = new Set<string>();
  const detectCarrier=(value:string)=>{
    for(const c of carrierCandidates(value,carriers,aliases)) ids.add(c.id);
  };
  function readTotal(value:string) {
    try { totals.add(importedMoney(value.replace(/^\$\s+/, '$'))); }
    catch { warnings.add('printed total'); }
  }
  function readLine(line:string, first:boolean) {
    const value=line.trim().replace(/\s+/g,' ').replace(/:(?=\S)/g,': ');
    if (!value || value.length>350) return;
    const carrier = /^(?:carrier|company|insurance company|payor|insurer)\s*[:#-]?\s+(.+)$/i.exec(value);
    if (carrier) {
      detectCarrier(carrier[1]);
      if (/^(?:carrier|company|insurance company|payor|insurer)\s*[:#]/i.test(value) &&
          !carrierCandidates(carrier[1],carriers,aliases).length) warnings.add('carrier');
    } else if (first && (/(?:commission|statement|remittance)/i.test(value) || nameKey(value)==='GNY' ||
      carriers.some(c=>nameKey(c.name)===nameKey(value)) || aliases.some(a=>a.names.some(n=>nameKey(n)===nameKey(value))))) detectCarrier(value);
    const titleMonth=/\bcommission statement(?:\s+for)?[\s:–—-]+((?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+20\d{2})$/i.exec(value);
    if(titleMonth) periods.add(titleMonth[1]);
    const ref=/^(?:commission )?(?:statement|report)\s*(?:no\.?|number|reference|ref\.?|id|#)\s*[:#-]?\s*([\w][\w./-]{1,99})$/i.exec(value);
    if (ref && /\d/.test(ref[1])) refs.add(ref[1]);
    const date=/^(?:commission )?(?:statement date|date of statement|report date)\s*[:#-]?\s*(.+)$/i.exec(value);
    if (date) {
      try { dates.add(parseDay(date[1])); } catch { warnings.add('statement date'); }
    }
    const period=/^(?:statement period|commission period|period covered|reporting period|statement month|period|month ending)\s*[:#-]?\s*(.+)$/i.exec(value);
    if (period && period[1].length<=100 && /\d/.test(period[1])) periods.add(period[1]);
    const amount=/^(?:agency commission total|total (?:agency )?commissions?(?: due)?|statement total|net commission(?: due)?|(?:report|agent) totals?|grand total)\s*:?\s+([\d$(),. -]+)$/i.exec(value);
    if (amount && /\d/.test(amount[1])) readTotal(amount[1]);
  }
  for (const table of tables) {
    let amountColumn = -1;
    table.rows.forEach((row,index)=>{
      const cells=row.map(s=>s.trim());
      const columns=cells.flatMap((s,i)=>/^(?:agency commission(?: amount)?|commission(?: amount)?|amount)$/i.test(s)?[i]:[]);
      if(columns.length) amountColumn=columns.length===1?columns[0]:-1;
      const populated=cells.filter(Boolean);
      // Some carriers repeat the printed statement facts as table columns.
      const labels=cells.flatMap((s,i)=>/^(?:statement (?:period|date|month|total|ref\.?|reference|no\.?|#|id|number)|total agency commission|carrier|insurer|payor)$/i.test(s)?[i]:[]);
      if(index<20 && labels.length>=2 && populated.length===labels.length && table.rows[index+1]){
        const following=table.rows.slice(index+1);
        for(const i of labels) for(const next of following){
          if(next[i]?.trim()) readLine(cells[i]+': '+next[i],false);
        }
        return;
      }
      if (/^(?:(?:agent|report) totals?|grand total|total commissions?|statement total)$/i.test(populated[0]??'') &&
          amountColumn>=0 && cells[amountColumn] && cells[amountColumn]!==populated[0]) {
        readTotal(cells[amountColumn]);
      } else if (populated.length<=3) readLine(populated.join(' '),index<5);
    });
  }
  text.split(/\r?\n/).forEach((line,i)=>readLine(line,i<8));
  function pick<T>(values:Set<T>,label:string) {
    if(values.size>1) warnings.add(label);
    return warnings.has(label)?undefined:values.values().next().value;
  }
  return {carrierId:pick(ids,'carrier'),reference:pick(refs,'statement reference'),
    statementDate:pick(dates,'statement date'),statementPeriod:pick(periods,'statement period'),
    totalCents:pick(totals,'printed total'),conflicts:[...warnings]};
}

// Read the selected file locally before upload. Scanned pages use the
// statement's existing server extraction once the reviewer saves the file.
export async function inspectStatement(file:File, carriers:CommissionOverview['carriers'], aliases:CommissionOverview['carrierAliases']) {
  if(file.size>10_000_000) throw new Error('File too large');
  if (/\.pdf$/i.test(file.name)) {
    const {pdfStatementText}=await import('./commissionPdfDetails');
    return statementDetails([],await pdfStatementText(file),carriers,aliases,file.name);
  }
  const tables=/\.csv$/i.test(file.name) ? [{rows:parseStatementCsv(await file.text())}] :
    readCommissionWorkbook(new Uint8Array(await file.arrayBuffer()));
  return statementDetails(tables,'',carriers,aliases,file.name);
}
