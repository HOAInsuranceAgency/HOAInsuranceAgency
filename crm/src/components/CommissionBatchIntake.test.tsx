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
