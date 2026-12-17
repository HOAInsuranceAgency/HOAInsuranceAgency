import {expect,it} from 'vitest';
import {checkedAliases,carrierCandidates,matchingLayout} from '../../../shared/commissionAutomation';
import {canProposeNumber,originalOptions,suggestedTerm} from '../../../shared/commissionLinking';
import {checkPendingSetup} from '../../../shared/commissionSetup';
import {exactPolicyMatches,type IntakeRow} from '../../../shared/commissionIntake';
import type {CommissionOverview,CommissionEntry} from '../../../shared/commissions';
import {prepareSavedStatementFormat} from '../lib/commissionSourceGuidance';
import {statementDetails} from '../lib/commissionStatementDetails';
import {commissionAccount,commissionPolicy} from './commissionFixtures';

const policy=commissionPolicy();
const carriers=[{...policy.carrierTerms,name:'Greater New York'},{...policy.carrierTerms,id:'second',name:'Vermont Mutual'}];
const source: IntakeRow={id:'r',intakeId:'s',version:1,policyNumber:'POL 1',policyId:'',effectiveDate:policy.effectiveDate,
  lineRef:'DEP-001',transactionType:'RECEIPT',sourceDetails:{insured:'Cedar HOA'},reviewStatus:'PENDING',note:'',postedCents:0};
it('reads labeled statement facts even with two identical printed summaries and a separate transaction date',()=>{
  const rows=[['Carrier','GNY'],['Statement No.','NY-301'],['Statement period','November 2026'],
    ['Statement date','November 30, 2026'],['Policy','Invoice date','Commission'],
    ['1100','10/19/2026','15.22'],['AGENT TOTALS','11/30/26','$6,307.45'],['REPORT TOTALS','','$6,307.45']];
  expect(statementDetails([{rows}],'',carriers)).toEqual({carrierId:'c',totalCents:630745,statementPeriod:'November 2026',
    statementDate:'2026-11-30',reference:'NY-301',conflicts:[]});
  expect(statementDetails([{rows:rows.slice(0,6)}],'',carriers).totalCents).toBeUndefined();
});
it('leaves conflicts for manual review and keeps the statement date separate from payment',()=>{
  const info=statementDetails([],'Carrier: Vermont Mutual\nStatement # 0041\nStatement date: 11/30/26\nPaid 12/15/26\nStatement total $23.12\nGrand total $26.00',carriers,[],'GNY November.pdf');
  expect(info).toMatchObject({reference:'0041',statementDate:'2026-11-30',carrierId:undefined,totalCents:undefined});
  expect(info.conflicts.sort()).toEqual(['carrier','printed total']);
});
it('matches whole carrier phrases, leaves ambiguous aliases unresolved and rejects generic descriptions',()=>{
  const aliases=[{id:'c',version:1,names:checkedAliases(['Empire Ins'])}];
  expect(carrierCandidates('ACH / EMPIRE-INS 5198',carriers,aliases)).toEqual([carriers[0]]);
  expect(carrierCandidates('Empire Ins or Vermont Mutual',carriers,aliases)).toHaveLength(2);
  expect(carrierCandidates('AGNY7',carriers,aliases)).toEqual([]);
  expect(()=>checkedAliases(['C.A.I.S','c a i s'])).toThrow(/duplicate/);
  expect(()=>checkedAliases(['ACH'])).toThrow();
});
it('chooses one saved layout and refuses competing sheets, ambiguous mappings and carrier changes',()=>{
  const a={id:'a',version:1,carrierId:'c',headers:['ABC','DEF','GH'],mapping:{policy:0,reference:1,amount:2,effective:-1,transaction:-1}};
  const b={...a,id:'b',headers:['LOC','VAL','ID'],mapping:{...a.mapping,reference:2,amount:1}};
  const table={rows:[['Report'],b.headers,['POL-1','31.00','T-1']]};
  expect(prepareSavedStatementFormat([table],[a,b],'s','c',[policy])?.[0]).toMatchObject({agencyCents:3100,lineRef:'T-1',reviewStatus:'PENDING'});
  expect(prepareSavedStatementFormat([table,table],[a,b],'s','c',[policy])).toBeUndefined();
  expect(prepareSavedStatementFormat([table],[a,b],'s','second',[policy])).toBeUndefined();
  expect(matchingLayout([a,a],'c',a.headers)).toBeUndefined();
  expect(matchingLayout([a,b],'c',['DEF','ABC','GH'])).toBeUndefined();
});
it('needs the full number, insured, same carrier and start date before allowing a formatting difference',()=>{
  expect(exactPolicyMatches(source,'c',[policy])).toEqual([policy]);
  for(const change of [{sourceDetails:undefined},{sourceDetails:{insured:'Pine HOA'}},{effectiveDate:''},{policyNumber:'POL-01'},{policyNumber:'POL1-26'}])
    expect(exactPolicyMatches({...source,...change},'c',[policy])).toEqual([]);
  expect(exactPolicyMatches(source,'other',[policy])).toEqual([]);
  expect(exactPolicyMatches(source,'c',[policy,{...policy,id:'q',policyNumber:'POL.1'}])).toEqual([]);
  expect(exactPolicyMatches({...source,policyNumber:''},'c',[{...policy,policyNumber:''}])).toEqual([]);
});
it('suggests the contiguous renewal for review without treating its preceding number as an exact match',()=>{
  const renewal={...policy,id:'r',transaction:'RENEWAL' as const,policyNumber:'POL-2',effectiveDate:policy.expirationDate};
  const row={...source,effectiveDate:renewal.effectiveDate};
  expect(suggestedTerm(row,'c',[policy,renewal])?.reason).toMatch(/preceding term/);
  expect(exactPolicyMatches(row,'c',[policy,renewal])).toEqual([]);
  expect(suggestedTerm(row,'c',[policy,renewal,{...renewal,id:'x'}])).toBeUndefined();
});
it('only offers a missing number on the right term and rejects transaction references or another account’s policy',()=>{
  const pending={...policy,policyNumber:'bound-123'};
  expect(canProposeNumber(source,pending,'c',[pending])).toBe(true);
  expect(canProposeNumber({...source,policyNumber:source.lineRef},pending,'c',[pending])).toBe(false);
  expect(canProposeNumber(source,pending,'c',[pending,{...policy,id:'other',accountId:'other'}])).toBe(false);
  expect(canProposeNumber(source,policy,'c',[policy])).toBe(false);
});
it('checks setup against the current agreement, account and carrier even if the old setup issues remain saved',()=>{
  const item={...policy,boundOn:'2026-01-01',issues:['Missing plan']};
  const data:CommissionOverview={policies:[],batches:[],statements:[],accounts:[commissionAccount()],plans:[],carriers};
  expect(checkPendingSetup(item,data)?.blockers).toHaveLength(1);
  data.plans.push({id:'producer',producerId:policy.producerId,name:'Avery',version:4,
    terms:[{from:'2026-01-01',agreement:'Plan A',newBps:1000,renewalBps:500}]});
  expect(checkPendingSetup(item,data)).toMatchObject({label:'Ready to confirm',blockers:[],versions:{plan:4,carrier:1,pending:1,account:2}});
  expect(checkPendingSetup({...item,transaction:'RENEWAL'},data)?.facts[0]).toContain('5%');
  expect(checkPendingSetup({...item,agencyRateUnits:undefined},data)?.label).toBe('Check agency rate');
});
it('ranks originals by remaining balance and carrier reference, omitting exhausted, future and fee entries',()=>{
  const entry:CommissionEntry={id:'e',statementId:'1234',lineRef:'DEP-001 / 1234',receivedOn:'2026-11-01',kind:'RECEIPT',
    agencyCents:8000,producerCents:800,eligible:true,eligibilityNote:'test'};
  const child={...entry,id:'child',kind:'REVERSAL' as const,originalId:'e',lineRef:'Rev',agencyCents:-5000};
  const row={...source,transactionType:'REVERSAL' as const};
  const entries:CommissionEntry[]=[entry,child,{...entry,id:'late',receivedOn:'2026-12-30'},
    {...entry,id:'fee',revenueKind:'BROKER_FEE'},{...entry,id:'old',supersededBy:'e'}];
  const result=originalOptions(row,{...policy,entries},-3000,'2026-12-01');
  expect(result.options).toHaveLength(1);
  expect(result.suggestion).toMatchObject({reference:'DEP-001',remaining:3000});
  expect(originalOptions(row,{...policy,entries},-3001,'2026-12-01').suggestion).toBeUndefined();
  expect(originalOptions(row,{...policy,entries:[entry,{...entry,id:'second'}]},-8000).suggestion).toBeUndefined();
  expect(originalOptions(row,{...policy,entries:[entry,{...child,agencyCents:-8000}]},-8000).options).toHaveLength(0);
  expect(originalOptions({...row,transactionType:'RESTORATION'},{...policy,entries},5000).suggestion?.entry.id).toBe('child');
});

it('reads printed titles and columns and avoids a guess when the filename conflicts with the carrier',()=>{
  const details=statementDetails([{rows:[['Statement #','Statement Date','Statement Total'],['G-550','12/01/26','100.00']]}],
    'GNY\nCarrier Commission Statement - November 2026',carriers);
  expect(details).toMatchObject({carrierId:'c',statementPeriod:'November 2026',reference:'G-550',statementDate:'2026-12-01',totalCents:10000});
  expect(statementDetails([],'Carrier:Unknown Company',carriers,[],'GNY.pdf').carrierId).toBeUndefined();
});
