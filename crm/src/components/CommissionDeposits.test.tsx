import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { beforeEach, it, expect, vi } from 'vitest';
import {commissionPolicy} from '../test/commissionFixtures';
import CommissionDeposits from './CommissionDeposits';
import { CommissionWorkflowContext } from '../lib/commissionWorkflow';
import type { IntakeWorkspace, StatementIntake } from '../../../shared/commissionIntake';
import type { CommissionDeposit } from '../../../shared/commissionDeposits';
const h=vi.hoisted(()=>({action:vi.fn(),clean:vi.fn(),dirty:vi.fn()}));
vi.mock('../lib/commissions',()=>({commissionWorkflowAction:h.action}));
vi.mock('../lib/editProtection',()=>({useEditProtection:()=>({requestLeave:(fn:()=>void)=>fn()}),useUnsavedChanges:(dirty:boolean)=>{h.dirty(dirty);return {markClean:h.clean};}}));
const d:CommissionDeposit={id:'d',version:1,payor:'TEST Carrier',reference:'BANK-01',receivedOn:'2026-10-21',totalCents:150000,evidence:'TEST bank trace',status:'AWAITING_REMITTANCE',createdAt:'2026-10-21T12:00:00Z',createdBy:'owner'};
const s={id:'s',version:3,reference:'TEST-STMT',carrierId:'c',carrierName:'TEST Carrier',status:'OPEN',documentReceivedOn:'2026-10-23',totalCents:150000} as StatementIntake;
const props=()=>({workspace:{deposits:[d],intakes:[s],settlements:[],templates:[]} as IntakeWorkspace,carriers:[],refresh:vi.fn().mockResolvedValue(undefined),onError:vi.fn(),openStatement:vi.fn()});
beforeEach(()=>vi.resetAllMocks());
it('carries the sole exact balance into a proposal and saves only after confirmation',async()=>{
 const p=props();h.action.mockResolvedValue({ok:true});render(<CommissionDeposits {...p}/>);
 fireEvent.click(screen.getByRole('button',{name:'Review deposit'}));
 expect(screen.getByLabelText(/TEST-STMT.*unpaid/)).toHaveValue('$1,500.00');expect(h.action).not.toHaveBeenCalled();
 const confirm=screen.getByRole('button',{name:'Confirm remittance breakdown & use saved receipt'});expect(confirm).toBeEnabled();
 fireEvent.click(confirm);
 await waitFor(()=>expect(p.refresh).toHaveBeenCalled());
 expect(h.action).toHaveBeenCalledWith('matchCommissionDeposit',expect.objectContaining({id:'d',version:1,confirmed:true,allocations:[{intakeId:'s',version:3,amountCents:150000}]}));
 expect(screen.getByText(/Saved evidence: TEST bank trace/)).toBeInTheDocument();
});
it('requires a choice for competing balances and prevents over-allocation',()=>{
 const p=props();p.workspace.intakes.push({...s,id:'s2',reference:'TEST-STMT-2'});render(<CommissionDeposits {...p}/>);
 fireEvent.click(screen.getByRole('button',{name:'Review deposit'}));
 const confirm=screen.getByRole('button',{name:'Confirm remittance breakdown & use saved receipt'});expect(confirm).toBeDisabled();
 fireEvent.change(screen.getByLabelText(/TEST-STMT ·/),{target:{value:'1000'}});
 fireEvent.change(screen.getByLabelText(/TEST-STMT-2/),{target:{value:'600'}});
 expect(confirm).toBeDisabled();expect(screen.getByRole('alert')).toHaveTextContent('exceed');
 fireEvent.change(screen.getByLabelText(/TEST-STMT-2/),{target:{value:'500'}});expect(confirm).toBeEnabled();
});
it('opens a new deposit directly, formats currency, and resets confirmation on edits',async()=>{
 const p=props();h.action.mockResolvedValue({depositId:'saved'});render(<CommissionWorkflowContext.Provider value={{target:{tab:'statements',depositId:'new'},navigate:vi.fn()}}><CommissionDeposits {...p}/></CommissionWorkflowContext.Provider>);
 for(const [label,value] of [['Payor shown by bank','TEST Payor'],['Unique bank reference','TEST-NEW'],['Actual deposit date','2026-10-21'],['Deposit amount','1234.50'],['Bank receipt evidence','TEST trace']])fireEvent.change(screen.getByLabelText(label),{target:{value}});
 fireEvent.blur(screen.getByLabelText('Deposit amount'));expect(screen.getByLabelText('Deposit amount')).toHaveValue('$1,234.50');
 fireEvent.click(screen.getByLabelText(/I checked the actual bank/));fireEvent.change(screen.getByLabelText('Unique bank reference'),{target:{value:'TEST-NEW-2'}});expect(screen.getByRole('button',{name:'Save deposit for matching'})).toBeDisabled();
 fireEvent.click(screen.getByLabelText(/I checked the actual bank/));fireEvent.click(screen.getByRole('button',{name:'Save deposit for matching'}));
 await waitFor(()=>expect(h.action).toHaveBeenCalledWith('recordUnmatchedDeposit',expect.objectContaining({totalCents:123450,receivedOn:'2026-10-21',reference:'TEST-NEW-2',confirmed:true})));
});
it('requires a reason and fresh explicit confirmation to resolve without commission',async()=>{
 const p=props();h.action.mockResolvedValue({ok:true});render(<CommissionDeposits {...p}/>);fireEvent.click(screen.getByRole('button',{name:'Review deposit'}));
 fireEvent.change(screen.getByLabelText('Resolution'),{target:{value:'NO_EMPLOYEE_COMMISSION'}});const button=screen.getByRole('button',{name:'Save deposit resolution'});expect(button).toBeDisabled();
 fireEvent.change(screen.getByLabelText('Reason and supporting evidence'),{target:{value:'TEST reimbursement'}});fireEvent.click(screen.getByLabelText(/I confirm this resolution/));fireEvent.click(button);
 await waitFor(()=>expect(h.action).toHaveBeenCalledWith('resolveUnmatchedDeposit',expect.objectContaining({status:'NO_EMPLOYEE_COMMISSION',reason:'TEST reimbursement',confirmed:true})));
});
it('keeps an unmatched deposit visible when there are no valid statement candidates',()=>{
 const p=props();p.workspace.intakes=[];render(<CommissionDeposits {...p}/>);fireEvent.click(screen.getByRole('button',{name:'Review deposit'}));
 expect(screen.getByText(/Add the missing statements/)).toBeInTheDocument();expect(h.action).not.toHaveBeenCalled();
});

it('ranks a known bank description above an unrelated equal amount without hiding alternatives',async()=>{
  const p=props();
  p.workspace.intakes.push({...s,id:'s2',carrierId:'other',reference:'OTHER',carrierName:'Another'});
  render(<CommissionDeposits {...p} carriers={[{...commissionPolicy().carrierTerms,name:'Configured'}]} aliases={[{id:'c',version:1,names:['TEST Carrier']}]}/>);
  fireEvent.click(screen.getByRole('button',{name:'Review deposit'}));
  expect(screen.getByLabelText(/TEST-STMT.*Bank description matches/)).toHaveValue('$1,500.00');
  expect(screen.getByLabelText(/OTHER.*unpaid/)).toHaveValue('');
  expect(h.action).not.toHaveBeenCalled();
});

it('prepares the unique combined breakdown and never writes without confirmation',()=>{
  const p=props();
  p.workspace.intakes=[{...s,totalCents:25000},{...s,id:'b',reference:'SECOND',totalCents:125000},{...s,id:'c',reference:'THIRD',totalCents:20000}];
  render(<CommissionDeposits {...p}/>);
  fireEvent.click(screen.getByRole('button',{name:'Review deposit'}));
  expect(screen.getByRole('region',{name:'Suggested statement allocation'})).toHaveTextContent('Combined payment match');
  expect(screen.getByLabelText(/TEST-STMT.*unpaid/)).toHaveValue('$250.00');
  expect(screen.getByLabelText(/SECOND.*unpaid/)).toHaveValue('$1,250.00');
  expect(screen.getByLabelText(/THIRD.*unpaid/)).toHaveValue('');
  expect(h.dirty).toHaveBeenLastCalledWith(false);
  fireEvent.change(screen.getByLabelText(/SECOND.*unpaid/),{target:{value:'1000'}});
  expect(h.dirty).toHaveBeenLastCalledWith(true);
  expect(screen.getByLabelText(/TEST-STMT.*unpaid/)).toHaveValue('$250.00');
  expect(h.action).not.toHaveBeenCalled();
});
it('leaves competing full and split matches unselected',()=>{
  const p=props();
  p.workspace.intakes.push({...s,id:'two',reference:'SECOND',totalCents:100000},{...s,id:'three',reference:'THIRD',totalCents:50000});
  render(<CommissionDeposits {...p}/>);
  fireEvent.click(screen.getByRole('button',{name:'Review deposit'}));
  expect(screen.queryByRole('region',{name:'Suggested statement allocation'})).toBeNull();
  expect(screen.getByLabelText(/TEST-STMT.*unpaid/)).toHaveValue('');
});
