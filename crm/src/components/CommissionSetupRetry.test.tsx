import {useState,type ReactNode} from 'react';
import {fireEvent,render,screen,waitFor} from '@testing-library/react';
import {beforeEach,expect,it,vi} from 'vitest';
import {CommissionSetupReviewContext,CommissionSetupRequirementsContext,useCommissionSetupReview} from '../lib/commissionSetupReview';
const h=vi.hoisted(()=>({action:vi.fn()}));
vi.mock('../lib/commissions',()=>({commissionWorkflowAction:h.action}));
vi.mock('../lib/client',()=>({client:{},friendlyError:(e:Error)=>e.message}));
vi.mock('../lib/useLiveUpdates',()=>({useLiveUpdateBlock:()=>{}}));
vi.mock('../lib/commissionEditProtection',()=>({useCommissionUnsavedChanges:()=>({markClean:vi.fn()})}));
vi.mock('./CommissionReferenceField',()=>({default:({label,value,change}:{label:string;value:string;change:(v:string)=>void})=><label>{label}<input required value={value} onChange={e=>change(e.target.value)}/></label>}));
import {AssignmentForm} from './CommissionPlanSettings';
import {AccountClassificationEditor} from '../features/commissions/AccountClassifications';
beforeEach(()=>{vi.clearAllMocks();h.action.mockResolvedValue({ok:true});});
function Harness({children}:{children:ReactNode}){
  const coordinator=useCommissionSetupReview(),[rateDate,setDate]=useState('2026-08-01'),[error,setError]=useState('');
  return <CommissionSetupRequirementsContext.Provider value={{boundOn:'2026-08-01',rateDate}}><CommissionSetupReviewContext.Provider value={coordinator}>
    <label>Policy rate date<input value={rateDate} onChange={e=>setDate(e.target.value)}/></label>{children}
    <button onClick={()=>void coordinator.run().then(()=>{throw new Error('Policy tracking needs correction');}).catch(e=>setError(e.message))}>Confirm policy facts</button><p role="status">{error}</p>
  </CommissionSetupReviewContext.Provider></CommissionSetupRequirementsContext.Provider>;
}
it('unlocks a saved assignment for changed policy dates and retries using its saved version',async()=>{
  render(<Harness><AssignmentForm producerId="producer" name="Avery" definitions={[]} plan={{id:'producer',version:4,producerId:'producer',name:'Avery',terms:[{from:'2026-01-01',to:'2026-12-31',newBps:1000,renewalBps:500,agreement:'Signed employee agreement'}]}} refresh={vi.fn()} denied={vi.fn()}/></Harness>);
  fireEvent.click(screen.getByRole('button',{name:'Confirm policy facts'}));await screen.findByText('Policy tracking needs correction');
  expect(screen.getByLabelText('Assignment starts 1')).toBeDisabled();
  fireEvent.click(screen.getByRole('button',{name:'Confirm policy facts'}));await waitFor(()=>expect(h.action).toHaveBeenCalledTimes(1));
  fireEvent.change(screen.getByLabelText('Policy rate date'),{target:{value:'2027-01-01'}});
  expect(await screen.findByRole('alert')).toHaveTextContent('covering 2027-01-01');
  expect(screen.getByLabelText('Assignment starts 1')).toBeEnabled();
  fireEvent.click(screen.getByRole('button',{name:'Confirm policy facts'}));await screen.findByText(/Complete the highlighted/);expect(h.action).toHaveBeenCalledTimes(1);
  fireEvent.change(screen.getByLabelText('Assignment ends 1 (optional)'),{target:{value:'2027-12-31'}});
  fireEvent.click(screen.getByRole('button',{name:'Confirm policy facts'}));await waitFor(()=>expect(h.action).toHaveBeenCalledTimes(2));
  expect(h.action.mock.calls.map(c=>c[1].version)).toEqual([4,5]);
  expect(h.action.mock.calls[1][1].assignments[0]).toMatchObject({to:'2027-12-31'});
});
it('rechecks saved account facts after the selected policy dates change without losing the saved version',async()=>{
  render(<Harness><AccountClassificationEditor id="account" name="Cedar HOA" account={{id:'account',version:2,name:'Cedar HOA',firstBoundOn:'2026-01-01',bindingEvidence:'Original binder',periods:[{from:'2026-01-01',to:'2026-12-31',classification:'STANDARD',evidence:'Owner verified classification'}]}} refresh={vi.fn()}/></Harness>);
  fireEvent.click(screen.getByRole('button',{name:'Confirm policy facts'}));await screen.findByText('Policy tracking needs correction');
  expect(screen.getByLabelText('Account’s original first bind date')).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Policy rate date'),{target:{value:'2027-01-01'}});
  await screen.findByText('Account classification must cover 2027-01-01.');
  expect(screen.getByLabelText('Account’s original first bind date')).toBeEnabled();
  const end=screen.getByDisplayValue('2026-12-31');fireEvent.change(end,{target:{value:'2027-12-31'}});
  fireEvent.click(screen.getByRole('button',{name:'Confirm policy facts'}));await waitFor(()=>expect(h.action).toHaveBeenCalledTimes(2));
  expect(h.action.mock.calls.map(c=>c[1].version)).toEqual([2,3]);
});
