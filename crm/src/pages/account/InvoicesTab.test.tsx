import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
const api = vi.hoisted(() => ({
  models: {
    Invoice: { list: vi.fn(), create: vi.fn() }, InvoiceLine: { list: vi.fn(), create: vi.fn() },
    Policy: { list: vi.fn() }, Quote: { list: vi.fn() }, Contact: { list: vi.fn() },
  },
  mutations: { reserveInvoiceNumber: vi.fn() },
}));
vi.mock("aws-amplify/data", () => ({ generateClient: () => api }));
vi.mock("../../components/InvoiceEditor", () => ({ InvoiceEditor: ({ invoice }: { invoice: { id: string } }) => <div>Editing {invoice.id}</div> }));
import { addDays, DEFAULT_TERM_DAYS, InvoicesTab } from "./InvoicesTab";
import { liveUpdates } from '../../lib/liveUpdates';
import { OwnerContext } from "../../lib/auth";
const policy = { id: "p1", accountId: "a1", policyNumber: "POL-1", billType: "AGENCY", premium: 100, status: "ACTIVE" };
beforeEach(() => {
  vi.resetAllMocks();
  api.models.Invoice.list.mockResolvedValue({ data: [] });
  api.models.InvoiceLine.list.mockResolvedValue({ data: [] });
  api.models.Policy.list.mockResolvedValue({ data: [policy] });
  api.models.Quote.list.mockResolvedValue({ data: [] });
  api.models.Contact.list.mockResolvedValue({ data: [] });
  api.mutations.reserveInvoiceNumber.mockResolvedValue({ data: { invoiceNumber: "INV-1" } });
  api.models.Invoice.create.mockResolvedValue({ data: { id: "inv1", accountId: "a1", policyId: "p1", status: "DRAFT", number: "INV-1" } });
  api.models.InvoiceLine.create.mockResolvedValue({ data: { id: "line1" } });
});
async function selectPolicy() {
  render(<InvoicesTab accountId="a1" />);
  await userEvent.selectOptions(await screen.findByRole("combobox"), "policy:p1");
}

it("opens legacy combined invoices without offering new combined financing to owners", async () => {
  api.models.Invoice.list.mockResolvedValue({ data: [{
    id: "combined", accountId: "a1", status: "DRAFT", number: "INV-GROUP",
    sourcePricingVersion: 3, groupedPolicyIds: ["p1", "p2"],
  }] });
  render(<OwnerContext.Provider value={true}><InvoicesTab accountId="a1" /></OwnerContext.Provider>);
  await userEvent.click(await screen.findByRole("button", { name: "Open" }));
  expect(screen.getByText("Editing combined")).toBeVisible();
  expect(screen.queryByRole("button", { name: /Combine policies|Create combined draft/ })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "New invoice" })).toBeInTheDocument();
});

describe("invoice creation reliability", () => {
  it("lets staff consult the billing flowchart before choosing an invoice source", async () => {
    render(<InvoicesTab accountId="a1" />);
    const guide = screen.getByText("Billing flowchart — Carrier billed, Agency billed or IPFS?");
    const selector = await screen.findByRole("combobox");
    expect(guide.compareDocumentPosition(selector) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    await userEvent.click(guide);
    expect(guide.closest("details")).toHaveAttribute("open");
    expect(screen.getByRole("link", { name: "Open printable flowchart (PDF)" })).toHaveAttribute("href");
    expect(screen.getByText(/set Client pays to Agency billed or IPFS/)).toBeInTheDocument();
    expect(screen.getByText(/Skip the HOA CRM invoice/)).toBeInTheDocument();
    expect(screen.getByText(/set the billing address on the carrier’s bill to HOA Insurance Agency/)).toBeInTheDocument();
    expect(screen.getByText("IPFS with a broker fee above the cap → IPFS only")).toBeInTheDocument();
    expect(screen.getByText(/Skip the separate HOA CRM invoice/)).toBeInTheDocument();
    expect(screen.getByText(/IPFS finances \$3,000 and collects the remaining \$500 with the regular down payment/)).toBeInTheDocument();
    expect(selector).toHaveValue("");
    expect(api.models.Invoice.create).not.toHaveBeenCalled();
  });
  it("does not create an unnumbered invoice when reservation fails", async () => {
    api.mutations.reserveInvoiceNumber.mockResolvedValue({ data: null, errors: [{ message: "Reservation failed" }] });
    await selectPolicy();
    await userEvent.click(screen.getByRole("button", { name: "New invoice" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Reservation failed");
    expect(api.models.Invoice.create).not.toHaveBeenCalled();
  });
  it("keeps a created invoice visible and removes its anchor after premium-line failure", async () => {
    api.models.InvoiceLine.create.mockResolvedValue({ data: null, errors: [{ message: "Line failed" }] });
    await selectPolicy();
    await userEvent.click(screen.getByRole("button", { name: "New invoice" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Invoice created, but its premium line couldn't be added");
    expect(screen.getByText("Editing inv1")).toBeInTheDocument();
    expect(screen.getByText("INV-1")).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "POL-1" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New invoice" })).toBeDisabled();
  });
  it("prevents duplicate reservation and creation within one render", async () => {
    let finish!: (value: unknown) => void;
    api.mutations.reserveInvoiceNumber.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    await selectPolicy();
    const button = screen.getByRole("button", { name: "New invoice" });
    act(() => { fireEvent.click(button); fireEvent.click(button); });
    expect(api.mutations.reserveInvoiceNumber).toHaveBeenCalledTimes(1);
    await act(async () => finish({ data: { invoiceNumber: "INV-1" } }));
    await waitFor(() => expect(api.models.Invoice.create).toHaveBeenCalledTimes(1));
  });
  it("waits for premium seeding before mounting the invoice editor", async () => {
    let finish!: (value: unknown) => void;
    api.models.InvoiceLine.create.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await selectPolicy();
    await userEvent.click(screen.getByRole("button", { name: "New invoice" }));
    expect(await screen.findByText("INV-1")).toBeInTheDocument();
    expect(screen.queryByText("Editing inv1")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open" })).toBeDisabled();
    await act(async () => finish({ data: { id: "line1", invoiceId: "inv1" } }));
    expect(await screen.findByText("Editing inv1")).toBeInTheDocument();
  });
  it("explains the committed invoice when the seed request rejects", async () => {
    api.models.InvoiceLine.create.mockRejectedValueOnce(new Error("Network unavailable"));
    await selectPolicy();
    await userEvent.click(screen.getByRole("button", { name: "New invoice" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Invoice created, but its premium line couldn't be added");
    expect(screen.getByText("Editing inv1")).toBeInTheDocument();
    expect(api.models.Invoice.create).toHaveBeenCalledTimes(1);
  });
  it("surfaces invoice read errors with a usable retry", async () => {
    api.models.Invoice.list.mockResolvedValueOnce({ data: null, errors: [{ message: "Invoices unavailable" }] });
    render(<InvoicesTab accountId="a1" />);
    await userEvent.click(await screen.findByRole("button", { name: "Retry invoices" }));
    expect(await screen.findByRole("combobox")).toBeInTheDocument();
  });
});

describe("broker fee invoice seeding",()=>{
  it("does not offer direct-bill policies for collecting an HOA fee",async()=>{
    api.models.Policy.list.mockResolvedValue({data:[{...policy,quoteId:"q1",billType:"DIRECT",brokerFee:500}]});
    render(<InvoicesTab accountId="a1" />);
    await screen.findByRole('combobox');
    expect(screen.queryByRole('option', { name: /POL-1/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New invoice' })).toBeDisabled();
    expect(api.models.Invoice.create).not.toHaveBeenCalled();
  });
  it("does not seed the same fee onto a later premium invoice after collection",async()=>{
    api.models.Policy.list.mockResolvedValue({data:[{...policy,quoteId:"q1",brokerFee:500,brokerFeeCollected:500}]});
    await selectPolicy();
    await userEvent.click(screen.getByRole("button",{name:"New invoice"}));
    await screen.findByText("Editing inv1");
    expect(api.models.InvoiceLine.create).toHaveBeenCalledTimes(1);
    expect(api.models.InvoiceLine.create).toHaveBeenCalledWith(expect.objectContaining({kind:"PREMIUM"}));
  });
});

it("rejects a legacy direct-bill fee quote before reserving or creating an invoice",async()=>{
  api.models.Policy.list.mockResolvedValue({data:[]});
  api.models.Quote.list.mockResolvedValue({data:[{id:"q1",accountId:"a1",status:"QUOTED",billType:"DIRECT",premium:100,brokerFee:500}]});
  api.models.Invoice.create.mockResolvedValue({data:{id:"inv1",accountId:"a1",quoteId:"q1",status:"DRAFT",number:"INV-1"}});
  render(<InvoicesTab accountId="a1" />);
  await userEvent.selectOptions(await screen.findByRole("combobox"),"quote:q1");
  await userEvent.click(screen.getByRole("button",{name:"New invoice"}));
  expect(await screen.findByRole('alert')).toHaveTextContent('Broker fees require agency billing');
  expect(api.mutations.reserveInvoiceNumber).not.toHaveBeenCalled();
  expect(api.models.Invoice.create).not.toHaveBeenCalled();
});

it.each([0, 500])('seeds every supplier charge and tax alongside a $%s HOA broker fee', async brokerFee => {
  api.models.Policy.list.mockResolvedValue({ data: [{ ...policy, premium: 55541, quoteId: 'q1', brokerFee, passThroughCharges: JSON.stringify([
    { id: 'rt', kind: 'WHOLESALER_FEE', description: 'RT brokerage fee', amountCents: 25000 },
    { id: 'tax', kind: 'SURPLUS_LINES', description: 'MA surplus lines tax', amountCents: 222164 },
  ]) }] });
  await selectPolicy(); await userEvent.click(screen.getByRole('button', { name: 'New invoice' }));
  await screen.findByText('Editing inv1');
  const rows = api.models.InvoiceLine.create.mock.calls.map(([row]) => row);
  const invoice = api.models.Invoice.create.mock.calls[0][0];
  expect(invoice.dueAt).toBe(brokerFee ? invoice.issuedAt : addDays(invoice.issuedAt, DEFAULT_TERM_DAYS));
  expect(rows).toEqual([
    expect.objectContaining({ kind: 'PREMIUM', retailAmount: 55541, costAmount: null }),
    expect.objectContaining({ kind: 'WHOLESALER_FEE', sourceQuoteChargeId: 'rt', retailAmount: 250, costAmount: 250 }),
    expect.objectContaining({ kind: 'SURPLUS_LINES', sourceQuoteChargeId: 'tax', retailAmount: 2221.64, costAmount: 2221.64 }),
    ...(brokerFee ? [expect.objectContaining({ kind: 'BROKER_FEE', description: 'HOA broker fee', retailAmount: brokerFee, costAmount: 0 })] : []),
  ]);
});

it.each(['ACTIVE', 'EXPIRED', 'CANCELLED'])('creates only an adjustment after a paid full-policy invoice on an %s policy', async status => {
  const source = { ...policy, status, premium: 55541, quoteId: 'q1', brokerFee: 500, brokerFeeCollected: 500, passThroughCharges: JSON.stringify([
    { id: 'rt', kind: 'WHOLESALER_FEE', description: 'Wholesale fee', amountCents: 25000 },
    { id: 'tax', kind: 'SURPLUS_LINES', description: 'Surplus tax', amountCents: 222164 },
  ]) };
  api.models.Policy.list.mockResolvedValue({ data: [source] });
  api.models.Invoice.list.mockResolvedValue({ data: [{ id: 'original', accountId: 'a1', quoteId: 'q1', status: 'PAID', sourcePricingVersion: 1 }] });
  api.models.InvoiceLine.list.mockResolvedValue({ data: [
    { id: 'original-premium', invoiceId: 'original', accountId: 'a1', kind: 'PREMIUM', retailAmount: 55541, costAmount: 49986.90 },
    { id: 'original-fee', invoiceId: 'original', accountId: 'a1', kind: 'BROKER_FEE', brokerFeeQuoteId: 'q1', retailAmount: 500, costAmount: 0 },
    { id: 'original-tax', invoiceId: 'original', accountId: 'a1', kind: 'SURPLUS_LINES', retailAmount: 2221.64, costAmount: 2221.64 },
  ] });
  await selectPolicy();
  expect(screen.getByRole('option', { name: /POL-1.*endorsement\/audit adjustment/ })).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'New invoice' }));
  await screen.findByText('Editing inv1');
  expect(api.models.Invoice.create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ sourcePricingVersion: 2, policyId: 'p1', adjustsInvoiceId: 'original', adjustsPremiumLineId: 'original-premium' }));
  expect(api.models.Invoice.create.mock.calls[0][0]).not.toHaveProperty('quoteId');
  const created = api.models.Invoice.create.mock.calls[0][0];
  expect(created.dueAt).toBe(addDays(created.issuedAt, DEFAULT_TERM_DAYS));
  expect(api.models.InvoiceLine.create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ kind: 'ENDORSEMENT', description: 'Endorsement or audit adjustment', retailAmount: null, costAmount: null, policyId: 'p1' }));
});

it.each([-10000, 0])('allows a later policy bill after a finalized sent adjustment statement totaling %s cents', async total => {
  api.models.Invoice.list.mockResolvedValue({ data: [
    { id: 'original', accountId: 'a1', policyId: 'p1', status: 'PAID', sourcePricingVersion: 1 },
    { id: 'statement', accountId: 'a1', policyId: 'p1', status: 'SENT', sourcePricingVersion: 2, sentAt: '2026-11-04T20:00:00Z',
      adjustsInvoiceId: 'original', adjustsPremiumLineId: 'original-premium', remittanceCarrierCents: total,
      remittanceCommissionCents: 0, remittanceInterestCents: 0, remittanceBrokerFeeCents: 0 },
  ] });
  api.models.InvoiceLine.list.mockResolvedValue({ data: [
    { id: 'original-premium', invoiceId: 'original', accountId: 'a1', policyId: 'p1', kind: 'PREMIUM', retailAmount: 100 },
    { id: 'credit', invoiceId: 'statement', accountId: 'a1', policyId: 'p1', kind: 'ENDORSEMENT', retailAmount: -100, costAmount: -100 },
    ...(total === 0 ? [{ id: 'offset', invoiceId: 'statement', accountId: 'a1', policyId: 'p1', kind: 'ENDORSEMENT', retailAmount: 100, costAmount: 100 }] : []),
  ] });
  await selectPolicy(); await userEvent.click(screen.getByRole('button', { name: 'New invoice' }));
  await screen.findByText('Editing inv1');
  expect(api.models.Invoice.create).toHaveBeenCalledWith(expect.objectContaining({ sourcePricingVersion: 2, adjustsInvoiceId: 'original', adjustsPremiumLineId: 'original-premium' }));
  expect(api.models.InvoiceLine.create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ kind: 'ENDORSEMENT', retailAmount: null, costAmount: null }));
});

it('offers a redirected carrier PIF policy and omits legacy grouped-only and IPFS terms', async () => {
  api.models.Policy.list.mockResolvedValue({ data: [
    { ...policy, quoteId: 'qp', carrierBillType: 'DIRECT', carrierBillToAgency: true },
    { ...policy, id: 'external', policyNumber: 'IPFS-TERM', ipfsAmountFinanced: 1000 },
    { ...policy, id: 'review', policyNumber: 'OLD-GROUP', carrierBillType: 'DIRECT', quoteId: 'qg' },
  ] });
  api.models.Quote.list.mockResolvedValue({ data: [{ id: 'externalquote', accountId: 'a1', status: 'QUOTED', premium: 100, ipfsAmountFinanced: 100 }] });
  await selectPolicy();
  const choices = [...screen.getByRole('combobox').querySelectorAll('option')].map(o => o.value);
  expect(choices).toContain('policy:p1');
  expect(choices).not.toContain('policy:external');
  expect(choices).not.toContain('policy:review');
  expect(choices).not.toContain('quote:externalquote');
  await userEvent.click(screen.getByRole('button', { name: 'New invoice' }));
  await screen.findByText('Editing inv1');
  expect(api.models.InvoiceLine.create).toHaveBeenCalledWith(expect.objectContaining({ retailAmount: 100, kind: 'PREMIUM', policyId: 'p1' }));
});

it('shows a failed background payment refresh and recovers without losing the selected invoice source', async () => {
  const stop = liveUpdates.start('invoice-status-test');
  try {
    await selectPolicy();
    api.models.Invoice.list.mockRejectedValueOnce(new Error('Temporary read failure'));
    act(() => liveUpdates.invalidate(['CRM']));
    expect(await screen.findByRole('alert')).toHaveTextContent('Payment status could not refresh');
    expect(screen.getByRole('combobox')).toHaveValue('policy:p1');
    await userEvent.click(screen.getByRole('button', { name: 'Retry payment status' }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    expect(screen.getByRole('combobox')).toHaveValue('policy:p1');
    expect(api.models.Invoice.create).not.toHaveBeenCalled();
  } finally { stop(); }
});

it('refreshes the invoice from sent to payment failed to paid without creating another bill', async () => {
  const stop = liveUpdates.start('invoice-payment-transition-test');
  const invoice = { id: 'payment-invoice', accountId: 'a1', status: 'SENT', number: 'INV-PAYMENT' };
  api.models.Invoice.list.mockResolvedValue({ data: [invoice] });
  try {
    render(<InvoicesTab accountId="a1" />);
    expect(await screen.findByText('SENT')).toBeVisible();
    api.models.Invoice.list.mockResolvedValue({ data: [{ ...invoice, stripePaymentIntentId: 'pi_failed' }] });
    act(() => liveUpdates.invalidate(['CRM']));
    expect(await screen.findByText('Payment failed')).toBeVisible();
    api.models.Invoice.list.mockResolvedValue({ data: [{ ...invoice, status: 'PAID', stripePaymentIntentId: 'pi_failed' }] });
    act(() => liveUpdates.invalidate(['CRM']));
    expect(await screen.findByText('PAID')).toBeVisible();
    expect(screen.queryByText('Payment failed')).not.toBeInTheDocument();
    expect(screen.getAllByText('INV-PAYMENT')).toHaveLength(1);
    expect(api.models.Invoice.create).not.toHaveBeenCalled();
    expect(api.mutations.reserveInvoiceNumber).not.toHaveBeenCalled();
  } finally { stop(); }
});
it('excludes finalized credit statements from the awaiting-payment summary',async()=>{
 api.models.Invoice.list.mockResolvedValue({data:[
  {id:'credit',accountId:'a1',status:'SENT',sourcePricingVersion:2,sentAt:'2026-12-03T12:00:00Z',remittanceCarrierCents:-10000,remittanceCommissionCents:0,remittanceInterestCents:0,remittanceBrokerFeeCents:0},
  {id:'failed',accountId:'a1',status:'SENT',stripePaymentIntentId:'pi_failed'},
  {id:'paid',accountId:'a1',status:'PAID',stripePaymentIntentId:'pi_prior'},
 ]});
 render(<InvoicesTab accountId="a1"/>);
 const summary=await screen.findByRole('region',{name:'Invoice work summary'});
 const value=(label:string)=>[...summary.querySelectorAll('dt')].find(el=>el.textContent===label)?.nextElementSibling?.textContent;
 expect(value('Awaiting payment')).toBe('1');expect(value('Failed invoices')).toBe('1');expect(value('Paid')).toBe('1');
});

it.each(["policy", "quote"])("creates just the HOA fee from an explicitly carrier-billed %s", async kind => {
  const terms = { ...policy, billType: "DIRECT", carrierBillType: "DIRECT", clientBillingSelected: true, brokerFee: 500 };
  const fromPolicy = kind === "policy";
  const anchor = fromPolicy ? {policyId: "p1"} : {quoteId: "q1"};
  api.models.Policy.list.mockResolvedValue({data: fromPolicy ? [{...terms, quoteId: "q1"}] : []});
  api.models.Quote.list.mockResolvedValue({data: fromPolicy ? [] : [{...terms, id: "q1", status: "QUOTED"}]});
  api.models.Invoice.create.mockResolvedValue({data:{id:"inv1", accountId:"a1", ...anchor, status:"DRAFT", number:"INV-1"}});
  render(<InvoicesTab accountId="a1" />);
  await userEvent.selectOptions(await screen.findByRole("combobox"), fromPolicy ? "policy:p1" : "quote:q1");
  await userEvent.click(screen.getByRole("button", { name: "New invoice" }));
  expect(await screen.findByText("Editing inv1")).toBeInTheDocument();
  expect(api.models.InvoiceLine.create).toHaveBeenCalledTimes(1);
  expect(api.models.InvoiceLine.create.mock.calls[0][0]).toMatchObject({
    kind: "BROKER_FEE", brokerFeeQuoteId: "q1", retailAmount: 500, invoiceId: "inv1",
  });
});
