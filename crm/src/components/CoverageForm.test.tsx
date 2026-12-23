import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
const h = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn(), policies: vi.fn(), sync: vi.fn(), buildings: vi.fn() }));
vi.mock("../lib/commissions",()=>({commissionAction:h.sync}));
vi.mock("aws-amplify/data", () => ({ generateClient: () => ({ models: { Building: {list:h.buildings}, Policy: { update: h.update, list: h.policies }, Quote: { create: h.create, update: h.update } } }) }));
import CoverageForm from "./CoverageForm";
beforeEach(() => { h.sync.mockReset(); h.create.mockReset(); h.update.mockReset(); h.policies.mockReset().mockResolvedValue({ data: [] }); h.buildings.mockReset().mockResolvedValue({data:[]}); });

it('retains edits across workspace sections and saves all sections together',async()=>{
 h.create.mockResolvedValue({data:{}});
 render(<CoverageForm compactHeader kind="quote" accountId="a" carriers={[]} existing={null} onSaved={()=>{}} onCancel={()=>{}}/>);
 fireEvent.click(screen.getByLabelText('D&O',{exact:true}));
 expect(screen.queryByRole('tab',{name:'Buildings & blankets'})).toBeNull();
 fireEvent.click(screen.getByRole('tab',{name:'Pricing & billing'}));
 fireEvent.change(screen.getByLabelText('Premium ($)'),{target:{value:'2400'}});
 fireEvent.click(screen.getByRole('tab',{name:'Coverage terms'}));
 fireEvent.change(screen.getByLabelText('D&O limit'),{target:{value:'$1,000,000'}});
 fireEvent.click(screen.getByRole('tab',{name:'Internal'}));
 fireEvent.change(screen.getByLabelText('Notes'),{target:{value:'Keep this private'}});
 fireEvent.click(screen.getByRole('tab',{name:'Pricing & billing'}));
 expect(screen.getByLabelText('Premium ($)')).toHaveValue('$2,400');
 expect(screen.queryByLabelText('Notes')).toBeNull();
 await act(async()=>fireEvent.click(screen.getByRole('button',{name:'Save quote'})));
 expect(h.create).toHaveBeenCalledWith(expect.objectContaining({premium:2400,notes:'Keep this private'}));
 expect(JSON.parse(h.create.mock.calls[0][0].coverageDetails).terms.directors.limit).toBe('$1,000,000');
});

it('routes invalid pricing back to its section without losing edits in other sections',()=>{
 render(<CoverageForm compactHeader kind="quote" accountId="a" carriers={[]} existing={null} onSaved={()=>{}} onCancel={()=>{}}/>);
 fireEvent.click(screen.getByRole('tab',{name:'Pricing & billing'}));
 fireEvent.change(screen.getByLabelText('HOA broker fee ($)'),{target:{value:'500.123'}});
 fireEvent.click(screen.getByRole('tab',{name:'Internal'}));
 fireEvent.change(screen.getByLabelText('Notes'),{target:{value:'Keep this draft'}});
 fireEvent.click(screen.getByRole('button',{name:'Save quote'}));
 expect(screen.getByRole('tab',{name:'Pricing & billing'})).toHaveAttribute('aria-selected','true');
 expect(screen.getByRole('alert')).toHaveTextContent(/at most two decimal places/);
 expect(h.create).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('tab',{name:'Internal'}));
 expect(screen.getByLabelText('Notes')).toHaveValue('Keep this draft');
});

it('opens incomplete building terms when a quoted offer cannot be saved',async()=>{
 const building={buildingId:'b',buildingVersion:'v1',label:'Building A',address:'1 Maple Drive',blanketId:'',limit:'',deductible:'',windHail:''};
 h.buildings.mockResolvedValue({data:[{id:'b',accountId:'a',updatedAt:'v1',label:'Building A',streetAddress:'1 Maple Drive'}]});
 const existing={id:'q',lines:['Property'],status:'QUOTED',coverageDetails:JSON.stringify({propertySchedule:{reviewed:true,source:'',page:null,blankets:[],buildings:[building]}})} as import('../lib/client').Quote;
 render(<CoverageForm compactHeader kind="quote" accountId="a" carriers={[]} existing={existing} onSaved={()=>{}} onCancel={()=>{}}/>);
 fireEvent.click(screen.getByRole('button',{name:'Save changes'}));
 expect(screen.getByRole('tab',{name:'Buildings & blankets'})).toHaveAttribute('aria-selected','true');
 expect(await screen.findByLabelText(/Quoted limit for Building A/)).toHaveAttribute('aria-invalid','true');
 expect(h.update).not.toHaveBeenCalled();
});

it('shows D&O fields only when selected and saves their reviewed values', async () => {
  h.create.mockResolvedValue({ data: {} });
  render(<CoverageForm kind="quote" accountId="a" carriers={[]} existing={null} onSaved={() => {}} onCancel={() => {}} />);
  expect(screen.queryByLabelText('D&O limit')).not.toBeInTheDocument();
  expect(screen.queryByLabelText('Each occurrence ($)')).not.toBeInTheDocument();
  fireEvent.click(screen.getByLabelText('D&O', { exact: true }));
  fireEvent.change(screen.getByLabelText('D&O limit'), { target: { value: '$1,000,000' } });
  expect(screen.queryByLabelText('Blanket limit ($)')).not.toBeInTheDocument();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save quote' })));
  expect(JSON.parse(h.create.mock.calls[0][0].coverageDetails).terms.directors.limit).toBe('$1,000,000');
});

it('requires retained revision terms to be reviewed before marking the offer quoted', async () => {
  h.update.mockResolvedValue({ data: {} });
  const existing = { id: 'revised', status: 'DRAFT', billType: 'AGENCY', coverageReviewRequired: true } as import('../lib/client').Quote;
  render(<CoverageForm kind="quote" accountId="a" carriers={[]} existing={existing} onSaved={() => {}} onCancel={() => {}} />);
  fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'QUOTED' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  expect(h.update).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText('I reviewed the retained terms against the revised offer.'));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save changes' })));
  expect(h.update).toHaveBeenCalledWith(expect.objectContaining({ status: 'QUOTED', coverageReviewRequired: false }));
});

it('associates quote controls and their explanatory text with the visible field labels', () => {
  const view = render(<CoverageForm kind="quote" accountId="a" carriers={[]} existing={null} onSaved={() => {}} onCancel={() => {}} />);
  for (const name of ['Carrier', 'Status', 'Commission % (baked into premium)', 'Effective date', 'Expiration date', 'Notes']) {
    expect(screen.getByLabelText(name)).toBeInTheDocument();
  }
  expect(screen.getByLabelText('Premium ($)')).toHaveAccessibleDescription('Client premium before fees and taxes. Actual carrier or wholesaler remittance is recorded separately on the invoice.');
  expect(screen.getByLabelText('HOA broker fee ($)')).toBeInTheDocument();
  for (const label of view.container.querySelectorAll<HTMLLabelElement>('label[for]')) expect(label.control).not.toBeNull();
});

it('keeps the renewal date shortcut and existing manual dates through labeled controls', async () => {
  h.policies.mockResolvedValue({ data: [{ id: 'prior', policyNumber: 'PREVIOUS', expirationDate: '2027-02-01' }] });
  render(<CoverageForm kind="quote" accountId="a" carriers={[]} existing={null} onSaved={() => {}} onCancel={() => {}} />);
  const renewal = await screen.findByLabelText('Renewal of');
  fireEvent.change(renewal, { target: { value: 'prior' } });
  const effective = screen.getByLabelText('Effective date');
  expect(effective).toHaveValue('2027-02-01');
  fireEvent.change(effective, { target: { value: '2027-03-01' } });
  fireEvent.change(renewal, { target: { value: '' } });
  fireEvent.change(renewal, { target: { value: 'prior' } });
  expect(effective).toHaveValue('2027-03-01');
});

it('keeps a surviving charge input and its explicit ID when another row is removed', () => {
  render(<CoverageForm kind="quote" accountId="a" carriers={[]} existing={null} onSaved={() => {}} onCancel={() => {}} />);
  fireEvent.click(screen.getByRole('button', { name: 'Add supplier charge or tax' }));
  fireEvent.click(screen.getByRole('button', { name: 'Add supplier charge or tax' }));
  const amount = screen.getByLabelText('Charge 2 amount');
  const id = amount.id;
  fireEvent.change(amount, { target: { value: '12.50' } });
  fireEvent.click(screen.getByRole('button', { name: 'Remove charge 1' }));
  expect(screen.getByLabelText('Charge 1 amount')).toBe(amount);
  expect(amount.id).toBe(id);
  expect(amount).toHaveValue('$12.50');
});

it('starts new quotes at zero broker fee and validates cents before saving', async () => {
  h.create.mockResolvedValue({ data: {} });
  render(<CoverageForm kind="quote" accountId="a" carriers={[]} existing={null} onSaved={() => {}} onCancel={() => {}} />);
  const fee = screen.getByLabelText('HOA broker fee ($)');
  expect(fee).toHaveValue('$0');
  fireEvent.change(fee, { target: { value: '500.123' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save quote' }));
  expect(h.create).not.toHaveBeenCalled();
  expect(screen.getByText(/at most two decimal places/)).toBeInTheDocument();
  fireEvent.change(fee, { target: { value: '500.25' } });
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save quote' })));
  expect(h.create).toHaveBeenCalledWith(expect.objectContaining({ brokerFee: 500.25, premium: null, commissionPct: null }));
});

it('automatically uses agency billing for a positive HOA fee and disables direct billing', async () => {
  h.create.mockResolvedValue({ data: {} });
  render(<CoverageForm kind="quote" accountId="a" carriers={[]} existing={null} onSaved={() => {}} onCancel={() => {}} />);
  const routes = within(screen.getByRole('combobox', { name: 'Client pays' }));
  expect(routes.getByRole('option', { name: 'Carrier billed' })).toHaveValue('DIRECT');
  expect(routes.getByRole('option', { name: 'Agency billed' })).toHaveValue('AGENCY');
  expect(routes.getByRole('option', { name: 'IPFS' })).toHaveValue('IPFS');
  expect(screen.getByLabelText('Client pays')).toHaveValue('');
  fireEvent.change(screen.getByLabelText('HOA broker fee ($)'), { target: { value: '500' } });
  fireEvent.change(screen.getByRole('option', { name: 'QUOTED' }).parentElement!, { target: { value: 'QUOTED' } });
  expect(screen.getByLabelText('Client pays')).toHaveValue('AGENCY');
  expect(screen.getByLabelText('Client pays').querySelector('option[value="DIRECT"]')).toBeDisabled();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save quote' })));
  expect(h.create).toHaveBeenCalledWith(expect.objectContaining({ brokerFee: 500, billType: 'AGENCY' }));
});

it('rejects an existing direct-bill fee combination until the quote is corrected', async () => {
  render(<CoverageForm kind="quote" accountId="a" carriers={[]} existing={{ id: 'q', brokerFee: 500, billType: 'DIRECT' } as import('../lib/client').Quote} onSaved={() => {}} onCancel={() => {}} />);
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  expect(h.update).not.toHaveBeenCalled();
  expect(screen.getByText(/Choose Agency billed, IPFS, or Carrier billed/)).toBeVisible();
});

it("locks quote fields and cancellation until a pending save settles, then permits recovery", async () => {
  let reject!: (error: Error) => void;
  h.create.mockReturnValue(new Promise((_resolve, fail) => { reject = fail; }));
  const saved = vi.fn(), cancel = vi.fn();
  render(<CoverageForm kind="quote" accountId="a" carriers={[]} existing={null} onSaved={saved} onCancel={cancel} />);
  const textareas = screen.getAllByRole('textbox').filter(node => node.tagName === 'TEXTAREA');
  fireEvent.change(textareas[0], { target: { value: 'Keep this quote note' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save quote' }));
  expect(textareas[0]).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(cancel).not.toHaveBeenCalled();
  await act(async () => reject(new Error('Save unavailable')));
  expect(textareas[0]).toBeEnabled();
  expect(textareas[0]).toHaveValue('Keep this quote note');
  expect(screen.getByText('Save unavailable')).toBeInTheDocument();
  expect(saved).not.toHaveBeenCalled();
});

it('routes tracked policy number corrections to the synchronized commission workflow', async () => {
  h.update.mockResolvedValue({ data: {} });
  const saved = vi.fn();
  render(<CoverageForm kind="policy" accountId="a" carriers={[]}
    existing={{ id: 'p', policyNumber: 'OLD-1', commissionSnapshotId: 'p' } as import('../lib/client').Policy}
    onSaved={saved} onCancel={() => {}} />);
  expect(screen.getByLabelText('Policy number')).toBeDisabled();
  expect(screen.getByLabelText('Policy number')).toHaveAccessibleDescription('The Owner can update this number in Commissions to keep policy and payroll records consistent.');
  expect(screen.getByRole('link', { name: 'Commissions' })).toHaveAttribute('href', '/commissions?tab=ledger&policyId=p');
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save changes' })));
  expect(h.update).toHaveBeenCalled();
  expect(h.update.mock.calls[0][0]).not.toHaveProperty('policyNumber');
  expect(saved).toHaveBeenCalled();
});

it.each([0, 500])('records source charges and client conditions alongside a $%s HOA fee', async brokerFee => {
  h.create.mockResolvedValue({ data: {} });
  render(<CoverageForm kind="quote" accountId="a" carriers={[]} existing={null} onSaved={() => {}} onCancel={() => {}} />);
  fireEvent.change(screen.getByLabelText('Premium ($)'), { target: { value: '55541' } });
  fireEvent.change(screen.getByLabelText('HOA broker fee ($)'), { target: { value: String(brokerFee) } });
  fireEvent.click(screen.getByRole('button', { name: 'Add supplier charge or tax' }));
  fireEvent.change(screen.getByLabelText('Charge 1 description'), { target: { value: 'RT brokerage fee' } });
  fireEvent.change(screen.getByLabelText('Charge 1 amount'), { target: { value: '250' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add supplier charge or tax' }));
  fireEvent.change(screen.getByLabelText('Charge 2 type'), { target: { value: 'SURPLUS_LINES' } });
  fireEvent.change(screen.getByLabelText('Charge 2 description'), { target: { value: 'MA surplus lines tax' } });
  fireEvent.change(screen.getByLabelText('Charge 2 amount'), { target: { value: '2221.64' } });
  fireEvent.change(screen.getByLabelText('Client conditions'), { target: { value: '25% minimum earned premium. No flat cancellations.' } });
  expect(screen.getByText(`Client policy total: $${brokerFee ? '58,512.64' : '58,012.64'}`)).toBeVisible();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save quote' })));
  const saved = h.create.mock.calls[0][0];
  expect(saved).toMatchObject({ premium: 55541, brokerFee, clientConditions: '25% minimum earned premium. No flat cancellations.' });
  expect(JSON.parse(saved.passThroughCharges)).toEqual([
    { id: expect.any(String), kind: 'WHOLESALER_FEE', description: 'RT brokerage fee', amountCents: 25000 },
    { id: expect.any(String), kind: 'SURPLUS_LINES', description: 'MA surplus lines tax', amountCents: 222164 },
  ]);
});

it('preserves source charge IDs on editing and rejects fractional cents before saving', async () => {
  h.update.mockResolvedValue({ data: {} });
  render(<CoverageForm kind="quote" accountId="a" carriers={[]} existing={{ id: 'q', status: 'DRAFT', passThroughCharges: JSON.stringify([{ id: 'original-charge', kind: 'CARRIER_FEE', description: 'Carrier fee', amountCents: 5000 }]) } as import('../lib/client').Quote} onSaved={() => {}} onCancel={() => {}} />);
  fireEvent.change(screen.getByLabelText('Charge 1 amount'), { target: { value: '55.123' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  expect(h.update).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Charge 1 amount'), { target: { value: '55.12' } });
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save changes' })));
  expect(JSON.parse(h.update.mock.calls[0][0].passThroughCharges)[0]).toMatchObject({ id: 'original-charge', amountCents: 5512 });
});

it('preserves absent structured charges on ordinary legacy quote edits', async () => {
  h.update.mockResolvedValue({ data: {} });
  render(<CoverageForm kind="quote" accountId="a" carriers={[]} existing={{ id: 'legacy', status: 'DRAFT', notes: 'Legacy tax invoice remains valid' } as import('../lib/client').Quote} onSaved={() => {}} onCancel={() => {}} />);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save changes' })));
  expect(h.update.mock.calls[0][0]).not.toHaveProperty('passThroughCharges');
});

it('keeps unfinished charge rows editable and previews amounts before their labels are complete', () => {
  render(<CoverageForm kind="quote" accountId="a" carriers={[]} existing={null} onSaved={() => {}} onCancel={() => {}} />);
  fireEvent.change(screen.getByLabelText('Premium ($)'), { target: { value: '19.99' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add supplier charge or tax' }));
  expect(screen.getByText('Client policy total: $19.99')).toBeVisible();
  fireEvent.change(screen.getByLabelText('Charge 1 amount'), { target: { value: '.' } });
  expect(screen.getByLabelText('Charge 1 amount')).toHaveValue('.');
  expect(screen.getByText('Client policy total: —')).toBeVisible();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Charge 1 amount'), { target: { value: '.01' } });
  expect(screen.getByLabelText('Charge 1 description')).toHaveValue('');
  expect(screen.getByText('Client policy total: $20.00')).toBeVisible();
  fireEvent.change(screen.getByLabelText('Charge 1 amount'), { target: { value: '1.001' } });
  expect(screen.getByText('Client policy total: —')).toBeVisible();
  fireEvent.change(screen.getByLabelText('Charge 1 amount'), { target: { value: '1.00' } });
  expect(screen.getByText('Client policy total: $20.99')).toBeVisible();
  expect(h.create).not.toHaveBeenCalled();
});

it('shows the IPFS split without adding either portion to quoted cost', async () => {
  h.create.mockResolvedValue({ data: {} });
  render(<CoverageForm kind="quote" accountId="a" carriers={[]} existing={null} onSaved={() => {}} onCancel={() => {}} />);
  fireEvent.change(screen.getByLabelText('Client pays'), { target: { value: 'IPFS' } });
  fireEvent.change(screen.getByLabelText('IPFS agreement amount financed ($)'), { target: { value: '10000' } });
  fireEvent.change(screen.getByLabelText('HOA broker fee ($)'), { target: { value: '3500' } });
  expect(screen.getByLabelText('Client pays')).toHaveValue('IPFS');
  expect(screen.getByText(/Broker fee: \$3,000.00 financed · \$500.00 in down payment/)).toBeVisible();
  expect(screen.getByText('Client policy total: $3,500.00')).toBeVisible();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save quote' })));
  expect(h.create).toHaveBeenCalledWith(expect.objectContaining({ brokerFee: 3500, ipfsAmountFinanced: 10000, billType: 'AGENCY' }));
});

it('requires closure evidence before replacing a saved IPFS collection with an HOA invoice', async () => {
  h.update.mockResolvedValue({ data: {} });
  const existing = { id: 'external', status: 'PRESENTED', billType: 'AGENCY', ipfsAmountFinanced: 10000 } as import('../lib/client').Quote;
  render(<CoverageForm kind="quote" accountId="a" carriers={[]} existing={existing} onSaved={() => {}} onCancel={() => {}} />);
  fireEvent.change(screen.getByLabelText('Client pays'), { target: { value: 'AGENCY' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  expect(h.update).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('IPFS closure reference'), { target: { value: 'Closed TEST-123' } });
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save changes' })));
  expect(h.update).toHaveBeenCalledWith(expect.objectContaining({ ipfsAmountFinanced: null, ipfsReleaseReference: 'Closed TEST-123' }));
});

it('routes pending-commission policy numbers through the handoff without offering a bypass',async()=>{
 h.update.mockResolvedValue({data:{id:'p'}});
 const existing={id:'p',accountId:'a',status:'ACTIVE',policyNumber:'BINDER'} as import('../lib/client').Policy;
 render(<CoverageForm kind="policy" accountId="a" carriers={[]} existing={existing} managedPolicyNumber onSaved={()=>{}} onCancel={()=>{}}/>);
 expect(screen.getByLabelText('Policy number')).toBeDisabled();expect(screen.getByText('Propose final policy number')).toBeVisible();
 await act(async()=>fireEvent.click(screen.getByRole('button',{name:'Save changes'})));
 expect(h.update).toHaveBeenCalled();expect(h.update.mock.calls[0][0]).not.toHaveProperty('policyNumber');
});

it.each([null,false,true])('keeps the reviewed liability basis on draft edits (%s)',async glClaimsMade=>{
 h.update.mockResolvedValue({data:{}});
 const glAggregateAppliesTo=glClaimsMade==null?null:'LOCATION';
 const quote={id:'gl',accountId:'a',status:'DRAFT',lines:['General Liability'],premium:3100,glEachOccurrence:2000000,glClaimsMade,glAggregateAppliesTo} as import('../lib/client').Quote;
 render(<CoverageForm compactHeader kind="quote" accountId="a" carriers={[]} existing={quote} onSaved={()=>{}} onCancel={()=>{}}/>);
 fireEvent.click(screen.getByRole('tab',{name:'Coverage terms'}));
 expect(screen.getByLabelText('GL coverage form')).toHaveValue(glClaimsMade==null?'':String(glClaimsMade));
 expect(screen.getByLabelText('Aggregate applies per')).toHaveValue(glAggregateAppliesTo??'');
 await act(async()=>fireEvent.click(screen.getByRole('button',{name:'Save changes'})));
 expect(h.update).toHaveBeenCalledWith(expect.objectContaining({glClaimsMade,glAggregateAppliesTo,glEachOccurrence:2000000}));
});

it('directs a quoted offer to the missing client payment route',async()=>{
 render(<CoverageForm compactHeader kind="quote" accountId="a" carriers={[]} existing={null} onSaved={()=>{}} onCancel={()=>{}}/>);
 fireEvent.change(screen.getByLabelText('Status'),{target:{value:'QUOTED'}});
 fireEvent.click(screen.getByRole('button',{name:'Save quote'}));
 expect(await screen.findByLabelText('Client pays')).toHaveAttribute('aria-invalid','true');
 expect(h.create).not.toHaveBeenCalled();
});

it('allows a reviewed split between carrier premium and a separate HOA fee',async()=>{
  h.create.mockResolvedValue({data:{}});
  render(<CoverageForm kind="quote" accountId="a" carriers={[]} existing={null} onSaved={()=>{}} onCancel={()=>{}} />);
  fireEvent.change(screen.getByLabelText('HOA broker fee ($)'),{target:{value:'175'}});
  expect(screen.getByRole('option', { name: 'Carrier billed + HOA fee only' })).toHaveValue('FEE_ONLY');
  fireEvent.change(screen.getByLabelText('Client pays'),{target:{value:'FEE_ONLY'}});
  expect(screen.getByText(/Invoice only the HOA broker fee/)).toBeVisible();
  await act(async()=>fireEvent.click(screen.getByRole('button',{name:'Save quote'})));
  expect(h.create).toHaveBeenCalledWith(expect.objectContaining({brokerFee:175,billType:'DIRECT',clientBillingSelected:true}));
});

it('uses the owner number action during pending setup and never sends the number in a coverage update', async () => {
  const policy = { id:'p', accountId:'a', policyNumber:'A-01', commissionSetupPending:true, updatedAt:'bound' } as import('../lib/client').Policy;
  h.update.mockResolvedValue({data:{}});
  h.sync.mockResolvedValueOnce({ok:true,policyUpdatedAt:'new'});
  const saved = vi.fn();
  const form = <CoverageForm kind="policy" accountId="a" carriers={[]} existing={policy} onSaved={vi.fn()} onCancel={vi.fn()} />;
  const view = render(form);
  expect(screen.getByLabelText('Policy number')).toBeDisabled();
  await act(async () => fireEvent.click(screen.getByRole('button', {name:'Save changes'})));
  expect(h.update.mock.calls[0][0]).not.toHaveProperty('policyNumber');
  view.rerender(<CoverageForm {...form.props} linkedNumberEdit={{policy,saved,refresh:vi.fn()}} />);
  fireEvent.change(screen.getByLabelText('Policy number'),{target:{value:'B-02'}});
  await act(async () => fireEvent.click(screen.getByRole('button',{name:'Save policy number'})));
  expect(h.sync).toHaveBeenCalledWith('updatePolicyNumber',{id:'p',accountId:'a',policyUpdatedAt:'bound',policyNumber:'B-02'});
  expect(saved).toHaveBeenCalledWith('B-02','new');
  expect(h.update).toHaveBeenCalledTimes(1);
});

it('saves the missing number once from Policies and keeps unrelated coverage edits open through a retry',async()=>{
  const policy={id:'bound-1',accountId:'a',commissionSnapshotId:'bound-1',policyNumber:'bound-1',updatedAt:'v1',effectiveDate:'2026-11-11',status:'ACTIVE'} as import('../lib/client').Policy;
  const saved=vi.fn(),refresh=vi.fn(),onSaved=vi.fn();
  const editor=(current:typeof policy)=><CoverageForm kind="policy" accountId="a" carriers={[]}
    existing={policy} linkedNumberEdit={{policy:current,saved,refresh}} onSaved={onSaved} onCancel={()=>{}}/>;
  const view=render(editor(policy));
  const number=screen.getByLabelText('Policy number');
  expect(number).toHaveValue('');
  expect(number).toHaveAttribute('placeholder','Policy number pending');
  fireEvent.change(screen.getByLabelText('Notes'),{target:{value:'Keep this edit'}});
  fireEvent.change(number,{target:{value:'BP99000001'}});
  expect(screen.getByRole('button',{name:'Save changes'})).toBeDisabled();
  h.sync.mockRejectedValueOnce(new Error('Temporary failure')).mockResolvedValueOnce({ok:true,policyUpdatedAt:'v2'});
  await act(async()=>fireEvent.click(screen.getByText('Save policy number')));
  expect(number).toHaveValue('BP99000001');
  expect(saved).not.toHaveBeenCalled();
  await act(async()=>fireEvent.click(screen.getByText('Retry number save')));
  expect(h.sync).toHaveBeenLastCalledWith('updatePolicyNumber',{id:'bound-1',accountId:'a',policyUpdatedAt:'v1',policyNumber:'BP99000001'});
  expect(saved).toHaveBeenCalledWith('BP99000001','v2');
  expect(h.update).not.toHaveBeenCalled();
  expect(onSaved).not.toHaveBeenCalled();
  view.rerender(editor({...policy,policyNumber:'BP99000001',updatedAt:'v2'}));
  expect(screen.getByText('Policy and commission tracking updated.')).toBeVisible();
  expect(screen.getByLabelText('Notes')).toHaveValue('Keep this edit');
  fireEvent.change(number,{target:{value:'draft'}});
  view.rerender(editor({...policy,policyNumber:'other',updatedAt:'v3'}));
  expect(number).toHaveValue('draft');
  expect(screen.getByText('Save policy number')).toBeDisabled();
  fireEvent.click(screen.getByText('Discard number edit'));
  expect(number).toHaveValue('other');
});
