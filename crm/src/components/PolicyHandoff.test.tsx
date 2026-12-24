import {beforeEach,it,expect,vi} from 'vitest';
import {render,screen,within,fireEvent} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
const h=vi.hoisted(()=>({request:vi.fn(),review:vi.fn()}));
vi.mock('../lib/communications',()=>({communicationRequest:h.request}));
vi.mock('../lib/commissions',()=>({reviewPolicyNumber:h.review}));
vi.mock('../lib/client',()=>({friendlyError:(e:Error)=>e.message}));
import PolicyHandoffs from './PolicyHandoff';
let handoff:any;
beforeEach(()=>{vi.clearAllMocks();handoff={policyId:'p',ownerId:'rep',version:1,escalations:{policyCollection:'NONE',policyReview:'NONE',policyDelivery:'NONE'},tasks:[['policyCollection','Obtain issued policy'],['policyReview','Review policy and final number'],['policyDelivery','Deliver reviewed policy']].map(([id,label])=>({id,label,status:'OPEN',ownerId:'rep',backupIds:[],dueAt:'2027-01-01T22:00:00Z'}))};h.request.mockImplementation(async(op,input)=>{if(op==='handoffResources')return {policies:[],checkedAt:'2027-01-01T12:00:00Z'};if(op==='team')return {team:[{userId:'rep',name:'Alex Sales',enabled:true},{userId:'finance',name:'Morgan Finance',enabled:true}]};if(op==='policyHandoffs')return {handoffs:[structuredClone(handoff)],actorId:'rep'};if(input.action==='REQUEST_OWNER'){handoff.requestedOwnerId=input.userId;handoff.version++;return {version:handoff.version};}if(input.action==='REPORT_DISCREPANCY'){handoff.discrepancy={description:input.evidence,reportedBy:'rep'};handoff.tasks.push({id:'discrepancyTriage',label:'Resolve policy discrepancy',ownerId:'rep',backupIds:[],status:'OPEN',dueAt:'2027-01-01T22:00:00Z'});handoff.version++;return {version:handoff.version};}
const t=handoff.tasks.find((t:any)=>t.id===input.taskId);if(input.action==='TASK_RESPONSIBILITY'){t.requestedOwnerId=input.userId;t.backupIds=input.backupIds;handoff.version++;return {version:handoff.version};}t.status=input.status;t.evidence=input.evidence;handoff.version++;return {version:handoff.version};});});
it('keeps dependent tasks quiet until policy collection is completed',async()=>{
 render(<PolicyHandoffs accountId="a" policyNumbers={{p:'HOA-123'}}/>);
 expect(await screen.findByText(/HOA-123/)).toBeVisible();const review=screen.getByText('Review policy and final number').closest('tr')!;expect(within(review).getByRole('button',{name:'Update'})).toBeDisabled();
 const collection=screen.getByText('Obtain issued policy').closest('tr')!;await userEvent.click(within(collection).getByRole('button',{name:'Update'}));expect(screen.queryByLabelText(/Next follow-up/)).toBeNull();
 await userEvent.type(screen.getByLabelText('Document, delivery or follow-up reference'),'Policy PDF received from carrier');await userEvent.click(screen.getByRole('button',{name:'Save progress'}));
 expect(await screen.findByText('Complete')).toBeVisible();expect(within(screen.getByText('Review policy and final number').closest('tr')!).getByRole('button',{name:'Update'})).toBeEnabled();
});
it('shows a follow-up field only when waiting is selected',async()=>{
 render(<PolicyHandoffs accountId="a"/>);await screen.findByText('Obtain issued policy');await userEvent.click(within(screen.getByText('Obtain issued policy').closest('tr')!).getByRole('button',{name:'Update'}));
 await userEvent.selectOptions(screen.getByLabelText('Status'),'WAITING');expect(screen.getByLabelText(/Next follow-up/)).toBeVisible();expect(screen.getByRole('button',{name:'Save progress'})).toBeDisabled();await userEvent.selectOptions(screen.getByLabelText('Status'),'OPEN');expect(screen.queryByLabelText(/Next follow-up/)).toBeNull();
});

it('keeps the current owner visible while the requested teammate has not accepted',async()=>{
 render(<PolicyHandoffs accountId="a"/>);await userEvent.click(await screen.findByRole('button',{name:'Transfer ownership'}));await userEvent.selectOptions(screen.getByLabelText('New handoff owner'),'finance');await userEvent.click(screen.getByRole('button',{name:'Request handoff'}));
 expect(await screen.findByText('Awaiting Morgan Finance to accept. Alex Sales remains responsible.')).toBeVisible();expect(screen.queryByRole('button',{name:'Accept handoff'})).toBeNull();
});

it('lets the rep request a task owner and configure backups without transferring responsibility immediately',async()=>{
 render(<PolicyHandoffs accountId="a"/>);const collection=(await screen.findByText('Obtain issued policy')).closest('tr')!;
 await userEvent.click(within(collection).getByRole('button',{name:'Manage owner'}));await userEvent.selectOptions(screen.getByLabelText('Task owner'),'finance');
 await userEvent.click(screen.getByText(/Backup teammates/));await userEvent.click(screen.getByRole('checkbox',{name:'Morgan Finance'}));await userEvent.click(screen.getByRole('button',{name:'Save responsibility'}));
 expect(await screen.findByText(/Awaiting Morgan Finance/)).toBeVisible();expect(h.request).toHaveBeenCalledWith('updatePolicyHandoff',expect.objectContaining({action:'TASK_RESPONSIBILITY',taskId:'policyCollection',userId:'finance',backupIds:['finance']}),true);
 expect(within(screen.getByText('Obtain issued policy').closest('tr')!).getByText('Alex Sales')).toBeVisible();
});
it('shows discrepancy details only when reported and pauses review and delivery',async()=>{
 handoff.tasks[0].status='DONE';render(<PolicyHandoffs accountId="a"/>);await userEvent.click(await screen.findByRole('button',{name:'Report discrepancy'}));
 expect(screen.getByRole('button',{name:'Create resolution task'})).toBeDisabled();await userEvent.type(screen.getByLabelText('Discrepancy and carrier reference'),'Carrier issued the wrong deductible');await userEvent.click(screen.getByRole('button',{name:'Create resolution task'}));
 expect(await screen.findByText('Policy discrepancy — review and delivery paused')).toBeVisible();expect(screen.getByText('Resolve policy discrepancy')).toBeVisible();expect(within(screen.getByText('Review policy and final number').closest('tr')!).getByRole('button',{name:'Update'})).toBeDisabled();
});

it('keeps a number correction pending until a configured reviewer approves it',async()=>{
 handoff.tasks[0].status='DONE';handoff.policyNumberChange={id:'change',previousNumber:'TEMP',proposedNumber:'FINAL',status:'PENDING',evidence:'Carrier PDF'};
 const prior=h.request.getMockImplementation()!;h.request.mockImplementation(async(op,input)=>op==='policyHandoffs'?{handoffs:[structuredClone(handoff)],actorId:'rep',canApprovePolicyNumber:true}:prior(op,input));
 h.review.mockImplementation(async()=>{handoff.policyNumberChange.status='APPLIED';return {version:2};});
 render(<PolicyHandoffs accountId="a" policyNumbers={{p:'TEMP'}}/>);
 await userEvent.click(await screen.findByRole('button',{name:'Review policy number'}));
 expect(within(screen.getByText('Review policy and final number').closest('tr')!).getByRole('button',{name:'Update'})).toBeDisabled();
 await userEvent.type(screen.getByLabelText('Review evidence'),'Checked carrier-issued declarations');
 await userEvent.click(screen.getByRole('button',{name:'Approve & synchronize'}));
 expect(await screen.findByText('Policy number updated')).toBeVisible();
 expect(screen.getByText('FINAL',{selector:'strong'})).toBeVisible();
 expect(h.review).toHaveBeenCalledWith(expect.objectContaining({policyId:'p',requestId:'change',version:1,decision:'APPROVE',evidence:'Checked carrier-issued declarations'}));
});

it('keeps the pending label out of the input and explains what is needed before completion',async()=>{
  handoff.tasks[0].status='DONE';
  render(<PolicyHandoffs accountId="a" policyNumbers={{p:'Policy number pending'}}/>);
  const row=(await screen.findByText('Record the final policy number first')).closest('tr')!;
  await userEvent.click(within(row).getByRole('button',{name:'Update'}));
  expect(screen.getByRole('option',{name:'Complete'})).toBeDisabled();
  expect(screen.getByRole('option',{name:'Waiting'})).toBeEnabled();
  expect(screen.getByText(/Propose the final carrier number/)).toBeVisible();
  await userEvent.click(screen.getByRole('button',{name:'Cancel'}));
  await userEvent.click(screen.getByRole('button',{name:'Propose final policy number'}));
  const field=screen.getByLabelText('Carrier policy number');
  expect(field).toHaveValue('');
  expect(field).toHaveAttribute('placeholder','Policy number pending');
  fireEvent.change(screen.getByLabelText(/Issued policy or carrier/),{target:{value:'PDF 1'}});
  for(const value of ['Policy number pending','bound-key','p']){
    fireEvent.change(field,{target:{value}});
    expect(screen.getByRole('button',{name:'Submit for review'})).toBeDisabled();
  }
  fireEvent.change(field,{target:{value:'PL-27'}});
  expect(screen.getByRole('button',{name:'Submit for review'})).toBeEnabled();
});

it('keeps evidence after a failed return and restores proposal entry after retry',async()=>{
  handoff.policyNumberChange={id:'r',previousNumber:'',proposedNumber:'FINAL',status:'PENDING',evidence:'Page 1'};
  const prior=h.request.getMockImplementation()!;
  h.request.mockImplementation(async(op,input)=>op==='policyHandoffs'?{handoffs:[structuredClone(handoff)],actorId:'rep',canApprovePolicyNumber:true}:prior(op,input));
  h.review.mockRejectedValueOnce(new Error('Review failed')).mockImplementationOnce(async()=>{
    handoff.policyNumberChange.status='REJECTED';
    return {version:2};
  });
  render(<PolicyHandoffs accountId="a"/>);
  await userEvent.click(await screen.findByRole('button',{name:'Review policy number'}));
  const button=screen.getByRole('button',{name:'Return for correction'});
  expect(button).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Review evidence'),{target:{value:'Incorrect suffix'}});
  await userEvent.click(button);
  expect(await screen.findByRole('alert')).toHaveTextContent('Review failed');
  expect(screen.getByLabelText('Review evidence')).toHaveValue('Incorrect suffix');
  await userEvent.click(button);
  expect(h.review).toHaveBeenLastCalledWith({accountId:'a',policyId:'p',requestId:'r',version:1,evidence:'Incorrect suffix',decision:'REJECT'});
  expect(await screen.findByText('Policy number returned for correction')).toBeVisible();
  expect(screen.getByRole('button',{name:'Propose final policy number'})).toBeEnabled();
});

it('counts lost access only on outstanding tasks in both Policies totals', async () => {
  handoff.tasks[0].ownerId = 'former';
  handoff.tasks[1].ownerId = '';
  handoff.tasks[2].ownerId = 'former';
  handoff.tasks[2].status = 'DONE';
  const prior = h.request.getMockImplementation()!;
  h.request.mockImplementation(async (op, input) => op === 'policyHandoffs'
    ? { handoffs: [handoff], accountEligibleIds: ['rep'] }
    : prior(op, input));
  render(<PolicyHandoffs accountId="a"/>);
  expect(await screen.findByText('2 unassigned', { selector: 'strong' })).toBeVisible();
  expect(screen.getByText('2 unassigned', { selector: 'summary small' })).toBeVisible();
});

it('flags missing assignments and provisional targets before expanding a policy',async()=>{
  handoff.tasks[0].ownerId='';
  handoff.tasks[0].provisional=true;
  const prior=h.request.getMockImplementation()!;
  h.request.mockImplementation(async(op,input)=>op==='policyHandoffs'?{handoffs:[handoff,{...handoff,policyId:'p2'}],administrator:true}:prior(op,input));
  render(<PolicyHandoffs accountId="a"/>);
  expect(await screen.findByText('2 unassigned')).toBeVisible();
  expect(screen.getByText('Provisional dates')).toBeVisible();
  expect(screen.getByText(/Check the calendar period/)).toBeVisible();
  expect(screen.getAllByText('1 unassigned')).toHaveLength(2);
});


it('offers a retry rather than a false zero outstanding count when handoff cannot load', async () => {
 const normal=h.request.getMockImplementation()!;
 h.request.mockImplementation(async(op,input)=>{if(op==='policyHandoffs')throw new Error('Handoff unavailable');return normal(op,input);});
 render(<PolicyHandoffs accountId="a"/>);
 expect(await screen.findByRole('alert')).toHaveTextContent('Handoff unavailable');
 expect(screen.queryByText('0 outstanding')).toBeNull();
 h.request.mockImplementation(normal);
 await userEvent.click(screen.getByRole('button',{name:'Retry handoff'}));
 expect(await screen.findByText('Obtain issued policy')).toBeVisible();
});

it('focuses the task editor on opening and returns to its action on cancel',async()=>{
 render(<PolicyHandoffs accountId="a"/>);await screen.findByText('Obtain issued policy');
 const action=within(screen.getByText('Obtain issued policy').closest('tr')!).getByRole('button',{name:'Update'});
 await userEvent.click(action);
 expect(screen.getByRole('dialog',{name:'Policy handoff'})).toBeVisible();
 expect(screen.getByRole('heading',{name:'Obtain issued policy'})).toHaveFocus();
 expect(screen.getByRole('button',{name:'Save progress'})).toBeEnabled();
 await userEvent.selectOptions(screen.getByLabelText('Status'),'WAITING');
 expect(screen.getByLabelText('Status')).toHaveFocus();
 await userEvent.click(screen.getByRole('button',{name:'Cancel'}));
 expect(action).toHaveFocus();
});

it('retains waiting details and does not resubmit an unchanged missed carrier promise',async()=>{
 handoff.tasks[0]={...handoff.tasks[0],status:'WAITING',evidence:'Waiting for issued policy',nextFollowUpAt:'2099-01-02T16:30:00Z',carrierPromisedAt:'2020-01-01T16:30:00Z'};
 render(<PolicyHandoffs accountId="a"/>);await screen.findByText('Obtain issued policy');
 await userEvent.click(within(screen.getByText('Obtain issued policy').closest('tr')!).getByRole('button',{name:'Update'}));
 expect(screen.getByLabelText('Status')).toHaveValue('WAITING');
 const followUp=screen.getByLabelText(/Next follow-up/) as HTMLInputElement;
 expect(new Date(followUp.value).toISOString()).toBe('2099-01-02T16:30:00.000Z');
 expect((screen.getByLabelText(/Promised delivery/) as HTMLInputElement).value).not.toBe('');
 await userEvent.click(screen.getByRole('button',{name:'Save progress'}));
 const input=h.request.mock.calls.find(([op])=>op==='updatePolicyHandoff')![1];
 expect(input).toMatchObject({status:'WAITING',nextFollowUpAt:'2099-01-02T16:30:00.000Z',evidence:'Waiting for issued policy'});
 expect(input).not.toHaveProperty('carrierPromisedAt');
});
it('explains an expired follow-up without sending a task update or losing the draft',async()=>{
 handoff.tasks[0]={...handoff.tasks[0],status:'WAITING',evidence:'Carrier follow-up',nextFollowUpAt:'2020-01-01T16:30:00Z'};
 render(<PolicyHandoffs accountId="a"/>);await screen.findByText('Obtain issued policy');
 await userEvent.click(within(screen.getByText('Obtain issued policy').closest('tr')!).getByRole('button',{name:'Update'}));
 await userEvent.click(screen.getByRole('button',{name:'Save progress'}));
 expect(screen.getByRole('alert')).toHaveTextContent('Choose a future next follow-up');
 expect(h.request.mock.calls.some(([op])=>op==='updatePolicyHandoff')).toBe(false);
 expect(screen.getByLabelText('Document, delivery or follow-up reference')).toHaveValue('Carrier follow-up');
});

it('submits a revised carrier promise only when changed and retains the draft on failure',async()=>{
 handoff.tasks[0]={...handoff.tasks[0],status:'WAITING',evidence:'Updated carrier delivery',nextFollowUpAt:'2099-01-02T16:30:00Z',carrierPromisedAt:'2099-01-03T16:30:00Z'};
 const normal=h.request.getMockImplementation()!;h.request.mockImplementation(async(op,input)=>{if(op==='updatePolicyHandoff')throw new Error('Connection unavailable');return normal(op,input);});
 render(<PolicyHandoffs accountId="a"/>);await screen.findByText('Obtain issued policy');
 await userEvent.click(within(screen.getByText('Obtain issued policy').closest('tr')!).getByRole('button',{name:'Update'}));
 fireEvent.change(screen.getByLabelText(/Promised delivery/),{target:{value:'2099-01-04T12:45'}});
 await userEvent.click(screen.getByRole('button',{name:'Save progress'}));
 expect(await screen.findByRole('alert')).toHaveTextContent('Connection unavailable');
 expect(h.request).toHaveBeenCalledWith('updatePolicyHandoff',expect.objectContaining({status:'WAITING',carrierPromisedAt:new Date('2099-01-04T12:45').toISOString()}),true);
 expect(screen.getByLabelText(/Promised delivery/)).toHaveValue('2099-01-04T12:45');
 expect(screen.getByLabelText('Document, delivery or follow-up reference')).toHaveValue('Updated carrier delivery');
});

it('clears a failed task update error when canceling the editor',async()=>{
 const normal=h.request.getMockImplementation()!;h.request.mockImplementation(async(op,input)=>{if(op==='updatePolicyHandoff')throw new Error('Reviewed commission setup required');return normal(op,input);});
 render(<PolicyHandoffs accountId="a"/>);await screen.findByText('Obtain issued policy');
 await userEvent.click(within(screen.getByText('Obtain issued policy').closest('tr')!).getByRole('button',{name:'Update'}));
 await userEvent.type(screen.getByLabelText('Document, delivery or follow-up reference'),'Local reference');
 await userEvent.click(screen.getByRole('button',{name:'Save progress'}));
 expect(await screen.findByRole('alert')).toHaveTextContent('Reviewed commission setup required');
 await userEvent.click(screen.getByRole('button',{name:'Cancel'}));
 expect(screen.queryByRole('alert')).toBeNull();
});

it('records receipt before starting the binder clock and keeps confirmation separate from delivery',async()=>{
 handoff.tasks.unshift({id:'binderDelivery',label:'Deliver binder',ownerId:'rep',status:'OPEN',backupIds:[],awaitingStart:'BINDER_RECEIPT',dueAt:''});
 render(<PolicyHandoffs accountId="a"/>);
 await userEvent.click(await screen.findByRole('button',{name:'Binder received'}));
 expect(screen.getByLabelText(/Received at/)).toBeVisible();
 await userEvent.click(screen.getByRole('button',{name:/Confirm and start/}));
 expect(h.request).toHaveBeenCalledWith('updatePolicyHandoff',expect.objectContaining({action:'START_TASK',taskId:'binderDelivery',startedAt:expect.any(String)}),true);
});

it('shows payment terms and a failure instead of the old preparation target',async()=>{
  handoff.tasks=[{...handoff.tasks[0],id:'invoicePreparation',label:'Review payment issue',
    payment:{needsAttention:true,issuedAt:'2027-01-08T12:00:00Z'}}];
  render(<PolicyHandoffs accountId="a"/>);
  const action=within((await screen.findByText('Review payment issue')).closest('tr')!);
  expect(action.getByText('Check payment')).toBeVisible();
  expect(action.getByText('Due upon receipt')).toBeVisible();
});

it('allows a review backup to propose a number without transferring task ownership',async()=>{
  handoff.ownerId='other';
  for(const task of handoff.tasks)task.ownerId='other';
  handoff.tasks[1].backupIds=['rep'];
  render(<PolicyHandoffs accountId="a" policyNumbers={{p:'Policy number pending'}}/>);
  const propose=await screen.findByRole('button',{name:'Propose final policy number'});
  expect(screen.queryByRole('button',{name:'Manage owner'})).toBeNull();
  expect(screen.queryByRole('button',{name:'Transfer ownership'})).toBeNull();
  await userEvent.click(propose);
  expect(screen.getByLabelText('Carrier policy number')).toHaveValue('');
});
