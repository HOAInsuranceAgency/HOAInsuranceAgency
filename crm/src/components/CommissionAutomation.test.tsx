import {render,screen,fireEvent,waitFor} from '@testing-library/react';
import {beforeEach,expect,it,vi} from 'vitest';
import {commissionPolicy} from '../test/commissionFixtures';
import type {StatementIntake} from '../../../shared/commissionIntake';
import type {CommissionDeposit} from '../../../shared/commissionDeposits';
import {CommissionNumberProposal} from './CommissionNumberProposal';
import {CommissionDepositMatch,savedDepositOptions} from './CommissionDepositMatch';

const h=vi.hoisted(()=>({action:vi.fn(),communication:vi.fn(),review:vi.fn(),refresh:vi.fn()}));
vi.mock('../lib/commissions',()=>({commissionWorkflowAction:h.action,reviewPolicyNumber:h.review}));
vi.mock('../lib/communications',()=>({communicationRequest:h.communication}));
vi.mock('../lib/commissionEditProtection',()=>({useCommissionUnsavedChanges:()=>({markClean:vi.fn()})}));
const policy={...commissionPolicy(),policyNumber:'bound-1'};
const deposit:CommissionDeposit={id:'d',version:3,reference:'bank-9',receivedOn:'2026-12-21',totalCents:50000,evidence:'Bank transaction 900',
  payor:'ACH Cedar Mutual 0123',createdAt:'now',createdBy:'owner',status:'AWAITING_REMITTANCE',allocations:[{intakeId:'other',settlementId:'first',amountCents:10000}]};
const data={carriers:[policy.carrierTerms],carrierAliases:[{id:'c',version:1,names:['Cedar Mutual']}]};
const intake={id:'s',version:2,carrierName:'Cedar Mutual',carrierId:'c'} as StatementIntake;
const run=async(work:()=>Promise<void>)=>{await work();return true;};

beforeEach(()=>{
  vi.resetAllMocks();
  h.action.mockResolvedValue({...policy,policyNumber:'',updatedAt:'v1',commissionSnapshotId:policy.id});
  h.communication.mockResolvedValue({handoffs:[],administrator:true});
});
async function beginNumber(){
  render(<CommissionNumberProposal policy={policy} number="AC-02312" reference="Statement 5" refresh={h.refresh} onError={vi.fn()}/>);
  fireEvent.click(screen.getByRole('button',{name:'Review missing policy number'}));
}
async function verifyNumber(button:string){
  expect(await screen.findByRole('button',{name:button})).toBeDisabled();
  fireEvent.change(screen.getByLabelText(/Issued policy/),{target:{value:'Binder 04'}});
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button',{name:button}));
  await waitFor(()=>expect(h.refresh).toHaveBeenCalledOnce());
}
it('routes an issued number into the existing handoff with evidence and a CRM revision before approval',async()=>{
  h.communication.mockResolvedValueOnce({administrator:true,handoffs:[{policyId:'p',version:5,tasks:[]}]});
  await beginNumber();
  await verifyNumber('Submit number for review');
  expect(h.communication).toHaveBeenLastCalledWith('updatePolicyHandoff',expect.objectContaining({
    action:'PROPOSE_POLICY_NUMBER',accountId:'a',policyId:'p',version:5,policyNumber:'AC-02312',
    missingNumberVersion:'v1',evidence:expect.stringContaining('Binder 04')}),true);
  expect(h.review).not.toHaveBeenCalled();
  expect(h.action).toHaveBeenCalledOnce();
});
it('does not replace an existing number or a different pending proposal',async()=>{
  h.communication.mockResolvedValueOnce({canApprovePolicyNumber:true,handoffs:[{policyId:'p',version:5,
    policyNumberChange:{proposedNumber:'AC-OTHER',policyVersion:'v1',status:'PENDING'}}]});
  await beginNumber();
  expect(await screen.findByRole('alert')).toHaveTextContent('different or older');
  expect(h.review).not.toHaveBeenCalled();
  expect(h.communication).toHaveBeenCalledOnce();
});
it('requires a separate approval of the same pending number and a current policy',async()=>{
  h.communication.mockResolvedValueOnce({canApprovePolicyNumber:true,handoffs:[{policyId:'p',version:6,
    policyNumberChange:{id:'request',proposedNumber:'AC-02312',policyVersion:'v1',status:'PENDING'}}]});
  await beginNumber();
  await verifyNumber('Approve & synchronize number');
  expect(h.review).toHaveBeenCalledWith(expect.objectContaining({decision:'APPROVE',version:6,requestId:'request',policyId:'p'}));
});
it('requires both record versions and verification for a legacy linked policy',async()=>{
  await beginNumber();
  await verifyNumber('Update linked policy number');
  expect(h.action).toHaveBeenLastCalledWith('updatePolicyNumber',expect.objectContaining({version:1,id:'p',policyUpdatedAt:'v1',missingOnly:true}));
});
it('uses the remaining saved deposit balance, highlights the cutoff and asks for fresh confirmation after edits',async()=>{
  const options=savedDepositOptions([deposit,{...deposit,id:'foreign',carrierId:'different'},{...deposit,id:'void',status:'VOID'}],'c',40000,data);
  expect(options).toHaveLength(1);expect(options[0].remaining).toBe(40000);
  render(<CommissionDepositMatch options={options} intake={intake} balance={40000} disabled={false} cutoff="2026-12-18" refresh={h.refresh} run={run}/>);
  expect(screen.getByText(/Bank transaction 900/)).toBeInTheDocument();
  expect(screen.getByText(/later payroll/)).toBeInTheDocument();
  const link=screen.getByRole('button',{name:'Link saved deposit'});
  expect(link).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.change(screen.getByLabelText(/Apply to this statement/),{target:{value:'250'}});
  expect(link).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox'));fireEvent.click(link);
  await waitFor(()=>expect(h.refresh).toHaveBeenCalledOnce());
  expect(h.action).toHaveBeenCalledOnce();
  expect(h.action).toHaveBeenCalledWith('matchCommissionDeposit',{id:'d',version:3,confirmed:true,requestId:expect.any(String),
    allocations:[{intakeId:'s',version:2,amountCents:25000}]});
});
it('leaves the deposit unselected if multiple payments match',()=>{
  const options=savedDepositOptions([deposit,{...deposit,id:'d2'}],'c',40000,data);
  render(<CommissionDepositMatch options={options} intake={intake} balance={40000} disabled={false} refresh={h.refresh} run={run}/>);
  expect(screen.getByRole('combobox')).toHaveValue('');
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(h.action).not.toHaveBeenCalled();
});
