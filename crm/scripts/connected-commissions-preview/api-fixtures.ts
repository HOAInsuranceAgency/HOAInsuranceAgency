// Browser-only service boundary: production components and shared calculation
// helpers remain unchanged. No AWS configuration, requests, saves or emails.
export {client,communicationRequest,fmtMoney,friendlyError,listAllPages,attachCommissionStatement} from '../commissions-preview/fixtures';
import {data as originalData,commissionAction as originalAction} from '../commissions-preview/fixtures';
import {isAgencyOnlyStatement} from '../../src/lib/commissionStatementProgress';
import {validateSettlementAllocations,type IntakeAllocation} from '../../../shared/commissionIntake';
import {decemberExample} from './december-preview';
import {commissionPolicy,line,statement} from '../../fixtures/commissions';
import {appendEntry,type CommissionOverview} from '../../../shared/commissions';
import {payrollPreview,suggestPayrollDates,defaultPayrollSettings} from '../../../shared/commissionPayroll';
import type {CommissionRunWorkspace,RunSource} from '../../../shared/commissionRun';
const scenario=new URLSearchParams(location.search).get('scenario')??'prepare';
const historical=scenario==='historical';
const priorReference='Fictional prior payroll confirmation';
// Same seven-line control as the no-repeat regression. These are sample amounts and accounts.
const amounts=historical?[70000,70000,70000,70000,70000,76500,76500]:[147389,40140,21313,143907,143907];
const rates=historical?amounts.map(()=>1000):[1000,2000,1000,1000,1000];
const policies=amounts.map((amount,index)=>{
  const base={...commissionPolicy(),id:`policy-${index}`,policyNumber:`TEST-API-${index}`,accountId:`account-${index}`,accountName:['Cedar Coast','Orchard Gate','Willow Glen','Maple Grove','Bay Point','Elm Hill','Ocean Heights'][index]+' Association',producerName:'Avery Brooks',producerBps:rates[index]};
  return appendEntry(base,line({policyId:base.id,lineRef:`API-${index}`,agencyCents:amount}),{...statement(),id:index<3?'harbor':'summit',reference:index<3?'Harbor statement':'Summit statement',receivedOn:index<3?'2026-10-29':'2026-11-09'},`entry-${index}`);
});
export const data:CommissionOverview={...originalData,policies,batches:[],statements:[],earnings:[]};
export const readCommissions=async()=>structuredClone(data);
export const useIsOwner=()=>true;

const cycle={...suggestPayrollDates('2026-11'),id:'2026-11',reason:'November payroll · fictional API records',version:1,revision:1,status:'OPEN' as const,batchIds:[],totalCents:0};
const rows=payrollPreview(policies,cycle.cutoff);
const historicalTotal=rows.reduce((total,row)=>total+row.amountCents,0);
if(historical){
  const paidOn='2026-11-27', recordedAt=paidOn+'T15:00:00Z';
  const batchId='prior-payment';
  for(const policy of policies) for(const entry of policy.entries) entry.batchId=batchId;
  data.batches=[{id:batchId,cycleId:'2026-11-prior',cycleRevision:1,version:1,status:'PAID',
    producerId:rows[0].producerId,producerName:rows[0].producerName,cutoff:cycle.cutoff,payDate:paidOn,actualPaidOn:paidOn,
    lines:rows,totalCents:historicalTotal,payments:[{id:'paid-before',paidOn,recordedAt,reference:priorReference,recordedBy:'fictional-owner',amountCents:historicalTotal}]}];
}
const sources:RunSource[]=['harbor','summit'].map(id=>{
  const selected=policies.filter(p=>p.entries[0].statementId===id),totalCents=selected.reduce((n,p)=>n+p.entries[0].agencyCents,0),receivedOn=id==='harbor'?'2026-10-29':'2026-11-09';
  const sourceRows=selected.map(p=>({id:p.id,version:1,intakeId:id,policyNumber:p.policyNumber,effectiveDate:p.effectiveDate,lineRef:p.entries[0].lineRef,policyId:p.id,agencyCents:p.entries[0].agencyCents,transactionType:'RECEIPT' as const,reviewStatus:'ELIGIBLE' as const,note:'Fictional reviewed source',postedCents:p.entries[0].agencyCents}));
  return {intake:{id,version:1,carrierId:'c',carrierName:id==='harbor'?'Harbor Carrier':'Summit Carrier',reference:id==='harbor'?'Harbor statement':'Summit statement',source:'fictional/'+id,filename:id+'.csv',fileHash:id,documentReceivedOn:receivedOn,totalCents,createdAt:receivedOn+'T12:00:00Z',createdBy:'fictional-owner',status:'OPEN',rowCount:sourceRows.length,rowTotalCents:totalCents,needsReview:0,unmatched:0,postedCents:totalCents,completedRows:sourceRows.length},rows:sourceRows,settlements:[{id:'receipt-'+id,version:1,intakeId:id,carrierId:'c',reference:'Receipt '+id,receivedOn,totalCents,settlementType:'DEPOSIT',evidence:'Fictional receipt evidence',status:'POSTED',allocations:sourceRows.map(r=>({rowId:r.id,amountCents:r.agencyCents})),postedRows:sourceRows.map(r=>r.id),statementIds:[id],createdAt:receivedOn+'T12:00:00Z',createdBy:'fictional-owner'}]};
});
const december=['december','checks','reference','late','matching','followup','linking','processing'].includes(scenario)?decemberExample(scenario==='linking'?'followup':scenario):undefined;
// Isolate saved navigation and filters when switching fictional workspaces.
const previewUser='preview-owner-'+scenario;
export const getCurrentUser=async()=>({userId:previewUser,username:previewUser});
if(december){
  data.policies=december.policies;
  sources.splice(0,sources.length,...december.workspace.sources);
  if(scenario==='linking'||scenario==='processing'){
    // Distinct carrier IDs let the example distinguish a saved payor from unrelated open statements.
    data.carriers=sources.map(({intake,settlements,rows})=>{
      const id='test-carrier-'+intake.id;
      intake.carrierId=id;
      intake.statementPeriod='November 2026';
      intake.statementDate='2026-11-30';
      for(const s of settlements)s.carrierId=id;
      const carrier={...commissionPolicy().carrierTerms,id,name:intake.carrierName};
      for(const row of rows){
        const policy=data.policies.find(p=>p.id===row.policyId);
        if(policy){policy.carrierId=id;policy.carrierTerms=carrier;}
      }
      return carrier;
    });
    if(scenario==='processing') {
      const original=sources.find(s=>s.intake.id==='b')!;
      const id='b-extra', reference='Ryan Specialty Group · supplemental';
      const supplemental={...original.intake,id,reference,filename:'supplemental.csv',source:'fictional/'+id,fileHash:id,
        totalCents:10000,rowTotalCents:10000};
      const extra={intake:supplemental,rows:[{...original.rows[0],intakeId:id,id:'extra',lineRef:'DEMO-SUPPLEMENTAL',agencyCents:10000}],settlements:[]};
      sources.push(extra);december.workspace.sources.push(extra);
      december.workspace.deposits.push({id:'combined',version:1,reference:'DEMO-COMBINED',carrierId:original.intake.carrierId,
        receivedOn:'2026-12-17',payor:'Ryan Specialty Group',evidence:'Fictional combined payment',
        totalCents:31386,status:'AWAITING_REMITTANCE',createdAt:'2026-12-17T13:00:00Z',createdBy:'fictional-owner'});
      december.workspace.preview?.issues.push({depositId:'combined',message:'Verify the two Ryan Specialty statements against the combined payment.'});
    } else {
    data.carrierAliases=[{id:'test-carrier-e',version:1,names:['VM Mutual Ins']}];
    december.workspace.deposits.push({id:'fictional-deposit',version:1,reference:'TEST-BANK-219',
      receivedOn:'2026-12-17',payor:'ACH VM Mutual Ins 219',evidence:'Fictional ACH confirmation · 219',
      totalCents:71240,status:'AWAITING_REMITTANCE',createdAt:'2026-12-17T13:00:00Z',createdBy:'fictional-owner'});
    december.workspace.preview?.issues.push({depositId:'fictional-deposit',message:'Match the saved ACH deposit to a statement or hold it for later.'});
    const open=sources.find(s=>s.intake.id==='c')!;
    const first=open.rows[0];
    first.sourceDetails={insured:data.policies.find(p=>p.id===first.policyId)!.accountName};
    first.policyNumber=first.policyNumber.replace('-',' ');
    }
  }
}
// A payment exists, but the reviewer still needs to decide employee eligibility.
// Use a new transaction so the previously posted fictional rows stay untouched.
if(scenario==='eligibility'){
  const original=sources[0],id='owner-example',amount=71240;
  sources.push({
    intake:{...original.intake,id,reference:'Harbor supplemental statement',filename:'supplement.pdf',source:'fictional/'+id,fileHash:id,
      totalCents:amount,rowTotalCents:amount,rowCount:1,needsReview:1,completedRows:0,postedCents:0},
    rows:[{...original.rows[1],id:'pending-1',intakeId:id,lineRef:'PENDING-173',agencyCents:amount,postedCents:0,note:'',reviewStatus:'PENDING'}],
    settlements:[{...original.settlements[0],id:'receipt-example',intakeId:id,reference:'Example deposit',totalCents:amount,
      status:'RECORDED',allocations:[],postedRows:[],statementIds:[]}],
  });
}
// Browser-local CSVs let both the actual importer and the original-document pane read
// the same fictional rows. Only these fixture keys can resolve to an object URL.
const sampleFiles=new Map<string,string>();
const originals=new Map<string,Blob>();
if(december) for (const [id,rows] of december.tables) {
  const csv=rows.map(row=>row.map(value=>'"'+value.replaceAll('"','""')+'"').join(',')).join('\r\n');
  const file=new Blob([csv],{type:'text/csv'});
  const url=URL.createObjectURL(file);
  originals.set(url,file);
  sampleFiles.set('fictional/'+id,url);
}
// The offline preview forbids all connections, including fetches of object URLs.
export async function fetchStatementFile(url:string,failure:string) {
  const file=originals.get(url);
  if(!file) throw new Error(failure);
  return new Response(file);
}
export async function commissionWorkflowAction(operation:string,input:Record<string,unknown>={}){
  if(operation==='commissionRunWorkspace'||operation==='payrollWorkspace'){
    if(december) return structuredClone(operation==='payrollWorkspace'?december.workspace.payroll:december.workspace);
    const workspace:CommissionRunWorkspace={payroll:{owner:true,environment:'local',settings:defaultPayrollSettings('owner@example.invalid'),cycles:[cycle],batches:[],deliveries:[],sourceLinks:policies.map(p=>({policyId:p.id,entryId:p.entries[0].id,statementId:p.entries[0].statementId,intakeId:p.entries[0].statementId}))},sources:[],deposits:[],groups:[],events:[],...(input.id?{preview:{token:'fictional-api-read-only',cycleId:cycle.id,totalCents:rows.reduce((n,r)=>n+r.amountCents,0),agencyCents:amounts.reduce((a,b)=>a+b,0),employees:[{id:'producer',name:'Avery Brooks',amountCents:rows.reduce((n,r)=>n+r.amountCents,0)}],calculations:rows.map(r=>({...r,reference:r.entryId})),issues:[],held:[],pendingCount:0}}:{})};
    workspace.sources=sources;
    if(historical) {
      const prior={...cycle,id:'2026-11-prior',cycleType:'OFF_CYCLE' as const,reason:'Reconciled earlier payroll · 7 paid lines',
        status:'PAID' as const,totalCents:historicalTotal,batchIds:['prior-payment'],submittedOn:'2026-11-23',paidOn:'2026-11-27',paymentReference:priorReference};
      const next={...cycle,...suggestPayrollDates('2026-12'),reason:'December review · prior earnings already paid'};
      // Recalculate against the paid ledger rather than hardcoding the next amount.
      const current=payrollPreview(policies,next.cutoff);
      const currentTotal=current.reduce((n,row)=>n+row.amountCents,0);
      const canceled=['2026-10','2026-11'].map(month=>({...cycle,...suggestPayrollDates(month),reason:'Unused monthly run',
        status:'CANCELLED' as const,cancellationReason:'No payment due. Prior payroll reconciled separately.'}));
      workspace.payroll.batches=data.batches;
      workspace.payroll.cycles=[...canceled,prior,{...next,preview:{rows:current,entryCount:current.length,
        totalCents:currentTotal,token:'sample-month',employees:[],blockers:[]}}];
      workspace.payroll.reports=[{id:'sample-prior-report',cycleId:prior.id,revision:1,totalCents:historicalTotal,createdAt:'2026-11-23T12:00:00Z',createdBy:'fictional-owner',contentHash:'prior-report'}];
      if(input.id===prior.id) {
        workspace.preview=undefined;
        workspace.events=[{id:'prior-confirmation',version:1,cycleId:prior.id,revision:1,reportHash:'prior-report',eventType:'PAYMENT',
          occurredOn:prior.paidOn,reference:priorReference,amountCents:historicalTotal,batchId:'prior-payment',
          recordedAt:'2026-11-27T15:00:00Z',recordedBy:'fictional-owner'}];
      } else {
        workspace.sources=[];
        workspace.preview=input.id===next.id?{token:'sample-month',cycleId:next.id,totalCents:currentTotal,
          agencyCents:current.reduce((n,row)=>n+row.agencyCents,0),employees:[],
          calculations:current.map(r=>({...r,reference:r.entryId})),held:[],pendingCount:0,
          issues:current.length?[]:[{action:'runs',message:'No employee earnings are ready in this run.'}]}:undefined;
      }
    }
    if(scenario==='eligibility'){
      workspace.groups=[{key:'pending',carrierId:'c',token:'example',rows:[{intakeId:'owner-example',rowId:'pending-1'}]}];
      if(workspace.preview){
        workspace.preview.issues=[{intakeId:'owner-example',settlementId:'receipt-example',rowId:'pending-1',rowVersion:1,field:'eligibility',message:'Choose employee eligibility for this receipt.'}];
        workspace.preview.pendingCount=1;
      }
    }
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
    if(scenario==='months'){
      const next={...cycle,...suggestPayrollDates('2026-12'),reason:'December payroll'};
      workspace.payroll.cycles=[{...cycle,reason:'November payroll'},next];
      if(input.id===next.id && workspace.preview) workspace.preview.cycleId=next.id;
    }
    return structuredClone(operation==='payrollWorkspace'?workspace.payroll:workspace);
  }
  if(operation==='commissionExceptions')return structuredClone({policies:data.policies,earnings:data.earnings??[],
    producers:data.plans.map(p=>({id:p.producerId,name:p.name})),departures:[],adjustments:[]});
  if(operation==='commissionRunReceiptChoices')return {choices:[]};
  if(operation==='file' && sampleFiles.has(String(input.key))) return {url:sampleFiles.get(String(input.key)),previewable:true};
  if(operation==='intakeWorkspace')return structuredClone({intakes:sources.map(s=>s.intake),settlements:sources.flatMap(s=>s.settlements),templates:[],deposits:december?.workspace.deposits??[]});
  if(operation==='previewIntakeSettlement'){
    const source=sources.find(s=>s.intake.id===input.id);
    const payment=source?.settlements.find(s=>s.id===input.settlementId && s.version===input.version);
    if(source && payment && isAgencyOnlyStatement(source)){
      validateSettlementAllocations(source.intake,source.rows,source.settlements,payment,input.allocations as IntakeAllocation[],data.policies);
      return {token:'read-only-agency-preview',employeeCents:0,calculations:[]};
    }
  }
  if(operation==='getStatementIntake' && december?.prior && input.id===december.prior.intake.id) return structuredClone(december.prior);
  if(operation==='getStatementIntake'){
    const source=sources.find(s=>s.intake.id===input.id);
    if(!source) throw Error('That statement is unavailable in this example. Return to the statement inbox.');
    return structuredClone(source);
  }
  if(['getIntakeWorkingDraft','policyIntakeContext','file'].includes(operation))return originalAction(operation,input);
  throw Error('Read-only local API preview. Saves, approval, downloads and delivery are disabled; no CRM records were changed.');
}
export async function reviewPolicyNumber(){throw new Error('Policy number changes are disabled in this local preview.');}
export const commissionAction=commissionWorkflowAction;
