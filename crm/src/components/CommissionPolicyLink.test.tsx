import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { CommissionAccount, CommissionOverview } from '../../../shared/commissions';
import { commissionPolicy } from '../test/commissionFixtures';
const h = vi.hoisted(() => ({list:vi.fn(),action:vi.fn(),team:vi.fn()}));
vi.mock('../lib/client', () => ({client:{models:{Policy:{list:h.list}}},friendlyError:(e:Error)=>e.message}));
vi.mock('../lib/commissions', () => ({commissionWorkflowAction:h.action}));
vi.mock('../lib/communications', () => ({communicationRequest:h.team}));
vi.mock('../lib/commissionEditProtection', () => ({useCommissionUnsavedChanges:()=>({markClean:vi.fn()})}));
vi.mock('./CommissionPlanSettings', () => ({default:()=>null}));
import CommissionPolicyLink from './CommissionPolicyLink';
import { AccountClassificationResource } from '../features/commissions/AccountClassifications';
const data={policies:[{...commissionPolicy(),policyNumber:'BIP-A123456-26-42'}],plans:[],carriers:[],batches:[],statements:[]} as unknown as CommissionOverview;
beforeEach(()=>vi.resetAllMocks());
function mount() {
  const adopted=vi.fn(),denied=vi.fn();
  render(<CommissionPolicyLink policyNumber="A123456 BIP" carrierId="c" data={data}
    refresh={vi.fn().mockResolvedValue(undefined)} adopted={adopted} denied={denied} renderAccountSetup={()=>null}/>);
  return {adopted,denied};
}
it('finds a later matching policy and leaves its selection to the reviewer', async () => {
  h.list.mockResolvedValueOnce({data:[],nextToken:'later'})
    .mockResolvedValueOnce({data:[{id:'p',policyNumber:'BIP-A123456-26-42',effectiveDate:'2026-08-28',expirationDate:'2027-08-28'}]});
  const {adopted}=mount();
  await screen.findByText('BIP-A123456-26-42');
  expect(h.list).toHaveBeenCalledTimes(2);
  expect(h.list).toHaveBeenLastCalledWith(expect.objectContaining({nextToken:'later',filter:{and:[
    {carrierId:{eq:'c'}},{or:[{policyNumber:{contains:'A123456 BIP'}},{policyNumber:{contains:'A123456'}}]}
  ]}}));
  expect(adopted).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'Use this policy'}));
  expect(adopted).toHaveBeenCalledWith('p');
  expect(h.action).not.toHaveBeenCalled();
});
it('directs pending binds to the setup queue instead of starting a second adoption', async () => {
  h.list.mockResolvedValue({data:[{id:'pending',policyNumber:'A123456',commissionSetupPending:true}]});
  const {adopted} = mount();
  expect(await screen.findByText(/Finish the original binding in Commission setup due/)).toBeVisible();
  expect(screen.queryByRole('button',{name:'Complete commission tracking'})).toBeNull();
  expect(adopted).not.toHaveBeenCalled();
});

it('invalidates private state when a later search page denies access', async () => {
  h.list.mockResolvedValueOnce({data:[],nextToken:'later'})
    .mockResolvedValueOnce({data:[],errors:[{message:'Access denied',errorType:'Unauthorized'}]});
  const {denied}=mount();
  await waitFor(()=>expect(denied).toHaveBeenCalled());
  expect(screen.queryByText(/No matching policy found/)).toBeNull();
  expect(screen.queryByRole('button',{name:'Use this policy'})).toBeNull();
});

const savedAccount = (): CommissionAccount => ({
  id: 'a', name: 'Cedar HOA', version: 2, firstBoundOn: '2026-01-01',
  bindingEvidence: 'Original agency binder',
  periods: [{ from: '2020-01-01', classification: 'GIM', evidence: 'Owner verified source' }],
});
async function mountTracking(classification = savedAccount()) {
  let account = classification;
  const adopted = vi.fn();
  h.list.mockResolvedValue({data:[{id:'old',policyNumber:'BIP-A123456-26-42',effectiveDate:'2026-08-28',expirationDate:'2027-08-28'}]});
  h.team.mockResolvedValue({team:[]});
  h.action.mockImplementation(async (operation, input) => {
    if (operation === 'policyIntakeContext') return {
      accountId:'a',accountName:'Cedar HOA',classification:account,suggestedProducerId:'producer',
      boundOn:'2026-08-26',effectiveDate:'2026-08-28',expirationDate:'2027-08-28',premium:10000,
      agencyRate:10,transaction:'NEW',updatedAt:'before',
    };
    if (operation === 'getAccountClassification') return {classification:account,accountName:account.name};
    if (operation === 'saveAccountClassification') {
      account = {...input,name:account.name,version:account.version + 1};
      return {ok:true};
    }
    if (operation === 'adoptPolicy') return {ok:true};
    throw new Error('Unexpected operation: ' + operation);
  });
  const trackingData = {...data,policies:[],plans:[{id:'producer',producerId:'producer',name:'Avery',version:1,terms:[{from:'2020-01-01',newBps:1000,renewalBps:500,agreement:'Signed agreement'}]}]};
  render(<CommissionPolicyLink policyNumber="A123456 BIP" carrierId="c" data={trackingData}
    refresh={vi.fn().mockResolvedValue(undefined)} adopted={adopted} denied={vi.fn()}
    renderAccountSetup={(id,saved)=><AccountClassificationResource id={id} onSaved={saved}/>}/>);
  fireEvent.click(await screen.findByRole('button',{name:'Complete commission tracking'}));
  await screen.findByText('Cedar HOA · commission classification');
  return {adopted};
}
const trackingSave = () => screen.getByRole('button',{name:'Confirm facts & use policy'});

it.each([
  {firstBoundOn:undefined,neverBound:true as const},
  {firstBoundOn:undefined},
  {firstBoundOn:'2026-09-01'},
])('opens account history for incomplete or conflicting historical setup: %j', async patch => {
  await mountTracking({...savedAccount(),...patch});
  expect(screen.getByText('Account eligibility & first bind history').closest('details')).toHaveAttribute('open');
  expect(screen.getByRole('combobox',{name:'Account classification 1'})).toHaveValue('GIM');
  expect(screen.queryByRole('checkbox',{name:/I verified the original producer/})).toBeNull();
  expect(h.action.mock.calls.some(([op])=>op==='adoptPolicy')).toBe(false);
});
it('saves missing account history and policy tracking with one explicit confirmation', async () => {
  await mountTracking({...savedAccount(),firstBoundOn:undefined,neverBound:true});
  fireEvent.click(screen.getByRole('checkbox',{name:'Correct existing policy details'}));
  fireEvent.change(screen.getByLabelText('Policy premium ($)'),{target:{value:'11000'}});
  fireEvent.change(screen.getByLabelText('Original account binding history'),{target:{value:'BOUND'}});
  expect(screen.getByLabelText('Account’s original first bind date')).toHaveValue('');
  fireEvent.change(screen.getByLabelText('Account’s original first bind date'),{target:{value:'2025-06-01'}});
  fireEvent.change(screen.getByLabelText('First-bind history reference'),{target:{value:'Original agency binder from 2025'}});
  expect(screen.queryByRole('button',{name:'Save classification'})).toBeNull();
  fireEvent.click(trackingSave());
  await waitFor(()=>expect(h.action).toHaveBeenCalledWith('adoptPolicy',expect.objectContaining({premium:'11000',confirmed:true})));
  expect(screen.getByLabelText('Policy premium ($)')).toHaveValue('11000');
  expect(h.action).toHaveBeenCalledWith('saveAccountClassification',expect.objectContaining({
    firstBoundOn:'2025-06-01',bindingEvidence:'Original agency binder from 2025',
    periods:savedAccount().periods,
  }));
});
it('keeps valid account history available and confirms receipt-only tracking for just the selected policy', async () => {
  const {adopted} = await mountTracking();
  expect(screen.getByText('Account eligibility & first bind history').closest('details')).not.toHaveAttribute('open');
  expect(trackingSave()).toBeEnabled();
  fireEvent.click(screen.getByRole('checkbox',{name:'Track this policy using actual receipts only'}));
  fireEvent.click(trackingSave());
  await waitFor(()=>expect(adopted).toHaveBeenCalledWith('old'));
  expect(h.action).toHaveBeenCalledWith('adoptPolicy',expect.objectContaining({
    policyId:'old',actualReceiptsOnly:true,confirmed:true,policyUpdatedAt:'before',
  }));
  expect(h.action.mock.calls.some(([op])=>op==='saveCarrier')).toBe(false);
});

it('allows an existing term to be selected by account even when the number search fails',async()=>{
  h.list.mockResolvedValue({data:[]});
  const {adopted}=mount();
  await screen.findByText(/No matching policy found/);
  fireEvent.click(screen.getByText('Find a tracked policy by account or term'));
  fireEvent.change(screen.getByLabelText('Account name or effective date'),{target:{value:data.policies[0].accountName}});
  fireEvent.click(screen.getByRole('button',{name:'Match this term'}));
  expect(adopted).toHaveBeenCalledWith(data.policies[0].id);
  expect(h.action).not.toHaveBeenCalled();
});

it('starts with the insured and effective date even with no policy number, and never creates duplicate tracking',async()=>{
  const current={...data.policies[0],accountName:'Cedar Trust',policyNumber:'bound-internal',effectiveDate:'2026-11-11'};
  const older={...current,id:'old',effectiveDate:'2025-11-11'};
  const adopted=vi.fn();
  h.list.mockResolvedValue({data:[
    {id:'linked',accountId:current.accountId,policyNumber:'bound-hidden',effectiveDate:'2026-11-11',commissionSnapshotId:'unavailable'},
    {id:'untouched',accountId:current.accountId,policyNumber:'P-12',effectiveDate:'2026-11-11',account:{name:'Cedar Trust'}},
  ]});
  render(<CommissionPolicyLink policyNumber="" carrierId="c" sourceContext={{insured:'Cedar Trust',effectiveDate:'2026-11-11'}}
    data={{...data,policies:[older,current]}} refresh={vi.fn()} adopted={adopted} denied={vi.fn()} renderAccountSetup={()=>null}/>);
  await screen.findByText(/Already linked/);
  expect(h.list).toHaveBeenCalledWith(expect.objectContaining({filter:{and:[
    {carrierId:{eq:'c'}},{or:[{effectiveDate:{eq:'2026-11-11'}},{accountId:{eq:current.accountId}}]}
  ]}}));
  expect(screen.getByLabelText('Account name or effective date')).toHaveValue('Cedar Trust');
  expect(screen.getByRole('button',{name:'Complete commission tracking'})).toBeEnabled();
  expect(screen.queryByText(/bound-hidden|bound-internal/)).toBeNull();
  const terms=screen.getAllByRole('button',{name:'Match this term'});
  expect(terms[1]).toBeDisabled();
  expect(adopted).not.toHaveBeenCalled();
  fireEvent.click(terms[0]);
  expect(adopted).toHaveBeenCalledWith(current.id);
  expect(h.action).not.toHaveBeenCalled();
});

it('refreshes a pending number in the open search and uses the original tracked term without creating another record',async()=>{
  const renderLookup=(number:string,adopted:(id:string)=>void)=>
    <CommissionPolicyLink policyNumber="BP99000001" sourceContext={{effectiveDate:'2026-11-11'}} carrierId="c"
      data={{...data,policies:[{...commissionPolicy(),id:'bound-1',policyNumber:number,effectiveDate:'2026-11-11'}]}}
      refresh={vi.fn()} adopted={adopted} denied={vi.fn()} renderAccountSetup={()=>null}/>;
  const crm={id:'bound-1',commissionSnapshotId:'bound-1',effectiveDate:'2026-11-11'};
  h.list.mockResolvedValueOnce({data:[crm]}).mockResolvedValue({data:[{...crm,policyNumber:'BP99000001'}]});
  const adopted=vi.fn();
  const view=render(renderLookup('bound-1',adopted));
  await screen.findByText('Policy number pending');
  view.rerender(renderLookup('bound-1',adopted));
  expect(h.list).toHaveBeenCalledTimes(1);
  view.rerender(renderLookup('BP99000001',adopted));
  await screen.findByText('BP99000001');
  expect(h.list).toHaveBeenCalledTimes(2);
  expect(adopted).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'Use this policy'}));
  expect(adopted).toHaveBeenCalledWith('bound-1');
  view.unmount();
  render(renderLookup('BP99000001',adopted));
  expect(await screen.findByText('BP99000001')).toBeVisible();
  expect(screen.queryByText('Complete commission tracking')).toBeNull();
  expect(h.action).not.toHaveBeenCalled();
});
