import {invalidateLiveUpdates} from '../test/liveUpdates';
import {beforeEach,expect,it,vi} from 'vitest';
import {act,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {suggestPayrollDates,type PayrollCycle} from '../../../shared/commissionPayroll';
import type {CommissionRunWorkspace} from '../../../shared/commissionRun';
import type {CommissionOverview} from '../../../shared/commissions';
import {commissionPolicy} from '../test/commissionFixtures';
import {decemberExample} from '../../scripts/connected-commissions-preview/december-preview';
const h=vi.hoisted(()=>({action:vi.fn(),denied:vi.fn()}));
vi.mock('../lib/commissions',()=>({commissionWorkflowAction:h.action,readCommissions:async()=>data}));
vi.mock('../lib/client',()=>({friendlyError:(e:Error)=>e.message}));
vi.mock('../lib/commissionEditProtection',()=>({useCommissionUnsavedChanges:vi.fn(),useEditProtection:()=>({requestLeave:(f:()=>void)=>f()})}));
vi.mock('./CommissionIntake',async()=>{const {useCommissionWorkflow}=await import('../lib/commissionWorkflow');return {default:({refreshLedger}:{refreshLedger:()=>Promise<void>})=>{const {target}=useCommissionWorkflow();return <><output aria-label="Statement destination">{JSON.stringify(target)}</output><button onClick={()=>void refreshLedger()}>Refresh source records</button></>;}};});
vi.mock('./CommissionPayroll',()=>({default:()=> <p>Calendar editor</p>}));
vi.mock('./CommissionReferenceField',()=>({default:({label,value,change}:{label:string;value:string;change:(v:string)=>void})=><label>{label}<input value={value} onChange={e=>change(e.target.value)}/></label>}));
import CommissionMonthlyWorkspace from './CommissionMonthlyWorkspace';
import {CommissionWorkflowContext} from '../lib/commissionWorkflow';
async function openHistory(){fireEvent.click(await screen.findByRole('button',{name:'History'}));return screen.findByLabelText('Payroll run');}
async function selectRun(id='2026-11'){await openHistory();fireEvent.change(screen.getByLabelText('Payroll run'),{target:{value:id}});}
let w:CommissionRunWorkspace;
const cycle=():PayrollCycle=>({...suggestPayrollDates('2026-11'),version:1,revision:1,status:'OPEN',batchIds:[],totalCents:0});
const data={policies:[commissionPolicy()]} as CommissionOverview;
const renderWorkspace=()=>act(async()=>{render(<CommissionMonthlyWorkspace data={data} refresh={async()=>{}} denied={h.denied} renderPolicySetup={()=>null}/>);});
beforeEach(()=>{
  vi.clearAllMocks();localStorage.clear();
  w={payroll:{owner:true,environment:'local',cycles:[cycle()],batches:[],deliveries:[],reports:[],settings:{id:'payroll',version:1,enabled:false,hrRecipient:'hr@example.invalid',reviewRecipient:'owner@example.invalid'}},sources:[],deposits:[],events:[],groups:[],
    preview:{cycleId:'2026-11',token:'first',totalCents:2400,agencyCents:15000,employees:[{id:'producer',name:'Avery',amountCents:2400}],calculations:[{policyId:'p',policyNumber:'POL-1',accountName:'Test HOA',reference:'Test statement',
      receivedOn:'2026-11-09',producerId:'producer',producerName:'Avery',agencyCents:15000,producerBps:1600,amountCents:2400}],issues:[],held:[],pendingCount:1}};
  h.action.mockImplementation(async(op:string)=>op==='commissionRunWorkspace'?structuredClone(w):op==='commissionRunReceiptChoices'?{choices:w.sources.flatMap(s=>s.settlements.map(r=>({...r,statementReference:s.intake.reference})))}:{ok:true});
});
it('uses the sole saved run and one explicit approval, without automatically downloading or sending',async()=>{
  await renderWorkspace();await screen.findByRole('button',{name:'Approve $24.00 & prepare payroll report'});
  await waitFor(()=>expect(h.action).toHaveBeenCalledWith('commissionRunWorkspace',{id:'2026-11',closeToday:false}));
  const approve=screen.getByRole('button',{name:'Approve $24.00 & prepare payroll report'});
  expect(screen.queryByRole('checkbox',{name:/I reviewed the employee/})).not.toBeInTheDocument();
  await waitFor(()=>expect(approve).toBeEnabled());
  fireEvent.click(approve);
  await waitFor(()=>expect(h.action).toHaveBeenCalledWith('approveCommissionRun',{id:'2026-11',token:'first',closeToday:false,confirmed:true}));
  expect(h.action.mock.calls.map(c=>c[0])).not.toContain('downloadPayrollCycle');
});
it('keeps payroll context fixed while its inline record is open',async()=>{
  await renderWorkspace();await screen.findByRole('button',{name:'Approve $24.00 & prepare payroll report'});
  fireEvent.click(screen.getByRole('button',{name:'Receive statement'}));
  expect(screen.getByRole('region',{name:'Statements & payments · this payroll workspace'})).toHaveFocus();
  expect(screen.queryByLabelText('Payroll run')).toBeNull();
  expect(screen.getByRole('button',{name:'History'})).toBeDisabled();
  expect(screen.queryByRole('button',{name:'Approve $24.00 & prepare payroll report'})).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Back to payroll'}));
  expect(screen.getByRole('button',{name:'History'})).toBeEnabled();
});
it('leaves multiple open runs for the Owner to choose',async()=>{
  w.payroll.cycles.push({...cycle(),id:'2026-12'});w.preview=undefined;
  await renderWorkspace();await screen.findByText('Choose a payroll run');
  expect(h.action.mock.calls.every(c=>c[0]!=='commissionRunWorkspace'||!c[1].id)).toBe(true);
  await selectRun('2026-12');
  await waitFor(()=>expect(h.action).toHaveBeenCalledWith('commissionRunWorkspace',{id:'2026-12',closeToday:false}));
});
it('shows changed totals and binds the existing final confirmation to the new records',async()=>{
  await renderWorkspace();await screen.findByRole('button',{name:'Approve $24.00 & prepare payroll report'});
  await waitFor(()=>expect(h.action).toHaveBeenCalledWith('commissionRunWorkspace',{id:'2026-11',closeToday:false}));
  fireEvent.click(await screen.findByRole('button',{name:'Receive statement'}));
  w.preview={...w.preview!,token:'second',totalCents:3000,employees:[{id:'producer',name:'Avery',amountCents:3000}],calculations:[{...w.preview!.calculations[0],amountCents:3000}]};
  fireEvent.click(screen.getByRole('button',{name:'Refresh source records'}));
  await screen.findByText('Review changes before continuing');
  expect(screen.getByText(/\$24.00 →/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'Back to payroll'}));
  fireEvent.click(screen.getByRole('button',{name:'Approve $30.00 & prepare payroll report'}));
  await waitFor(()=>expect(h.action).toHaveBeenCalledWith('approveCommissionRun',expect.objectContaining({token:'second'})));
});
function approved(){
  const c=w.payroll.cycles[0];c.status='APPROVED';c.totalCents=2400;c.batchIds=['b'];w.preview=undefined;
  w.payroll.batches=[{id:'b',version:1,cycleId:c.id,cycleRevision:1,producerId:'producer',producerName:'Avery',cutoff:c.cutoff,payDate:c.payDate,status:'APPROVED',totalCents:2400,lines:[]}];
  w.payroll.reports=[{id:'report',cycleId:c.id,revision:1,totalCents:2400,createdAt:'2026-11-21T12:00:00Z',createdBy:'owner',contentHash:'hash'}];
}
it('leaves a legacy email submission date blank and editable',async()=>{
  approved();w.payroll.deliveries=[{id:'legacy',version:2,cycleId:'2026-11',cycleRevision:1,reportType:'PAYROLL',status:'SENT',recipient:'hr@example.invalid',subject:'Payroll',text:'',createdAt:'2026-11-25T14:00:00Z',updatedAt:'2026-11-30T14:00:00Z',reportHash:'hash'}];
  await renderWorkspace();await selectRun();fireEvent.click(await screen.findByRole('button',{name:'Record actual submission'}));
  fireEvent.change(screen.getByLabelText('Existing submission evidence'),{target:{value:'legacy'}});
  expect(screen.getByLabelText('Actual submission date')).toHaveValue('');expect(screen.getByLabelText('Actual submission date')).toBeEnabled();
  expect(screen.getByRole('button',{name:'Confirm actual submission'})).toBeDisabled();
});
it('requires explicit HR resolution evidence before releasing a payroll hold',async()=>{
  approved();w.payroll.cycles[0].submittedOn='2026-11-25';w.payroll.cycles[0].reviewRequired='Documentation hold';
  await renderWorkspace();await selectRun();fireEvent.click(await screen.findByRole('button',{name:'Review and release payroll hold'}));
  const button=screen.getByRole('button',{name:'Confirm resolution and release hold'});expect(button).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Resolution and HR confirmation evidence'),{target:{value:'HR confirmed unchanged report'}});
  expect(button).toBeDisabled();fireEvent.click(screen.getByRole('checkbox',{name:/I resolved the review/}));fireEvent.click(button);
  await waitFor(()=>expect(h.action).toHaveBeenCalledWith('resolvePayrollHold',expect.objectContaining({id:'2026-11',reportHash:'hash',reason:'HR confirmed unchanged report',confirmed:true})));
});
it('confirms a missing original sent date inside the hold release without another submission step',async()=>{
  approved();w.payroll.cycles[0].reviewRequired='Documentation hold';
  w.payroll.deliveries=[{id:'2026-11:1:PAYROLL',version:2,cycleId:'2026-11',cycleRevision:1,reportType:'PAYROLL',status:'SENT',recipient:'hr@example.invalid',subject:'Payroll',text:'',createdAt:'2026-11-25T14:00:00Z',updatedAt:'2026-11-30T14:00:00Z',reportHash:'hash'}];
  await renderWorkspace();await selectRun();fireEvent.click(await screen.findByRole('button',{name:'Review and release payroll hold'}));
  const date=screen.getByLabelText('Actual report sent date'),button=screen.getByRole('button',{name:'Confirm resolution and release hold'});
  expect(date).toHaveValue('');
  fireEvent.change(screen.getByLabelText('Resolution and HR confirmation evidence'),{target:{value:'HR confirmed unchanged report'}});
  fireEvent.click(screen.getByRole('checkbox',{name:/I resolved the review/}));expect(button).toBeDisabled();
  fireEvent.change(date,{target:{value:'2026-11-25'}});expect(button).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox',{name:/I resolved the review/}));fireEvent.click(button);
  await waitFor(()=>expect(h.action).toHaveBeenCalledWith('resolvePayrollHold',expect.objectContaining({submissionDate:'2026-11-25',submissionDateConfirmed:true,confirmed:true})));
  expect(h.action.mock.calls.some(c=>c[0]==='recordCommissionRunEvent')).toBe(false);
});
it('does not default an actual payment date or amount from the schedule',async()=>{
  approved();await renderWorkspace();await selectRun();fireEvent.click(await screen.findByRole('button',{name:'Record employee payment'}));fireEvent.click(screen.getByRole('button',{name:'Enter an external confirmation manually'}));
  expect(screen.getByLabelText('Actual payment date')).toHaveValue('');
  expect(screen.getByLabelText('Amount actually paid ($)')).toHaveValue('');
  fireEvent.change(screen.getByLabelText('Actual payment date'),{target:{value:'2026-11-30'}});
  fireEvent.change(screen.getByLabelText('Amount actually paid ($)'),{target:{value:'24.00'}});
  fireEvent.change(screen.getByLabelText('Employee payment confirmation reference'),{target:{value:'Bank confirmation 41'}});
  fireEvent.click(screen.getByRole('button',{name:'Confirm actual employee payment'}));
  await waitFor(()=>expect(h.action).toHaveBeenCalledWith('recordCommissionRunEvent',expect.objectContaining({kind:'PAYMENT',occurredOn:'2026-11-30',amountCents:2400,reportHash:'hash',reference:'Bank confirmation 41'})));
});
it('carries an applicable sent report into submission without reentering its date',async()=>{
  approved();w.payroll.deliveries=[{id:'sent',version:2,cycleId:'2026-11',cycleRevision:1,reportType:'PAYROLL',status:'SENT',recipient:'hr@example.invalid',subject:'November payroll',text:'',sentAt:'2026-11-25T14:00:00Z',createdAt:'2026-11-25T14:00:00Z',updatedAt:'2026-11-30T14:01:00Z',reportHash:'hash'}];
  await renderWorkspace();await selectRun();fireEvent.click(await screen.findByRole('button',{name:'Record actual submission'}));
  fireEvent.change(screen.getByLabelText('Existing submission evidence'),{target:{value:'sent'}});
  expect(screen.getByLabelText('Actual submission date')).toHaveValue('2026-11-25');
  expect(screen.getByLabelText('Actual submission date')).toBeDisabled();
  fireEvent.click(screen.getByRole('button',{name:'Confirm actual submission'}));
  await waitFor(()=>expect(h.action).toHaveBeenCalledWith('recordCommissionRunEvent',expect.objectContaining({deliveryId:'sent',deliveryVersion:2,reportHash:'hash'})));
});
it('shows an invalid payment amount as a recoverable error',async()=>{
  approved();await renderWorkspace();await selectRun();fireEvent.click(await screen.findByRole('button',{name:'Record employee payment'}));fireEvent.click(screen.getByRole('button',{name:'Enter an external confirmation manually'}));
  fireEvent.change(screen.getByLabelText('Actual payment date'),{target:{value:'2026-11-30'}});
  fireEvent.change(screen.getByLabelText('Amount actually paid ($)'),{target:{value:'abc'}});
  fireEvent.change(screen.getByLabelText('Employee payment confirmation reference'),{target:{value:'Bank confirmation'}});
  fireEvent.click(screen.getByRole('button',{name:'Confirm actual employee payment'}));
  expect(screen.getByRole('alert')).toBeInTheDocument();
  expect(h.action.mock.calls.some(c=>c[0]==='recordCommissionRunEvent')).toBe(false);
});
it('fails closed on a rejected workspace read',async()=>{
  h.action.mockRejectedValue(new Error('Access denied'));await renderWorkspace();await screen.findByRole('alert');
  expect(screen.queryByText('Proposed employee commission')).not.toBeInTheDocument();
});
it('refreshes a rejected approval without automatically retrying the financial write',async()=>{
  h.action.mockImplementation(async(op:string,input:{id?:string})=>{
    if(op==='approveCommissionRun'){w.preview={...w.preview!,token:'changed'};throw new Error('The reviewed information changed. Compare the updated amounts and approve again.');}
    return {...structuredClone(w),preview:input.id?w.preview:undefined};
  });
  await renderWorkspace();
  const approve=await screen.findByRole('button',{name:'Approve $24.00 & prepare payroll report'});
  await waitFor(()=>expect(h.action).toHaveBeenCalledWith('commissionRunWorkspace',{id:'2026-11',closeToday:false}));
  await waitFor(()=>expect(approve).toBeEnabled());fireEvent.click(approve);
  await screen.findByText('Review changes before continuing');
  await waitFor(()=>expect(approve).toBeEnabled());
  expect(h.action.mock.calls.filter(([op])=>op==='approveCommissionRun')).toHaveLength(1);
  expect(screen.getByRole('alert')).toHaveTextContent('reviewed information changed');
});
it('keeps payment validation and server errors inside the dialog',async()=>{
  approved();await renderWorkspace();await selectRun();fireEvent.click(await screen.findByRole('button',{name:'Record employee payment'}));fireEvent.click(screen.getByRole('button',{name:'Enter an external confirmation manually'}));
  const dialog=screen.getByRole('region',{name:'Record actual employee payment'});
  fireEvent.change(screen.getByLabelText('Amount actually paid ($)'),{target:{value:'24.01'}});
  expect(within(dialog).getByRole('alert')).toHaveTextContent('remaining approved');
  expect(within(dialog).getByRole('button',{name:'Confirm actual employee payment'})).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Amount actually paid ($)'),{target:{value:'10'}});
  fireEvent.change(screen.getByLabelText('Actual payment date'),{target:{value:'2026-11-30'}});
  fireEvent.change(screen.getByLabelText('Employee payment confirmation reference'),{target:{value:'Duplicate evidence'}});
  h.action.mockImplementation(async(op:string)=>{if(op==='recordCommissionRunEvent')throw new Error('This evidence reference already records a different event.');return structuredClone(w);});
  fireEvent.click(within(dialog).getByRole('button',{name:'Confirm actual employee payment'}));
  expect(await within(dialog).findByRole('alert')).toHaveTextContent('different event');
  expect(screen.getByLabelText('Amount actually paid ($)')).toHaveValue('10');
});
it('offers unposted receipts directly and carries the selected run schedule',async()=>{
  w.sources=[{intake:{id:'source',reference:'Fictional statement'} as any,rows:[],settlements:[{id:'r',reference:'Fictional receipt',receivedOn:'2026-11-09',totalCents:15000,status:'RECORDED',statementIds:[]} as any]}];
  await renderWorkspace();await openHistory();fireEvent.click(screen.getByRole('button',{name:'Create a run from selected receipts'}));
  expect(screen.getByLabelText('Pay date')).toHaveValue('2026-11-27');
  fireEvent.click(await screen.findByRole('checkbox',{name:/Fictional statement/}));
  fireEvent.click(screen.getByRole('button',{name:'Review payroll for selected receipts'}));
  await waitFor(()=>expect(h.action).toHaveBeenCalledWith('createCommissionSourceRun',expect.objectContaining({settlementIds:['r'],payDate:'2026-11-27',cutoff:'2026-11-20',confirmed:true})));
});
it('displays approved adjustments without an invented rate formula and shows event types',async()=>{
  approved();w.payroll.batches[0].lines=[{policyId:'p',entryId:'a',source:'ADJUSTMENT',accountName:'Fictional HOA',policyNumber:'TEST',agencyCents:0,producerBps:0,amountCents:2400,explanation:'Reviewed correction',evidence:'Saved agreement'}];
  w.events=[{id:'event',version:1,cycleId:'2026-11',revision:1,eventType:'SUBMISSION',occurredOn:'2026-11-23',reference:'Fictional upload',amountCents:2400,reportHash:'hash',recordedAt:'2026-11-23T12:00:00Z',recordedBy:'owner'}];
  await renderWorkspace();await selectRun();
  expect(await screen.findByText('Approved adjustment')).toBeInTheDocument();
  expect(screen.getByText('Reviewed correction')).toBeInTheDocument();
  expect(screen.getByText('Payroll submitted')).toBeInTheDocument();
  expect(screen.queryByText('$0.00 × 0%')).toBeNull();
});
it('does not count unrelated unposted receipts as work for an earnings-only run',async()=>{
  w.payroll.cycles[0].selectedEarningKeys=['selected-earning'];
  w.preview!.pendingCount=0;
  w.sources=[{intake:{id:'outside',reference:'Outside statement'} as any,rows:[],settlements:[{id:'outside-receipt',status:'RECORDED',receivedOn:'2026-11-09',statementIds:[]} as any]}];
  await renderWorkspace();
  await waitFor(()=>expect(h.action).toHaveBeenCalledWith('commissionRunWorkspace',{id:'2026-11',closeToday:false}));
  fireEvent.click(screen.getByRole('button',{name:'1 Prepare'}));
  expect(screen.getByText('0 included')).toBeInTheDocument();
  expect(screen.queryByText('Finish these items before approval')).toBeNull();
  expect(screen.getByText('Outside this payroll (1 statement) · 0 awaiting payment')).toBeInTheDocument();
});

it('shows the approved agency receipt total separately from compensation adjustments',async()=>{
  approved();
  const line={policyId:'p',entryId:'receipt',policyNumber:'POL-1',accountName:'Cedar HOA',receivedOn:'2026-11-09',agencyCents:15000,producerBps:1600,amountCents:2400};
  w.payroll.batches[0].lines=[line,{...line,earningId:'extra',source:'ADJUSTMENT',agencyCents:0,amountCents:400}];
  w.payroll.batches[0].totalCents=2800;w.payroll.cycles[0].totalCents=2800;
  await renderWorkspace();await selectRun();
  await waitFor(()=>expect(screen.getByText('Receipts used for payroll').parentElement).toHaveTextContent('$150.00'));
  expect(screen.getByText('Employee earnings').parentElement).toHaveTextContent('$28.00');
});
it('routes flagged source values to the statement editor instead of clearing warnings with group confirmation',async()=>{
  w.sources=[{intake:{id:'source',version:1,carrierId:'c',carrierName:'Carrier',reference:'Fictional source',source:'statements/source',filename:'fictional.csv',fileHash:'hash',documentReceivedOn:'2026-11-09',totalCents:15000,status:'OPEN',rowCount:1,rowTotalCents:15000,postedCents:0,needsReview:1,unmatched:0,completedRows:0,createdAt:'2026-11-09T12:00:00Z',createdBy:'owner'},
    rows:[{id:'row',version:1,intakeId:'source',policyId:'p',policyNumber:'POL-1',lineRef:'line-1',effectiveDate:'',agencyCents:15000,transactionType:'RECEIPT',reviewStatus:'PENDING',note:'',postedCents:0,importIssue:'Invalid effective date: 02/30/26'}],
    settlements:[{id:'receipt',version:1,intakeId:'source',carrierId:'c',reference:'Fictional receipt',receivedOn:'2026-11-09',totalCents:15000,settlementType:'DEPOSIT',evidence:'Bank receipt',status:'RECORDED',allocations:[],postedRows:[],statementIds:[],createdAt:'2026-11-09T12:00:00Z',createdBy:'owner'}]}];
  w.groups=[{key:'group',carrierId:'c',token:'rows',rows:[{intakeId:'source',rowId:'row'}]}];
  await renderWorkspace();await screen.findByText(/Resolve import warnings in the statement editor/);
  await waitFor(()=>expect(screen.getByLabelText('Employee eligibility')).toBeEnabled());
  fireEvent.change(screen.getByLabelText('Employee eligibility'),{target:{value:'ELIGIBLE'}});
  expect(screen.getByRole('button',{name:'Confirm match & eligibility for 1 row'})).toBeDisabled();
  expect(screen.getByRole('alert')).toHaveTextContent('Invalid effective date: 02/30/26');
  fireEvent.click(screen.getByRole('button',{name:'Review source warning'}));
  expect(await screen.findByRole('button',{name:'Refresh source records'})).toBeInTheDocument();
  expect(h.action.mock.calls.some(([op])=>op==='reviewCommissionRowGroup')).toBe(false);
});

const receiptChoice=(id:string)=>({id,intakeId:'intake-'+id,statementReference:'Completed statement '+id,reference:'Unpaid receipt '+id,receivedOn:'2026-11-09',totalCents:10000,status:'POSTED' as const});
it.each(['no run selected','approved supplement'])('shows unrelated posted unpaid choices with %s and preserves selections across pages',async context=>{
  if(context==='no run selected'){w.payroll.cycles.push({...cycle(),id:'2026-12'});w.preview=undefined;}else{approved();w.payroll.cycles[0].submittedOn='2026-11-25';}
  h.action.mockImplementation(async(op:string,input:any)=>op==='commissionRunWorkspace'?structuredClone(w):op==='commissionRunReceiptChoices'?(input.cursor?{choices:[receiptChoice('two')]}:{choices:[receiptChoice('one')],cursor:'page-two'}):{ok:true,id:'selected-run'});
  await renderWorkspace();await openHistory();
  if(context==='approved supplement'){
    fireEvent.change(screen.getByLabelText('Payroll run'),{target:{value:'2026-11'}});
    await openHistory();fireEvent.click(await screen.findByRole('button',{name:'Add a supplemental run'}));
  }else fireEvent.click(screen.getByRole('button',{name:'Create a run from selected receipts'}));
  fireEvent.click(await screen.findByRole('checkbox',{name:/Completed statement one/}));
  fireEvent.click(screen.getByRole('button',{name:'Next receipt page'}));
  fireEvent.click(await screen.findByRole('checkbox',{name:/Completed statement two/}));
  expect(screen.getByRole('region',{name:'Selected receipts'})).toHaveTextContent('2 selected receipts');
  fireEvent.click(screen.getByRole('button',{name:'Previous receipt page'}));
  expect(await screen.findByRole('checkbox',{name:/Completed statement one/})).toBeChecked();
  expect(h.action.mock.calls.some(([op])=>op==='createCommissionSourceRun')).toBe(false);
  await waitFor(()=>expect(screen.getByRole('button',{name:'Review payroll for selected receipts'})).toBeEnabled());
  fireEvent.click(screen.getByRole('button',{name:'Review payroll for selected receipts'}));
  await waitFor(()=>expect(h.action).toHaveBeenCalledWith('createCommissionSourceRun',expect.objectContaining({settlementIds:['one','two'],confirmed:true})));
});
it('keeps empty pages navigable and fails closed with a retry when receipt choices cannot load',async()=>{
  let fail=false;
  h.action.mockImplementation(async(op:string,input:any)=>{
    if(op==='commissionRunWorkspace')return structuredClone(w);
    if(op==='commissionRunReceiptChoices'){if(fail)throw new Error('Receipt records could not be loaded');return input.cursor?{choices:[receiptChoice('last')]}:{choices:[],cursor:'more'};}
    return {ok:true};
  });
  await renderWorkspace();await openHistory();fireEvent.click(screen.getByRole('button',{name:'Create a run from selected receipts'}));
  await screen.findByText(/Continue to the next page/);
  fail=true;fireEvent.click(screen.getByRole('button',{name:'Next receipt page'}));
  expect(await within(screen.getByRole('region',{name:'Create payroll from selected receipts'})).findByRole('alert')).toHaveTextContent('Receipt records could not be loaded');
  expect(screen.queryByText(/No unpaid receipts on this page/)).not.toBeInTheDocument();
  expect(screen.getByRole('button',{name:'Review payroll for selected receipts'})).toBeDisabled();
  fail=false;fireEvent.click(screen.getByRole('button',{name:'Retry receipt choices'}));
  expect(await screen.findByRole('checkbox',{name:/Completed statement last/})).toBeEnabled();
  expect(h.action.mock.calls.some(([op])=>op==='createCommissionSourceRun')).toBe(false);
});
it('keeps run selection in History and uses stage navigation without a financial action',async()=>{
  await renderWorkspace();
  expect(screen.getAllByRole('heading',{level:1})).toHaveLength(1);
  expect(screen.queryByLabelText('Payroll run')).toBeNull();
  expect(screen.queryByText('History & administration')).toBeNull();
  expect(screen.getByRole('button',{name:'2 Review'})).toHaveAttribute('aria-current','step');
  fireEvent.click(screen.getByRole('button',{name:'1 Prepare'}));
  expect(screen.getByRole('heading',{name:'Statements & receipts'})).toBeVisible();
  expect(screen.queryByRole('button',{name:/Approve .* prepare payroll report/})).toBeNull();
  await openHistory();expect(screen.getByLabelText('Payroll run')).toHaveValue('2026-11');
  expect(h.action.mock.calls.every(([op])=>op==='commissionRunWorkspace')).toBe(true);
});
it('presents completed payroll without intake or approval controls and retains report access',async()=>{
  approved();w.payroll.cycles[0].status='PAID';w.payroll.cycles[0].submittedOn='2026-11-23';w.payroll.batches[0].status='PAID';
  await renderWorkspace();await selectRun();
  expect(await screen.findByRole('heading',{name:'This payroll is complete'})).toBeVisible();
  expect(screen.getByRole('button',{name:'3 Finish'})).toHaveAttribute('aria-current','step');
  expect(screen.getByRole('button',{name:'Download payroll report package'})).toBeVisible();
  expect(screen.queryByRole('button',{name:'Receive statement'})).toBeNull();
  expect(screen.queryByRole('button',{name:'Record employee payment'})).toBeNull();
  expect(screen.queryByRole('button',{name:/Approve .* prepare payroll report/})).toBeNull();
  expect(h.action.mock.calls.every(([op])=>op==='commissionRunWorkspace')).toBe(true);
});

it('opens a new statement directly with the selected payroll context',async()=>{
  await renderWorkspace();await screen.findByRole('button',{name:'Receive statement'});
  fireEvent.click(screen.getByRole('button',{name:'Receive statement'}));
  expect(JSON.parse(screen.getByLabelText('Statement destination').textContent!)).toMatchObject({tab:'statements',intakeId:'',newIntake:true,cycleId:'2026-11'});
});
it.each(['Record actual submission','Record employee payment'])('explains a missing report when opening %s and recovers after refresh',async name=>{
  approved();w.payroll.reports=[];
  await renderWorkspace();await selectRun();fireEvent.click(await screen.findByRole('button',{name}));
  expect(screen.getByRole('alert')).toHaveTextContent('saved report for this payroll revision is unavailable');
  expect(screen.queryByRole('button',{name:/Confirm actual/})).toBeNull();
  approved();fireEvent.click(screen.getByRole('button',{name:'Refresh payroll data'}));
  await waitFor(()=>expect(screen.queryByText(/saved report for this payroll revision is unavailable/)).toBeNull());
  expect(h.action.mock.calls.every(([op])=>op==='commissionRunWorkspace')).toBe(true);
});
it('keeps held payroll handoff actions unavailable while retaining hold recovery',async()=>{
  approved();w.payroll.cycles[0].reviewRequired='Check receipt evidence';
  await renderWorkspace();await selectRun();
  expect(await screen.findByRole('button',{name:'Record actual submission'})).toBeDisabled();
  expect(screen.getByRole('button',{name:'Record employee payment'})).toBeDisabled();
  expect(screen.getByRole('button',{name:'Review and release payroll hold'})).toBeEnabled();
});
it('shows held amounts and reasons in the final review before approval',async()=>{
  w.runState={id:'2026-11',version:1,holds:[{kind:'settlement',id:'held',sourceVersion:1,reference:'Receipt pending evidence',receivedOn:'2026-11-09',amountCents:12000,reason:'Awaiting remittance',heldAt:'2026-11-20T12:00:00Z',heldBy:'owner'}]};
  await renderWorkspace();await screen.findByRole('button',{name:'Approve $24.00 & prepare payroll report'});
  expect(screen.getByText('Held outside this payroll')).toBeVisible();
  expect(screen.getByText(/Receipt pending evidence · \$120.00/)).toBeVisible();
  expect(screen.getByText(/Awaiting remittance/)).toBeVisible();
});
it('never displays the prior run totals while another run loads',async()=>{
  w.payroll.cycles.push({...cycle(),id:'2026-12',payDate:'2026-12-11'});
  let finish:((value:CommissionRunWorkspace)=>void)|undefined;
  h.action.mockImplementation(async(op:string,input:any)=>{
    if(op!=='commissionRunWorkspace')return {ok:true};
    if(input.id==='2026-12')return new Promise<CommissionRunWorkspace>(resolve=>{finish=resolve;});
    return structuredClone(w);
  });
  await renderWorkspace();await selectRun();
  await screen.findByRole('button',{name:'Approve $24.00 & prepare payroll report'});
  await selectRun('2026-12');
  expect(screen.queryByText('Employee earnings')).toBeNull();
  expect(screen.getByRole('status')).toHaveTextContent('Preparing your commission workspace');
  const next=structuredClone(w);next.preview={...w.preview!,cycleId:'2026-12',totalCents:3000,employees:[{id:'producer',name:'Avery',amountCents:3000}],calculations:[{...w.preview!.calculations[0],amountCents:3000}]};
  await act(async()=>finish!(next));
  expect(await screen.findByRole('button',{name:'Approve $30.00 & prepare payroll report'})).toBeEnabled();
});
it('recovers from an unavailable saved run without clearing browser storage manually',async()=>{
  localStorage.setItem('audit:monthly-run',JSON.stringify('removed'));
  h.action.mockImplementation(async(op:string,input:any)=>{
    if(op==='commissionRunWorkspace'&&input.id==='removed')throw Error('Saved payroll run is unavailable');
    return structuredClone(w);
  });
  await act(async()=>{render(<CommissionWorkflowContext.Provider value={{target:{tab:'run'},navigate:vi.fn(),storageKey:'audit'}}><CommissionMonthlyWorkspace data={data} refresh={async()=>{}} denied={h.denied} renderPolicySetup={()=>null}/></CommissionWorkflowContext.Provider>);});
  fireEvent.click(await screen.findByRole('button',{name:'Choose another payroll'}));
  expect(await screen.findByLabelText('Payroll run')).toBeEnabled();
  expect(screen.queryByText('Saved payroll run is unavailable')).toBeNull();
});

it('labels full statement totals separately from receipt dates and does not invent missing totals',async()=>{
  w.sources=[{intake:{id:'source',carrierId:'c',carrierName:'Carrier',reference:'Statement with missing total',rowTotalCents:15000,needsReview:0} as any,rows:[],settlements:[{id:'receipt',status:'RECORDED',receivedOn:'2026-11-09',totalCents:7500,statementIds:[]} as any]}];
  await renderWorkspace();await screen.findByRole('button',{name:'Approve $24.00 & prepare payroll report'});
  fireEvent.click(screen.getByRole('button',{name:'1 Prepare'}));
  expect(screen.getByText('Statement total')).toBeVisible();
  expect(screen.getAllByText('Total needs review')).toHaveLength(2);
  expect(screen.getByText('Received Nov 9, 2026 · $75.00')).toBeVisible();
  fireEvent.click(screen.getByRole('button',{name:'Review statement'}));
  expect(JSON.parse(screen.getByLabelText('Statement destination').textContent!)).toMatchObject({intakeId:'source',newIntake:false,cycleId:'2026-11'});
});

it('shows payment balances only after payroll is approved',async()=>{
  await renderWorkspace();await screen.findByRole('button',{name:'Approve $24.00 & prepare payroll report'});
  const totals=screen.getByRole('table',{name:'Employee commission amounts'});
  expect(within(totals).getAllByRole('columnheader').map(h=>h.textContent)).toEqual(['Employee','Commission']);
  approved();fireEvent.click(screen.getByRole('button',{name:'Receive statement'}));
  fireEvent.click(screen.getByRole('button',{name:'Refresh source records'}));
  await screen.findByText('Approved employee amounts');
  fireEvent.click(screen.getByRole('button',{name:'Back to payroll'}));
  expect(screen.getByRole('columnheader',{name:'Paid'})).toBeVisible();
  expect(screen.getByRole('columnheader',{name:'Remaining'})).toBeVisible();
});

it('shows calendar setup failures inside History and allows an explicit retry',async()=>{
  w.payroll.cycles=[];w.preview=undefined;
  let attempts=0;
  h.action.mockImplementation(async(op:string)=>{
    if(op==='initializePayrollCalendar'){
      attempts++;
      if(attempts===1)throw new Error('Calendar setup failed. Try again.');
      w.payroll.cycles=[cycle()];
      return {ok:true};
    }
    return structuredClone(w);
  });
  await renderWorkspace();await openHistory();
  const history=screen.getByRole('region',{name:'Payroll history & linked records'});
  fireEvent.click(within(history).getByRole('button',{name:'Prepare monthly calendar'}));
  expect(await within(history).findByRole('alert')).toHaveTextContent('Calendar setup failed. Try again.');
  expect(attempts).toBe(1);
  fireEvent.click(within(history).getByRole('button',{name:'Prepare monthly calendar'}));
  await waitFor(()=>expect(attempts).toBe(2));
  await waitFor(()=>expect(within(history).queryByRole('alert')).not.toBeInTheDocument());
});

it('keeps the same focused eligibility selector during a refresh and records only the owner-written exception',async()=>{
  w.sources=[{intake:{id:'source',version:1,carrierId:'c',carrierName:'Carrier',reference:'Fictional source',source:'statements/source',filename:'fictional.csv',fileHash:'hash',documentReceivedOn:'2026-11-09',totalCents:15000,status:'OPEN',rowCount:1,rowTotalCents:15000,postedCents:0,needsReview:1,unmatched:0,completedRows:0,createdAt:'2026-11-09T12:00:00Z',createdBy:'owner'},
    rows:[{id:'row',version:1,intakeId:'source',policyId:'p',policyNumber:'POL-1',lineRef:'line-1',effectiveDate:'',agencyCents:15000,transactionType:'RECEIPT',reviewStatus:'PENDING',note:'',postedCents:0}],
    settlements:[{id:'receipt',version:1,intakeId:'source',carrierId:'c',reference:'Fictional receipt',receivedOn:'2026-11-09',totalCents:15000,settlementType:'DEPOSIT',evidence:'Bank receipt',status:'RECORDED',allocations:[],postedRows:[],statementIds:[],createdAt:'2026-11-09T12:00:00Z',createdBy:'owner'}]}];
  w.groups=[{key:'group',carrierId:'c',token:'rows',rows:[{intakeId:'source',rowId:'row'}]}];
  w.preview!.issues=[{message:'Choose employee eligibility for this receipt.',intakeId:'source',settlementId:'receipt',rowId:'row',rowVersion:1,field:'eligibility'}];
  await renderWorkspace();
  const field=await screen.findByLabelText('Employee eligibility');
  expect(screen.getByText(/If eligible ·/)).toHaveTextContent('$24.00');
  await waitFor(()=>expect(field).toBeEnabled());
  fireEvent.click(screen.getByRole('button',{name:'Choose employee eligibility'}));
  expect(field).toHaveFocus();
  let resume!: (value:CommissionRunWorkspace)=>void;
  const waiting=new Promise<CommissionRunWorkspace>(resolve=>{resume=resolve;});
  const started=vi.fn();
  h.action.mockImplementationOnce(()=>{started();return waiting;});
  await invalidateLiveUpdates(['OWNER']);
  expect(started).toHaveBeenCalledOnce();
  expect(field).toBeEnabled();
  expect(field).toHaveFocus();
  fireEvent.change(field,{target:{value:'OWNER_ONLY'}});
  await act(async()=>resume(structuredClone(w)));
  expect(screen.getByLabelText('Employee eligibility')).toBe(field);
  expect(field).toHaveValue('OWNER_ONLY');
  expect(screen.getByText(/Agency only · \$150.00/)).toHaveTextContent('$0.00 employee earnings');
  expect(screen.queryByRole('button',{name:'Complete missing facts & confirm these rows'})).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Confirm match & eligibility for 1 row'}));
  await waitFor(()=>expect(h.action).toHaveBeenCalledWith('reviewCommissionRowGroup',expect.objectContaining({
    reviewStatus:'INELIGIBLE',note:'Owner-written business. No employee commission.',policyId:'p',
  })));
  expect(h.action.mock.calls.filter(([op])=>op!=='commissionRunWorkspace')).toHaveLength(1);
});
it('shows a blocked receipt with its amount and opens the matching statement',async()=>{
  w.sources=[{intake:{id:'source',version:1,carrierId:'c',carrierName:'Carrier',reference:'Fictional source',source:'statements/source',filename:'fictional.csv',fileHash:'hash',documentReceivedOn:'2026-11-09',totalCents:15000,status:'OPEN',rowCount:1,rowTotalCents:15000,postedCents:0,needsReview:1,unmatched:0,completedRows:0,createdAt:'2026-11-09T12:00:00Z',createdBy:'owner'},
    rows:[{id:'row',version:1,intakeId:'source',policyId:'p',policyNumber:'POL-1',lineRef:'line-1',effectiveDate:'',agencyCents:15000,transactionType:'RECEIPT',reviewStatus:'PENDING',note:'',postedCents:0,importIssue:'Invalid effective date: 02/30/26'}],
    settlements:[{id:'receipt',version:1,intakeId:'source',carrierId:'c',reference:'Fictional receipt',receivedOn:'2026-11-09',totalCents:15000,settlementType:'DEPOSIT',evidence:'Bank receipt',status:'RECORDED',allocations:[],postedRows:[],statementIds:[],createdAt:'2026-11-09T12:00:00Z',createdBy:'owner'}]}];
  w.preview!.issues=[{message:'Check transaction reference line-1',intakeId:'source',settlementId:'receipt',rowId:'row',rowVersion:1,field:'reference'}];
  w.preview!.agencyCents=0;
  await renderWorkspace();
  const warning=await screen.findByRole('region',{name:'Receipts needing attention'});
  expect(warning).toHaveTextContent('$150.00');
  expect(within(warning).getByRole('button',{name:'Hold affected receipt'})).toBeEnabled();
  expect(screen.getAllByText('Check transaction reference line-1')).toHaveLength(1);
  expect(screen.getByText('Receipts used for payroll').parentElement).toHaveTextContent('$0.00');
  expect(screen.getByText('Carrier payments in scope').parentElement).toHaveTextContent('$150.00');
  expect(screen.getByRole('group',{name:'Receipt breakdown'})).toHaveTextContent('Needs review · $150.00');
  fireEvent.click(within(warning).getByRole('button',{name:'Review blocked receipt'}));
  expect(JSON.parse(screen.getByLabelText('Statement destination').textContent!)).toMatchObject({
    intakeId:'source',intakeStep:1,intakeRow:{id:'row',version:1,field:'reference'},
  });
});

it('shows the five December payments, each employee amount and the line rounding difference together',async()=>{
  w=decemberExample('december').workspace;
  await renderWorkspace();
  const table=await screen.findByRole('table',{name:'Payments and earnings by statement'});
  const statement=(name:RegExp)=>within(table).getByRole('row',{name});
  expect(statement(/CAIS/)).toHaveTextContent('$53.69');
  expect(statement(/Ryan Specialty/)).toHaveTextContent('$21.39');
  expect(statement(/Greater New York/)).toHaveTextContent('$630.75');
  expect(statement(/Travelers/)).toHaveTextContent('$83.92');
  expect(statement(/Vermont Mutual/)).toHaveTextContent(/Agency only · \$712\.40.*\$0\.00.*No employee commission/);
  expect(screen.getByText('Carrier payments in scope').parentElement).toHaveTextContent('$8,609.75');
  expect(screen.getByText('Receipts used for payroll').parentElement).toHaveTextContent('$7,897.35');
  expect(within(screen.getByRole('region',{name:'Statement breakdown'})).getByRole('note')).toHaveTextContent(/8 lines.*\$789\.75.*\$789\.74.*\$0\.01/);
});

it('resumes a blocked row from fresh payroll facts and never restores the issue after correction',async()=>{
  w=decemberExample('reference').workspace;
  const view=(owner:string)=>render(<CommissionWorkflowContext.Provider value={{target:{tab:'run'},navigate:vi.fn(),storageKey:owner}}>
    <CommissionMonthlyWorkspace data={data} refresh={async()=>{}} denied={h.denied} renderPolicySetup={()=>null}/>
  </CommissionWorkflowContext.Provider>);
  const first=view('first');
  await waitFor(()=>expect(h.action).toHaveBeenCalledWith('commissionRunWorkspace',{id:'2026-12',closeToday:false}));
  fireEvent.click(await screen.findByRole('button',{name:'Review blocked receipt'}));
  expect(await screen.findByLabelText('Statement destination')).toHaveTextContent('c2');
  await waitFor(()=>expect(JSON.parse(localStorage.getItem('first:recent-intake')!)).toEqual({id:'c',cycleId:'2026-12'}));
  first.unmount();

  const other=view('another');
  await screen.findByRole('button',{name:'Review blocked receipt'});
  expect(screen.queryByRole('button',{name:'Resume statement'})).toBeNull();
  other.unmount();

  const returning=view('first');
  fireEvent.click(await screen.findByRole('button',{name:'Resume statement'}));
  expect(JSON.parse(screen.getByLabelText('Statement destination').textContent!)).toMatchObject({
    intakeId:'c',intakeStep:1,intakeRow:{id:'c2',version:1,field:'reference'},
  });
  returning.unmount();

  w=decemberExample('december').workspace;
  view('first');
  fireEvent.click(await screen.findByRole('button',{name:'Resume statement'}));
  const corrected=JSON.parse(screen.getByLabelText('Statement destination').textContent!);
  expect(corrected.intakeId).toBe('c');
  expect(corrected.intakeRow).toBeUndefined();
  expect(corrected.intakeStep).toBeUndefined();
});

it('opens payroll policy lookup before eligibility and returns to the group for an explicit decision',async()=>{
  w.sources=[{intake:{id:'source',version:1,carrierId:'c',carrierName:'Carrier',reference:'Fictional source',source:'statements/source',filename:'fictional.csv',fileHash:'hash',documentReceivedOn:'2026-11-09',totalCents:15000,status:'OPEN',rowCount:1,rowTotalCents:15000,postedCents:0,needsReview:1,unmatched:0,completedRows:0,createdAt:'2026-11-09T12:00:00Z',createdBy:'owner'},
    rows:[{id:'row',version:1,intakeId:'source',policyId:'',policyNumber:'STMT-1',sourceDetails:{insured:'Cedar Hill'},lineRef:'line-1',effectiveDate:'2026-01-01',agencyCents:15000,transactionType:'RECEIPT',reviewStatus:'PENDING',note:'',postedCents:0}],
    settlements:[{id:'receipt',version:1,intakeId:'source',carrierId:'c',reference:'Fictional receipt',receivedOn:'2026-11-09',totalCents:15000,settlementType:'DEPOSIT',evidence:'Bank receipt',status:'RECORDED',allocations:[],postedRows:[],statementIds:[],createdAt:'2026-11-09T12:00:00Z',createdBy:'owner'}]}];
  w.groups=[{key:'group',carrierId:'c',token:'rows',rows:[{intakeId:'source',rowId:'row'}]}];
  await act(async()=>{render(<CommissionMonthlyWorkspace data={data} refresh={async()=>{}} denied={h.denied}
    renderPolicySetup={(_number,_carrier,select,context)=><button onClick={()=>select('p')}>Select {context?.insured} {context?.effectiveDate}</button>}/>);});
  const button=await screen.findByRole('button',{name:'Find in CRM / add tracking'});
  button.focus();
  fireEvent.click(button);
  const dialog=screen.getByRole('dialog',{name:'Find in CRM / add tracking'});
  expect(dialog).toHaveTextContent('$150.00');
  fireEvent.click(within(dialog).getByRole('button',{name:'Select Cedar Hill 2026-01-01'}));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(button).toHaveFocus();
  expect(screen.getByLabelText('Policy and term')).toHaveValue('p');
  expect(screen.getByLabelText('Employee eligibility')).toHaveValue('');
  expect(h.action.mock.calls.some(([op])=>op==='reviewCommissionRowGroup'||op==='approveCommissionRun')).toBe(false);
});

it('reads the earlier receipt only on demand and keeps its amount out of the current run',async()=>{
  const example=decemberExample('reference');
  w=example.workspace;
  h.action.mockImplementation(async(op:string)=>op==='commissionRunWorkspace'?structuredClone(w):
    op==='getStatementIntake'?structuredClone(example.prior):{choices:[]});
  await act(async()=>{render(<CommissionMonthlyWorkspace data={{...data,policies:example.policies}} refresh={async()=>{}} denied={h.denied} renderPolicySetup={()=>null}/>);});
  const compare=await screen.findByRole('button',{name:'Compare source rows'});
  expect(h.action.mock.calls.some(([op])=>op==='getStatementIntake')).toBe(false);
  fireEvent.click(compare);
  const dialog=await screen.findByRole('dialog',{name:'Compare transaction references'});
  await within(dialog).findByText('Matching line');
  expect(h.action).toHaveBeenCalledWith('getStatementIntake',{id:'prior'});
  expect(dialog).toHaveTextContent('$362.18');
  expect(dialog).toHaveTextContent('$213.00');
  expect(dialog).toHaveTextContent('2026-10-31');
  expect(dialog).toHaveTextContent('TEST-C2');
  fireEvent.click(within(dialog).getByRole('button',{name:'Open matching statement'}));
  expect(await screen.findByLabelText('Statement destination')).toHaveTextContent('prior');
  expect(w.preview!.totalCents).toBe(15900);
  expect(h.action.mock.calls.some(([op])=>['saveIntakeRows','recordIntakeSettlement','approveCommissionRun'].includes(op))).toBe(false);
});

it('separates pending bank activity and unpaid statements from payroll, and shows only the balance of a partial payment',async()=>{
  w=decemberExample('followup').workspace;
  const partial=w.sources.find(s=>s.intake.id==='a')!;
  partial.settlements[0].totalCents-=1200;
  await renderWorkspace();
  const queue=await screen.findByRole('region',{name:'Carrier payment follow-up'});
  expect(queue).toHaveTextContent(/Partial payment.*\$12.00/);
  expect(queue).toHaveTextContent(/Greater New York.*Bank activity pending.*\$6,307.45/);
  expect(queue).toHaveTextContent(/Vermont Mutual.*Awaiting payment.*\$712.40/);
  expect(screen.getByText('Carrier payments in scope').parentElement).toHaveTextContent('$1,577.90');
  expect(within(queue).getByRole('button',{name:'Check bank activity'})).toBeEnabled();
});

it('pauses approval when one employee total differs from the calculated lines even if the header is unchanged',async()=>{
  w=decemberExample('december').workspace;
  w.preview!.calculations[0].amountCents++;
  await renderWorkspace();
  expect(await screen.findByRole('alert')).toHaveTextContent('difference between the calculation lines and the employee report');
  fireEvent.click(screen.getByRole('button',{name:'2 Review'}));
  expect(screen.getByRole('button',{name:/Approve .*prepare payroll report/})).toBeDisabled();
  expect(h.action.mock.calls.some(([op])=>op==='approveCommissionRun')).toBe(false);
});

it('routes a cutoff blocker directly to schedules without editing payroll or starting a new run',async()=>{
  w.preview!.issues=[{message:'The receipt cutoff has not passed.',action:'schedule'}];
  const navigate=vi.fn();
  render(<CommissionWorkflowContext.Provider value={{target:{tab:'run'},navigate}}>
    <CommissionMonthlyWorkspace data={data} refresh={async()=>{}} denied={h.denied} renderPolicySetup={()=>null}/>
  </CommissionWorkflowContext.Provider>);
  const link=await screen.findByRole('button',{name:'View payroll schedule'});
  expect(link.parentElement).toHaveTextContent('The receipt cutoff has not passed.');
  fireEvent.click(link);
  expect(navigate).toHaveBeenCalledWith(expect.objectContaining({
    tab:'settings',cycleId:'2026-11',settingsSection:'commission-payroll-schedules',payrollPhase:'prepare',
  }));
  expect(h.action.mock.calls.every(([op])=>op==='commissionRunWorkspace')).toBe(true);
});

it('offers each open month by payday and cutoff before loading just the selected run',async()=>{
  const next={...cycle(),...suggestPayrollDates('2026-12'),reason:'December review'};
  w.payroll.cycles.push(next,{...cycle(),id:'past',status:'PAID',reason:'Paid run'},{...cycle(),id:'cancel',status:'CANCELLED',reason:'Canceled run'});
  w.preview=undefined;
  await renderWorkspace();
  const list=within(await screen.findByRole('region',{name:'Open payrolls'}));
  expect(list.getAllByRole('button')).toHaveLength(2);
  expect(list.getByText(/Receipts through Dec 18, 2026/)).toBeVisible();
  expect(list.queryByText(/Paid run|Canceled run/)).toBeNull();
  fireEvent.click(list.getByRole('button',{name:/Open payroll for Dec 25, 2026/}));
  await waitFor(()=>expect(h.action).toHaveBeenCalledWith('commissionRunWorkspace',{id:next.id,closeToday:false}));
  expect(h.action.mock.calls.every(([op])=>op==='commissionRunWorkspace')).toBe(true);
});

it('requires a verified empty preview before offering unused-run review and never cancels on navigation',async()=>{
  w.preview={...w.preview!,totalCents:0,agencyCents:0,employees:[],calculations:[],pendingCount:0,
    issues:[{action:'runs',message:'No employee earnings are ready in this run.'}]};
  await renderWorkspace();
  expect(await screen.findByText('Empty · open')).toBeVisible();
  expect(screen.queryByText('Ready for approval')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Review unused payroll'}));
  expect(await screen.findByText('Calendar editor')).toBeVisible();
  expect(h.action.mock.calls.every(([op])=>op==='commissionRunWorkspace')).toBe(true);
});

it('keeps a held receipt out of the empty-run shortcut even with zero earnings',async()=>{
  w.preview={...w.preview!,totalCents:0,agencyCents:0,employees:[],calculations:[],pendingCount:0,
    held:[{kind:'settlement',id:'held',amountCents:71240} as NonNullable<typeof w.preview>['held'][number]],issues:[]};
  await renderWorkspace();
  expect(await screen.findByText('Preparing')).toBeVisible();
  expect(screen.queryByText('Ready for approval')).toBeNull();
  expect(screen.queryByText('Review unused payroll')).toBeNull();
});

it('keeps qualifying choices when the cutoff changes and blocks a late selection until resolved',async()=>{
  h.action.mockImplementation(async(op:string)=>op==='commissionRunWorkspace'?structuredClone(w):
    op==='commissionRunReceiptChoices'?{choices:[receiptChoice('one'),{...receiptChoice('two'),receivedOn:'2026-11-17'}]}:{ok:true,id:'new-run'});
  await renderWorkspace();await openHistory();
  fireEvent.click(screen.getByRole('button',{name:'Create a run from selected receipts'}));
  const one=await screen.findByRole('checkbox',{name:/Unpaid receipt one/});
  const two=screen.getByRole('checkbox',{name:/Unpaid receipt two/});
  fireEvent.click(one);fireEvent.click(two);
  const cutoff=screen.getByLabelText('Receipts through');
  const submit=screen.getByRole('button',{name:'Review payroll for selected receipts'});
  fireEvent.change(cutoff,{target:{value:'2026-11-19'}});
  expect(one).toBeChecked();expect(two).toBeChecked();expect(submit).toBeEnabled();
  fireEvent.change(cutoff,{target:{value:'2026-11-10'}});
  expect(one).toBeChecked();
  expect(screen.getByRole('alert')).toHaveTextContent('1 selected receipt falls after the cutoff');
  expect(submit).toBeDisabled();
  fireEvent.click(screen.getByRole('button',{name:'Remove Unpaid receipt two'}));
  fireEvent.click(submit);
  await waitFor(()=>expect(h.action).toHaveBeenCalledWith('createCommissionSourceRun',expect.objectContaining({cutoff:'2026-11-10',settlementIds:['one']})));
});

it.each([true,false])('scopes the payment response to its payroll and explains a retry (already recorded %s)',async alreadyRecorded=>{
  approved();
  w.payroll.cycles.push({...cycle(),id:'other',payDate:'2026-12-25'});
  h.action.mockImplementation(async(op:string)=>op==='commissionRunWorkspace'?structuredClone(w):{ok:true,alreadyRecorded});
  await renderWorkspace();await selectRun();
  fireEvent.click(await screen.findByRole('button',{name:'Record employee payment'}));
  fireEvent.click(screen.getByRole('button',{name:'Enter an external confirmation manually'}));
  fireEvent.change(screen.getByLabelText('Actual payment date'),{target:{value:'2026-11-30'}});
  fireEvent.change(screen.getByLabelText('Amount actually paid ($)'),{target:{value:'4.00'}});
  fireEvent.change(screen.getByLabelText('Employee payment confirmation reference'),{target:{value:'Test partial'}});
  fireEvent.click(screen.getByRole('button',{name:'Confirm actual employee payment'}));
  const confirmation=alreadyRecorded?'Payment already recorded. No additional payment was added.':'Employee payment recorded.';
  expect(await screen.findByText(confirmation)).toBeVisible();
  await selectRun('other');
  await screen.findByText('December 2026 payroll');
  expect(screen.queryByText(confirmation)).toBeNull();
});

it('reconciles carrier payments to the payroll basis and explains the penny on repeated receipts',async()=>{
  const sample=w.preview!.calculations[0];
  w.sources=[{intake:{id:'source',reference:'Test two lines',carrierName:'Example',totalCents:11910} as any,rows:[],
    settlements:[{id:'s',reference:'Test receipt',totalCents:11910,status:'RECORDED',receivedOn:'2026-11-09',statementIds:[]} as any]}];
  w.preview!.calculations=[
    {...sample,entryId:'a',intakeId:'source',settlementId:'s',producerBps:1000,agencyCents:8405,amountCents:841},
    {...sample,entryId:'b',intakeId:'source',settlementId:'s',producerBps:1000,agencyCents:3505,amountCents:350},
    {...sample,entryId:'direct',policyId:'other',agencyCents:10000,amountCents:1600},
  ];
  Object.assign(w.preview!,{agencyCents:21910,totalCents:2791});
  w.preview!.employees[0].amountCents=2791;
  await renderWorkspace();
  fireEvent.click(await screen.findByText('How these payroll totals add up'));
  const totals=await screen.findByRole('table',{name:'Payroll totals by receipt'});
  expect(totals).toHaveTextContent(/Test receipt.*\$119.10.*\$11.91/);
  expect(totals).toHaveTextContent(/Other ledger entries.*\$100.00.*\$16.00/);
  expect(totals).toHaveTextContent(/Totals.*\$119.10.*\$219.10.*\$27.91/);
  expect(screen.getByText(/Cumulative rounding/).parentElement).toHaveTextContent('$8.41 + $3.50 = $11.91');
  expect(screen.getByText(/Cumulative rounding/).parentElement).toHaveTextContent('separately would give $11.92');
});
