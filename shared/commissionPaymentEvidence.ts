import {day,sum,type CommissionBatch} from './commissions';
import {parseStatementCsv,importedMoney} from './commissionImport';
export interface CommissionPaymentEvidence {
  id:string;version:number;cycleId:string;revision:number;reportHash:string;source:string;filename:string;
  items:{batchId:string;producerName:string;occurredOn:string;amountCents:number;reference:string}[];
}
/** Only actual event fields are read. Planned pay dates and balances are never defaults. */
export function readPaymentConfirmation(csv:string,batches:CommissionBatch[],today:string) {
  const rows=parseStatementCsv(csv),headers=(rows.shift()??[]).map(h=>h.trim().toLowerCase().replace(/[^a-z0-9]/g,''));
  const column=(names:string[])=>headers.findIndex(h=>names.includes(h));
  const employee=column(['employee','employeename','name','producer','employeeid','producerid']),
    date=column(['paymentdate','paidon','actualpaymentdate','date']),amount=column(['amount','amountpaid','paymentamount']),
    reference=column(['reference','paymentreference','confirmation','confirmationnumber']);
  if([employee,date,amount,reference].some(i=>i<0))throw new Error('Use a confirmation with Employee, Payment date, Amount and Reference columns.');
  if(!rows.length||rows.length>20)throw new Error('Use 1–20 actual employee payment rows.');
  const items=rows.filter(r=>r.some(c=>c.trim())).map(row=>{
    const who=(row[employee]??'').trim().toLowerCase();
    const matches=batches.filter(b=>b.producerId.toLowerCase()===who||b.producerName.trim().toLowerCase()===who);
    if(matches.length!==1)throw new Error('An employee name or ID is missing or ambiguous: '+(row[employee]??''));
    const occurredOn=day((row[date]??'').trim()),amountCents=importedMoney(row[amount]??''),ref=(row[reference]??'').trim();
    if(occurredOn>today||amountCents===undefined||amountCents<=0||!ref||ref.length>2000)throw new Error('Each confirmation needs an actual date, positive amount and reference.');
    return {batchId:matches[0].id,producerName:matches[0].producerName,occurredOn,amountCents,reference:ref};
  });
  if(!items.length||new Set(items.map(i=>i.batchId)).size!==items.length)throw new Error('Choose one payment per employee in a confirmation; keep additional installments separate.');
  sum(items.map(i=>i.amountCents));
  return items;
}
