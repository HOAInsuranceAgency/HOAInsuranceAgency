import {fireEvent,render,screen,waitFor} from '@testing-library/react';
import {beforeEach,expect,it,vi} from 'vitest';
import CommissionBatchIntake from './CommissionBatchIntake';
const h=vi.hoisted(()=>({action:vi.fn(),attach:vi.fn()}));
vi.mock('../lib/commissions',()=>({commissionWorkflowAction:h.action}));
vi.mock('../lib/commissionStatementAttachment',()=>({attachCommissionStatement:h.attach}));
vi.mock('../lib/commissionEditProtection',()=>({useCommissionUnsavedChanges:vi.fn()}));
beforeEach(()=>{vi.resetAllMocks();h.attach.mockImplementation(async(file:File)=>({key:'statements/'+file.name}));});
it('retains successful uploads and retries only failed files, then opens duplicate review directly',async()=>{
  let fail=true;const saved=vi.fn();
  h.action.mockImplementation(async(op,input)=>{
    if(op==='saveStatementIntake'){
      if(input.filename==='Carrier second.csv'&&fail)throw new Error('Temporary save failure');
      return {intakeId:input.filename==='Carrier second.csv'?'existing':input.id,duplicate:true};
    }
    throw new Error('Unexpected preparation for a duplicate');
  });
  render(<CommissionBatchIntake carriers={[{id:'c',name:'Carrier'} as any]} saved={saved} cancel={vi.fn()} onError={vi.fn()}/>);
  fireEvent.change(screen.getByLabelText('Statement files'),{target:{files:[new File(['one'],'Carrier first.csv'),new File(['two'],'Carrier second.csv')]}});
  await waitFor(()=>expect(screen.getByRole('button',{name:'Confirm file details & prepare statements'})).toBeEnabled());
  expect(screen.getByLabelText('Carrier for Carrier first.csv')).toHaveValue('c');
  fireEvent.click(screen.getByRole('button',{name:'Confirm file details & prepare statements'}));
  await screen.findByText('Temporary save failure');
  await waitFor(()=>expect(screen.getByRole('button',{name:'Confirm file details & prepare statements'})).toBeEnabled());
  expect(screen.getByRole('button',{name:'Continue existing review'})).toBeDisabled();
  fail=false;fireEvent.click(screen.getByRole('button',{name:'Confirm file details & prepare statements'}));
  await waitFor(()=>expect(screen.getAllByRole('button',{name:'Continue existing review'})).toHaveLength(2));
  expect(h.attach).toHaveBeenCalledTimes(2);expect(h.action).toHaveBeenCalledTimes(3);
  fireEvent.click(screen.getAllByRole('button',{name:'Continue existing review'})[1]);
  expect(saved).toHaveBeenCalledWith('existing');
});

it('fills the printed fields for review but requires a separate human upload confirmation',async()=>{
  h.action.mockResolvedValue({intakeId:'existing',duplicate:true});
  const input=new File(['Carrier,GNY\nStatement Date,11/30/2026\nStatement period,November 2026\nStatement #,ST-098\nStatement total,150.25\nPolicy,Amount\nABC,42.00'],'November.csv');
  render(<CommissionBatchIntake carriers={[{id:'c',name:'Greater New York'} as any]} saved={vi.fn()} cancel={vi.fn()} onError={vi.fn()}/>);
  fireEvent.change(screen.getByLabelText('Statement files'),{target:{files:[input]}});
  const confirm=screen.getByRole('button',{name:'Confirm file details & prepare statements'});
  await waitFor(()=>expect(confirm).toBeEnabled());
  expect(screen.getByLabelText('Carrier for November.csv')).toHaveValue('c');
  expect(screen.getByLabelText('Statement date')).toHaveValue('2026-11-30');
  expect(screen.getByLabelText('Statement period')).toHaveValue('November 2026');
  expect(screen.getByLabelText('Statement reference')).toHaveValue('ST-098');
  expect(screen.getByLabelText('Printed agency commission ($)')).toHaveValue('150.25');
  expect(h.attach).not.toHaveBeenCalled();
  expect(h.action).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Statement reference'),{target:{value:'ST-099'}});
  fireEvent.click(confirm);
  await waitFor(()=>expect(h.action).toHaveBeenCalledWith('saveStatementIntake',expect.objectContaining({
    carrierId:'c',statementPeriod:'November 2026',statementDate:'2026-11-30',reference:'ST-099',totalCents:15025})));
  expect(h.action).toHaveBeenCalledOnce();
});

it('starts a sequence with the new uploads in order and leaves duplicates out',async()=>{
  const saved=vi.fn();
  h.action.mockImplementation(async(op,input)=>op==='saveStatementIntake'?
    {intakeId:input.filename,duplicate:input.filename==='Carrier prior.csv'}:
    {intake:{id:input.id,version:1},rows:[]});
  render(<CommissionBatchIntake carriers={[{id:'c',name:'Carrier'} as any]} saved={saved} cancel={vi.fn()} onError={vi.fn()}/>);
  const names=['Carrier first.csv','Carrier prior.csv','Carrier second.csv'];
  fireEvent.change(screen.getByLabelText('Statement files'),{target:{files:names.map(name=>new File([name],name))}});
  const button=screen.getByRole('button',{name:'Confirm file details & prepare statements'});
  await waitFor(()=>expect(button).toBeEnabled());fireEvent.click(button);
  const next=await screen.findByRole('button',{name:'Review 2 new statements in sequence'});
  await waitFor(()=>expect(next).toBeEnabled());fireEvent.click(next);
  expect(saved).toHaveBeenCalledWith(names[0],[names[0],names[2]]);
});
