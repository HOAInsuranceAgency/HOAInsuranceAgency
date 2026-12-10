import {beforeEach,expect,it,vi} from 'vitest';
import {act,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {createMemoryRouter,RouterProvider} from 'react-router-dom';
import {EditProtectionProvider} from '../lib/editProtection';
import {commissionPolicy} from '../test/commissionFixtures';
import {suggestPayrollDates} from '../../../shared/commissionPayroll';
import type {CommissionOverview} from '../../../shared/commissions';
import type {CommissionRunWorkspace} from '../../../shared/commissionRun';
const h=vi.hoisted(()=>({action:vi.fn()}));
vi.mock('../lib/commissions',()=>({commissionWorkflowAction:h.action,readCommissions:async()=>data}));
vi.mock('../lib/client',()=>({friendlyError:(e:Error)=>e.message}));
vi.mock('./CommissionIntake',()=>({default:()=>null}));
vi.mock('./CommissionPayroll',()=>({default:()=>null}));
vi.mock('./CommissionReferenceField',()=>({default:({label,value,change}:{label:string;value:string;change:(v:string)=>void})=><label>{label}<input value={value} onChange={e=>change(e.target.value)}/></label>}));
import Workspace from './CommissionMonthlyWorkspace';
const data={policies:[commissionPolicy()]} as CommissionOverview;
let workspace:CommissionRunWorkspace;
beforeEach(()=>{
 localStorage.clear();vi.clearAllMocks();
 workspace={payroll:{owner:true,environment:'local',cycles:[{...suggestPayrollDates('2026-11'),version:1,revision:1,status:'OPEN',batchIds:[],totalCents:0}],batches:[],deliveries:[],reports:[]},
 sources:[{intake:{id:'source',version:1,carrierId:'c',carrierName:'Carrier',reference:'Fictional source',source:'statements/source',filename:'fictional.csv',fileHash:'hash',documentReceivedOn:'2026-11-09',totalCents:15000,status:'OPEN',rowCount:1,rowTotalCents:15000,postedCents:0,needsReview:1,unmatched:0,completedRows:0,createdAt:'2026-11-09T12:00:00Z',createdBy:'owner'},
 rows:[{id:'row',version:1,intakeId:'source',policyId:'p',policyNumber:'POL-1',lineRef:'line-1',effectiveDate:'',agencyCents:15000,transactionType:'RECEIPT',reviewStatus:'PENDING',note:'',postedCents:0}],
 settlements:[{id:'receipt',version:1,intakeId:'source',carrierId:'c',reference:'Fictional receipt',receivedOn:'2026-11-09',totalCents:15000,settlementType:'DEPOSIT',evidence:'Bank receipt',status:'RECORDED',allocations:[],postedRows:[],statementIds:[],createdAt:'2026-11-09T12:00:00Z',createdBy:'owner'}]}],
 deposits:[],events:[],groups:[{key:'group',carrierId:'c',token:'rows',rows:[{intakeId:'source',rowId:'row'}]}]};
 h.action.mockImplementation(async()=>structuredClone(workspace));
});
it.each([
 ['Policy and term',''],
 ['Supporting source record','Corrected source reference'],
 ['Explanation of a number difference or ineligible receipt','Review note']
])('keeps unsaved %s when the user cancels a review-view change',async(label,value)=>{
 const router=createMemoryRouter([{path:'/',element:<EditProtectionProvider><Workspace data={data} refresh={async()=>{}} denied={vi.fn()} renderPolicySetup={()=>null}/></EditProtectionProvider>}]);
 await act(async()=>{render(<RouterProvider router={router}/>);});
 const input=await screen.findByLabelText(label);
 await waitFor(()=>expect(input).toBeEnabled());
 fireEvent.change(input,{target:{value}});
 fireEvent.click(screen.getByRole('button',{name:'Employee calculations'}));
 expect(await screen.findByRole('dialog',{name:'Leave with unsaved changes?'})).toBeInTheDocument();
 fireEvent.click(screen.getByRole('button',{name:'Keep editing'}));
 expect(screen.getByLabelText(label)).toHaveValue(value);
 expect(h.action.mock.calls.every(([op])=>op==='commissionRunWorkspace')).toBe(true);
 fireEvent.click(screen.getByRole('button',{name:'Employee calculations'}));
 fireEvent.click(await screen.findByRole('button',{name:'Discard changes and continue'}));
 await waitFor(()=>expect(screen.queryByLabelText(label)).not.toBeInTheDocument());
});
