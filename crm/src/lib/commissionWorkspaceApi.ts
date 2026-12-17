import type {CommissionRunWorkspace, CommissionRunReceiptPage, RunHold} from '../../../shared/commissionRun';
import type {CommissionOverview} from '../../../shared/commissions';
import {commissionWorkflowAction, readCommissions} from './commissions';

export interface SourceRunInput {cutoff:string;reviewOn:string;hrDueOn:string;processingOn:string;payDate:string;reason:string;settlementIds:string[];confirmed?:boolean}
export interface PayrollEventInput {reportHash?:string;occurredOn?:string;reference?:string;deliveryId?:string;deliveryVersion?:number;batchId?:string;amountCents?:number;evidenceId?:string;evidenceVersion?:number}
interface Contract<I,O={ok:true}> {input:I;result:O}
export interface WorkspaceContracts {
  commissionRunWorkspace:Contract<{id?:string;closeToday?:boolean},CommissionRunWorkspace>;
  commissionRunReceiptChoices:Contract<{cursor?:string},CommissionRunReceiptPage>;
  initializePayrollCalendar:Contract<Record<string,never>>;
  approveCommissionRun:Contract<{id:string;token:string;closeToday:boolean;confirmed:true}>;
  holdCommissionRunItem:Contract<{id:string;version:number;kind:RunHold['kind'];itemId:string;sourceVersion?:number;reason?:string;release?:boolean}>;
  resolvePayrollHold:Contract<{id:string;version:number;reportHash?:string;reason:string;confirmed:true;submissionDate?:string;submissionDateConfirmed?:boolean}>;
  createCommissionSourceRun:Contract<SourceRunInput&{confirmed:true},{id:string}>;
  recordCommissionRunEvent:Contract<PayrollEventInput&{id:string;version:number;kind:'SUBMISSION'|'PAYMENT';confirmed:true},{ok:true;alreadyRecorded?:boolean;recordedCount?:number;skippedCount?:number}>;
  reviewCommissionRowGroup:Contract<{carrierId:string;key:string;rowsToken:string;policyId:string;policyVersion:number;reviewStatus:string;note:string;evidence:string;confirmed:true}>;
  downloadPayrollCycle:Contract<{id:string;historicalConfirmed?:boolean},{files:{filename:string;content:string;contentType:string}[]}>;
}
export type WorkspaceOperation=keyof WorkspaceContracts;
export type WorkspaceAction=<K extends WorkspaceOperation>(operation:K,input:NoInfer<WorkspaceContracts[K]['input']>)=>Promise<WorkspaceContracts[K]['result']>;
const operations=new Set<WorkspaceOperation>(['commissionRunWorkspace','commissionRunReceiptChoices','initializePayrollCalendar','approveCommissionRun','holdCommissionRunItem','resolvePayrollHold','createCommissionSourceRun','recordCommissionRunEvent','reviewCommissionRowGroup','downloadPayrollCycle']);
const reads=new Set<WorkspaceOperation>(['commissionRunWorkspace','commissionRunReceiptChoices','downloadPayrollCycle']);

/** Production port. Totals, source claims, approvals and payments belong solely
 * to existing CRM handlers. No preview state, local calculations or persistence. */
export function createCommissionWorkspaceApi(transport:WorkspaceAction,overview:()=>Promise<CommissionOverview>){
  let pending:{key:string;promise:Promise<unknown>}|undefined;
  const execute:WorkspaceAction=async(operation,input)=>{
    if(!operations.has(operation))throw Error('This action is not part of the commission workspace.');
    const send=async()=>{
      const result=await transport(operation,input);
      if(operation==='commissionRunWorkspace'){
        const workspace=result as CommissionRunWorkspace,requested=input as WorkspaceContracts['commissionRunWorkspace']['input'];
        if(!workspace?.payroll?.owner)throw Object.assign(Error('Only the active Owner can manage monthly commission payroll.'),{name:'AccessDenied'});
        if(requested.id&&!workspace.payroll.cycles.some(c=>c.id===requested.id&&c.status!=='CANCELLED'))throw Error('This payroll is no longer available. Choose a current saved run.');
        if(workspace.preview&&requested.id&&workspace.preview.cycleId!==requested.id)throw Error('The returned review belongs to another payroll. Refresh saved records.');
      }
      return result;
    };
    if(reads.has(operation))return send();
    const key=JSON.stringify([operation,input]);
    if(pending){if(pending.key===key)return pending.promise as Promise<WorkspaceContracts[typeof operation]['result']>;throw Error('A commission change is still saving. Wait for its result before another change.');}
    const promise=send();pending={key,promise};
    try{return await promise;}finally{if(pending?.promise===promise)pending=undefined;}
  };
  return {execute,overview};
}
export const commissionWorkspaceApi=createCommissionWorkspaceApi(commissionWorkflowAction,readCommissions);
export const workspaceAction:WorkspaceAction=(operation,input)=>commissionWorkspaceApi.execute(operation,input);
