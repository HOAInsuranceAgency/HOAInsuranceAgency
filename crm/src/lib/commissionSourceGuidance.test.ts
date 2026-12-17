import { expect, it } from "vitest";
import { displayCommissionAmount, suggestImportTable, suggestImportMapping,prepareSavedStatementFormat } from "./commissionSourceGuidance";
import type { CarrierImportTemplate } from "../../../shared/commissionIntake";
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
