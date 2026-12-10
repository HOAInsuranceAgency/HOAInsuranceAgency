// Browser-only service boundary: production components and shared calculation
// helpers remain unchanged. No AWS configuration, requests, saves or emails.
export {client,communicationRequest,fmtMoney,friendlyError,listAllPages,attachCommissionStatement} from '../commissions-preview/fixtures';
import {data as originalData,commissionAction as originalAction} from '../commissions-preview/fixtures';
import {commissionPolicy,line,statement} from '../../fixtures/commissions';
import {appendEntry,type CommissionOverview} from '../../../shared/commissions';
import {payrollPreview,suggestPayrollDates,defaultPayrollSettings} from '../../../shared/commissionPayroll';
import type {CommissionRunWorkspace,RunSource} from '../../../shared/commissionRun';
const amounts=[147389,40140,21313,143907,143907],rates=[1000,2000,1000,1000,1000];
const policies=amounts.map((amount,index)=>{
  const base={...commissionPolicy(),id:`policy-${index}`,policyNumber:`TEST-API-${index}`,accountId:`account-${index}`,accountName:['Cedar Coast','Orchard Gate','Willow Glen','Maple Grove','Bay Point'][index]+' Association',producerName:'Avery Brooks',producerBps:rates[index]};
  return appendEntry(base,line({policyId:base.id,lineRef:`API-${index}`,agencyCents:amount}),{...statement(),id:index<3?'harbor':'summit',reference:index<3?'Harbor statement':'Summit statement',receivedOn:index<3?'2026-10-29':'2026-11-09'},`entry-${index}`);
});
export const data:CommissionOverview={...originalData,policies,batches:[],statements:[],earnings:[]};
export const readCommissions=async()=>structuredClone(data);
export const useIsOwner=()=>true;
export const getCurrentUser=async()=>({userId:'fictional-api-owner',username:'fictional-api-owner'});
const cycle={...suggestPayrollDates('2026-11'),id:'2026-11',reason:'November payroll · fictional API records',version:1,revision:1,status:'OPEN' as const,batchIds:[],totalCents:0};
const rows=payrollPreview(policies,cycle.cutoff);
const sources:RunSource[]=['harbor','summit'].map(id=>{
  const selected=policies.filter(p=>p.entries[0].statementId===id),totalCents=selected.reduce((n,p)=>n+p.entries[0].agencyCents,0),receivedOn=id==='harbor'?'2026-10-29':'2026-11-09';
  const sourceRows=selected.map(p=>({id:p.id,version:1,intakeId:id,policyNumber:p.policyNumber,effectiveDate:p.effectiveDate,lineRef:p.entries[0].lineRef,policyId:p.id,agencyCents:p.entries[0].agencyCents,transactionType:'RECEIPT' as const,reviewStatus:'ELIGIBLE' as const,note:'Fictional reviewed source',postedCents:p.entries[0].agencyCents}));
  return {intake:{id,version:1,carrierId:'c',carrierName:id==='harbor'?'Harbor Carrier':'Summit Carrier',reference:id==='harbor'?'Harbor statement':'Summit statement',source:'fictional/'+id,filename:id+'.csv',fileHash:id,documentReceivedOn:receivedOn,totalCents,createdAt:receivedOn+'T12:00:00Z',createdBy:'fictional-owner',status:'OPEN',rowCount:sourceRows.length,rowTotalCents:totalCents,needsReview:0,unmatched:0,postedCents:totalCents,completedRows:sourceRows.length},rows:sourceRows,settlements:[{id:'receipt-'+id,version:1,intakeId:id,carrierId:'c',reference:'Receipt '+id,receivedOn,totalCents,settlementType:'DEPOSIT',evidence:'Fictional receipt evidence',status:'POSTED',allocations:sourceRows.map(r=>({rowId:r.id,amountCents:r.agencyCents})),postedRows:sourceRows.map(r=>r.id),statementIds:[id],createdAt:receivedOn+'T12:00:00Z',createdBy:'fictional-owner'}]};
});
const scenario=new URLSearchParams(location.search).get('scenario')??'prepare';
export async function commissionWorkflowAction(operation:string,input:Record<string,unknown>={}){
  if(operation==='commissionRunWorkspace'){
    const workspace:CommissionRunWorkspace={payroll:{owner:true,environment:'local',settings:defaultPayrollSettings('owner@example.invalid'),cycles:[cycle],batches:[],deliveries:[],sourceLinks:policies.map(p=>({policyId:p.id,entryId:p.entries[0].id,statementId:p.entries[0].statementId,intakeId:p.entries[0].statementId}))},sources:[],deposits:[],groups:[],events:[],...(input.id?{preview:{token:'fictional-api-read-only',cycleId:cycle.id,totalCents:rows.reduce((n,r)=>n+r.amountCents,0),agencyCents:amounts.reduce((a,b)=>a+b,0),employees:[{id:'producer',name:'Avery Brooks',amountCents:rows.reduce((n,r)=>n+r.amountCents,0)}],calculations:rows.map(r=>({...r,reference:r.entryId})),issues:[],held:[],pendingCount:0}}:{})};
    workspace.sources=sources;
    if(scenario==='prepare'){
      workspace.sources=[];
      workspace.preview=undefined;
    }
    if(['finish','completed','held','missing-report'].includes(scenario)){
      const completed=scenario==='completed', totalCents=rows.reduce((n,r)=>n+r.amountCents,0);
      workspace.payroll.cycles=[{...cycle,status:completed?'PAID':'APPROVED',totalCents,batchIds:['batch'],...(completed?{submittedOn:'2026-11-23'}:{})}];
      workspace.payroll.batches=[{id:'batch',version:1,cycleId:cycle.id,cycleRevision:1,producerId:'producer',producerName:'Avery Brooks',cutoff:cycle.cutoff,payDate:cycle.payDate,status:completed?'PAID':'APPROVED',totalCents,lines:rows}];
      workspace.preview=undefined;
      if(scenario!=='missing-report')workspace.payroll.reports=[{id:'fictional-report',cycleId:cycle.id,revision:1,totalCents,createdAt:'2026-11-23T12:00:00Z',createdBy:'fictional-owner',contentHash:'fictional'}];
      if(scenario==='held')workspace.payroll.cycles[0].reviewRequired='Confirm the supporting receipt before continuing with this unchanged payroll.';
      if(completed)workspace.events=[{id:'payment',version:1,cycleId:cycle.id,revision:1,eventType:'PAYMENT',occurredOn:'2026-11-27',amountCents:totalCents,reference:'Fictional bank confirmation',reportHash:'fictional',recordedAt:'2026-11-27T15:00:00Z',recordedBy:'fictional-owner'}];
    }
    return structuredClone(workspace);
  }
  if(operation==='commissionRunReceiptChoices')return {choices:[]};
  if(operation==='intakeWorkspace')return structuredClone({intakes:sources.map(s=>s.intake),settlements:sources.flatMap(s=>s.settlements),templates:[],deposits:[]});
  if(operation==='getStatementIntake')return structuredClone(sources.find(s=>s.intake.id===input.id)??sources[0]);
  if(['getIntakeWorkingDraft','policyIntakeContext','file'].includes(operation))return originalAction(operation,input);
  throw Error('Read-only local API preview. Saves, approval, downloads and delivery are disabled; no CRM records were changed.');
}
export const commissionAction=commissionWorkflowAction;
