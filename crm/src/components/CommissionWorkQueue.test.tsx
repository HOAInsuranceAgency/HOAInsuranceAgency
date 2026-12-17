import { act } from '@testing-library/react';
import { liveUpdates } from '../lib/liveUpdates';
import { render,screen,fireEvent,waitFor } from '@testing-library/react';
import { beforeEach,it,expect,vi } from 'vitest';
import type { CommissionOverview } from '../../../shared/commissions';
import CommissionWorkQueue from './CommissionWorkQueue';
import { CommissionWorkflowContext } from '../lib/commissionWorkflow';
const h=vi.hoisted(()=>({action:vi.fn()}));
vi.mock('../lib/commissions',()=>({commissionWorkflowAction:h.action}));
vi.mock('../lib/client',()=>({friendlyError:(e:Error)=>e.message}));
const data={policies:[],plans:[],carriers:[],batches:[],statements:[]} as CommissionOverview;
beforeEach(()=>vi.resetAllMocks());
it('puts received money affecting payroll ahead of older unpaid source review and opens the exact statement',async()=>{
 const old={id:'old',status:'OPEN',reference:'Older unpaid source',documentReceivedOn:'2026-10-01',rowCount:0,completedRows:0,needsReview:1};
 h.action.mockImplementation(async op=>op==='intakeWorkspace'?{intakes:[old,{...old,id:'paid',reference:'Received money',documentReceivedOn:'2026-11-10'}],settlements:[{id:'s',intakeId:'paid',status:'RECORDED',receivedOn:'2026-11-10'}]}:op==='payrollWorkspace'?{cycles:[{id:'2026-11',cutoff:'2026-11-12',status:'OPEN',preview:{blockers:[]}}]}:{departures:[],adjustments:[],earnings:[]});
 const navigate=vi.fn();
 render(<CommissionWorkflowContext.Provider value={{target:{tab:'queue'},navigate}}><CommissionWorkQueue data={data} onAccessDenied={vi.fn()}/></CommissionWorkflowContext.Provider>);
 const [first]=await screen.findAllByRole('button',{name:'Review source rows'});
 expect(screen.getByText('Received money').compareDocumentPosition(screen.getByText('Older unpaid source')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
 fireEvent.click(first);
 expect(navigate).toHaveBeenCalledWith({tab:'run',intakeId:'paid',cycleId:'2026-11',originTab:'queue'});
});
it('does not let a transient read failure hide a concurrent access denial',async()=>{
 h.action.mockImplementation(async op=>{throw new Error(op==='payrollWorkspace'?'Not authorized':'Temporary failure');});
 const denied=vi.fn();
 render(<CommissionWorkQueue data={data} onAccessDenied={denied}/>);
 await waitFor(()=>expect(denied).toHaveBeenCalled());
 expect(await screen.findByRole('alert')).toHaveTextContent('Not authorized');
 expect(screen.queryByRole('button',{name:'Review source rows'})).toBeNull();
});

it('keeps earlier reconciliation and approved unpaid payroll in the queue with exact destinations', async () => {
 h.action.mockImplementation(async op=>op==='intakeWorkspace'?{intakes:[],settlements:[]}:op==='payrollWorkspace'?{cycles:[{id:'approved',status:'APPROVED',cutoff:'2026-10-10',payDate:'2026-10-15',totalCents:15000,batchIds:[]}],deliveries:[],batches:[]}:{departures:[],adjustments:[],earnings:[]});
 const navigate=vi.fn();
 render(<CommissionWorkflowContext.Provider value={{target:{tab:'queue'},navigate}}><CommissionWorkQueue data={{...data,statements:[{id:'legacy',status:'DRAFT',reference:'Earlier received payment',receivedOn:'2026-10-09'} as CommissionOverview['statements'][number]]}} onAccessDenied={vi.fn()}/></CommissionWorkflowContext.Provider>);
 fireEvent.click(await screen.findByRole('button',{name:'Review reconciliation'}));
 expect(navigate).toHaveBeenLastCalledWith({tab:'statements',statementId:'legacy'});
 expect(screen.getByText('$150.00 employee payment remaining')).toBeInTheDocument();
 fireEvent.click(screen.getByRole('button',{name:'Review approved payroll'}));
 expect(navigate).toHaveBeenLastCalledWith({tab:'run',cycleId:'approved',originTab:'queue'});
});

it('labels a future cutoff as a scheduled wait instead of a reconciliation issue', async () => {
 h.action.mockImplementation(async op=>op==='intakeWorkspace'?{intakes:[],settlements:[]}:op==='payrollWorkspace'?{cycles:[{id:'future',status:'OPEN',cutoff:'2099-11-20',preview:{blockers:[]}}]}:{departures:[],adjustments:[],earnings:[]});
 const navigate=vi.fn();
 render(<CommissionWorkflowContext.Provider value={{target:{tab:'queue'},navigate}}><CommissionWorkQueue data={data} onAccessDenied={vi.fn()}/></CommissionWorkflowContext.Provider>);
 fireEvent.click(await screen.findByRole('button',{name:'Review payroll'}));
 expect(screen.getByText('Waiting for the 2099-11-20 receipt cutoff to end')).toBeInTheDocument();
 expect(screen.queryByText(/approval issues/)).toBeNull();
 expect(navigate).toHaveBeenCalledWith({tab:'run',cycleId:'future',originTab:'queue'});
});

it('refreshes remote work after an edit lock clears without replacing work during editing',async()=>{
 const stop=liveUpdates.start('review-test:OWNER');let release:(()=>void)|undefined;
 try {
  let reference='Original work';
  h.action.mockImplementation(async op=>op==='intakeWorkspace'?{intakes:[{id:'s',status:'OPEN',reference,documentReceivedOn:'2026-10-01',rowCount:0,completedRows:0,needsReview:1}],settlements:[]}:op==='payrollWorkspace'?{cycles:[]}:{departures:[],adjustments:[],earnings:[]});
  const view=render(<CommissionWorkQueue data={data} onAccessDenied={vi.fn()}/>);await screen.findByText('Original work');
  release=liveUpdates.acquireBlock('edit');reference='Updated by another Owner';
  act(()=>liveUpdates.invalidate(['OWNER']));
  await act(async()=>{await new Promise(r=>setTimeout(r,150));});
  expect(screen.queryByText('Updated by another Owner')).toBeNull();expect(screen.getByText('Original work')).toBeInTheDocument();
  act(()=>release!());release=undefined;await screen.findByText('Updated by another Owner');view.unmount();
 } finally {release?.();stop();}
});

it('distinguishes pending bank activity, partial receipts, saved payments and completed statements',async()=>{
  const base={status:'OPEN',rowCount:1,completedRows:0,needsReview:0,unmatched:0,totalCents:10000,rowTotalCents:10000,postedCents:0,documentReceivedOn:'2026-11-01'};
  const intakes=[
    {...base,id:'bank',reference:'Clearing',pendingBankActivity:{at:'2026-11-01'}},
    {...base,id:'partial',reference:'Part received',postedCents:2500},
    {...base,id:'saved',reference:'Already received'},
    {...base,id:'done',reference:'Already posted',postedCents:10000,completedRows:1},
  ];
  const settlements=['partial','saved'].map(intakeId=>({id:intakeId,intakeId,receivedOn:'2026-11-04',totalCents:10000,status:'RECORDED'}));
  const cycles=[{id:'supplement',cycleType:'OFF_CYCLE',cutoff:'2026-11-05',status:'OPEN'},
    {id:'regular',status:'OPEN',cutoff:'2026-11-15',preview:{entryCount:0,blockers:[]}}];
  h.action.mockImplementation(async op=>op==='intakeWorkspace'?{intakes,settlements,receiptTotals:{saved:10000,partial:5800}}:
    op==='payrollWorkspace'?{cycles}:{earnings:[],departures:[],adjustments:[]});
  const navigate=vi.fn();
  render(<CommissionWorkflowContext.Provider value={{target:{tab:'queue'},navigate}}><CommissionWorkQueue data={data} onAccessDenied={vi.fn()}/></CommissionWorkflowContext.Provider>);
  fireEvent.click(await screen.findByRole('button',{name:'Carrier payments (3)'}));
  expect(screen.queryByText('Already posted')).toBeNull();
  expect(screen.getByText(/\$42.00 remaining/)).toBeVisible();
  fireEvent.click(screen.getByRole('button',{name:'Review settlement'}));
  expect(navigate).toHaveBeenLastCalledWith({tab:'run',originTab:'queue',intakeId:'saved',cycleId:'regular'});
  fireEvent.click(screen.getByRole('button',{name:'Check bank activity'}));
  expect(navigate).toHaveBeenLastCalledWith({tab:'run',originTab:'queue',intakeId:'bank',intakeStep:2});
  fireEvent.change(screen.getByRole('searchbox'),{target:{value:'Clearing'}});
  expect(screen.getByText('1 of 5 items')).toBeVisible();
  fireEvent.click(screen.getByRole('button',{name:'Clear filters'}));
  expect(screen.queryByText(/Ready for your approval/)).toBeNull();
  expect(screen.getByText(/No earnings in this preview/)).toBeVisible();
});

it('keeps the last successful queue visible but pauses links after a failed refresh',async()=>{
  let failed=false;
  h.action.mockImplementation(async op=>{
    if(failed)throw Error('Connection interrupted');
    return op==='intakeWorkspace'?{intakes:[],settlements:[]}:op==='payrollWorkspace'?{cycles:[{status:'OPEN',cutoff:'2026-11-15',id:'month'}]}:{earnings:[],departures:[],adjustments:[]};
  });
  render(<CommissionWorkQueue data={data} onAccessDenied={vi.fn()}/>);
  const review=await screen.findByRole('button',{name:'Review payroll'});
  failed=true;
  fireEvent.click(screen.getByRole('button',{name:'Refresh work queue'}));
  expect(await screen.findByRole('alert')).toHaveTextContent('Updates paused');
  expect(review).toBeDisabled();
  failed=false;
  fireEvent.click(screen.getByRole('button',{name:'Refresh work queue'}));
  await waitFor(()=>expect(review).toBeEnabled());
});
