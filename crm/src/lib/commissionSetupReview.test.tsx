import {useRef,useState} from 'react';
import {fireEvent,render,screen,waitFor} from '@testing-library/react';
import {expect,it,vi} from 'vitest';
import {CommissionSetupReviewContext,useCommissionSetupReview,useCommissionSetupStep,setupHistoryProblem} from './commissionSetupReview';
it('requires compatible history and dated classification before any queued saves',()=>{
  const dates={boundOn:'2026-08-26',rateDate:'2026-08-26'},periods=[{from:'2026-01-01'}];
  expect(setupHistoryProblem(dates,'NEW','',periods)).toMatch(/first bind/);
  expect(setupHistoryProblem(dates,'BOUND','2026-09-01',periods)).toMatch(/first bind/);
  expect(setupHistoryProblem(dates,'BOUND','2026-01-01',[{from:'2026-09-01'}])).toMatch(/cover/);
  expect(setupHistoryProblem(dates,'BOUND','2026-01-01',periods)).toBe('');
});
function Step({label,save}:{label:string;save:()=>Promise<unknown>}) {
  const form=useRef<HTMLFormElement>(null);
  const {locked}=useCommissionSetupStep(label,save,form);
  return <form ref={form}><fieldset disabled={locked}><label>{label}<input required defaultValue="Verified" /></label></fieldset></form>;
}
it('preserves a completed setup step and retries only the remaining writer',async()=>{
  const first=vi.fn().mockResolvedValue({ok:true}),second=vi.fn().mockRejectedValueOnce(new Error('Assignment unavailable')).mockResolvedValue({ok:true}),adopt=vi.fn();
  function Harness(){
    const coordinator=useCommissionSetupReview(),[error,setError]=useState('');
    return <CommissionSetupReviewContext.Provider value={coordinator}><Step label="Account history" save={first}/><Step label="Employee agreement" save={second}/><button onClick={()=>{void coordinator.run().then(()=>adopt()).catch(e=>setError(e.message));}}>Confirm facts</button><p>{error}</p></CommissionSetupReviewContext.Provider>;
  }
  render(<Harness/>);fireEvent.click(screen.getByRole('button',{name:'Confirm facts'}));
  await screen.findByText(/Earlier completed setup is saved and locked/);
  expect(screen.getByLabelText('Account history')).toBeDisabled();expect(screen.getByLabelText('Employee agreement')).toBeEnabled();
  expect(adopt).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'Confirm facts'}));await waitFor(()=>expect(adopt).toHaveBeenCalledTimes(1));
  expect(first).toHaveBeenCalledTimes(1);expect(second).toHaveBeenCalledTimes(2);
});
