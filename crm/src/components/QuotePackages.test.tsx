import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
const permissions = vi.hoisted(() => ({assigned:true,edit:true,send:true}));
vi.mock('./AccountPermissions', () => ({useAccountPermissions:()=>permissions,AccountEditBoundary:({children}:any)=>children}));
const h = vi.hoisted(() => ({ request: vi.fn(), resource: { loading: false, loaded: true, error: "", data: { entries: {}, team: [] }, refetch: vi.fn(), setData: vi.fn() } }));
vi.mock("../lib/commercial", () => ({ useCommercial: () => h.resource }));
vi.mock("../lib/communications", () => ({ communicationRequest: h.request }));
vi.mock("../lib/client", () => ({ LINES_OF_BUSINESS: ["Property"], fmtMoney: (v: number) => `$${v}` }));
vi.mock("./OpportunityEstimate", () => ({ OpportunityEstimate: () => null }));
import QuotePackages from "./QuotePackages";
import { emptyCommercialPlan, packageTerms } from "../../../shared/quotePackages";
import type { Quote } from "../lib/client";
beforeEach(() => { vi.clearAllMocks(); h.resource.loading = false; h.resource.loaded = true; h.resource.error = ""; h.resource.data.entries = {}; });
it('allows send-only access to deliver a reviewed package without opening editing', () => {
  permissions.assigned=false; permissions.edit=false; permissions.send=true;
  try {
    const quote = { id:'q1',accountId:'a1',carrierId:'c1',lines:['Property'],status:'QUOTED',premium:1000,commissionPct:10,effectiveDate:'2099-01-01',expirationDate:'2100-01-01' } as Quote;
    const option={id:'option',name:'Reviewed',quoteIds:['q1'],reviewed:{at:'2026-11-01',by:'owner',terms:{q1:packageTerms(quote)}}};
    h.resource.data.entries={a1:{plan:{...emptyCommercialPlan('a1'),requiredLines:['Property'],options:[option]}}};
    render(<QuotePackages accountId="a1" quotes={[quote]} carriers={[]} />);
    expect(screen.getByRole('button',{name:'Prepare proposal in Front'})).toBeEnabled();
    expect(screen.getByRole('button',{name:'+ Package option'})).toBeDisabled();
  } finally { permissions.assigned=true;permissions.edit=true;permissions.send=true; }
});
it("offers package delivery only after the complete current terms have been reviewed", () => {
  const quote = { id: "q1", accountId: "a1", carrierId: "c1", lines: ["Property"], status: "QUOTED", premium: 1000, commissionPct: 10, effectiveDate: "2099-01-01", expirationDate: "2100-01-01" } as Quote;
  const option = { id: "option-one", name: "Complete package", quoteIds: [quote.id] };
  const plan = { ...emptyCommercialPlan("a1"), requiredLines: ["Property"], options: [option] };
  h.resource.data.entries = { a1: { plan } };
  const view = render(<QuotePackages accountId="a1" quotes={[quote]} carriers={[]} />);
  expect(screen.getByRole("button", { name: "Prepare proposal in Front" })).toBeDisabled();
  h.resource.data.entries = { a1: { plan: { ...plan, options: [{ ...option, reviewed: { at: "2026-11-01", by: "teammate", terms: { q1: packageTerms(quote) } } }] } } };
  view.rerender(<QuotePackages accountId="a1" quotes={[quote]} carriers={[]} />);
  expect(screen.getByRole("button", { name: "Prepare proposal in Front" })).toBeEnabled();
  expect(h.request).not.toHaveBeenCalled();
});
it("shows the complete client cost to the cent and excludes supplier charges from agency revenue", () => {
  const quote = { id: "q1", accountId: "a1", carrierId: "c1", lines: ["Property"], status: "QUOTED", premium: 55541, commissionPct: 10, brokerFee: 500, billType: "AGENCY", passThroughCharges: JSON.stringify([{ id: "rt", kind: "WHOLESALER_FEE", description: "RT fee", amountCents: 25000 }, { id: "tax", kind: "SURPLUS_LINES", description: "Surplus lines tax", amountCents: 222164 }]), effectiveDate: "2099-01-01", expirationDate: "2100-01-01" } as Quote;
  const option = { id: "option-one", name: "Complete package", quoteIds: [quote.id], reviewed: { at: "2026-11-01", by: "teammate", terms: { q1: packageTerms(quote) } } };
  h.resource.data.entries = { a1: { plan: { ...emptyCommercialPlan("a1"), requiredLines: ["Property"], options: [option] } } };
  render(<QuotePackages accountId="a1" quotes={[quote]} carriers={[]} />);
  expect(screen.getByText('Client policy total').nextElementSibling).toHaveTextContent('$58,512.64');
  expect(screen.getByText('Supplier fees and taxes').nextElementSibling).toHaveTextContent('$2,471.64');
  expect(screen.getByText('Total agency revenue').nextElementSibling).toHaveTextContent('$6,054.10');
});
it("retains a package draft through refresh and account navigation resets it", async () => {
  const view = render(<QuotePackages accountId="a1" quotes={[]} carriers={[]} />);
  fireEvent.click(screen.getByRole("button", { name: "+ Package option" }));
  expect(screen.getByLabelText("Option name")).toHaveFocus();
  fireEvent.change(screen.getByLabelText("Option name"), { target: { value: "Local package draft" } });
  h.resource.loading = true;
  view.rerender(<QuotePackages accountId="a1" quotes={[]} carriers={[]} />);
  expect(screen.getByLabelText("Option name")).toHaveValue("Local package draft");
  h.resource.loading = false;
  view.rerender(<QuotePackages accountId="a2" quotes={[]} carriers={[]} />);
  expect(screen.queryByLabelText("Option name")).toBeNull();
});
it("locks draft fields while saving and preserves them if the write fails", async () => {
  let fail!: (error: Error) => void;
  h.request.mockImplementation(() => new Promise((_resolve, reject) => { fail = reject; }));
  render(<QuotePackages accountId="a1" quotes={[]} carriers={[]} />);
  fireEvent.click(screen.getByRole("button", { name: "+ Package option" }));
  fireEvent.change(screen.getByLabelText("Option name"), { target: { value: "Reviewed package" } });
  fireEvent.submit(screen.getByRole("form", { name: "Edit package option" }));
  fireEvent.submit(screen.getByRole("form", { name: "Edit package option" }));
  expect(h.request).toHaveBeenCalledTimes(1);
  expect(screen.getByLabelText("Option name")).toBeDisabled();
  await act(async () => fail(new Error("Version changed; review current package")));
  expect(screen.getByRole("alert")).toHaveTextContent("Version changed");
  expect(screen.getByLabelText("Option name")).toHaveValue("Reviewed package");
  expect(screen.getByLabelText("Option name")).toBeEnabled();
  h.request.mockResolvedValue({ plan: emptyCommercialPlan("a1") });
  fireEvent.submit(screen.getByRole("form", { name: "Edit package option" }));
  await act(async () => {});
  expect(screen.queryByRole("form")).toBeNull();
});

function incompleteFixture() {
 const quote={id:'property',accountId:'a1',carrierId:'c1',lines:['Property'],status:'QUOTED',premium:1000,commissionPct:null,effectiveDate:'2099-01-01',expirationDate:'2100-01-01'} as Quote;
 const liability={...quote,id:'liability',carrierId:'c2',lines:['General Liability'],premium:250} as Quote;
 const plan={...emptyCommercialPlan('a1'),requiredLines:['Property','General Liability'],options:[{id:'option',name:'Coverage in progress',quoteIds:[quote.id]}]};
 h.resource.data.entries={a1:{plan}};
 return {quote,liability,plan};
}
it('shows missing coverage before saving and allows an unreviewed draft without allowing a proposal',async()=>{
 const {quote,liability}=incompleteFixture();
 render(<QuotePackages accountId="a1" quotes={[quote,liability]} carriers={[]}/>);
 expect(screen.getByText('Missing General Liability')).toBeVisible();
 expect(screen.getByRole('button',{name:'Prepare proposal in Front'})).toBeDisabled();
 fireEvent.click(screen.getByRole('button',{name:'Edit option'}));
 const editor=within(screen.getByRole('form',{name:'Edit package option'}));
 expect(editor.getByLabelText(/I reviewed these quotes together/)).toBeDisabled();
 expect(editor.getByRole('button',{name:'Save option'})).toBeEnabled();
 h.request.mockResolvedValue({plan:emptyCommercialPlan('a1')});
 fireEvent.click(editor.getByRole('button',{name:'Save option'}));
 await act(async()=>{});
 expect(h.request).toHaveBeenCalledWith('saveCommercial',expect.objectContaining({reviewed:false,quoteIds:['property']}),true);
});
it('enables explicit review when missing coverage is added and commission remains unknown',()=>{
 const {quote,liability}=incompleteFixture();
 render(<QuotePackages accountId="a1" quotes={[quote,liability]} carriers={[]}/>);
 fireEvent.click(screen.getByRole('button',{name:'Edit option'}));
 const editor=within(screen.getByRole('form',{name:'Edit package option'}));
 fireEvent.click(editor.getByRole('checkbox',{name:/Carrier not recorded · General Liability/}));
 expect(editor.queryByText('Missing General Liability')).toBeNull();
 expect(editor.getByLabelText(/I reviewed these quotes together/)).toBeEnabled();
 expect(editor.getByText(/Commission setup pending · Internal follow-up/)).toBeVisible();
});
it('clears effective review when refreshed terms become incomplete without discarding the draft',async()=>{
 const {quote,liability}=incompleteFixture();
 const view=render(<QuotePackages accountId="a1" quotes={[quote,liability]} carriers={[]}/>);
 fireEvent.click(screen.getByRole('button',{name:'Edit option'}));
 const editor=within(screen.getByRole('form',{name:'Edit package option'}));
 fireEvent.click(editor.getByRole('checkbox',{name:/Carrier not recorded · General Liability/}));
 fireEvent.click(editor.getByLabelText(/I reviewed these quotes together/));
 view.rerender(<QuotePackages accountId="a1" quotes={[quote,{...liability,status:'DECLINED'}]} carriers={[]}/>);
 expect(editor.getByLabelText(/I reviewed these quotes together/)).not.toBeChecked();
 expect(editor.getByLabelText(/I reviewed these quotes together/)).toBeDisabled();
 h.request.mockResolvedValue({plan:emptyCommercialPlan('a1')});
 fireEvent.click(editor.getByRole('button',{name:'Save option'}));await act(async()=>{});
 expect(h.request).toHaveBeenCalledWith('saveCommercial',expect.objectContaining({reviewed:false}),true);
});
