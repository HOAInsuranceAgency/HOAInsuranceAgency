// Offline comparison cases. All policyholders, references, dates of entry and
// producers are illustrative. Actual agency records are never requested here.
import {commissionPolicy, line} from '../../fixtures/commissions';
import {appendEntry, type CommissionPolicy} from '../../../shared/commissions';
import {intakeSummary, ownerWrittenReason, type IntakeRow} from '../../../shared/commissionIntake';
import {defaultPayrollSettings, payrollPreview, suggestPayrollDates} from '../../../shared/commissionPayroll';
import {runAgencyCents, type CommissionRunWorkspace, type RunSource} from '../../../shared/commissionRun';

const examples=[
  {id:'a',name:'CAIS',amounts:[4306,13149,36234]},
  {id:'b',name:'Ryan Specialty Group',amounts:[21386]},
  {id:'c',name:'Greater New York',amounts:[51231,36218,543296]},
  {id:'d',name:'Travelers',amounts:[83915]},
  {id:'e',name:'Vermont Mutual',amounts:[71240]},
];
const names=['North Landing','Hilltop','Forest Gate','Pine Court','Orchard Fields','Willow Point','Lakeview','East Bay','Ridge Hollow'];

export function decemberExample(scenario:string) {
  const policies:CommissionPolicy[]=[], projected:CommissionPolicy[]=[],sources:RunSource[]=[];
  const cycle={...suggestPayrollDates('2026-12'),reason:'November statements · fictional December test',version:1,revision:1,status:'OPEN' as const,batchIds:[],totalCents:0};
  const tables = new Map<string,string[][]>();
  const issues:NonNullable<CommissionRunWorkspace['preview']>['issues']=[];
  const createdAt='2026-12-16T14:00:00Z',createdBy='fictional-owner';
  for(const {id,name,amounts} of examples) {
    const importing = scenario==='matching' && ['a','b','d'].includes(id);
    const blocked=id==='c' && scenario==='reference';
    const processing=scenario==='processing' && ['a','b','e'].includes(id);
    const awaiting=(scenario==='checks' && id!=='e') || processing || (scenario==='followup' && (id==='c' || id==='e'));
    const receivedOn=id==='d'?'2026-11-25':id==='c'?(scenario==='late'?'2026-12-21':'2026-12-18'):'2026-12-16';
    const totalCents=amounts.reduce((n,v)=>n+v,0);
    const eligible=id!=='e';
    const rows:IntakeRow[]=amounts.map((agencyCents,i)=>{
      const key=id+(i+1),accountName=names[policies.length]+' Association';
      const policy:CommissionPolicy={...commissionPolicy(),id:key,accountName,accountId:'test-'+key,policyNumber:'TEST-'+key.toUpperCase(),carrierName:name,
        producerName:'Avery Brooks',producerBps:eligible?1000:2000};
      if (importing && id==='d') policy.policyNumber='BIP-X1234567-26-42';
      if (importing && id==='b') policy.effectiveDate='2026-10-13';
      if (id==='c' && i===0) {
        policy.effectiveDate='2026-07-20';
        policy.expirationDate='2027-07-20';
        policy.assignment={id:'new',planId:'plan',planVersion:1,planName:'New business plan',planReference:'Fictional plan',from:'2026-10-05'};
      }
      policies.push(policy);
      const lineRef=blocked && i===1?accountName:'DEMO-11-'+key.toUpperCase();
      const note=id==='c'&&i===0?'Approved this earlier term for this receipt only.':eligible?'Reviewed fictional receipt':ownerWrittenReason;
      if(!blocked && !importing && !awaiting) projected.push(appendEntry(policy,line({policyId:key,lineRef,agencyCents,eligible,eligibilityNote:note}),
        {id,receivedOn},'entry-'+key));
      return {id:key,sourceRow:i+2,version:1,intakeId:id,policyNumber:policy.policyNumber,effectiveDate:policy.effectiveDate,policyId:key,
        lineRef,agencyCents,transactionType:'RECEIPT',reviewStatus:eligible?'ELIGIBLE':'INELIGIBLE',note,postedCents:0,
        reviewedAt:createdAt,reviewedBy:createdBy,reviewEvidence:name+' · November 2026'};
    });
    if(id==='c') {
      for(const label of ['Agent totals','Report totals']){
        rows.push({...rows[0],id:'summary-'+rows.length,sourceRow:rows.length+2,policyId:'',policyNumber:label,lineRef:'',effectiveDate:'',deleted:true,
          agencyCents:totalCents,summaryLabel:label,reviewStatus:'PENDING',note:'Total or subtotal'});
      }
    }
    if (importing) {
      const headers=['Policy','Insured name','Invoice #','Amount','Policy effective date','Invoice date'];
      if(id!=='a') headers.push('Transaction ID');
      tables.set(id,[headers,...rows.map(r=>[
        id==='d'?'X1234567 BIP':r.policyNumber,policies.find(p=>p.id===r.policyId)!.accountName,'DEMO-INVOICE-'+id.toUpperCase(),
        (r.agencyCents!/100).toFixed(2),r.effectiveDate,id==='b'?'10/19/2026':'11/10/2026',...(id==='a'?[]:[r.lineRef])
      ])]);
      rows.length=0;
      const message=id==='a'?'Compare references for three policies on one invoice.':id==='b'?'Compare the invoice date with the policy effective date.':'Check the BIP number, insured and term together.';
      issues.push({intakeId:id,settlementId:'receipt-'+id,message});
    }
    if(processing && (id==='a' || id==='e')) {
      for(const row of rows) {
        const policy=policies.find(p=>p.id===row.policyId)!;
        if(id==='e') {
          policy.ownerWritten={by:createdBy,at:createdAt,reason:'Term written by the agency owner.'};
          policy.originalWriter={id:createdBy,name:'Taylor Wells',servicingId:'producer',recordedAt:createdAt,recordedBy:createdBy};
          Object.assign(policy,{producerId:createdBy,producerName:'Taylor Wells',agreement:'Owner-written · agency only',producerBps:0,planVersion:0});
        }
        row.reviewStatus='PENDING';row.note='';
        delete row.reviewedAt;delete row.reviewedBy;delete row.reviewEvidence;
        if(id==='a' && row===rows[2]) {row.policyId='';row.policyNumber='TEST-UNMATCHED';}
        row.raw=[row.policyNumber,row.lineRef,(row.agencyCents!/100).toFixed(2),row.effectiveDate,'RECEIPT'];
      }
      if(id==='a') {
        rows.push({...rows[0],id:'summary',sourceRow:5,policyId:'',policyNumber:'Agent totals',effectiveDate:'',lineRef:'',
          summaryLabel:'Agent totals',agencyCents:totalCents,raw:['Agent totals','',(totalCents/100).toFixed(2),'','']});
      }
      tables.set(id,[['Policy','Reference','Amount','Effective','Transaction'],...rows.map(r=>r.raw!)]);
    }
    // Reproduce the four receipt checks without saving or approving anything.
    if(scenario==='checks' && id==='a') {
      const row=rows[0];
      row.raw=[row.policyNumber,row.lineRef,(row.agencyCents!/100).toFixed(2),row.effectiveDate,'RENEWAL'];
      row.reviewStatus='PENDING';
      row.note='';
      delete row.reviewedAt;delete row.reviewedBy;delete row.reviewEvidence;
    }
    if(scenario==='checks' && id==='c') {
      tables.set(id,[['Policy','Transaction ID','Amount','Policy effective date','Transaction'],
        ...rows.map(r=>[r.policyNumber,r.summaryLabel==='Agent totals'?'11/30/26':r.lineRef,
          (r.agencyCents!/100).toFixed(2),r.effectiveDate,r.summaryLabel?'':'NEW'])]);
      rows.length=0;
    }
    if(blocked) issues.push({intakeId:id,settlementId:'receipt-'+id,rowId:rows[1].id,rowVersion:1,field:'reference',
      conflict:{intakeId:'prior',rowId:'prior-line',reference:rows[1].lineRef},
      message:'Another receipt uses “'+rows[1].lineRef+'”. Check the transaction reference against the original statement.'});
    sources.push({intake:{id,version:1,carrierId:'c',carrierName:name,reference:name+' · November 2026',filename:'example-'+id+'.csv',
      source:'fictional/'+id,fileHash:id,documentReceivedOn:'2026-12-16',totalCents,createdAt,createdBy,status:'OPEN',...intakeSummary(rows,'c',policies)},
      rows,settlements:awaiting?[]:[{id:'receipt-'+id,version:1,intakeId:id,carrierId:'c',reference:'DEMO-DEPOSIT-'+id.toUpperCase(),receivedOn,
        totalCents,settlementType:'DEPOSIT',evidence:'Fictional receipt',status:'RECORDED',allocations:[],postedRows:[],statementIds:[],createdAt,createdBy}]});
  }
  if(scenario==='followup') sources.find(s=>s.intake.id==='c')!.intake.pendingBankActivity={by:createdBy,at:createdAt};
  const calculations=payrollPreview(projected,cycle.cutoff).map(r=>{
    const id=projected.find(p=>p.id===r.policyId)!.entries[0].statementId;
    return {...r,intakeId:id,settlementId:'receipt-'+id,reference:sources.find(s=>s.intake.id===id)!.intake.reference};
  });
  const totalCents=calculations.reduce((n,l)=>n+l.amountCents,0);
  const workspace:CommissionRunWorkspace={
    payroll:{owner:true,environment:'local',settings:defaultPayrollSettings('owner@example.invalid'),cycles:[cycle],batches:[],deliveries:[]},
    sources,deposits:[],groups:[],events:[],
    preview:{token:'fictional-december',cycleId:cycle.id,totalCents,agencyCents:runAgencyCents(calculations),
      employees:[{id:'producer',name:'Avery Brooks',amountCents:totalCents}],calculations,issues,held:[],
      pendingCount:sources.filter(s=>s.settlements.some(r=>r.receivedOn<=cycle.cutoff)).length},
  };
  if(scenario==='checks'){
    const receipt=sources.find(s=>s.intake.id==='e')!.settlements[0];
    workspace.preview!.employees=[];
    workspace.preview!.agencyOnlyByReceipt=[{settlementId:receipt.id,amountCents:receipt.totalCents}];
    issues.push({action:'runs',message:'No employee earnings are ready in this run.'});
  }
  // This closed statement remains outside the payroll. It is available for comparison only.
  let prior:RunSource|undefined;
  if(scenario==='reference') {
    const current=sources.find(s=>s.intake.id==='c')!;
    const row={...current.rows[1],id:'prior-line',intakeId:'prior',sourceRow:2,agencyCents:21300,postedCents:21300};
    const intake={...current.intake,id:'prior',filename:'prior.pdf',source:'fictional/prior',fileHash:'prior',
      reference:'Greater New York · October 2026',statementDate:'2026-10-31',documentReceivedOn:'2026-11-04',
      totalCents:21300,...intakeSummary([row],'c',policies)};
    prior={intake,rows:[row],settlements:[{...current.settlements[0],id:'prior-receipt',intakeId:'prior',reference:'Prior deposit',
      receivedOn:'2026-11-04',totalCents:21300,status:'POSTED',allocations:[{rowId:row.id,amountCents:21300}],postedRows:[row.id]}]};
  }
  return {policies,workspace,tables,prior};
}
