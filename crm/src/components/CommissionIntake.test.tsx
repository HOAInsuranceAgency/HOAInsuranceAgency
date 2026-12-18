import { CommissionWorkflowContext } from "../lib/commissionWorkflow";
import {useState} from 'react';
import type {CommissionDestination} from '../lib/commissionWorkflow';
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CommissionOverview } from "../../../shared/commissions";
import { commissionPolicy, line, statement } from "../test/commissionFixtures";
import { appendEntry } from "../../../shared/commissions";
import { decemberExample } from "../../scripts/connected-commissions-preview/december-preview";
const h = vi.hoisted(() => ({
  action: vi.fn(),
  attach: vi.fn(),
  markClean: vi.fn(),
  dirty: vi.fn(),
}));
vi.mock("../lib/commissions", () => ({ commissionWorkflowAction: h.action }));
vi.mock("../lib/commissionStatementAttachment", () => ({
  attachCommissionStatement: h.attach,
}));
vi.mock("../lib/editProtection", () => ({
  useUnsavedChanges: (dirty: boolean) => { h.dirty(dirty); return { markClean: h.markClean }; },
  useEditProtection: () => ({ requestLeave: (fn: () => void) => fn() }),
}));
import CommissionIntake from "./CommissionIntake";
const intake = {
  id: "inbox",
  version: 1,
  carrierId: "c",
  carrierName: "Carrier",
  reference: "TEST-SOURCE",
  source: "source",
  filename: "test.pdf",
  fileHash: "hash",
  documentReceivedOn: "2026-10-02",
  totalCents: 10000,
  status: "OPEN",
  rowCount: 1,
  rowTotalCents: 10000,
  needsReview: 1,
  unmatched: 0,
  postedCents: 0,
  completedRows: 0,
};
const row = {
  id: "r1",
  version: 1,
  intakeId: "inbox",
  policyNumber: "POL-1",
  effectiveDate: "2026-01-01",
  policyId: "p",
  lineRef: "T1",
  agencyCents: 10000,
  transactionType: "RECEIPT",
  reviewStatus: "PENDING",
  note: "",
  postedCents: 0,
};
const detail = { intake, rows: [row], settlements: [] };
const data = {
  plans: [],
  policies: [commissionPolicy()],
  carriers: [commissionPolicy().carrierTerms],
  batches: [],
  statements: [],
} as CommissionOverview;
const renderInbox = () =>
  render(
    <CommissionIntake
      data={data}
      refreshLedger={vi.fn().mockResolvedValue(undefined)}
      renderPolicySetup={() => null}
      onAccessDenied={vi.fn()}
    />,
  );
it('opens the new-statement form on the first click with remembered navigation',async()=>{
  function RememberedInbox(){
    const [target,setTarget]=useState<CommissionDestination>({tab:'statements'});
    return <CommissionWorkflowContext.Provider value={{target,navigate:setTarget,remember:patch=>setTarget(old=>({...old,...patch}))}}>
      <CommissionIntake monthly data={data} refreshLedger={async()=>{}} renderPolicySetup={()=>null} onAccessDenied={vi.fn()}/>
    </CommissionWorkflowContext.Provider>;
  }
  render(<RememberedInbox/>);
  fireEvent.click(await screen.findByRole('button',{name:'Log carrier statement'}));
  expect(await screen.findByLabelText('Statement files')).toBeVisible();
  expect(screen.getByRole('button',{name:'Confirm file details & prepare statements'})).toBeVisible();
});
beforeEach(() => {
  vi.resetAllMocks();
  h.action.mockImplementation(async (op) =>
    op === "intakeWorkspace"
      ? { intakes: [intake], settlements: [], templates: [] }
      : op === "getStatementIntake"
        ? detail
        : { ok: true },
  );
  h.attach.mockResolvedValue({ key: "statements/uploaded" });
});
it("logs an arrival without requesting policy matches or bank payment details", async () => {
  renderInbox();
  fireEvent.click(
    await screen.findByRole("button", { name: "Log carrier statement" }),
  );
  fireEvent.change(screen.getByLabelText("Statement files"), {
    target: {
      files: [new File(["test"], "carrier.pdf", { type: "application/pdf" })],
    },
  });
  await waitFor(()=>expect(screen.getByRole("button",{name:"Confirm file details & prepare statements"})).toBeEnabled());
  fireEvent.change(screen.getByLabelText("Carrier for carrier.pdf"), {target: { value: "c" }});
  fireEvent.change(screen.getByLabelText("Statement reference"), {target: { value: "TEST-ARRIVAL" }});
  expect(screen.queryByLabelText("Actual commission receipt date")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Confirm file details & prepare statements" }));
  await waitFor(() =>
    expect(h.action).toHaveBeenCalledWith(
      "saveStatementIntake",
      expect.objectContaining({
        reference: "TEST-ARRIVAL",
        source: "statements/uploaded",
        carrierId: "c",
      }),
    ),
  );
  expect(
    h.action.mock.calls.some(
      ([op]) =>
        op === "recordIntakeSettlement" || op === "postIntakeSettlement",
    ),
  ).toBe(false);
});
it("requires review confirmation to save routine rows as eligible", async () => {
  renderInbox();
  fireEvent.click(await screen.findByRole("button", { name: "Open" }));
  await screen.findByText("Policy matches & eligibility");
  fireEvent.click(screen.getByText("Group review tools"));
  fireEvent.click(screen.getByLabelText("Select source row r1"));
  expect(screen.getByLabelText("Select source row r1")).toBeChecked();
  expect(screen.getByRole("button", {name:"Mark selected routine rows eligible"})).toBeEnabled();
  fireEvent.click(
    screen.getByRole("button", { name: "Mark selected routine rows eligible" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Save review & continue" }));
  await screen.findByText(
    "Confirm the changed source values and eligibility decisions before saving reviewed rows.",
  );
  expect(h.action.mock.calls.some(([op]) => op === "saveIntakeRows")).toBe(
    false,
  );
  // The UI stops unconfirmed review; explicit confirmation is then carried to the server.
  fireEvent.click(screen.getByLabelText(/I checked changed source values/));
  fireEvent.click(screen.getByRole("button", { name: "Save review & continue" }));
  await waitFor(() =>
    expect(h.action).toHaveBeenCalledWith(
      "saveIntakeRows",
      expect.objectContaining({ confirmed: true, extractionReviewed: true }),
    ),
  );
});
it("preserves unsaved edits and returns focus when the policy lookup closes", async () => {
  renderInbox();
  fireEvent.click(await screen.findByRole("button", { name: "Open" }));
  await screen.findByText("Policy matches & eligibility");
  fireEvent.click(screen.getByRole("button", {name:"Edit details T1"}));
  fireEvent.change(screen.getByLabelText("Agency amount r1"), {
    target: { value: "123.45" },
  });
  const trigger=screen.getByRole("button",{name:"Find in CRM / add tracking"});
  trigger.focus();
  fireEvent.click(trigger);
  expect(screen.getByRole("dialog",{name:"Find in CRM / add tracking"})).toHaveTextContent("POL-1");
  fireEvent.click(screen.getByRole('button',{name:'Close policy setup'}));
  expect(trigger).toHaveFocus();
  expect(screen.getByLabelText("Agency amount r1")).toHaveValue("$123.45");
});

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it("prioritizes received settlements before older statements awaiting review", async () => {
  const paid={...intake,id:"paid",reference:"TEST-PAID",documentReceivedOn:"2026-11-01",needsReview:0};
  h.action.mockImplementation(async(op)=>op==="intakeWorkspace"?{intakes:[intake,paid],settlements:[{id:"settlement",intakeId:"paid",status:"RECORDED"}],templates:[]}:detail);
  renderInbox();
  const queue=await screen.findByRole("region",{name:"Prioritized commission work"});
  expect(within(queue).getAllByRole("button").map(b=>b.textContent)).toEqual(["Review settlement","Review statement"]);
});
it("loads the saved spreadsheet automatically without approving or importing it",async()=>{
  const source={...intake,filename:"sample.csv",rowCount:0};
  const fetcher=vi.fn().mockResolvedValue({ok:true,text:async()=>"Policy,Reference,Amount\nPOL-1,T1,100.00"});
  vi.stubGlobal("fetch",fetcher);
  h.action.mockImplementation(async(op)=>op==="intakeWorkspace"?{intakes:[source],settlements:[],templates:[]}:op==="getStatementIntake"?{...detail,intake:source,rows:[]}:op==="file"?{url:"https://example.test/private-source"}:{draft:null});
  renderInbox();
  fireEvent.click(await screen.findByRole("button",{name:"Open"}));
  await screen.findByLabelText("Table / worksheet");
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(h.action.mock.calls.some(([op])=>["saveIntakeRows","postIntakeSettlement"].includes(op))).toBe(false);
});
it('reviews an old invoice and description format without copying the invoice date to the policy',async()=>{
  const source={...intake,carrierName:'Ryan Specialty Group',rowCount:0,rowTotalCents:0};
  const headers=['Date','Invoice No. & Description','Policy Number','Insured Name','Payment Amount'];
  const template={carrierId:'c',headers,version:1,mapping:{policy:2,reference:1,amount:4,effective:0,transaction:-1}};
  const tables=[{name:'Statement',rows:[headers,['10/19/26','INV12345 New','POL-1','Oak','100']]}];
  h.action.mockImplementation(async op=>{
    if(op==='intakeWorkspace')return {intakes:[source],settlements:[],templates:[template]};
    if(op==='getStatementIntake')return {...detail,intake:source,rows:[]};
    if(op==='extractIntakeDocument')return {status:'SUCCEEDED',tables,text:''};
    return {draft:null};
  });
  renderInbox();
  fireEvent.click(await screen.findByRole('button',{name:'Open'}));
  expect(await screen.findByLabelText('Policy effective date')).toHaveValue('-1');
  const suggestion=screen.getByRole('checkbox',{name:'Use invoice numbers without descriptions'});
  expect(suggestion).not.toBeChecked();
  fireEvent.click(suggestion);
  expect(h.action.mock.calls.some(([op])=>op==='saveIntakeRows')).toBe(false);
  fireEvent.click(screen.getByRole('button',{name:'Prepare pending rows without saving format'}));
  await waitFor(()=>expect(h.action).toHaveBeenCalledWith('saveIntakeRows',expect.objectContaining({
    confirmed:false, rows:[expect.objectContaining({lineRef:'INV12345',effectiveDate:'',reviewStatus:'PENDING',
      raw:expect.arrayContaining(['INV12345 New'])})]
  })));
  expect(h.action.mock.calls.some(([op])=>op==='saveCarrierImportTemplate')).toBe(false);
});
it("polls extraction automatically and cancels polling when the statement is closed",async()=>{
  const source={...intake,rowCount:0,extractionJobId:"existing-job"};
  h.action.mockImplementation(async(op)=>op==="intakeWorkspace"?{intakes:[source],settlements:[],templates:[]}:op==="getStatementIntake"?{...detail,intake:source,rows:[]}:op==="extractIntakeDocument"?{status:"PROCESSING"}:{draft:null});
  vi.useFakeTimers();
  let view: ReturnType<typeof renderInbox>;
  await act(async()=>{ view=renderInbox(); });
  await act(async()=>{ fireEvent.click(screen.getByRole("button",{name:"Open"})); });
  expect(h.action.mock.calls.filter(([op])=>op==="extractIntakeDocument")).toHaveLength(1);
  await act(async()=>{await vi.advanceTimersByTimeAsync(3100)});
  expect(h.action.mock.calls.filter(([op])=>op==="extractIntakeDocument")).toHaveLength(2);
  view!.unmount();
  const count=h.action.mock.calls.length;
  await act(async()=>{await vi.advanceTimersByTimeAsync(10_000)});
  expect(h.action.mock.calls).toHaveLength(count);
});
it("confirms allocation and posts the verified settlement in one reviewed action",async()=>{
  let settlement={id:"s1",version:1,intakeId:"inbox",reference:"TEST-BANK",receivedOn:"2026-10-03",totalCents:10000,status:"RECORDED",allocations:[] as {rowId:string;amountCents:number}[],postedRows:[],evidence:"TEST bank receipt"};
  const source={...intake,needsReview:0};
  h.action.mockImplementation(async(op,input)=>{
    if(op==="intakeWorkspace")return{intakes:[source],settlements:[settlement],templates:[]};
    if(op==="getStatementIntake")return{intake:source,rows:[{...row,reviewStatus:"ELIGIBLE"}],settlements:[settlement]};
    if(op==="previewIntakeSettlement")return{token:"reviewed-token",calculations:[],employeeCents:1000};
    if(op==="allocateIntakeSettlement"){settlement={...settlement,status:"POSTING",version:2,allocations:input.allocations};return{ok:true}}
    if(op==="postIntakeSettlement")return{complete:true,postedRows:1,totalRows:1};
    return{draft:null};
  });
  renderInbox();
  fireEvent.click(await screen.findByRole("button",{name:"Open"}));
  fireEvent.click(await screen.findByRole("button",{name:"Fill remaining reviewed amounts"}));
  const button=screen.getByRole("button",{name:"Confirm allocation & post earnings"});
  expect(button).toBeDisabled();
  fireEvent.click(screen.getByLabelText(/I reviewed the source matches/));
  fireEvent.click(button);
  await waitFor(()=>expect(h.action).toHaveBeenCalledWith("postIntakeSettlement",expect.objectContaining({settlementId:"s1",version:2,confirmed:true})));
  const operations=h.action.mock.calls.map(([op])=>op);
  expect(operations.indexOf("allocateIntakeSettlement")).toBeLessThan(operations.indexOf("postIntakeSettlement"));
});

it("retains a resumable allocation when posting is interrupted instead of allocating twice",async()=>{
  let settlement={id:"s1",version:1,intakeId:"inbox",reference:"TEST-BANK",receivedOn:"2026-10-03",totalCents:10000,status:"RECORDED",allocations:[] as {rowId:string;amountCents:number}[],postedRows:[],evidence:"TEST bank receipt"};
  let interrupted=true;
  const source={...intake,needsReview:0};
  h.action.mockImplementation(async(op,input)=>{
    if(op==="intakeWorkspace")return{intakes:[source],settlements:[settlement],templates:[]};
    if(op==="getStatementIntake")return{intake:source,rows:[{...row,reviewStatus:"ELIGIBLE"}],settlements:[settlement]};
    if(op==="previewIntakeSettlement")return{token:"reviewed-token",calculations:[],employeeCents:1000};
    if(op==="allocateIntakeSettlement"){settlement={...settlement,status:"POSTING",version:2,allocations:input.allocations};return{ok:true}}
    if(op==="postIntakeSettlement"){if(interrupted){interrupted=false;throw new Error("Connection lost")}return{complete:true,postedRows:1,totalRows:1}}
    return{draft:null};
  });
  renderInbox();
  fireEvent.click(await screen.findByRole("button",{name:"Open"}));
  fireEvent.click(await screen.findByRole("button",{name:"Fill remaining reviewed amounts"}));
  fireEvent.click(screen.getByLabelText(/I reviewed the source matches/));
  fireEvent.click(screen.getByRole("button",{name:"Confirm allocation & post earnings"}));
  await screen.findByText(/Allocation saved. Posting stopped/);
  fireEvent.click(screen.getByRole("button",{name:"Refresh statement"}));
  const resume=await screen.findByRole('button',{name:'Confirm remaining calculations & resume posting'});
  expect(resume).toBeDisabled();
  await screen.findByText(/Employee earnings to post/);
  fireEvent.click(screen.getByLabelText(/I reviewed the source matches/));
  fireEvent.click(resume);
  await waitFor(()=>expect(h.action.mock.calls.filter(([op])=>op==="postIntakeSettlement")).toHaveLength(2));
  expect(h.action.mock.calls.filter(([op])=>op==="allocateIntakeSettlement")).toHaveLength(2);
  expect(h.action).toHaveBeenLastCalledWith(expect.any(String),expect.anything());
  expect(h.action.mock.calls.filter(([op])=>op==='allocateIntakeSettlement').every(([,input])=>input.previewToken==='reviewed-token')).toBe(true);
});


it("suggests all recognizable source columns but imports only after confirmation, then focuses review", async () => {
  let current = {...detail, intake:{...intake,filename:"main.csv",rowCount:0,rowTotalCents:0,totalCents:150000,needsReview:0},rows:[] as typeof row[]};
  vi.stubGlobal("fetch",vi.fn().mockResolvedValue({ok:true,text:async()=>"Policy,Reference,Amount,Effective,Transaction\nPOL-1,T1,1000.00,2026-01-01,RECEIPT\nPOL-1,T2,500.00,2026-01-01,RECEIPT"}));
  h.action.mockImplementation(async(op,input)=>{
    if(op==="intakeWorkspace") return {intakes:[current.intake],settlements:[],templates:[]};
    if(op==="getStatementIntake") return current;
    if(op==="file") return {url:"https://example.test/private-source"};
    if(op==="saveIntakeRows") { current={...current,intake:{...current.intake,version:2,rowCount:2,rowTotalCents:150000,needsReview:2},rows:input.rows}; return {ok:true}; }
    return {draft:null};
  });
  renderInbox();
  fireEvent.click(await screen.findByRole("button",{name:"Open"}));
  await screen.findByRole("heading",{name:"Next: check columns, then import"});
  await screen.findByLabelText("Policy effective date");
  expect(screen.getByLabelText("Policy number")).toHaveValue("0");
  expect(screen.getByLabelText("Transaction reference")).toHaveValue("1");
  expect(screen.getByLabelText("Agency commission amount")).toHaveValue("2");
  expect(screen.getByLabelText("Policy effective date")).toHaveValue("3");
  expect(screen.getByLabelText("Transaction type")).toHaveValue("4");
  expect(screen.queryByText(/difference to resolve/)).toBeNull();
  const button=screen.getByRole("button",{name:"Confirm mapping & prepare review"});
  expect(button).toBeEnabled();
  expect(h.action.mock.calls.some(([op])=>op==="saveIntakeRows")).toBe(false);
  expect(screen.queryByRole("checkbox",{name:/I checked the mapping/})).toBeNull();
  fireEvent.click(button);
  await waitFor(()=>expect(h.action).toHaveBeenCalledWith("saveIntakeRows",expect.objectContaining({confirmed:false,extractionReviewed:false,rows:expect.arrayContaining([expect.objectContaining({agencyCents:100000,reviewStatus:"PENDING"}),expect.objectContaining({agencyCents:50000,reviewStatus:"PENDING"})])})));
  await waitFor(()=>expect(screen.getByRole("heading",{name:"Policy matches & eligibility"})).toHaveFocus());
  expect(h.action.mock.calls.some(([op])=>["recordIntakeSettlement","postIntakeSettlement"].includes(op))).toBe(false);
});

it("formats the total and saved draft as currency without changing signed cents or invalid input", async()=>{
  const source={...intake,totalCents:150000,rowCount:0,rowTotalCents:0};
  h.action.mockImplementation(async(op,input)=>op==="intakeWorkspace"?{intakes:[source],settlements:[],templates:[]}:op==="getStatementIntake"?{...detail,intake:source,rows:[]}:op==="getIntakeWorkingDraft" && input.scope==="header"?{draft:{version:1,baseVersion:0,savedAt:"2026-11-16T14:59:00Z",data:{total:"1500",date:""}}}:{draft:null});
  renderInbox();fireEvent.click(await screen.findByRole("button",{name:"Open"}));
  fireEvent.click(await screen.findByText("Statement details & control total"));
  const input=await screen.findByLabelText("Statement agency commission total ($)");
  expect(input).toHaveValue("$1,500.00");
  const draft=await screen.findByLabelText("Statement details working draft");
  await waitFor(()=>expect(within(draft).getByText("$1,500.00")).toBeInTheDocument());
  fireEvent.focus(input);expect(input).toHaveValue("1500.00");
  fireEvent.change(input,{target:{value:"-25.25"}});fireEvent.blur(input);
  expect(input).toHaveValue("($25.25)");
  fireEvent.submit(input.closest("form")!);
  await waitFor(()=>expect(h.action).toHaveBeenCalledWith("saveStatementIntake",expect.objectContaining({totalCents:-2525})));
  fireEvent.focus(input);fireEvent.change(input,{target:{value:"12.345"}});fireEvent.blur(input);
  expect(input).toHaveValue("12.345");
});


it("keeps reviewed decisions visible until saved, then advances to payment without recording one", async () => {
  let current = structuredClone(detail);
  h.action.mockImplementation(async (op,input) => {
    if (op === "intakeWorkspace") return {intakes:[current.intake],settlements:[],templates:[]};
    if (op === "getStatementIntake") return current;
    if (op === "saveIntakeRows") {
      current={...current,intake:{...current.intake,version:2,needsReview:0},rows:input.rows.map((r:typeof row) => ({...r,version:2}))};
      return {ok:true};
    }
    return {draft:null};
  });
  renderInbox(); fireEvent.click(await screen.findByRole("button",{name:"Open"}));
  const choice=await screen.findByLabelText("Review decision r1");
  fireEvent.change(choice,{target:{value:"ELIGIBLE"}});
  expect(choice).toBeVisible();
  expect(screen.getByRole("table",{name:"Source row review"})).toHaveTextContent("$100.00");
  expect(screen.queryByRole("button",{name:"Save payment & continue"})).toBeNull();
  fireEvent.click(screen.getByLabelText(/I checked changed source values/));
  fireEvent.click(screen.getByRole("button",{name:"Save review & continue"}));
  await waitFor(()=>expect(screen.getByRole("heading",{name:"Confirm carrier payment"})).toHaveFocus());
  expect(screen.getByText("Source review complete")).toBeVisible();
  expect(screen.queryByRole("table",{name:"Source row review"})).toBeNull();
  expect(screen.queryByRole("button",{name:"Import rows & remember format"})).toBeNull();
  expect(screen.getByRole("button",{name:"Save payment & continue"})).toBeDisabled();
  expect(h.action.mock.calls.some(([op])=>["recordIntakeSettlement","postIntakeSettlement"].includes(op))).toBe(false);
  fireEvent.click(screen.getByRole("button",{name:"Step 2: Match & review, complete"}));
  expect(screen.getByText("All row decisions are saved.")).toBeVisible();
  expect(screen.queryByRole("button",{name:"Save source rows"})).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"View reviewed rows"}));
  expect(screen.getByRole("table",{name:"Source row review"})).toHaveTextContent("$100.00");
});

it("keeps a failed review save on the current step with the decisions still available", async () => {
  h.action.mockImplementation(async op => op==="intakeWorkspace"?{intakes:[intake],settlements:[],templates:[]}:op==="getStatementIntake"?detail:op==="saveIntakeRows"?Promise.reject(new Error("A newer row version was saved. Refresh before retrying.")):{draft:null});
  renderInbox(); fireEvent.click(await screen.findByRole("button",{name:"Open"}));
  fireEvent.change(await screen.findByLabelText("Review decision r1"),{target:{value:"ELIGIBLE"}});
  fireEvent.click(screen.getByLabelText(/I checked changed source values/));
  fireEvent.click(screen.getByRole("button",{name:"Save review & continue"}));
  await screen.findByText(/A newer row version was saved/);
  expect(screen.getByLabelText("Review decision r1")).toHaveValue("ELIGIBLE");
  expect(screen.queryByRole("button",{name:"Save payment & continue"})).toBeNull();
});

it("reopens a completed source review at the payment step and preserves payment input while viewing prior steps",async()=>{
  const source={...intake,needsReview:0};
  h.action.mockImplementation(async op=>op==="intakeWorkspace"?{intakes:[source],settlements:[],templates:[]}:op==="getStatementIntake"?{...detail,intake:source,rows:[{...row,reviewStatus:"ELIGIBLE"}]}:{draft:null});
  renderInbox();fireEvent.click(await screen.findByRole("button",{name:"Open"}));
  const amount=await screen.findByLabelText("Agency commission received / retained ($)");
  expect(amount).toBeVisible();
  fireEvent.change(amount,{target:{value:"1000.00"}});fireEvent.blur(amount);
  expect(amount).toHaveValue("$1,000.00");
  fireEvent.click(screen.getByRole("button",{name:"Step 1: Import source, complete"}));
  expect(amount).not.toBeVisible();
  fireEvent.click(screen.getByRole("button",{name:"Step 3: Carrier payment, current"}));
  expect(amount).toHaveValue("$1,000.00");
  expect(amount).toBeVisible();
  expect(screen.getByRole("button",{name:"Step 4: Post earnings, up next"})).toBeDisabled();
});

it("requires the statement total to reconcile before advancing even when every row is reviewed",async()=>{
  const source={...intake,totalCents:20000,needsReview:0};
  h.action.mockImplementation(async op=>op==="intakeWorkspace"?{intakes:[source],settlements:[],templates:[]}:op==="getStatementIntake"?{...detail,intake:source,rows:[{...row,reviewStatus:"ELIGIBLE"}]}:{draft:null});
  renderInbox();fireEvent.click(await screen.findByRole("button",{name:"Open"}));
  expect(await screen.findByText(/Check the statement control total above/)).toBeVisible();
  expect(screen.getByLabelText("Statement agency commission total ($)")).toBeVisible();
  expect(screen.getByRole("button",{name:"Step 3: Carrier payment, up next"})).toBeDisabled();
});


it("saves only a confirmed payment and advances to the settlement review",async()=>{
  let settlement: Record<string,unknown> | undefined;
  const source={...intake,needsReview:0};
  h.action.mockImplementation(async(op,input)=>{
    if(op==="intakeWorkspace")return {intakes:[source],settlements:settlement?[settlement]:[],templates:[]};
    if(op==="getStatementIntake")return {intake:source,rows:[{...row,reviewStatus:"ELIGIBLE"}],settlements:settlement?[settlement]:[]};
    if(op==="recordIntakeSettlement"){settlement={id:"s1",version:1,intakeId:intake.id,reference:input.reference,receivedOn:input.receivedOn,totalCents:input.totalCents,settlementType:"DEPOSIT",evidence:input.evidence,status:"RECORDED",allocations:[],statementIds:[],postedRows:[]};return {ok:true};}
    if(op==="previewIntakeSettlement")return {calculations:[],employeeCents:1000};
    return {draft:null};
  });
  renderInbox();fireEvent.click(await screen.findByRole("button",{name:"Open"}));
  fireEvent.change(await screen.findByLabelText("Deposit / settlement reference"),{target:{value:"TEST-PAYMENT"}});
  fireEvent.change(screen.getByLabelText("Actual commission receipt date"),{target:{value:"2026-10-03"}});
  const amount=screen.getByLabelText("Agency commission received / retained ($)");
  fireEvent.change(amount,{target:{value:"100"}});
  const evidenceType=screen.getByLabelText("Evidence type");
  expect(evidenceType).toHaveValue('');
  fireEvent.change(evidenceType,{target:{value:'Check deposit transaction ID included'}});
  expect(screen.getByLabelText("Payment evidence")).toHaveValue('Check deposit transaction ID included');
  fireEvent.change(evidenceType,{target:{value:'other'}});
  expect(screen.getByLabelText("Payment evidence")).toHaveValue('');
  fireEvent.change(screen.getByLabelText("Payment evidence"),{target:{value:"Fictional bank receipt"}});
  fireEvent.change(evidenceType,{target:{value:'Wire transfer confirmed'}});
  fireEvent.change(evidenceType,{target:{value:'ACH credit verified against bank activity'}});
  expect(screen.getByLabelText("Payment evidence")).toHaveValue('ACH credit verified against bank activity Fictional bank receipt');
  fireEvent.change(evidenceType,{target:{value:'other'}});
  expect(screen.getByLabelText("Payment evidence")).toHaveValue('Fictional bank receipt');
  const confirmation=screen.getByLabelText(/I verified that this settlement occurred/);
  fireEvent.click(confirmation);
  fireEvent.change(amount,{target:{value:"100.00"}});
  expect(confirmation).not.toBeChecked();
  expect(screen.getByRole("button",{name:"Save payment & continue"})).toBeDisabled();
  fireEvent.click(confirmation);fireEvent.click(screen.getByRole("button",{name:"Save payment & continue"}));
  await waitFor(()=>expect(h.action).toHaveBeenCalledWith("recordIntakeSettlement",expect.objectContaining({totalCents:10000,confirmed:true,receivedOn:"2026-10-03"})));
  await waitFor(()=>expect(screen.getByRole("heading",{name:"Review & post settlement"})).toHaveFocus());
  expect(screen.queryByRole("button",{name:"Save payment & continue"})).toBeNull();
  expect(h.action.mock.calls.some(([op])=>op==="postIntakeSettlement")).toBe(false);
});


it("allows an early carrier receipt while keeping source review and posting incomplete",async()=>{
  renderInbox();fireEvent.click(await screen.findByRole("button",{name:"Open"}));
  fireEvent.click(await screen.findByText("Carrier payment already received?"));
  fireEvent.click(screen.getByRole("button",{name:"Record received payment"}));
  expect(screen.getByLabelText("Agency commission received / retained ($)")).toBeVisible();
  expect(screen.getByText(/source review is still required before posting/)).toBeVisible();
  expect(screen.getByRole("button",{name:"Step 4: Post earnings, up next"})).toBeDisabled();
  expect(h.action.mock.calls.some(([op])=>["recordIntakeSettlement","postIntakeSettlement"].includes(op))).toBe(false);
});

it("opens posted work cleanly, carries its identity to payroll and shows saved receipts on an earlier step",async()=>{
  const source={...intake,needsReview:0,postedCents:10000,completedRows:1};
  const payment={id:"paid",version:2,reference:"TEST-RECEIPT",receivedOn:"2026-10-03",totalCents:10000,status:"POSTED",allocations:[{rowId:row.id,amountCents:10000}],statementIds:[],postedRows:[row.id]};
  h.action.mockImplementation(async op=>op==="intakeWorkspace"?{intakes:[source],settlements:[payment],templates:[]}:op==="getStatementIntake"?{intake:source,rows:[{...row,reviewStatus:"ELIGIBLE",postedCents:10000}],settlements:[payment]}:{draft:null});
  const navigate=vi.fn();
  render(<CommissionWorkflowContext.Provider value={{target:{tab:"statements",intakeId:"inbox"},navigate}}><CommissionIntake data={data} refreshLedger={vi.fn()} renderPolicySetup={()=>null} onAccessDenied={vi.fn()}/></CommissionWorkflowContext.Provider>);
  fireEvent.click(await screen.findByRole("button",{name:"Continue to payroll"}));
  expect(navigate).toHaveBeenCalledWith({tab:"payroll",intakeId:"inbox",intakeReference:"TEST-SOURCE"});
  expect(h.action.mock.calls.some(([op])=>op==="extractIntakeDocument")).toBe(false);
  expect(h.dirty.mock.calls.some(([dirty])=>dirty)).toBe(false);
  fireEvent.click(screen.getByRole("button",{name:"Step 4: Post earnings, complete"}));
  await waitFor(()=>expect(h.dirty.mock.calls.some(([dirty])=>dirty)).toBe(false));
  fireEvent.click(screen.getByRole("button",{name:"Step 3: Carrier payment, complete"}));
  expect(screen.getByText("Saved carrier receipts")).toBeVisible();
  expect(screen.queryByLabelText("Actual commission receipt date")).toBeNull();
  expect(screen.getByRole("button",{name:"Record another receipt"})).toBeVisible();
});
it("suggests only the unrecorded receipt balance and leaves date, evidence and approval to the user",async()=>{
  const source={...intake,needsReview:0,postedCents:4000};
  const payment={id:"partial",version:2,reference:"PARTIAL",receivedOn:"2026-10-03",totalCents:4000,status:"POSTED",allocations:[{rowId:row.id,amountCents:4000}],statementIds:[],postedRows:[row.id]};
  h.action.mockImplementation(async op=>op==="intakeWorkspace"?{intakes:[source],settlements:[payment],templates:[]}:op==="getStatementIntake"?{intake:source,rows:[{...row,reviewStatus:"ELIGIBLE",postedCents:4000}],settlements:[payment]}:{draft:null});
  renderInbox();fireEvent.click(await screen.findByRole("button",{name:"Open"}));
  expect(await screen.findByLabelText("Agency commission received / retained ($)")).toHaveValue("$60.00");
  expect(screen.getByLabelText("Actual commission receipt date")).toHaveValue("");
  expect(screen.getByLabelText("Payment evidence")).toHaveValue("");
  expect(screen.getByRole("button",{name:"Save payment & continue"})).toBeDisabled();
  expect(h.dirty.mock.calls.some(([dirty])=>dirty)).toBe(false);
  fireEvent.change(screen.getByLabelText("Agency commission received / retained ($)"),{target:{value:"50"}});
  expect(h.dirty).toHaveBeenLastCalledWith(true);
});

it('offers manual rows from an empty source without unlocking posting or confirming anything',async()=>{
  const source={...intake,rowCount:0,rowTotalCents:0,needsReview:0};
  h.action.mockImplementation(async op=>op==='intakeWorkspace'?{intakes:[source],settlements:[],templates:[]}:op==='getStatementIntake'?{intake:source,rows:[],settlements:[]}:{draft:null});
  renderInbox();fireEvent.click(await screen.findByRole('button',{name:'Open'}));
  fireEvent.click(await screen.findByRole('button',{name:'Enter source rows manually'}));
  fireEvent.click(await screen.findByRole('button',{name:'Add source row'}));
  expect(screen.getByText(/Each row still needs your review/)).toBeVisible();
  expect(screen.getByRole('button',{name:'Step 4: Post earnings, up next'})).toBeDisabled();
  expect(h.action.mock.calls.some(([op])=>['saveIntakeRows','postIntakeSettlement'].includes(op))).toBe(false);
});
it.each(['intakeWorkspace','getStatementIntake'])('forwards %s access denial to clear the parent ledger',async deniedOp=>{
  const denied=vi.fn(),error=new Error('Not authorized');
  const original=h.action.getMockImplementation()!;
  h.action.mockImplementation(async (...args)=>{if(args[0]===deniedOp)throw error;return original(...args);});
  render(<CommissionIntake data={data} refreshLedger={vi.fn()} renderPolicySetup={()=>null} onAccessDenied={denied}/>);
  if(deniedOp==='getStatementIntake')fireEvent.click(await screen.findByRole('button',{name:'Open'}));
  await waitFor(()=>expect(denied).toHaveBeenCalledWith(error));
  expect(screen.queryByText('TEST-SOURCE')).toBeNull();
});

it("keeps suggested summaries until explicit exclusion and confirmed save", async () => {
  const summary = {...row,id:'summary',policyId:'',policyNumber:'',lineRef:'',summaryLabel:'YEAR TO DATE COMMISSION',agencyCents:90000};
  h.action.mockImplementation(async op => op === 'intakeWorkspace' ? {intakes:[intake],settlements:[],templates:[]}
    : op === 'getStatementIntake' ? {...detail,rows:[row,summary]} : {ok:true});
  renderInbox();
  fireEvent.click(await screen.findByRole('button',{name:'Open'}));
  const suggestion = await screen.findByRole('region',{name:'Possible statement summaries'});
  expect(within(suggestion).getByText(/YEAR TO DATE COMMISSION/)).toBeInTheDocument();
  expect(h.action.mock.calls.some(([op])=>op==='saveIntakeRows')).toBe(false);
  fireEvent.click(within(suggestion).getByRole('button',{name:'Exclude these summary rows'}));
  fireEvent.click(screen.getByRole('button',{name:'Save source rows'}));
  await screen.findByText('Confirm the changed source values and eligibility decisions before saving reviewed rows.');
  expect(h.action.mock.calls.some(([op])=>op==='saveIntakeRows')).toBe(false);
  fireEvent.click(screen.getByLabelText(/I checked changed source values/));
  fireEvent.click(screen.getByRole('button',{name:'Save source rows'}));
  await waitFor(()=>expect(h.action).toHaveBeenCalledWith('saveIntakeRows',expect.objectContaining({
    confirmed:true,rows:[expect.objectContaining({id:'summary',deleted:true,note:expect.stringContaining('YEAR TO DATE COMMISSION')})]
  })));
});
it("lets existing imports exclude selected non-transaction rows with an explanation", async () => {
  const summary = {...row,id:'old-summary',policyId:'',policyNumber:'',lineRef:'',agencyCents:90000};
  h.action.mockImplementation(async op => op === 'intakeWorkspace' ? {intakes:[intake],settlements:[],templates:[]}
    : op === 'getStatementIntake' ? {...detail,rows:[row,summary]} : {ok:true});
  renderInbox();
  fireEvent.click(await screen.findByRole('button',{name:'Open'}));
  fireEvent.click(await screen.findByLabelText('Select source row old-summary'));
  const exclude=screen.getByRole('button',{name:'Exclude selected non-transaction rows'});
  expect(exclude).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Reason for excluding selected non-transaction rows'),{target:{value:'other'}});
  expect(exclude).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Custom exclusion reason'),{target:{value:'Statement total, not another receipt'}});
  fireEvent.click(exclude);
  fireEvent.click(screen.getByLabelText(/I checked changed source values/));
  fireEvent.click(screen.getByRole('button',{name:'Save source rows'}));
  await waitFor(()=>expect(h.action).toHaveBeenCalledWith('saveIntakeRows',expect.objectContaining({
    confirmed:true,rows:[expect.objectContaining({id:'old-summary',deleted:true,note:'Statement total, not another receipt',exclusion:{code:'other',label:'Other',custom:'Statement total, not another receipt'}})]
  })));
});
it('shows the rate conflict and requires an explicit receipt decision plus a reason',async()=>{
  const rows=[{...row,raw:['POL-1','T1','100.00','2026-01-01','RENEWAL']}];
  h.action.mockImplementation(async op=>op==='getStatementIntake'?{...detail,rows}:op==='intakeWorkspace'?
    {intakes:[intake],settlements:[],templates:[]}:{ok:true});
  renderInbox();
  fireEvent.click(await screen.findByRole('button',{name:'Open'}));
  expect(await screen.findByText(/statement says renewal.*new business.*16%.*Check/)).toBeVisible();
  expect(screen.queryByRole('button',{name:'Confirm routine rows'})).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Edit details T1'}));
  const verify=screen.getByLabelText(/I verified the CRM classification/);
  expect(verify).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Eligibility r1'),{target:{value:'ELIGIBLE'}});
  fireEvent.change(screen.getByLabelText('Review notes r1'),{target:{value:'Original binder shows first term'}});
  fireEvent.click(screen.getByLabelText(/I checked changed source/));
  fireEvent.click(screen.getByRole('button',{name:'Save source rows'}));
  expect(await screen.findByRole('alert')).toHaveTextContent(/confirm the CRM classification/);
  expect(h.action.mock.calls.some(([op])=>op==='saveIntakeRows')).toBe(false);
  fireEvent.click(verify);
  fireEvent.change(screen.getByLabelText('Eligibility r1'),{target:{value:'INELIGIBLE'}});
  expect(verify).not.toBeChecked();
  fireEvent.change(screen.getByLabelText('Eligibility r1'),{target:{value:'ELIGIBLE'}});
  fireEvent.click(verify);
  fireEvent.click(screen.getByLabelText(/I checked changed source/));
  fireEvent.click(screen.getByRole('button',{name:'Save review & continue'}));
  await waitFor(()=>expect(h.action).toHaveBeenCalledWith('saveIntakeRows',expect.objectContaining({
    confirmed:true,rows:[expect.objectContaining({reviewStatus:'ELIGIBLE',businessTypeReview:expect.any(String),note:'Original binder shows first term'})]
  })));
});

it('keeps new deposits and retained commissions positive while allowing net offsets',async()=>{
  h.action.mockImplementation(async op=>op==='getStatementIntake'?{...detail,intake:{...intake,needsReview:0},rows:[{...row,reviewStatus:'ELIGIBLE'}]}:
    op==='intakeWorkspace'?{intakes:[intake],settlements:[],templates:[]}:{ok:true});
  renderInbox();
  fireEvent.click(await screen.findByRole('button',{name:'Open'}));
  fireEvent.change(await screen.findByLabelText('Deposit / settlement reference'),{target:{value:'BANK-A'}});
  fireEvent.change(screen.getByLabelText('Actual commission receipt date'),{target:{value:'2026-10-03'}});
  fireEvent.change(screen.getByLabelText('Payment evidence'),{target:{value:'Test bank record'}});
  const amount=screen.getByLabelText('Agency commission received / retained ($)');
  const button=screen.getByRole('button',{name:'Save payment & continue'});
  for(const [type,value] of [['DEPOSIT','0.00'],['RETAINED','-50.00'],['DEPOSIT','(10.00)']]){
    fireEvent.change(screen.getByLabelText('Settlement type'),{target:{value:type}});
    fireEvent.change(amount,{target:{value}});
    fireEvent.click(screen.getByLabelText(/I verified that this settlement/));
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a positive deposit');
    expect(button).toBeDisabled();
    fireEvent.submit(button.closest('form')!);
  }
  expect(h.action.mock.calls.some(([op])=>op==='recordIntakeSettlement')).toBe(false);
  fireEvent.change(screen.getByLabelText('Settlement type'),{target:{value:'NET_SETTLEMENT'}});
  fireEvent.click(screen.getByLabelText(/I verified that this settlement/));
  expect(screen.queryByText(/Enter a positive deposit/)).toBeNull();
  expect(button).toBeEnabled();
});

it('returns to the monthly review without a separate posting step', async () => {
  const navigate = vi.fn();
  const receipt = {id:'receipt',version:1,intakeId:'inbox',reference:'BANK-1',receivedOn:'2026-10-03',totalCents:10000,status:'RECORDED',allocations:[],postedRows:[],statementIds:[],evidence:'Bank record'};
  h.action.mockImplementation(async op => op === 'intakeWorkspace' ? {intakes:[intake],settlements:[receipt],templates:[]} : op === 'getStatementIntake' ? {intake:{...intake,needsReview:0},rows:[{...row,reviewStatus:'ELIGIBLE'}],settlements:[receipt]} : {ok:true});
  render(<CommissionWorkflowContext.Provider value={{target:{tab:'statements',intakeId:'inbox',cycleId:'2026-10'},navigate}}><CommissionIntake monthly data={data} refreshLedger={vi.fn()} renderPolicySetup={()=>null} onAccessDenied={vi.fn()}/></CommissionWorkflowContext.Provider>);
  fireEvent.click(await screen.findByRole('button',{name:'Review monthly payroll'}));
  expect(navigate).toHaveBeenCalledWith({tab:'payroll',cycleId:'2026-10'});
  expect(screen.queryByRole('button',{name:'Confirm allocation & post earnings'})).toBeNull();
  expect(screen.getByRole('button',{name:'Source rows'})).toBeInTheDocument();
  expect(h.action.mock.calls.some(([op])=>['allocateIntakeSettlement','postIntakeSettlement','approveCommissionRun'].includes(op))).toBe(false);
});

it('opens monthly statement intake without unrelated inbox controls and returns without a write',async()=>{
  const navigate=vi.fn();
  function MonthlyIntake(){
    const [target,setTarget]=useState<CommissionDestination>({tab:'statements',intakeId:'',newIntake:true,cycleId:'2026-11'});
    return <CommissionWorkflowContext.Provider value={{target,navigate,remember:patch=>setTarget(old=>({...old,...patch,cycleId:'2026-11'}))}}><CommissionIntake monthly data={data} refreshLedger={async()=>{}} renderPolicySetup={()=>null} onAccessDenied={vi.fn()}/></CommissionWorkflowContext.Provider>;
  }
  render(<MonthlyIntake/>);
  expect(await screen.findByLabelText('Statement files')).toBeVisible();
  expect(screen.queryByRole('heading',{name:'Statement inbox'})).toBeNull();
  expect(screen.queryByLabelText('Find a statement')).toBeNull();
  expect(screen.queryByRole('heading',{name:'Next work'})).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Back to payroll workspace'}));
  expect(navigate).toHaveBeenCalledWith({tab:'payroll',cycleId:'2026-11'});
  expect(h.action.mock.calls.every(([op])=>op==='intakeWorkspace')).toBe(true);
});

it('shows both term dates and blocks a reference in the policy field even with an unrelated note',async()=>{
  renderInbox();fireEvent.click(await screen.findByRole('button',{name:'Open'}));
  fireEvent.click(await screen.findByRole('button',{name:'Edit details T1'}));
  fireEvent.change(screen.getByLabelText('Source effective date r1'),{target:{value:'2026-01-07'}});
  expect(screen.getByRole('table',{name:'Source row review'})).toHaveTextContent('Source effective date 2026-01-07, CRM effective date 2026-01-01');
  fireEvent.change(screen.getByLabelText('Source effective date r1'),{target:{value:'2026-01-01'}});
  fireEvent.change(screen.getByLabelText('Source policy r1'),{target:{value:'GNY-202611-POL-1'}});
  fireEvent.change(screen.getByLabelText('Review notes r1'),{target:{value:'General note'}});
  fireEvent.change(screen.getByLabelText('Review decision r1'),{target:{value:'ELIGIBLE'}});
  expect(screen.getByLabelText('Source policy r1')).toHaveAttribute('aria-invalid','true');
  fireEvent.click(screen.getByLabelText(/I checked changed source/));
  fireEvent.click(screen.getByRole('button',{name:'Save source rows'}));
  expect(await screen.findByRole('alert')).toHaveTextContent('transaction reference');
  expect(h.action.mock.calls.some(([op])=>op==='saveIntakeRows')).toBe(false);
});
it('makes a saved statement search visible and lets the reviewer clear the filter',async()=>{
  renderInbox();
  fireEvent.change(await screen.findByLabelText('Find a statement'),{target:{value:'absent-carrier-777'}});
  expect(screen.getByText('Showing 0 of 1 loaded statements')).toBeVisible();
  fireEvent.click(screen.getByRole('button',{name:'Clear filters'}));
  expect(screen.getByLabelText('Find a statement')).toHaveValue('');
  expect(screen.getByRole('button',{name:'Open'})).toBeVisible();
});
it('keeps owner-written receipts in the agency control total and saves a receipt-only decision',async()=>{
  renderInbox();fireEvent.click(await screen.findByRole('button',{name:'Open'}));
  fireEvent.change(await screen.findByLabelText('Review decision r1'),{target:{value:'OWNER_ONLY'}});
  expect(screen.getByRole('table',{name:'Source row review'})).toHaveTextContent('Agency only · $0.00 employee earnings');
  fireEvent.click(screen.getByLabelText(/I checked changed source/));
  fireEvent.click(screen.getByRole('button',{name:'Save review & continue'}));
  await waitFor(()=>expect(h.action).toHaveBeenCalledWith('saveIntakeRows',expect.objectContaining({
    rows:[expect.objectContaining({agencyCents:10000,reviewStatus:'INELIGIBLE',note:'Owner-written business. No employee commission.'})]
  })));
});

it('keeps the owner decision and zero earnings when the reviewer replaces or clears the supplemental note',async()=>{
  renderInbox();fireEvent.click(await screen.findByRole('button',{name:'Open'}));
  fireEvent.click(await screen.findByRole('button',{name:'Edit details T1'}));
  const decision=screen.getByLabelText('Review decision r1');
  fireEvent.change(decision,{target:{value:'OWNER_ONLY'}});
  for(const value of ['First note','','Confirmed against the original']) {
    fireEvent.change(screen.getByLabelText('Review notes r1'),{target:{value}});
    expect(decision).toHaveValue('OWNER_ONLY');
    expect(screen.getByLabelText('Review notes r1')).toHaveValue(value);
    expect(screen.getByRole('table',{name:'Source row review'})).toHaveTextContent('Agency only · $0.00 employee earnings');
  }
  fireEvent.click(screen.getByLabelText(/I checked changed source/));
  fireEvent.click(screen.getByRole('button',{name:'Save review & continue'}));
  await waitFor(()=>expect(h.action).toHaveBeenCalledWith('saveIntakeRows',expect.objectContaining({
    rows:[expect.objectContaining({reviewStatus:'INELIGIBLE',note:'Owner-written business. No employee commission. Confirmed against the original'})]
  })));
});
it('reflects draft amounts before saving and never shows a missing amount as reconciled',async()=>{
  renderInbox();fireEvent.click(await screen.findByRole('button',{name:'Open'}));
  fireEvent.click(await screen.findByRole('button',{name:'Edit details T1'}));
  const amount=screen.getByLabelText('Agency amount r1');
  fireEvent.change(amount,{target:{value:'110'}});
  expect(screen.getByText('$10.00 over')).toBeVisible();
  fireEvent.change(amount,{target:{value:''}});
  expect(screen.getByText('Check row amounts')).toBeVisible();
  fireEvent.change(amount,{target:{value:'100'}});
  expect(screen.getByText('Balanced · unsaved')).toBeVisible();
  expect(screen.queryByText(/difference to resolve/)).toBeNull();
  expect(screen.getByRole('button',{name:'Save source rows'})).toBeVisible();
  fireEvent.change(screen.getByLabelText('Review decision r1'),{target:{value:'OWNER_ONLY'}});
  expect(screen.getByRole('button',{name:'Save review & continue'})).toBeVisible();
});
it('can repair the mapped references in place without reimporting amounts, matches or exclusions',async()=>{
  const original={...row,id:'import-0-2',sourceRow:2,lineRef:'shared invoice',reviewStatus:'ELIGIBLE',raw:['POL-1','shared invoice','100.00']};
  const existing={...detail,intake:{...intake,filename:'review.csv'},rows:[original]};
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:true,text:async()=>'Policy,Reference,Amount,Effective,Transaction\nPOL-1,corrected,1000.00,2026-01-01,RECEIPT'}));
  h.action.mockImplementation(async op=>op==='intakeWorkspace'?{intakes:[existing.intake],settlements:[],templates:[]}:
    op==='getStatementIntake'?existing:op==='file'?{url:'local-test'}:{draft:null});
  render(<CommissionWorkflowContext.Provider value={{target:{tab:'statements',intakeId:'inbox'},navigate:vi.fn()}}>
    <CommissionIntake monthly data={data} refreshLedger={async()=>{}} renderPolicySetup={()=>null} onAccessDenied={vi.fn()}/>
  </CommissionWorkflowContext.Provider>);
  fireEvent.click(await screen.findByRole('button',{name:'Review column mapping'}));
  const apply=await screen.findByRole('button',{name:/Review 1 reference correction/});
  expect(screen.getByRole('button',{name:'Confirm mapping & prepare review'})).toBeDisabled();
  apply.focus();
  fireEvent.click(apply);
  const review=screen.getByRole('dialog',{name:'Confirm transaction references'});
  expect(within(review).getByRole('table')).toHaveTextContent('shared invoice');
  expect(within(review).getByRole('table')).toHaveTextContent('$100.00');
  fireEvent.keyDown(review,{key:'Escape'});
  expect(apply).toHaveFocus();
  expect(h.action.mock.calls.some(([op])=>op==='saveIntakeRows')).toBe(false);
  fireEvent.click(apply);
  fireEvent.click(screen.getByRole('button',{name:'Apply 1 reference correction'}));
  await waitFor(()=>expect(h.action).toHaveBeenCalledWith('saveIntakeRows',expect.objectContaining({
    rows:[expect.objectContaining({...original,lineRef:'corrected',reviewStatus:'PENDING'})]
  })));
  expect(h.action.mock.calls.some(([op])=>op==='saveCarrierImportTemplate'||op==='recordIntakeSettlement')).toBe(false);
});

it('requires a fresh decision after correcting an owner-written row and skips it during bulk approval',async()=>{
  renderInbox();fireEvent.click(await screen.findByRole('button',{name:'Open'}));
  const decision=await screen.findByLabelText('Review decision r1');
  fireEvent.change(decision,{target:{value:'OWNER_ONLY'}});
  fireEvent.click(screen.getByRole('button',{name:'Edit details T1'}));
  fireEvent.change(screen.getByLabelText('Transaction reference r1'),{target:{value:'corrected'}});
  fireEvent.click(screen.getByText('Group review tools'));
  fireEvent.click(screen.getByLabelText('Select source row r1'));
  fireEvent.click(screen.getByRole('button',{name:'Mark selected routine rows eligible'}));
  expect(decision).toHaveValue('PENDING');
  expect(screen.getByLabelText('Review notes r1')).toHaveValue('Owner-written business. No employee commission.');
  expect(h.action.mock.calls.some(([op])=>op==='saveIntakeRows')).toBe(false);
});

it('keeps unsaved edits when reviewing the column mapping and prevents an overwrite',async()=>{
  const existing={...detail,intake:{...intake,filename:'review.csv'},rows:[{...row,id:'import-0-2',sourceRow:2}]};
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:true,text:async()=>'Policy,Reference,Amount,Effective,Transaction\nPOL-1,changed,100.00,2026-01-01,RECEIPT'}));
  h.action.mockImplementation(async op=>op==='intakeWorkspace'?{intakes:[existing.intake],settlements:[],templates:[]}:
    op==='getStatementIntake'?existing:op==='file'?{url:'local-test'}:{draft:null});
  render(<CommissionWorkflowContext.Provider value={{target:{tab:'statements',intakeId:'inbox'},navigate:vi.fn()}}>
    <CommissionIntake monthly data={data} refreshLedger={async()=>{}} renderPolicySetup={()=>null} onAccessDenied={vi.fn()}/>
  </CommissionWorkflowContext.Provider>);
  fireEvent.click(await screen.findByRole('button',{name:'Edit details T1'}));
  fireEvent.change(screen.getByLabelText('Transaction reference import-0-2'),{target:{value:'manual'}});
  fireEvent.click(screen.getByRole('button',{name:'Review column mapping'}));
  expect(await screen.findByRole('button',{name:/Review 1 reference correction/})).toBeDisabled();
  expect(screen.getByRole('button',{name:'Confirm mapping & prepare review'})).toBeDisabled();
  fireEvent.click(screen.getByRole('button',{name:'Source rows'}));
  expect(screen.getByLabelText('Transaction reference import-0-2')).toHaveValue('manual');
  expect(h.action.mock.calls.some(([op])=>op==='saveIntakeRows')).toBe(false);
});

it('saves source edits before the header and keeps both drafts across the new revision', async () => {
  let current = detail;
  h.action.mockImplementation(async op => {
    if (op === 'intakeWorkspace') return { intakes: [current.intake], settlements: [], templates: [] };
    if (op === 'getStatementIntake') return current;
    if (op === 'saveIntakeRows') current = {
      ...current, intake: { ...intake, version: 2 }, rows: [{ ...row, lineRef: 'edited', version: 2 }],
    };
    if (op === 'saveStatementIntake') current = {
      ...current, intake: { ...intake, reference: 'NEW-HEADER', version: 3 },
    };
    return { ok: true };
  });
  renderInbox();
  fireEvent.click(await screen.findByRole('button', { name: 'Open' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Edit details T1' }));
  fireEvent.click(screen.getByText('Statement details & control total'));
  const reference = screen.getByLabelText('Statement reference');
  const header = screen.getByRole('button', { name: 'Save statement details' });
  const source = screen.getByLabelText('Transaction reference r1');
  fireEvent.change(reference, { target: { value: 'NEW-HEADER' } });
  fireEvent.change(source, { target: { value: 'edited' } });
  expect(header).toBeDisabled();
  expect(screen.getByText(/Save the source rows before saving statement details/)).toBeVisible();
  fireEvent.submit(header.closest('form')!);
  expect(h.action.mock.calls.some(([op]) => op === 'saveStatementIntake')).toBe(false);
  expect(source).toBeEnabled();
  expect(source).toHaveValue('edited');
  fireEvent.click(screen.getByRole('button', { name: 'Save source rows' }));
  await waitFor(() => expect(header).toBeEnabled());
  expect(reference).toHaveValue('NEW-HEADER');
  fireEvent.click(header);
  await waitFor(() => expect(h.action).toHaveBeenCalledWith('saveStatementIntake',
    expect.objectContaining({ version: 2, reference: 'NEW-HEADER' })));
  expect(await screen.findByRole('heading', { name: 'NEW-HEADER' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Edit details edited' }));
  const updated = screen.getByLabelText('Transaction reference r1');
  expect(updated).toHaveValue('edited');
  expect(updated).toBeEnabled();
  expect(screen.queryByText(/Another view changed this statement/)).toBeNull();
});

it('unlocks details after an equivalent amount edit and pauses row editing during a header save', async () => {
  let finish!: () => void;
  const saving = new Promise<void>(resolve => { finish = resolve; });
  h.action.mockImplementation(async op => op === 'intakeWorkspace'
    ? { intakes:[intake], settlements:[], templates:[] }
    : op === 'getStatementIntake' ? detail : op === 'saveStatementIntake' ? saving : {ok:true});
  renderInbox();
  fireEvent.click(await screen.findByRole('button', {name:'Open'}));
  fireEvent.click(await screen.findByRole('button', {name:'Edit details T1'}));
  fireEvent.click(screen.getByText('Statement details & control total'));
  const header = screen.getByRole('button', {name:'Save statement details'});
  const amount = screen.getByLabelText('Agency amount r1');
  fireEvent.change(amount, {target:{value:'invalid'}});
  expect(screen.getByText('Check missing or invalid row amounts.')).toBeVisible();
  expect(header).toBeDisabled();
  fireEvent.change(amount, {target:{value:'100'}});
  fireEvent.click(screen.getByRole('button', {name:'Save source rows'}));
  await waitFor(() => expect(header).toBeEnabled());
  expect(h.action.mock.calls.some(([op]) => op === 'saveIntakeRows')).toBe(false);
  fireEvent.click(header);
  expect(amount).toBeDisabled();
  await act(async () => { finish(); await saving; });
  await waitFor(() => expect(amount).toBeEnabled());
});

it('keeps a receipt between two partial payments available for a later reversal', async () => {
  const policy = appendEntry(commissionPolicy(), line({lineRef:'ORIGINAL', agencyCents:10000}),
    { ...statement(), receivedOn:'2026-10-05' }, 'original');
  const settlements = ['2026-10-03', '2026-10-08'].map((receivedOn, i) => ({
    id:'payment-'+i, intakeId:intake.id, version:1, reference:'Bank-'+i, totalCents:5000,
    receivedOn, status:'RECORDED', settlementType:'DEPOSIT', allocations:[], postedRows:[], statementIds:[],
  }));
  const reversal = { ...row, transactionType:'REVERSAL', agencyCents:-2000 };
  h.action.mockImplementation(async op => op === 'intakeWorkspace'
    ? { intakes:[intake], settlements, templates:[] }
    : op === 'getStatementIntake' ? { intake, rows:[reversal], settlements } : { ok:true });
  render(<CommissionIntake data={{...data, policies:[policy]}} refreshLedger={vi.fn()}
    renderPolicySetup={()=>null} onAccessDenied={vi.fn()}/>);
  fireEvent.click(await screen.findByRole('button', { name:'Open' }));
  fireEvent.click(await screen.findByRole('button', { name:'Edit details T1' }));
  const original = screen.getByLabelText('Original receipt r1');
  expect(within(original).getByRole('option', {name:/ORIGINAL.*2026-10-05/})).toHaveValue('original');
  fireEvent.change(original, {target:{value:'original'}});
  expect(original).toHaveValue('original');
  expect(h.action.mock.calls.some(([op]) => op === 'saveIntakeRows')).toBe(false);
});

it('preserves the open editor through a failed read and refuses to overwrite a newer statement on retry',async()=>{
  renderInbox();fireEvent.click(await screen.findByRole('button',{name:'Open'}));
  fireEvent.click(await screen.findByRole('button',{name:'Edit details T1'}));
  const ref=screen.getByLabelText('Transaction reference r1');
  fireEvent.change(ref,{target:{value:'mine'}});
  let changed=false;
  h.action.mockImplementation(async op=>{
    if(op==='getStatementIntake'){
      if(!changed) throw new Error('Connection lost');
      return {...detail,intake:{...intake,version:2},rows:[{...row,version:2,lineRef:'theirs'}]};
    }
    return op==='intakeWorkspace'?{intakes:[intake],settlements:[],templates:[]}:{draft:null};
  });
  fireEvent.click(screen.getByRole('button',{name:'Refresh statement'}));
  expect(await screen.findByText(/Statement updates paused/)).toHaveTextContent('Connection lost');
  expect(ref).toHaveValue('mine');expect(ref).toBeDisabled();
  changed=true;
  await waitFor(()=>expect(screen.getByRole('button',{name:'Refresh statement'})).toBeEnabled());
  fireEvent.click(screen.getByRole('button',{name:'Refresh statement'}));
  expect(await screen.findByText(/Another view changed this statement/)).toBeVisible();
  expect(screen.getByLabelText('Transaction reference r1')).toBe(ref);
  expect(ref).toHaveValue('mine');
  expect(h.action.mock.calls.some(([op])=>op==='saveIntakeRows')).toBe(false);
});

it('opens the affected reference beyond the first ten rows, keeps the payment and avoids a second receipt',async()=>{
  const rows=Array.from({length:12},(_,i)=>({...row,id:'row-'+i,lineRef:'TX-'+i,reviewStatus:'ELIGIBLE'}));
  const existing={...detail,intake:{...intake,needsReview:0,rowCount:12,totalCents:120000,rowTotalCents:120000},rows,
    settlements:[{id:'receipt',intakeId:'inbox',reference:'Bank receipt',version:1,receivedOn:'2026-10-02',status:'RECORDED',totalCents:120000,allocations:[],postedRows:[],statementIds:[]}]};
  h.action.mockImplementation(async op=>op==='intakeWorkspace'?{intakes:[existing.intake],settlements:existing.settlements,templates:[]}:
    op==='getStatementIntake'?existing:{draft:null});
  render(<CommissionWorkflowContext.Provider value={{target:{tab:'statements',intakeId:'inbox',intakeStep:1,intakeRow:{id:'row-11',version:1,field:'reference'}},navigate:vi.fn()}}>
    <CommissionIntake monthly data={data} refreshLedger={async()=>{}} renderPolicySetup={()=>null} onAccessDenied={vi.fn()}/>
  </CommissionWorkflowContext.Provider>);
  const field=await screen.findByLabelText('Transaction reference row-11');
  await waitFor(()=>expect(field).toHaveFocus());
  expect(field).toHaveAttribute('aria-invalid','true');
  expect(screen.getByText(/Another receipt uses this reference/)).toBeVisible();
  expect(screen.queryByText('All row decisions are saved.')).toBeNull();
  expect(screen.queryByText('Source review complete')).toBeNull();
  fireEvent.change(screen.getByLabelText('Review notes row-11'),{target:{value:'Unrelated note'}});
  fireEvent.click(screen.getByLabelText(/I checked changed source/));
  fireEvent.click(screen.getByRole('button',{name:'Save source rows'}));
  expect(await screen.findByText(/Check the repeated transaction reference/)).toBeVisible();
  expect(h.action.mock.calls.some(([op])=>op==='saveIntakeRows')).toBe(false);
  fireEvent.change(field,{target:{value:'TX-11-corrected'}});
  expect(field).toHaveAttribute('aria-invalid','false');
  fireEvent.change(screen.getByLabelText('Review decision row-11'),{target:{value:'ELIGIBLE'}});
  fireEvent.click(screen.getByLabelText(/I checked changed source/));
  fireEvent.click(screen.getByRole('button',{name:'Save correction & recalculate'}));
  await waitFor(()=>expect(h.action).toHaveBeenCalledWith('saveIntakeRows',expect.objectContaining({
    rows:[expect.objectContaining({id:'row-11',lineRef:'TX-11-corrected'})]
  })));
  expect(h.action.mock.calls.some(([op])=>op==='recordIntakeSettlement')).toBe(false);
});

it('previews single-row exclusions, allows undo and preserves the review note',async()=>{
  renderInbox();
  fireEvent.click(await screen.findByRole('button',{name:'Open'}));
  fireEvent.click(await screen.findByRole('button',{name:'Edit details T1'}));
  const open=()=>{
    fireEvent.click(screen.getByText('Exclude non-transaction row'));
    const reason=screen.getByLabelText('Reason for excluding this row');
    const apply=screen.getByRole('button',{name:'Exclude this row'});
    expect(reason).toHaveValue('');
    expect(apply).toBeDisabled();
    expect(screen.getByText(/1 selected · Control total \$100.00 → \$0.00/)).toBeVisible();
    fireEvent.change(reason,{target:{value:'total'}});
    fireEvent.click(apply);
  };
  open();
  fireEvent.click(screen.getByRole('button',{name:'Restore source row'}));
  expect(screen.getByLabelText('Review notes r1')).toHaveValue('');
  fireEvent.change(screen.getByLabelText('Review notes r1'),{target:{value:'Verified against original page'}});
  open();
  expect(h.action.mock.calls.some(([op])=>op==='saveIntakeRows')).toBe(false);
  expect(screen.getByText('$100.00 short')).toBeVisible();
  expect(screen.queryByRole('button',{name:'Save review & continue'})).toBeNull();
  fireEvent.click(screen.getByLabelText(/I checked changed source/));
  fireEvent.click(screen.getByRole('button',{name:'Save source rows'}));
  await waitFor(()=>expect(h.action).toHaveBeenCalledWith('saveIntakeRows',expect.objectContaining({
    confirmed:true,rows:[expect.objectContaining({deleted:true,exclusion:{code:'total',label:'Total or subtotal'},note:'Verified against original page'})]
  })));
});

it('shows actual timing, evidence and balance before offering an additional payment',async()=>{
  const receipt={id:'paid',version:1,intakeId:'inbox',reference:'Deposit 1',receivedOn:'2026-12-21',totalCents:10000,
    status:'RECORDED',allocations:[],postedRows:[],statementIds:[],evidence:'Verified bank deposit'};
  const source={...intake,needsReview:0};
  h.action.mockImplementation(async op=>op==='intakeWorkspace'?{intakes:[source],settlements:[receipt],templates:[]}:
    op==='getStatementIntake'?{intake:source,rows:[{...row,reviewStatus:'ELIGIBLE'}],settlements:[receipt]}:{draft:null});
  render(<CommissionWorkflowContext.Provider value={{target:{tab:'statements',intakeId:'inbox'},navigate:vi.fn(),receiptCutoff:'2026-12-18'}}>
    <CommissionIntake monthly data={data} refreshLedger={vi.fn()} renderPolicySetup={()=>null} onAccessDenied={vi.fn()}/>
  </CommissionWorkflowContext.Provider>);
  expect(await screen.findByRole('heading',{name:'Payment recorded for a later payroll'})).toBeVisible();
  expect(screen.getByText(/Payment recorded after cutoff/)).toBeVisible();
  expect(screen.queryByText(/approve all statements together/)).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Carrier payment'}));
  expect(screen.getByText(/Received after the 2026-12-18 cutoff/)).toBeVisible();
  expect(screen.getByText(/Remaining balance/)).toHaveTextContent('$0.00');
  expect(screen.queryByLabelText('Actual commission receipt date')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Record another receipt'}));
  fireEvent.change(screen.getByLabelText('Actual commission receipt date'),{target:{value:'2026-12-18'}});
  expect(screen.getByText(/This date is within cutoff/)).toBeVisible();
  fireEvent.change(screen.getByLabelText('Actual commission receipt date'),{target:{value:'2026-12-21'}});
  expect(screen.getByText(/This payment falls after cutoff/)).toBeVisible();
  expect(h.action.mock.calls.some(([op])=>op==='recordIntakeSettlement')).toBe(false);
});

it('previews a shared invoice, keeps payment information separate and applies suggestions only after an explicit choice',async()=>{
  const current={intake:{...intake,carrierName:'CAIS',filename:'policies.csv',rowCount:0,rowTotalCents:0,totalCents:17455},rows:[],settlements:[]};
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:true,text:async()=>[
    'Policy,Invoice #,Amount,Policy effective date,Invoice date,Payment date,Insured',
    'POL-1,99001,43.06,01/01/2026,10/19/2026,12/16/2026,Oak Ridge',
    'POL-2,99001,131.49,10/13/2026,10/19/2026,12/16/2026,Cedar Hill'
  ].join('\n')}));
  h.action.mockImplementation(async op=>op==='intakeWorkspace'?{intakes:[current.intake],settlements:[],templates:[]}:
    op==='getStatementIntake'?current:op==='file'?{url:'local-test'}:{draft:null});
  renderInbox();
  fireEvent.click(await screen.findByRole('button',{name:'Open'}));
  const toggle=await screen.findByRole('checkbox',{name:/Use invoice and policy/});
  expect(toggle).not.toBeChecked();
  expect(screen.getByText('Repeated transaction references')).toBeInTheDocument();
  expect(screen.getByText(/2 rows need matching or correction/)).toBeInTheDocument();
  expect(screen.getAllByText('Invoice date · 10/19/2026')).toHaveLength(2);
  expect(screen.getAllByText('Payment date on statement · 12/16/2026')).toHaveLength(2);
  fireEvent.click(toggle);
  expect(screen.queryByText('Repeated transaction references')).toBeNull();
  expect(h.action.mock.calls.some(([op])=>op==='saveIntakeRows')).toBe(false);
  fireEvent.change(screen.getByLabelText('Policy effective date'),{target:{value:'4'}});
  expect(screen.getByText(/Invoice and payment dates cannot establish/)).toBeInTheDocument();
  expect(screen.queryByRole('button',{name:/Prepare pending rows/})).toBeNull();
  fireEvent.change(screen.getByLabelText('Policy effective date'),{target:{value:'3'}});
  expect(screen.getByRole('checkbox',{name:/Use invoice and policy/})).not.toBeChecked();
  fireEvent.click(screen.getByRole('checkbox',{name:/Use invoice and policy/}));
  fireEvent.click(screen.getByRole('button',{name:/Prepare pending rows without saving format/}));
  await waitFor(()=>expect(h.action).toHaveBeenCalledWith('saveIntakeRows',expect.objectContaining({confirmed:false,rows:[
    expect.objectContaining({lineRef:'99001 / POL-1',agencyCents:4306,sourceDetails:expect.objectContaining({invoice:'99001'}),reviewStatus:'PENDING'}),
    expect.objectContaining({lineRef:'99001 / POL-2',agencyCents:13149,reviewStatus:'PENDING'})
  ]})));
  expect(h.action.mock.calls.some(([op])=>['saveCarrierImportTemplate','recordIntakeSettlement','postIntakeSettlement'].includes(op))).toBe(false);
});

it('repairs just the two remaining shared-invoice lines and leaves an already corrected match intact',async()=>{
  const amounts=[4306,13149,36234];
  const rows=amounts.map((agencyCents,i)=>({
    ...row,id:'import-0-'+(i+2),sourceRow:i+2,policyId:'tracked-'+i,policyNumber:'P'+i,
    lineRef:i?'IN-5':'verified-individual',raw:['P'+i,'IN-5',(agencyCents/100).toFixed(2)],
    reviewStatus:i?'PENDING':'ELIGIBLE',agencyCents
  }));
  const existing={intake:{...intake,carrierName:'CAIS',rowCount:3,totalCents:53689,rowTotalCents:53689,filename:'statement.csv'},rows,settlements:[]};
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:true,text:async()=>[
    'Policy,Invoice #,Amount',...rows.map(entry=>entry.raw.join(','))
  ].join('\n')}));
  h.action.mockImplementation(async op=>op==='intakeWorkspace'?{intakes:[existing.intake],settlements:[],templates:[]}:
    op==='getStatementIntake'?existing:op==='file'?{url:'local-test'}:{draft:null});
  render(<CommissionWorkflowContext.Provider value={{target:{tab:'statements',intakeId:'inbox'},navigate:vi.fn()}}>
    <CommissionIntake monthly data={data} refreshLedger={async()=>{}} renderPolicySetup={()=>null} onAccessDenied={vi.fn()}/>
  </CommissionWorkflowContext.Provider>);
  fireEvent.click(await screen.findByRole('button',{name:'Review column mapping'}));
  fireEvent.click(await screen.findByRole('checkbox',{name:/Use invoice and policy/}));
  expect(screen.getByRole('button',{name:/Prepare pending rows/})).toBeDisabled();
  fireEvent.click(screen.getByRole('button',{name:'Review 2 reference corrections'}));
  const changes=screen.getByRole('table',{name:'Proposed changes'});
  expect(changes).toHaveTextContent('IN-5 / P1');
  expect(changes).not.toHaveTextContent('IN-5 / P0');
  expect(h.action.mock.calls.some(([op])=>op==='saveIntakeRows')).toBe(false);
  fireEvent.click(screen.getByRole('button',{name:'Apply 2 reference corrections'}));
  await waitFor(()=>expect(h.action).toHaveBeenCalledWith('saveIntakeRows',expect.objectContaining({
    confirmed:false,rows:[1,2].map(i=>expect.objectContaining({...rows[i],lineRef:'IN-5 / P'+i,reviewStatus:'PENDING'}))
  })));
  expect(h.action.mock.calls.some(([op])=>['saveCarrierImportTemplate','recordIntakeSettlement','postIntakeSettlement'].includes(op))).toBe(false);
});

it('explains an earlier start, keeps it out of routine decisions and shows the source and projected earnings before saving',async()=>{
  const policy={...commissionPolicy(),producerBps:1000,assignment:{
    id:'a',planId:'plan',planName:'New business',planVersion:1,planReference:'Signed plan',from:'2026-10-05',
  }};
  render(<CommissionIntake data={{...data,policies:[policy]}} refreshLedger={vi.fn()} renderPolicySetup={()=>null} onAccessDenied={vi.fn()}/>);
  fireEvent.click(await screen.findByRole('button',{name:'Open'}));
  fireEvent.click(await screen.findByRole('button',{name:'Edit details T1'}));
  expect(screen.getByText(/before this assignment/)).toBeVisible();
  expect(screen.getByText('New business · From 2026-10-05')).toBeVisible();
  expect(screen.getByText('Supporting record · TEST-SOURCE')).toBeVisible();
  expect(screen.getByText(/Awaiting payment · \$10.00/)).toBeVisible();
  expect(screen.queryByText('Select routine review group')).toBeNull();
  fireEvent.change(screen.getByLabelText('Review decision r1'),{target:{value:'ELIGIBLE'}});
  expect(screen.getByLabelText('Review notes r1')).toHaveAttribute('aria-invalid','true');
  fireEvent.click(screen.getByLabelText(/I checked changed source/));
  fireEvent.click(screen.getByRole('button',{name:'Save review & continue'}));
  expect(await screen.findByRole('alert')).toHaveTextContent('earlier policy start');
  expect(h.action.mock.calls.some(([op])=>op==='saveIntakeRows')).toBe(false);
  fireEvent.change(screen.getByLabelText('Review notes r1'),{target:{value:'Approved this receipt only'}});
  fireEvent.click(screen.getByLabelText(/I checked changed source/));
  fireEvent.click(screen.getByRole('button',{name:'Save review & continue'}));
  await waitFor(()=>expect(h.action).toHaveBeenCalledWith('saveIntakeRows',expect.objectContaining({
    rows:[expect.objectContaining({policyId:'p',reviewStatus:'ELIGIBLE',note:'Approved this receipt only'})]
  })));
});

it('shows the cutoff and balance changes and submits a versioned correction without adding a second receipt',async()=>{
  const receipt={id:'bank',version:4,intakeId:'inbox',reference:'Deposit 1',receivedOn:'2026-12-16',totalCents:10000,
    status:'RECORDED',settlementType:'DEPOSIT',allocations:[],postedRows:[],statementIds:[],evidence:'Verified bank deposit'};
  const source={...intake,needsReview:0};
  h.action.mockImplementation(async op=>op==='intakeWorkspace'?{intakes:[source],settlements:[receipt],templates:[]}:
    op==='getStatementIntake'?{intake:source,rows:[{...row,reviewStatus:'ELIGIBLE'}],settlements:[receipt]}:{ok:true});
  render(<CommissionWorkflowContext.Provider value={{target:{tab:'statements',intakeId:'inbox'},navigate:vi.fn(),receiptCutoff:'2026-12-18'}}>
    <CommissionIntake monthly data={data} refreshLedger={vi.fn()} renderPolicySetup={()=>null} onAccessDenied={vi.fn()}/>
  </CommissionWorkflowContext.Provider>);
  fireEvent.click(await screen.findByRole('button',{name:'Correct payment'}));
  const dialog=within(screen.getByRole('dialog',{name:'Correct carrier payment'}));
  expect(dialog.getByLabelText('Payment evidence')).toHaveValue(receipt.evidence);
  const button=dialog.getByText('Save payment correction');
  expect(button).toBeDisabled();
  fireEvent.change(dialog.getByLabelText('Actual commission receipt date'),{target:{value:'2026-12-21'}});
  expect(dialog.getByText(/moves the receipt past this payroll cutoff/)).toBeVisible();
  fireEvent.change(dialog.getByLabelText('Agency commission received / retained ($)'),{target:{value:'80.00'}});
  expect(dialog.getByText(/Remaining statement balance/)).toHaveTextContent('$20.00');
  const check=dialog.getByLabelText(/I verified the corrected details/);
  fireEvent.click(check);
  expect(button).toBeDisabled();
  fireEvent.change(dialog.getByLabelText('Reason for correction'),{target:{value:'Bank confirmation'}});
  expect(check).not.toBeChecked();
  fireEvent.click(check);
  fireEvent.click(button);
  await waitFor(()=>expect(h.action).toHaveBeenCalledWith('correctIntakeSettlement',expect.objectContaining({
    settlementId:'bank',settlementVersion:4,version:1,receivedOn:'2026-12-21',totalCents:8000,reason:'Bank confirmation',confirmed:true,
  })));
  expect(h.action.mock.calls.some(([op])=>op==='recordIntakeSettlement')).toBe(false);
});

it('marks an expected deposit for follow-up without recording a payment or assigning a date',async()=>{
  const source={...intake,needsReview:0};
  let pending=false;
  h.action.mockImplementation(async (op:string,input)=>{
    if(op==='intakeWorkspace')return {intakes:[source],settlements:[],templates:[]};
    if(op==='getStatementIntake')return {intake:{...source,pendingBankActivity:pending?{by:'owner',at:'2026-12-16'}:undefined},rows:[{...row,reviewStatus:'ELIGIBLE'}],settlements:[]};
    if(op==='setIntakeBankPending') pending=input.pending;
    return {ok:true};
  });
  renderInbox();
  fireEvent.click(await screen.findByRole('button',{name:'Open'}));
  fireEvent.click(await screen.findByRole('button',{name:'Mark bank activity pending'}));
  expect(await screen.findByText(/Bank activity pending. Confirm/)).toBeVisible();
  expect(screen.getByLabelText('Actual commission receipt date')).toHaveValue('');
  expect(h.action).toHaveBeenCalledWith('setIntakeBankPending',{id:'inbox',version:1,pending:true});
  expect(h.action.mock.calls.some(([op])=>op==='recordIntakeSettlement')).toBe(false);
});

it('previews only routine matches in a mixed selection and never saves eligibility on confirmation alone',async()=>{
  const rows=[row,{...row,id:'r2',lineRef:'T2'},{...row,id:'r3',lineRef:'T3',policyId:'',policyNumber:'UNKNOWN'}];
  h.action.mockImplementation(async op=>op==='intakeWorkspace'?{intakes:[intake],settlements:[],templates:[]}:
    op==='getStatementIntake'?{...detail,rows}:{draft:null});
  renderInbox();
  fireEvent.click(await screen.findByRole('button',{name:'Open'}));
  fireEvent.click(await screen.findByText('Group review tools'));
  for (const r of rows) fireEvent.click(screen.getByLabelText('Select source row '+r.id));
  const mark=screen.getByRole('button',{name:'Mark selected routine rows eligible'});
  fireEvent.click(mark);
  const review=screen.getByRole('dialog',{name:'Review employee eligibility'});
  expect(within(review).getByRole('table')).not.toHaveTextContent('UNKNOWN');
  expect(review).toHaveTextContent('1 selected row');
  fireEvent.click(within(review).getByRole('button',{name:'Cancel'}));
  expect(screen.getByLabelText('Review decision r1')).toHaveValue('PENDING');
  fireEvent.click(mark);
  fireEvent.click(screen.getByRole('button',{name:'Mark listed rows eligible'}));
  expect(screen.getByLabelText('Review decision r1')).toHaveValue('ELIGIBLE');
  expect(screen.getByLabelText('Review decision r2')).toHaveValue('ELIGIBLE');
  expect(screen.getByLabelText('Review decision r3')).toHaveValue('PENDING');
  expect(h.action.mock.calls.some(([op])=>op==='saveIntakeRows')).toBe(false);
});

it('reviews summary exclusions and their control total before changing the draft',async()=>{
  const rows=[row,...['AGENT TOTALS','REPORT TOTALS'].map((summaryLabel,i)=>({...row,id:'sum'+i,policyId:'',policyNumber:'',lineRef:'',summaryLabel}))];
  h.action.mockImplementation(async op=>op==='intakeWorkspace'?{intakes:[intake],settlements:[],templates:[]}:
    op==='getStatementIntake'?{...detail,rows}:{draft:null});
  renderInbox();
  fireEvent.click(await screen.findByRole('button',{name:'Open'}));
  fireEvent.click(await screen.findByRole('button',{name:'Exclude these summary rows'}));
  const dialog=screen.getByRole('dialog',{name:'Review exclusions'});
  expect(dialog).toHaveTextContent('$300.00 → $100.00');
  expect(within(dialog).getByRole('table')).toHaveTextContent('REPORT TOTALS');
  fireEvent.click(within(dialog).getByRole('button',{name:'Exclude listed rows'}));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getAllByText('Excluded')).toHaveLength(2);
  expect(h.action.mock.calls.some(([op])=>op==='saveIntakeRows')).toBe(false);
});

it('finds a partial receipt under both payment follow-up and row review without fetching old pages', async () => {
  const partial = {...intake, reference:'Partial example'};
  const bank = {...intake, id:'bank', reference:'Bank example', needsReview:0, pendingBankActivity:{at:'2026-12-16'}};
  const voided = {...partial, id:'void', reference:'Voided example', status:'VOID', postedCents:2500};
  h.action.mockResolvedValue({
    intakes:[partial,bank,voided], templates:[],
    settlements:[{id:'p1',intakeId:partial.id,status:'RECORDED',receivedOn:'2026-12-16',totalCents:4000}],
    receiptTotals:{inbox:4000,void:2500},
  });
  renderInbox();
  const table=within(await screen.findByRole('table',{name:'Carrier statements'}));
  const filter=screen.getByRole('combobox',{name:'Show'});
  const show=(value:string)=>fireEvent.change(filter,{target:{value}});
  expect(screen.getByText('Statements to review').parentElement).toHaveTextContent('1');
  expect(screen.getByText('Awaiting payment',{selector:'span'}).parentElement).toHaveTextContent('2');
  show('Awaiting payment');
  expect(table.getByText('Partial example')).toBeVisible();
  expect(table.getByText('Bank example')).toBeVisible();
  expect(table.queryByText('Voided example')).toBeNull();
  for(const view of ['Needs matching / review','Partial payments','Settlement needs review']){
    show(view);
    expect(table.getByText('$60.00 remaining')).toBeVisible();
    expect(table.queryByText('Bank example')).toBeNull();
    expect(table.queryByText('Voided example')).toBeNull();
  }
  show('Pending bank activity');
  expect(table.getByText('Bank example')).toBeVisible();
  expect(table.queryByText('Partial example')).toBeNull();
  expect(h.action).toHaveBeenCalledTimes(1);
  expect(h.action).toHaveBeenCalledWith('intakeWorkspace',expect.objectContaining({history:false}));
});

it('shows the existing bank record first and leaves manual entry available for a different payment',async()=>{
  const source={...intake,needsReview:0};
  const deposit={id:'d',version:1,payor:'Cedar',reference:'BANK-123',carrierId:'c',receivedOn:'2026-10-21',
    evidence:'Verified check',totalCents:10000,status:'AWAITING_REMITTANCE'};
  h.action.mockImplementation(async op=>op==="intakeWorkspace"?{intakes:[source],settlements:[],templates:[],deposits:[deposit]}:
    op==="getStatementIntake"?{...detail,intake:source,rows:[{...row,reviewStatus:"ELIGIBLE"}]}:{draft:null});
  renderInbox();fireEvent.click(await screen.findByRole('button',{name:'Open'}));
  expect(await screen.findByRole('button',{name:'Link saved deposit'})).toBeDisabled();
  expect(screen.getByLabelText('Deposit / settlement reference')).not.toBeVisible();
  fireEvent.click(screen.getByRole('button',{name:'Record a different payment'}));
  expect(screen.getByLabelText('Deposit / settlement reference')).toBeVisible();
  expect(screen.queryByRole('button',{name:'Link saved deposit'})).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Return to saved deposits'}));
  expect(screen.getByRole('button',{name:'Link saved deposit'})).toBeDisabled();
  expect(h.action.mock.calls.some(([op])=>['matchCommissionDeposit','recordIntakeSettlement'].includes(op))).toBe(false);
});

it('balances the sample GNY CSV with two proposed exclusions and keeps the earlier term for review',async()=>{
  const {policies,workspace,tables}=decemberExample('checks');
  const gny=workspace.sources.find(s=>s.intake.id==='c')!;
  const csv=tables.get('c')!.map(r=>r.join(',')).join('\n');
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:true,text:async()=>csv}));
  h.action.mockImplementation(async op=>op==='intakeWorkspace'?{intakes:[gny.intake],settlements:[],templates:[]}:
    op==='getStatementIntake'?gny:op==='file'?{url:'local-test'}:{draft:null});
  render(<CommissionIntake data={{...data,policies}} refreshLedger={vi.fn()} renderPolicySetup={()=>null} onAccessDenied={vi.fn()}/>);
  fireEvent.click(await screen.findByRole('button',{name:'Open'}));
  const review=await screen.findByRole('region',{name:'Proposed statement review'});
  expect(review).toHaveTextContent('After exclusions $6,307.45');
  expect(review).toHaveTextContent('1 row left to review');
  expect(screen.getByText(/after proposed exclusions/)).toHaveTextContent('$6,307.45');
  expect(screen.getByText(/Difference from statement/)).toHaveTextContent('$0.00');
  expect(screen.getAllByText('Proposed exclusion · summary')).toHaveLength(2);
  expect(screen.queryByText(/Confirm the imported transaction type/)).toBeNull();
  expect(h.action.mock.calls.some(([op])=>op==='saveIntakeRows')).toBe(false);
});

it('confirms the displayed mapping, routine receipt and summary once and keeps unresolved items pending',async()=>{
  const file={...intake,filename:'new.csv',rowCount:0,rowTotalCents:0,totalCents:15000};
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:true,text:async()=>
    'Policy,Reference,Amount,Effective,Transaction\nPOL-1,T1,100,2026-01-01,RECEIPT\nOTHER,T2,50,2026-02-02,RECEIPT\nReport totals,,150,,'}));
  h.action.mockImplementation(async(op)=>{
    if(op==='intakeWorkspace')return{intakes:[file],settlements:[],templates:[]};
    if(op==='getStatementIntake')return{intake:file,rows:[],settlements:[]};
    if(op==='file')return{url:'https://example.test/source'};
    return {draft:null};
  });
  renderInbox();
  fireEvent.click(await screen.findByRole('button',{name:'Open'}));
  const review=await screen.findByRole('region',{name:'Proposed statement review'});
  expect(review).toHaveTextContent('After exclusions $150.00');
  expect(review).toHaveTextContent('$16.00');
  expect(h.action.mock.calls.some(([op])=>op==='saveIntakeRows')).toBe(false);
  fireEvent.click(within(review).getByRole('button',{name:'Confirm mapping & review'}));
  await waitFor(()=>expect(h.action).toHaveBeenCalledWith('saveIntakeRows',expect.objectContaining({
    confirmed:true,reviewVersions:{p:1},rows:[expect.objectContaining({reviewStatus:'ELIGIBLE',policyId:'p'}),
      expect.objectContaining({reviewStatus:'PENDING',lineRef:'T2'}),
      expect.objectContaining({deleted:true,exclusion:{code:'total',label:'Total or subtotal'}})]})));
  expect(h.action.mock.calls.filter(([op])=>op==='saveIntakeRows')).toHaveLength(1);
  expect(h.action.mock.calls.some(([op])=>/Settlement|Payroll/.test(op))).toBe(false);
});
it('focuses exceptions while confirming only the routine receipt in the saved source',async()=>{
  const raw=['POL-1','T1','100','2026-01-01','RECEIPT'];
  const other={...row,id:'other',policyId:'',policyNumber:'MISSING',lineRef:'T2',agencyCents:2000};
  const file={...intake,totalCents:12000,rowTotalCents:12000,rowCount:2,needsReview:2};
  h.action.mockImplementation(async(op)=>op==='intakeWorkspace'?{intakes:[file],settlements:[],templates:[]}:
    op==='getStatementIntake'?{intake:file,rows:[{...row,raw},other],settlements:[]}:{draft:null});
  renderInbox();fireEvent.click(await screen.findByRole('button',{name:'Open'}));
  expect(await screen.findByLabelText('Rows to review')).toHaveValue('exceptions');
  expect(screen.getByLabelText('Review decision other')).toBeVisible();
  expect(screen.queryByLabelText('Review decision r1')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Confirm routine rows'}));
  await waitFor(()=>expect(h.action).toHaveBeenCalledWith('saveIntakeRows',expect.objectContaining({
    confirmed:true,rows:[expect.objectContaining({id:'r1',reviewStatus:'ELIGIBLE'})]})));
});
it('advances when review is saved against an existing full payment and defers the next statement without moving money',async()=>{
  const second={...intake,id:'second',reference:'ZZ SECOND'};
  const payment={id:'payment',version:1,intakeId:'inbox',reference:'TEST-BANK',receivedOn:'2026-10-03',totalCents:10000,
    status:'RECORDED',allocations:[],postedRows:[],statementIds:[],evidence:'TEST bank receipt'};
  let current=intake;
  h.action.mockImplementation(async(op,input)=>{
    if(op==='intakeWorkspace')return{intakes:[current,second],settlements:[payment],templates:[]};
    if(op==='getStatementIntake')return input.id==='second'?{intake:second,rows:[{...row,intakeId:'second'}],settlements:[]}:
      {intake:current,rows:[{...row,reviewStatus:current.needsReview?'PENDING':'ELIGIBLE'}],settlements:[payment]};
    if(op==='saveIntakeRows')current={...intake,version:2,needsReview:0};
    return {draft:null};
  });
  renderInbox();
  fireEvent.click(await screen.findByText(/Review a group of statements/));
  fireEvent.click(screen.getByRole('button',{name:'Select all shown'}));
  fireEvent.click(screen.getByRole('button',{name:'Start group (2)'}));
  fireEvent.click(await screen.findByRole('button',{name:'Confirm routine rows'}));
  expect(await screen.findByRole('heading',{name:'ZZ SECOND'})).toBeVisible();
  expect(screen.getByText(/Statement 2 of 2/)).toBeVisible();
  fireEvent.click(screen.getByRole('button',{name:'Defer & continue'}));
  expect(await screen.findByText(/Group finished · 1 prepared or already closed · 1 deferred/)).toBeVisible();
  expect(h.action.mock.calls.some(([op])=>/recordIntake|postIntake|allocateIntake|approve/i.test(op))).toBe(false);
});
it('suggests only a unique subset of reviewed transactions and waits for approval',async()=>{
  const rows=[4306,13149,36234].map((agencyCents,i)=>({...row,id:'r'+i,agencyCents,lineRef:'TX'+i,reviewStatus:'ELIGIBLE'}));
  const file={...intake,totalCents:53689,rowTotalCents:53689,rowCount:3,needsReview:0};
  const payment={id:'s',intakeId:'inbox',version:1,status:'RECORDED',totalCents:17455,receivedOn:'2026-10-03',
    reference:'TEST-BANK',allocations:[],postedRows:[],statementIds:[],evidence:'receipt'};
  h.action.mockImplementation(async(op)=>op==='intakeWorkspace'?{intakes:[file],settlements:[payment],templates:[]}:
    op==='getStatementIntake'?{intake:file,rows,settlements:[payment]}:op==='previewIntakeSettlement'?
    {token:'test',calculations:[],employeeCents:2798}:{draft:null});
  renderInbox();fireEvent.click(await screen.findByRole('button',{name:'Open'}));
  const suggestion=await screen.findByRole('region',{name:'Suggested payment allocation'});
  expect(suggestion).toHaveTextContent('$43.06');
  expect(suggestion).toHaveTextContent('$131.49');
  expect(suggestion).not.toHaveTextContent('$362.34');
  fireEvent.click(within(suggestion).getByRole('button',{name:'Use suggested allocation'}));
  await waitFor(()=>expect(h.action).toHaveBeenCalledWith('previewIntakeSettlement',expect.objectContaining({allocations:[
    {rowId:'r0',amountCents:4306},{rowId:'r1',amountCents:13149}]})));
  expect(h.action.mock.calls.some(([op])=>op==='allocateIntakeSettlement')).toBe(false);
});

it('keeps two same-policy matches separate from bulk eligibility and numbers rows from the original CSV',async()=>{
  const file={...intake,filename:'test.csv',rowCount:0,rowTotalCents:0,totalCents:11910};
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:true,text:async()=>[
    'Carrier,Example Mutual','Statement reference,TEST-01','Statement date,12/14/2026','Statement period,December 2026','Statement total,119.10',
    'Policy,Transaction ID,Amount,Policy effective date','POL-1,TEST-A,84.05,01/01/2026','POL-1,TEST-B,35.05,01/01/2026','REPORT TOTALS,,119.10,'
  ].join('\n')}));
  h.action.mockImplementation(async op=>op==='intakeWorkspace'?{intakes:[file],settlements:[],templates:[]}:
    op==='getStatementIntake'?{intake:file,rows:[],settlements:[]}:op==='file'?{url:'local-test'}:{draft:null});
  renderInbox();fireEvent.click(await screen.findByRole('button',{name:'Open'}));
  const review=await screen.findByRole('region',{name:'Proposed statement review'});
  expect(review).toHaveTextContent('2 policy matches');
  expect(review).toHaveTextContent('0 ready for group review');
  expect(review).toHaveTextContent('1 proposed exclusion');
  expect(review).toHaveTextContent('2 rows left to review');
  const table=within(screen.getByRole('table',{name:'Import preview'}));
  expect(table.getAllByRole('row').slice(1).map(r=>within(r).getAllByRole('cell')[0].textContent)).toEqual(['7','8','9']);
  fireEvent.click(within(review).getByRole('button',{name:'Confirm mapping & review'}));
  await waitFor(()=>expect(h.action).toHaveBeenCalledWith('saveIntakeRows',expect.objectContaining({rows:[
    expect.objectContaining({id:'import-5-2',sourceRow:7,reviewStatus:'PENDING'}),
    expect.objectContaining({id:'import-5-3',sourceRow:8,reviewStatus:'PENDING'}),
    expect.objectContaining({sourceRow:9,deleted:true})]})));
});

it('shows the paid commission on a completed statement without asking for another payroll review',async()=>{
  const file={...intake,needsReview:0,postedCents:10000,completedRows:1};
  const payment={id:'payment',intakeId:file.id,reference:'deposit',status:'POSTED',totalCents:10000,statementIds:['posted'],allocations:[],receivedOn:'2026-10-04'};
  const policy=commissionPolicy();
  const entry={id:'entry',statementId:'posted',kind:'RECEIPT',agencyCents:10000,eligible:true,producerCents:1600,batchId:'paid'};
  const batch={id:'paid',status:'PAID',totalCents:1600,actualPaidOn:'2026-11-27',lines:[{entryId:'entry',policyId:policy.id,amountCents:1600}]};
  h.action.mockImplementation(async op=>op==='intakeWorkspace'?{intakes:[file],settlements:[payment],templates:[]}:
    op==='getStatementIntake'?{intake:file,rows:[{...row,postedCents:10000,reviewStatus:'ELIGIBLE'},{...row,id:'total',deleted:true}],settlements:[payment]}:{draft:null});
  render(<CommissionWorkflowContext.Provider value={{target:{tab:'statements',intakeId:file.id},navigate:vi.fn()}}>
    <CommissionIntake monthly data={{...data,policies:[{...policy,entries:[entry]}],batches:[batch]} as CommissionOverview}
      refreshLedger={vi.fn()} renderPolicySetup={()=>null} onAccessDenied={vi.fn()}/>
  </CommissionWorkflowContext.Provider>);
  expect(await screen.findByText(/Payroll complete/)).toHaveTextContent('$16.00 paid');
  expect(screen.getByText(/1 transaction row/)).toHaveTextContent('1 excluded');
  expect(screen.queryByText(/Return to payroll to review/)).toBeNull();
  expect(h.action.mock.calls.some(([op])=>op==='recordCommissionRunEvent')).toBe(false);
});
