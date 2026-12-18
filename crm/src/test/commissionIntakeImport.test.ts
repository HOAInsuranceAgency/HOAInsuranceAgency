import { expect, it, vi } from "vitest";
import {
  exactPolicyMatches, INDIVIDUAL_REFERENCE,
  prepareIntakeRows,
  reuseImportMapping,
  rowIssues,
  intakeSummary, importedPolicyDate, statementSummaryLabel, validateIntakeRow,
} from "../../../shared/commissionIntake";
import { commissionPolicy } from "./commissionFixtures";
import {suggestedTerm} from "../../../shared/commissionLinking";
it('presents one abbreviated Travelers address for review without silently matching a near neighbor',()=>{
  const p={...commissionPolicy(),carrierName:'Travelers',accountName:'42 Oak Street Condominium Association',policyNumber:'BIP-T1234567-26-42'};
  const near={...p,id:'other',accountId:'other',accountName:'Other Trust',policyNumber:'BIP-T1234576-26-42'};
  const row={policyNumber:'T1234567 BIP',effectiveDate:p.effectiveDate,sourceDetails:{insured:'42 OAK STREET'}};
  expect(exactPolicyMatches(row,'c',[near,p])).toEqual([]);
  expect(suggestedTerm(row,'c',[near,p])?.policy.id).toBe(p.id);
  expect(suggestedTerm(row,'c',[p,{...near,accountName:'42 Oak Street Condominium Trust'}])).toBeUndefined();
  expect(suggestedTerm(row,'c',[p,{...near,policyNumber:'BIP-T1234567-26-45'}])).toBeUndefined();
  expect(suggestedTerm({...row,effectiveDate:''},'c',[p])).toBeUndefined();
  expect(suggestedTerm({...row,sourceDetails:{insured:'43 OAK STREET'}},'c',[p])).toBeUndefined();
});
const h = vi.hoisted(() => ({ send: vi.fn(), commit: vi.fn() }));
vi.mock("@aws-sdk/client-textract", async (original) => ({
  ...(await original<typeof import("@aws-sdk/client-textract")>()),
  TextractClient: class {
    send = h.send;
  },
}));
vi.mock("../../amplify/functions/commissions/store", () => ({
  commit: h.commit,
}));
import {
  statementTables,
  extractIntakeDocument,
} from "../../amplify/functions/commissions/intake-extraction";
import type { StatementIntake } from "../../../shared/commissionIntake";
it("keeps ambiguous terms unresolved and preserves malformed source rows for correction", () => {
  const p = commissionPolicy();
  expect(
    exactPolicyMatches({ policyNumber: "pol-1", effectiveDate: "" }, "c", [
      p,
      { ...p, id: "renewal", effectiveDate: "2027-01-01" },
    ]),
  ).toHaveLength(2);
  const rows = prepareIntakeRows(
    [
      ["Policy", "Reference", "Paid"],
      ["POL-1", "A", "$100.00"],
      ["POL-1", "B", "unreadable"],
    ],
    { policy: 0, reference: 1, amount: 2, effective: -1, transaction: -1 },
    "inbox",
    0,
    [p],
    "c",
  );
  expect(rows).toHaveLength(2);
  expect(rows[0]).toMatchObject({
    policyId: "p",
    reviewStatus: "PENDING",
    agencyCents: 10000,
  });
  expect(rows[1].agencyCents).toBeUndefined();
  expect(rows[1].raw).toContain("unreadable");
  expect(rows[1].importIssue).toBeTruthy();
  expect(rowIssues({ ...rows[0], policyNumber: "OTHER" }, "c", [p])).toContain(
    "Explain the source policy number difference",
  );
});
it("reuses headings after column reorder and refuses ambiguous headings", () => {
  const t = {
    id: "c",
    version: 1,
    carrierId: "c",
    headers: ["Policy", "Reference", "Paid"],
    mapping: {
      policy: 0,
      reference: 1,
      amount: 2,
      effective: -1,
      transaction: -1,
    },
  };
  expect(reuseImportMapping(["Paid", "Policy", "Reference"], t)).toMatchObject({
    policy: 1,
    reference: 2,
    amount: 0,
  });
  expect(reuseImportMapping(["Policy", "Policy", "Paid"], t).policy).toBe(-1);
});
it("supports 1,000 source rows and does not silently truncate a larger table", () => {
  const t = [
    ["Policy", "Reference", "Paid"],
    ...Array.from({ length: 1000 }, (_, i) => ["POL-1", "T" + i, "1.00"]),
  ];
  const mapping = {
    policy: 0,
    reference: 1,
    amount: 2,
    effective: -1,
    transaction: -1,
  };
  expect(
    prepareIntakeRows(t, mapping, "inbox", 0, [commissionPolicy()], "c"),
  ).toHaveLength(1000);
  expect(() =>
    prepareIntakeRows(
      [...t, ["POL-1", "extra", "1.00"]],
      mapping,
      "inbox",
      0,
      [],
      "c",
    ),
  ).toThrow("1,000");
});
it("reassembles table cells and words across OCR pagination", () => {
  const result = statementTables([
    {
      Id: "t",
      BlockType: "TABLE",
      Page: 1,
      Relationships: [{ Type: "CHILD", Ids: ["c1", "c2"] }],
    },
    {
      Id: "c1",
      BlockType: "CELL",
      RowIndex: 1,
      ColumnIndex: 1,
      Confidence: 99,
      Relationships: [{ Type: "CHILD", Ids: ["w1"] }],
    },
    {
      Id: "c2",
      BlockType: "CELL",
      RowIndex: 2,
      ColumnIndex: 1,
      Confidence: 97,
      Relationships: [{ Type: "CHILD", Ids: ["w2"] }],
    },
    { Id: "w1", BlockType: "WORD", Text: "Paid" },
    { Id: "w2", BlockType: "WORD", Text: "$100.00" },
  ]);
  expect(result.tables[0]).toMatchObject({
    rows: [["Paid"], ["$100.00"]],
    confidence: 97,
  });
});
it("rejects partial OCR and repeated pagination without importing incomplete amounts", async () => {
  const intake = {
    id: "x",
    filename: "test.pdf",
    extractionJobId: "job",
  } as StatementIntake;
  h.send.mockResolvedValue({ JobStatus: "PARTIAL_SUCCESS", Blocks: [] });
  await expect(extractIntakeDocument(intake, "owner", {})).rejects.toThrow(
    "all pages",
  );
  h.send.mockResolvedValue({
    JobStatus: "SUCCEEDED",
    NextToken: "repeat",
    Blocks: [],
  });
  await expect(extractIntakeDocument(intake, "owner", {})).rejects.toThrow(
    "pagination",
  );
  expect(h.commit).not.toHaveBeenCalled();
});
it("drains successful OCR pages before returning a reviewable result", async () => {
  h.send.mockReset();
  h.send
    .mockResolvedValueOnce({
      JobStatus: "SUCCEEDED",
      NextToken: "page2",
      Blocks: [{ BlockType: "LINE", Text: "Page one" }],
    })
    .mockResolvedValueOnce({
      JobStatus: "SUCCEEDED",
      Blocks: [{ BlockType: "LINE", Text: "Page two" }],
    });
  expect(
    await extractIntakeDocument(
      {
        id: "x",
        filename: "test.pdf",
        extractionJobId: "job",
      } as StatementIntake,
      "owner",
      {},
    ),
  ).toMatchObject({ status: "READY", text: "Page one\nPage two" });
  expect(h.send).toHaveBeenCalledTimes(2);
});

it("flags carrier summaries separately without dropping malformed policy rows or approving exclusions", () => {
  const mapping = { policy: 2, reference: 1, amount: 7, effective: 4, transaction: 3 };
  // Fictional values with the source layout; no customer statement data.
  const rows = prepareIntakeRows([
    ['Insured','Account','Policy','Transaction','Effective','Premium','Rate','Due'],
    ['Fictional Harbor','REF-A','A123456 BIP','NEW BUSINESS','08/28/26','1000.00','15','150.00'],
    ['Fictional Grove','REF-B','0123456789 LB','RENEWAL','07/27/2026','1000.00','10','100.00'],
    ['TOTAL COMM. ACTIVITY DIRECT BILL','','','','','2000.00','','250.00'],
    ['','','','','YEAR TO DATE COMMISSION','','','3000.00'],
    ['','','','','OCTOBER COMMISSION PAYABLE','','','250.00'],
    ['Unclear source','','','','','','','25.00'],
    ['TOTAL COMMISSION','REF-C','OTHER-12345','RECEIPT','2026-08-28','','','10.00'],
  ], mapping, 'inbox', 0, [], 'c');
  expect(rows).toHaveLength(7);
  expect(rows.slice(0,2).map(r => r.effectiveDate)).toEqual(['2026-08-28','2026-07-27']);
  expect(rows.slice(0,2).every(r => !r.importIssue)).toBe(true);
  expect(rows.filter(r => r.summaryLabel)).toHaveLength(3);
  expect(rows.every(r => !r.deleted && r.reviewStatus === 'PENDING')).toBe(true);
  expect(rows[5].summaryLabel).toBeUndefined();
  expect(rows[6].summaryLabel).toBeUndefined();
  expect(validateIntakeRow(rows[2], 'inbox').summaryLabel).toBe('TOTAL COMM. ACTIVITY DIRECT BILL');
  const reviewed = rows.slice(0,5).map(r => r.summaryLabel ? {...r, deleted:true, note:'Confirmed summary'} : r);
  expect(intakeSummary(reviewed,'c',[]).rowTotalCents).toBe(25000);
  expect(intakeSummary(reviewed,'c',[]).rowCount).toBe(2);
});
it("does not suggest exclusion for a row just because identifiers are missing", () => {
  const mapping = {policy:0,reference:1,amount:2,effective:-1,transaction:-1};
  expect(statementSummaryLabel(['','','100.00'], mapping)).toBeUndefined();
  expect(statementSummaryLabel(['POL-12345','TOTAL','100.00'], mapping)).toBeUndefined();
  expect(statementSummaryLabel(['TOTAL','','100.00'], mapping)).toBe('TOTAL');
});
it("parses US effective dates while rejecting impossible dates and preserving raw source", () => {
  expect(importedPolicyDate('10/04/26')).toBe('2026-10-04');
  expect(importedPolicyDate('1/2/2027')).toBe('2027-01-02');
  expect(importedPolicyDate('2026-08-28')).toBe('2026-08-28');
  expect(() => importedPolicyDate('02/30/26')).toThrow();
  const [row] = prepareIntakeRows([['Policy','Ref','Due','Date'],['POL','R','1.00','02/30/26']],
    {policy:0,reference:1,amount:2,effective:3,transaction:-1}, 'inbox',0,[],'c');
  expect(row.raw).toContain('02/30/26');
  expect(row.importIssue).toContain('effective date');
});

const mapSource = {policy:0, reference:1, amount:2, effective:3, transaction:-1};
it("recognizes a Travelers BIP source only with a unique carrier, account and term, retaining the raw number",()=>{
  const policy={...commissionPolicy(),carrierName:"Travelers",accountName:"Cedar Hill Trust",policyNumber:"BIP-X1234567-26-42",effectiveDate:"2026-10-13"};
  const table=[["Policy","Transaction ID","Amount","Policy Effective Date","Insured Name"],
    ["X1234567 BIP","TRAN-1","15.01","10/13/2026","CEDAR HILL TRUST"]];
  const [source]=prepareIntakeRows(table,mapSource,"inbox",0,[policy],"c");
  expect(source).toMatchObject({policyId:policy.id,policyNumber:"X1234567 BIP",reviewStatus:"PENDING",sourceDetails:{insured:"CEDAR HILL TRUST",transactionId:"TRAN-1"}});
  expect(rowIssues({...source,reviewStatus:"ELIGIBLE"},"c",[policy])).toEqual([]);
  for(const changed of [{effectiveDate:""},{effectiveDate:"2026-10-19"},{sourceDetails:{}},{sourceDetails:{insured:"Cedar Hills Trust"}},{policyNumber:"X1234567 CGL"}]) {
    expect(exactPolicyMatches({...source,...changed},"c",[policy])).toEqual([]);
  }
  expect(exactPolicyMatches(source,"c",[{...policy,carrierName:"Another Carrier"}])).toEqual([]);
  expect(exactPolicyMatches(source,"other",[policy])).toEqual([]);
  const competing = {...policy,id:"other",accountId:"other",policyNumber:"BIP-X1234567-26-45"};
  expect(exactPolicyMatches(source,"c",[policy,competing])).toEqual([]);
  expect(rowIssues({...source,reviewStatus:"ELIGIBLE"},"c",[policy,competing])).toContain("Explain the source policy number difference");
  const literal={...policy,id:"literal",policyNumber:source.policyNumber};
  expect(exactPolicyMatches(source,"c",[policy,literal])).toEqual([literal]);
});
it("keeps Ryan invoice and payment dates separate from the matched policy start and blocks incorrect mappings",()=>{
  const policy={...commissionPolicy(),carrierName:"Ryan Specialty Group",accountName:"Maple Bluff",policyNumber:"CPS9000001",effectiveDate:"2026-10-13"};
  const table=[["Policy","Transaction ID","Amount","Policy effective date","Invoice date","Payment date","Insured"],
    ["CPS9000001","ARL9000001","213.86","10/13/2026","10/19/2026","12/16/2026","Maple Bluff"]];
  const prepare=(mapping=mapSource)=>prepareIntakeRows(table,mapping,"inbox",0,[policy],"c");
  const [source]=prepare();
  expect(source).toMatchObject({policyId:"p",effectiveDate:"2026-10-13",postedCents:0,sourceDetails:{invoiceDate:"10/19/2026",paymentDate:"12/16/2026"}});
  for(const effective of [4,5])expect(()=>prepare({...mapSource,effective})).toThrow(/Invoice and payment dates/);
  expect(()=>prepare({...mapSource,reference:6})).toThrow(/Insured name/);
  expect(rowIssues({...source,lineRef:"MAPLE BLUFF",reviewStatus:"ELIGIBLE",note:"checked"},"c",[policy]).join(" ")).toMatch(/insured name/i);
  expect(validateIntakeRow({...source,sourceDetails:{transactionId:"replacement"}},"inbox",source).sourceDetails).toEqual(source.sourceDetails);
});
it("makes stable invoice suggestions for distinct CAIS policies only, independent of row order",()=>{
  const header=["Policy","Invoice #","Amount","Policy effective date"];
  const lines=[["P-1","99001-0000001","43.06","10/18/2026"],["P-2","99001-0000001","131.49","10/13/2026"],["P-3","99001-0000001","362.34","11/12/2026"]];
  const prepare=(lines:string[][])=>prepareIntakeRows([header,...lines],mapSource,"inbox",0,[],"c");
  const rows=prepare(lines);
  expect(rows.map(r=>r.sourceDetails?.invoiceLine)).toEqual(lines.map(line=>"99001-0000001 / "+line[0]));
  expect(rows.every(r=>r.lineRef==="99001-0000001"&&r.reviewStatus==="PENDING")).toBe(true);
  expect(prepare(lines.slice().reverse())[2].sourceDetails?.invoiceLine).toBe(rows[0].sourceDetails?.invoiceLine);
  expect(prepare([...lines,lines[1]]).every(r=>!r.sourceDetails?.invoiceLine)).toBe(true);
  expect(prepareIntakeRows([[...header,"Transaction ID"],...lines.map(line=>[...line,"TX1"])],mapSource,"inbox",0,[],"c")
    .every(r=>!r.sourceDetails?.invoiceLine)).toBe(true);
});

it("allows pending individual references for an insured-only remittance and blocks a truncated GNY name",()=>{
  const p={...commissionPolicy(),accountName:"Oakwood Gardens at the Harbor of North Bay"};
  const table=[["Policy","Insured Name","Amount","Effective"],["POL-1","Oakwood Gardens at the Harbor","512.31","01/01/2026"]];
  const [source]=prepareIntakeRows(table,{...mapSource,reference:INDIVIDUAL_REFERENCE},"inbox",0,[p],"c");
  expect(source).toMatchObject({lineRef:"",policyId:p.id,sourceDetails:{insured:"Oakwood Gardens at the Harbor"},reviewStatus:"PENDING"});
  expect(rowIssues({...source,reviewStatus:"ELIGIBLE"},"c",[p])).toContain("Missing transaction reference");
  const corrected={...source,reviewStatus:"ELIGIBLE" as const,lineRef:"GNY-11-123"};
  expect(rowIssues(corrected,"c",[p])).toEqual([]);
  expect(rowIssues({...corrected,sourceDetails:undefined,lineRef:table[1][1],note:"checked"},"c",[p]).join(" ")).toMatch(/insured name/);
});
it("does not suggest a literal policy number belonging to a different known insured",()=>{
  const p={...commissionPolicy(),accountName:"Oak Trust"};
  const other={...p,id:"other",accountId:"other",policyNumber:"POL-2",accountName:"Birch Trust"};
  const [source]=prepareIntakeRows([["Policy","Reference","Amount","Effective","Insured Name"],
    ["POL-1","TX2","100.00","01/01/2026","Birch Trust"]],mapSource,"inbox",0,[p,other],"c");
  expect(source.policyId).toBe("");
  expect(rowIssues({...source,policyId:p.id,note:"checked",reviewStatus:"ELIGIBLE"},"c",[p,other]).join(" ")).toMatch(/Birch Trust.*Oak Trust/);
});
