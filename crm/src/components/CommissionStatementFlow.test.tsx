import {beforeEach,expect,it,vi} from 'vitest';
import {fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {decemberExample} from '../../scripts/connected-commissions-preview/december-preview';
import type {CommissionOverview} from '../../../shared/commissions';
import {CommissionWorkflowContext} from '../lib/commissionWorkflow';
import CommissionMonthlyWorkspace from './CommissionMonthlyWorkspace';

const h=vi.hoisted(()=>({action:vi.fn()}));
vi.mock('../lib/commissions',()=>({commissionWorkflowAction:h.action,readCommissions:vi.fn()}));
vi.mock('../lib/commissionEditProtection',()=>({
  useCommissionUnsavedChanges:()=>({markClean:vi.fn()}),
  useEditProtection:()=>({requestLeave:(work:()=>void)=>work()}),
}));
vi.mock('./CommissionPayroll',()=>({default:()=>null}));
vi.mock('./CommissionReferenceField',()=>({default:()=>null}));
vi.mock('../lib/commissionStatementAttachment',()=>({attachCommissionStatement:vi.fn()}));
beforeEach(()=>{localStorage.clear();vi.clearAllMocks();});

function mount(scenario:string) {
  const fixture=decemberExample(scenario);
  const data={policies:fixture.policies,carriers:[],plans:[],batches:[],statements:[]} as CommissionOverview;
  let workspace=fixture.workspace;
  h.action.mockImplementation(async(op:string,input)=>{
    if(op==='commissionRunWorkspace') return structuredClone(workspace);
    if(op==='intakeWorkspace')return {intakes:workspace.sources.map(s=>s.intake),settlements:workspace.sources.flatMap(s=>s.settlements),templates:[],deposits:[]};
    if(op==='getStatementIntake')return structuredClone(workspace.sources.find(s=>s.intake.id===input.id));
    if(op==='getIntakeWorkingDraft')return {draft:null};
    if(op==='commissionRunReceiptChoices')return {choices:[]};
    if(op==='recordIntakeSettlement'){
      const paid=decemberExample('december').workspace;
      const source=paid.sources.find(s=>s.intake.id===input.id)!;
      source.intake.version++;
      source.settlements[0].reference=input.reference;
      source.settlements[0].evidence=input.evidence;
      workspace.sources=workspace.sources.map(s=>s.intake.id===input.id?source:s);
      workspace.preview={...paid.preview!,token:'payment-recorded'};
      return {ok:true};
    }
    return {ok:true};
  });
  render(<CommissionWorkflowContext.Provider value={{target:{tab:'run'},navigate:vi.fn()}}>
    <CommissionMonthlyWorkspace data={data} refresh={async()=>{}} denied={vi.fn()} renderPolicySetup={()=>null}/>
  </CommissionWorkflowContext.Provider>);
}

it.each([0,100])('reviews an agency-only payment from payroll with %i cents in the calculation',async employeeCents=>{
  const {workspace,policies}=decemberExample('checks');
  const source=workspace.sources.find(s=>s.intake.id==='e')!;
  const receipt=source.settlements[0];
  const data={policies,carriers:[],plans:[],batches:[],statements:[]} as CommissionOverview;
  h.action.mockImplementation(async(op,input)=>{
    if(op==='commissionRunWorkspace')return structuredClone(workspace);
    if(op==='intakeWorkspace')return {intakes:[source.intake],settlements:[receipt],templates:[],deposits:[]};
    if(op==='getStatementIntake')return structuredClone(source);
    if(op==='previewIntakeSettlement')return {token:'agency-preview',employeeCents,calculations:[]};
    if(op==='allocateIntakeSettlement'){
      Object.assign(receipt,{status:'POSTING',review:{token:input.previewToken},version:2,allocations:input.allocations});
    }
    if(op==='postIntakeSettlement'){
      Object.assign(receipt,{status:'POSTED',version:3,postedRows:['e1']});
      Object.assign(source.intake,{postedCents:71240,completedRows:1,version:3});
      source.rows[0].postedCents=71240;
      workspace.preview={...workspace.preview!,pendingCount:0,agencyOnlyByReceipt:[]};
      return {complete:true,postedRows:1,totalRows:1};
    }
    return {ok:true,draft:null};
  });
  render(<CommissionWorkflowContext.Provider value={{target:{tab:'run'},navigate:vi.fn()}}>
    <CommissionMonthlyWorkspace data={data} refresh={async()=>{}} denied={vi.fn()} renderPolicySetup={()=>null}/>
  </CommissionWorkflowContext.Provider>);
  expect(await screen.findByRole('heading',{name:'Finish agency-only receipts'})).toBeVisible();
  expect(screen.queryByText(/No employee earnings are ready/)).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Review agency-only receipt'}));
  const post=await screen.findByRole('button',{name:'Post agency-only receipt'});
  expect(post).toBeDisabled();
  expect(screen.queryByRole('button',{name:'Review monthly payroll'})).toBeNull();
  expect(h.action.mock.calls.some(([op])=>op==='allocateIntakeSettlement')).toBe(false);
  await waitFor(()=>expect(h.action).toHaveBeenCalledWith('previewIntakeSettlement',expect.anything()));
  fireEvent.click(screen.getByLabelText(/I verified the payment and allocation/));
  if(employeeCents){
    expect(await screen.findByText(/calculation differs from the agency-only/)).toBeVisible();
    expect(post).toBeDisabled();
    expect(h.action.mock.calls.some(([op])=>op==='allocateIntakeSettlement')).toBe(false);
  }else{
    await waitFor(()=>expect(post).toBeEnabled());
    fireEvent.click(post);
    expect(await screen.findByText(/No payroll approval is needed/)).toBeVisible();
    expect(h.action).toHaveBeenCalledWith('allocateIntakeSettlement',expect.objectContaining({
      confirmed:true,previewToken:'agency-preview',allocations:[{rowId:'e1',amountCents:71240}]}));
    expect(h.action.mock.calls.filter(([op])=>op==='postIntakeSettlement')).toHaveLength(1);
    expect(screen.getByRole('button',{name:'Return to payroll'})).toBeVisible();
  }
  expect(h.action.mock.calls.some(([op])=>['approveCommissionRun','recordIntakeSettlement','recordCommissionRunEvent'].includes(op))).toBe(false);
});

it('moves from bank follow-up to the verified statement impact and then the next outstanding statement',async()=>{
  mount('followup');
  const followup=await screen.findByRole('region',{name:'Carrier payment follow-up'});
  fireEvent.click(within(followup).getByRole('button',{name:'Check bank activity'}));
  await waitFor(()=>expect(h.action).toHaveBeenCalledWith('getStatementIntake',{id:'c'}));
  await within(screen.getByRole('region',{name:'Carrier statement inbox'})).findByRole('heading',{name:'Confirm carrier payment'});
  const before=await screen.findByRole('region',{name:'Statement payroll impact'});
  expect(before).toHaveTextContent('Awaiting actual payment');
  expect(before).toHaveTextContent('Employee earnings $0.00');
  fireEvent.change(screen.getByLabelText('Deposit / settlement reference'),{target:{value:'FICTIONAL-BANK'}});
  fireEvent.change(screen.getByLabelText('Actual commission receipt date'),{target:{value:'2026-12-18'}});
  fireEvent.change(screen.getByLabelText('Evidence type'),{target:{value:'ACH credit verified against bank activity'}});
  fireEvent.click(screen.getByLabelText(/I verified that this settlement/));
  fireEvent.click(screen.getByRole('button',{name:'Save payment & continue'}));
  await waitFor(()=>expect(screen.getByRole('region',{name:'Statement payroll impact'})).toHaveTextContent('Change since review began +$630.75'));
  const after=within(screen.getByRole('region',{name:'Statement payroll impact'}));
  fireEvent.click(after.getByText('Calculation by line (3)'));
  const table=after.getByRole('table',{name:'Statement commission lines'});
  expect(table).toHaveTextContent('$51.23');
  expect(table).toHaveTextContent('$36.22');
  expect(table).toHaveTextContent('$543.30');
  expect(h.action.mock.calls.filter(([op])=>op==='recordIntakeSettlement')).toHaveLength(1);
  fireEvent.click(after.getByRole('button',{name:/Open next statement · Vermont Mutual/}));
  expect(await screen.findByRole('heading',{name:'Vermont Mutual · November 2026'})).toBeVisible();
  expect(h.action.mock.calls.some(([op])=>op==='approveCommissionRun'||op==='postIntakeSettlement')).toBe(false);
});
