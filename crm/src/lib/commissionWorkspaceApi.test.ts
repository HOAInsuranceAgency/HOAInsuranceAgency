import {beforeEach,describe,it,expect,vi} from 'vitest';
const boundary=vi.hoisted(()=>({action:vi.fn(),overview:vi.fn()}));
vi.mock('./commissions',()=>({commissionWorkflowAction:boundary.action,readCommissions:boundary.overview}));
import {createCommissionWorkspaceApi,commissionWorkspaceApi,type WorkspaceAction} from './commissionWorkspaceApi';
import type {CommissionRunWorkspace} from '../../../shared/commissionRun';
import type {CommissionOverview} from '../../../shared/commissions';
import {suggestPayrollDates} from '../../../shared/commissionPayroll';
const workspace=():CommissionRunWorkspace=>({payroll:{owner:true,environment:'local',cycles:[{...suggestPayrollDates('2026-11'),version:3,revision:1,status:'OPEN',batchIds:[],totalCents:0}],batches:[],deliveries:[]},sources:[],deposits:[],groups:[],events:[],preview:{cycleId:'2026-11',token:'server-token',totalCents:53680,agencyCents:496656,employees:[],calculations:[],issues:[],held:[],pendingCount:2}});
beforeEach(()=>vi.clearAllMocks());
describe('CRM commission workspace API boundary',()=>{
  it('uses the existing live API transport and returns authoritative amounts unchanged',async()=>{const data=workspace();boundary.action.mockResolvedValue(data);expect(await commissionWorkspaceApi.execute('commissionRunWorkspace',{id:'2026-11'})).toBe(data);expect(boundary.action).toHaveBeenCalledWith('commissionRunWorkspace',{id:'2026-11'});});
  it.each([false,true])('rejects an unauthorized or wrong-run response (owner=%s)',async owner=>{const data=workspace();data.payroll.owner=owner;if(owner)data.preview!.cycleId='other';boundary.action.mockResolvedValue(data);await expect(commissionWorkspaceApi.execute('commissionRunWorkspace',{id:'2026-11'})).rejects.toThrow(owner?/another payroll/:/active Owner/);});
  it('shares one in-flight submission and prevents overlapping conflicting writes',async()=>{
    let complete!:(value:{ok:true})=>void;const transport=vi.fn(()=>new Promise<{ok:true}>(resolve=>{complete=resolve;}));const api=createCommissionWorkspaceApi(transport as WorkspaceAction,async()=>({} as CommissionOverview));
    const input={id:'2026-11',token:'server-token',closeToday:false,confirmed:true as const};const first=api.execute('approveCommissionRun',input),retry=api.execute('approveCommissionRun',input);
    await expect(api.execute('initializePayrollCalendar',{})).rejects.toThrow(/still saving/);expect(transport).toHaveBeenCalledTimes(1);complete({ok:true});await Promise.all([first,retry]);
  });
  it('never retries an uncertain failed financial write automatically',async()=>{boundary.action.mockRejectedValueOnce(new Error('Connection lost')).mockResolvedValueOnce({ok:true});const input={id:'2026-11',token:'server-token',closeToday:false,confirmed:true as const};await expect(commissionWorkspaceApi.execute('approveCommissionRun',input)).rejects.toThrow('Connection lost');expect(boundary.action).toHaveBeenCalledTimes(1);await commissionWorkspaceApi.execute('approveCommissionRun',input);expect(boundary.action).toHaveBeenCalledTimes(2);});
  it('carries report/evidence versions unchanged and has no email/settings operation',async()=>{boundary.action.mockResolvedValue({ok:true});const input={id:'2026-11',version:3,kind:'PAYMENT' as const,reportHash:'approved-hash',evidenceId:'actual-proof',evidenceVersion:2,confirmed:true as const};await commissionWorkspaceApi.execute('recordCommissionRunEvent',input);expect(boundary.action).toHaveBeenCalledWith('recordCommissionRunEvent',input);
    await expect((commissionWorkspaceApi.execute as (op:string,input:object)=>Promise<unknown>)('retryPayrollDelivery',{})).rejects.toThrow(/not part/);await expect((commissionWorkspaceApi.execute as (op:string,input:object)=>Promise<unknown>)('savePayrollSettings',{enabled:true})).rejects.toThrow(/not part/);expect(boundary.action).toHaveBeenCalledTimes(1);
  });
});
