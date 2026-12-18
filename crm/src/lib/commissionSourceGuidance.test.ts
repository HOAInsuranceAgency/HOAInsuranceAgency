import { expect, it } from "vitest";
import { displayCommissionAmount, suggestImportTable, suggestImportMapping,prepareSavedStatementFormat, statementReferenceProposal } from "./commissionSourceGuidance";
import {INDIVIDUAL_REFERENCE, prepareIntakeRows} from "../../../shared/commissionIntake";
import {planStatementReview} from "./commissionProcessing";
import type {StatementIntake} from "../../../shared/commissionIntake";
import type { CarrierImportTemplate } from "../../../shared/commissionIntake";

// Reproduce the five carrier layouts with fictional identifiers and amounts.
function preview(headers:string[], data:string[][], text='', carrierName='Other', totalCents=10000) {
  const mapping=suggestImportMapping(headers);
  const rows=prepareIntakeRows([headers,...data],mapping,'intake',0,[],'carrier');
  const plan=planStatementReview({id:'intake',carrierId:'carrier',totalCents} as StatementIntake,rows,[],[]);
  const proposal=statementReferenceProposal(headers,mapping,text,rows,carrierName);
  expect(rows.every(r=>r.reviewStatus==='PENDING'&&!r.deleted)).toBe(true);
  return {mapping,rows,plan,proposal};
}

it('uses commission dollars for CAIS, proposes a shared invoice split and counts the total only once',()=>{
  const {mapping,rows,plan}=preview(['Insured','Policy Number','Effective Date','Invoice No.','Premium Received','Comm %','Commission'],
    [['Oak','P-1','10/01/26','I-2','400','10','40'],['Pine','P-2','10/05/26','I-2','600','10','60'],['','','','Total','1000','','100']]);
  expect(mapping).toMatchObject({amount:6,reference:3,effective:2});
  expect(rows[0].sourceDetails?.invoiceLine).toBe('I-2 / P-1');
  expect(rows[1].lineRef).toBe('I-2');
  expect(plan.reconciled).toBe(true);
  expect(plan.exclusions).toHaveLength(1);
});
it('shows Ryan invoice numbers without descriptions and keeps the invoice date out of policy matching',()=>{
  const header=['Date','Invoice No. & Description','Policy Number','Insured Name','Payment Amount'];
  const {mapping,plan,proposal,rows}=preview(header,[['10/19/26','INV12345 New','P-1','Oak','100'],['','','Gen. Liability','TOTALS','100']]);
  expect(mapping).toMatchObject({amount:4,reference:1,effective:-1});
  expect(proposal?.suggestions.get(rows[0].id)).toBe('INV12345');
  expect(rows[0].raw?.[1]).toBe('INV12345 New');
  expect(plan.reconciled).toBe(true);
  expect(plan.exclusions[0].summaryLabel).toBe('Gen. Liability totals');
  expect(preview(header,[['','INV12345','Gen. Liability','TOTALS','100']]).plan.exclusions).toHaveLength(0);
});
it('replaces a bad GNY name mapping, proposes one reference per term and retains the two original totals',()=>{
  const headers=['Policy Number','Effective Date','Insured Name','Commission Previously Paid','Monthly Transactions','Commission Amount This Period'];
  const table=[['P-1','10/18/26','Oak','0','1000','100'],['AGENT TOTALS','For Month Ending','11/30/26','0','1000','100'],['REPORT TOTALS','','','0','1000','100']];
  const template={carrierId:'carrier',headers,mapping:{policy:0,reference:2,amount:5,effective:1,transaction:-1}} as CarrierImportTemplate;
  expect(suggestImportMapping(headers,template).reference).toBe(INDIVIDUAL_REFERENCE);
  expect(prepareSavedStatementFormat([{rows:[headers,...table]}],template,'i','carrier',[])).toBeUndefined();
  const text='Producer: 12345 Commissions Through: 11/30/26';
  const {proposal,plan,rows}=preview(headers,table,text,'Greater New York');
  expect([...proposal!.suggestions.values()]).toEqual(['GNY-12345-202611/P-1']);
  expect(rows[0].lineRef).toBe('');
  expect(plan.reconciled).toBe(true);
  expect(plan.exclusions).toHaveLength(2);
  expect(preview(headers,table,text,'Unrelated carrier').proposal).toBeUndefined();
  expect(preview(headers,[...table,table[0]],text,'GNY').proposal).toBeUndefined();
  expect(preview(headers,table,text+' '+text,'GNY').proposal).toBeUndefined();
  expect(preview(headers,table,text.replace('11/30','11/31'),'GNY').proposal).toBeUndefined();
});
it('handles Vermont agent totals without mistaking the commission rate for dollars',()=>{
  const {rows,proposal,plan}=preview(['POLICY','EFFECTIVE DATE','INSURED NAME','GROSS DUE','COMM','COMMISSION AMOUNT'],
    [['BP123','11/11/26','Oak','500','20','100'],['AGENT TOTAL','','','500','','100']],'11/01/26 TO 11/30/26 AGENT 12345 AGENT NAME','Vermont Mutual');
  expect(proposal?.suggestions.get(rows[0].id)).toBe('VM-12345-202611/BP123');
  expect(plan.reconciled).toBe(true);
  expect(plan.exclusions).toHaveLength(1);
});
it('recognizes both Travelers footers without creating a transaction from a pair of amounts',()=>{
  const header=['NAME OF INSURED','ACCOUNT NUMBER','POLICY NUMBER','TRANSACTION TYPE','EFFECTIVE DATE','TRANSACTION PREMIUM','COMM. RATE','COMM. DUE'];
  const footer=['TOTAL COMMISSION ACTIVITY DIRECT BILL YEAR TO DATE COMMISSION','','','','','','','100.00 1,000.00'];
  const {plan,rows}=preview(header,[['OAK','A123','P-1','NEW BUSINESS','11/06/26','1000','10','100'],footer,['NOVEMBER COMMISSION PAYABLE','','','','','','','100']]);
  expect(plan.exclusions.map(r=>r.exclusion?.code)).toEqual(['balance','total']);
  expect(plan.reconciled).toBe(true);
  expect(rows[1].raw?.[2]).toBe('100.00 1,000.00');
  const saved={carrierId:'c',headers:header,mapping:suggestImportMapping(header)} as CarrierImportTemplate;
  expect(prepareSavedStatementFormat([{rows:[header,['OAK','A123','P-1','NEW BUSINESS','11/06/26','1000','10','100']]}],saved,'i','c',[])).toBeUndefined();
  expect(planStatementReview({id:'intake',carrierId:'carrier',totalCents:10000} as StatementIntake,
    [rows[0],{...rows[1],agencyCents:2000}],[],[]).exclusions).toHaveLength(0);
  expect(preview(header,[[footer[0],'REF','P2',...footer.slice(3)]]).plan.exclusions).toHaveLength(0);
});
it('prepares only an unambiguous saved carrier format, retaining pending decisions and invalid rows',()=>{
  const template={carrierId:'c',headers:['Policy','Reference','Amount'],mapping:{policy:0,reference:1,amount:2,effective:-1,transaction:-1}} as CarrierImportTemplate;
  const table={rows:[template.headers,['P1','R1','100.00'],['P2','R2','bad']]};
  const rows=prepareSavedStatementFormat([table],template,'i','c',[])!;
  expect(rows).toHaveLength(2);expect(rows.every(r=>r.reviewStatus==='PENDING')).toBe(true);
  expect(rows[1].importIssue).toBeTruthy();
  expect(prepareSavedStatementFormat([table,table],template,'i','c',[])).toBeUndefined();
  expect(prepareSavedStatementFormat([table],template,'i','other',[])).toBeUndefined();
  expect(prepareSavedStatementFormat([table],undefined,'i','c',[])).toBeUndefined();
});
it("leaves duplicate, unfamiliar and competing amount headings for explicit review",()=>{
  expect(suggestImportMapping(["Policy","Policy #","Reference","Amount","Commission Amount","Effective","Transaction"])).toEqual({policy:-1,reference:2,amount:-1,effective:5,transaction:6});
  expect(suggestImportMapping(["Policy","Reference","Premium","Date","Status"])).toEqual({policy:0,reference:1,amount:-1,effective:-1,transaction:-1});
});
it("reuses saved carrier choices including deliberately omitted columns",()=>{
  const template={headers:["Policy","Reference","Amount","Effective","Transaction"],mapping:{policy:0,reference:1,amount:2,effective:-1,transaction:-1}} as CarrierImportTemplate;
  expect(suggestImportMapping(["Transaction","Amount","Reference","Policy","Effective"],template)).toEqual({policy:3,reference:2,amount:1,effective:-1,transaction:-1});
});
it.each([["1500","$1,500.00"],["0","$0.00"],["-25.25","($25.25)"],["($1,500.00)","($1,500.00)"],["12.345","12.345"],["1e3","1e3"],["",""],["1,5","1,5"]])("shows %s as %s without silently correcting money",(raw,shown)=>expect(displayCommissionAmount(raw)).toBe(shown));

it("finds a unique header behind cover rows and preserves ambiguity across worksheets", () => {
  const cover = {rows:[["Carrier"],["November 2026"]]};
  const detail = {rows:[["Statement detail"],["Policy","Reference","Amount"],["P1","R1","1500"]]};
  expect(suggestImportTable([cover,detail])).toEqual({sheet:1,header:1});
  expect(suggestImportTable([detail,detail])).toBeUndefined();
  expect(suggestImportTable([{rows:[["Policy","Reference","Premium"],["P1","R1","1500"]]}])).toBeUndefined();
  expect(suggestImportTable([{rows:[["Policy","Reference","Amount","Commission Amount"],["P1","R1","1500","100"]]}])).toBeUndefined();
});

it("prefers unique transaction IDs and policy dates over references, invoices and general dates",()=>{
  expect(suggestImportMapping(["Policy","Invoice #","Reference","Transaction ID","Amount","Effective","Invoice date","Policy effective date","Payment date"]))
    .toMatchObject({reference:3,effective:7});
  expect(suggestImportMapping(["Policy","Invoice #","Amount","Insured name","Invoice date","Payment date"]))
    .toMatchObject({reference:1,effective:-1});
  expect(suggestImportMapping(["Reference","Transaction ID","Transaction #"])).toMatchObject({reference:-1});
});
it("requires a mapping review when a previous format would select an insured, an invoice date or skip the carrier transaction ID",()=>{
  const headers=["Policy","Reference","Amount","Insured name","Invoice date","Transaction ID","Policy effective date"];
  const table={rows:[headers,["P1","R1","10","Association","10/19/2026","ID","10/13/2026"]]};
  for (const [reference,effective] of [[3,6],[5,4],[1,6],[5,-1]]) {
    const template={carrierId:"c",headers,mapping:{policy:0,reference,amount:2,effective,transaction:-1}} as CarrierImportTemplate;
    expect(prepareSavedStatementFormat([table],template,"i","c",[])).toBeUndefined();
  }
});
