import {describe,it,expect} from 'vitest';
import {commissionPolicy,line,statement} from './commissionFixtures';
import {prepareStatementImport} from '../../../shared/commissionImport';
import {prepareIntakeRows,ownerWrittenReason,rowIssues,type IntakeSettlement,type StatementIntake} from '../../../shared/commissionIntake';
import {appendEntry} from '../../../shared/commissions';
import {policyFactKey,changedPolicyFacts} from '../../../shared/commissionRun';
import {planStatementReview,suggestPortions} from '../lib/commissionProcessing';
import {statementPrepared} from '../lib/commissionStatementProgress';

const policy=commissionPolicy();
const source={id:'file',status:'OPEN',carrierId:'c',totalCents:10000, rowCount:1,rowTotalCents:10000,needsReview:0,postedCents:0} as StatementIntake;
const header=['Policy','Reference','Amount','Effective','Transaction'];
const receipt=['POL-1','TX1','100.00','2026-01-01','RECEIPT'];
const parse=(rows:string[][])=>prepareIntakeRows([header,...rows],{policy:0,reference:1,amount:2,effective:3,transaction:4},'file',0,[policy],'c');
const payment={id:'deposit',intakeId:'file',totalCents:10000,receivedOn:'2026-12-10',status:'RECORDED',allocations:[]} as unknown as IntakeSettlement;
const ownerWritten={at:'2026-12-01T10:00:00Z',by:'reviewer',reason:'Owner wrote this policy'};
describe('statement preparation',()=>{
  it('prepares totals, layout, balance and informational exclusions while retaining raw values and exception dollars',()=>{
    const rows=parse([receipt,['OTHER','missing','20.00','',''],['Agent totals','11/30/26','120.00','',''],
      ['Sub-total','','120.00','',''],['Prior balance','','4.20','',''],['Information only','','','',''],['Page 1 of 2','','','','']]);
    const plan=planStatementReview({...source,totalCents:12000},rows,[policy],[]);
    expect(plan.reconciled).toBe(true);
    expect(plan.total).toBe(12000);
    expect(plan.routine).toHaveLength(1);
    expect(plan.earnings).toBe(1600);
    expect(plan.versions).toEqual({p:1});
    expect(plan.exceptions).toEqual([rows[1]]);
    expect(plan.exclusions.map(r=>r.exclusion?.code)).toEqual(['total','total','balance','information','layout']);
    expect(plan.exclusions[0]).toMatchObject({deleted:true,raw:rows[2].raw});
    expect(rows.some(r=>r.deleted||r.reviewStatus!=='PENDING')).toBe(false);
    expect(planStatementReview(source,rows,[policy],[]).reconciled).toBe(false);
    expect(planStatementReview({...source,totalCents:undefined},rows,[policy],[]).reconciled).toBe(false);
  });
  it.each(['Transaction ID','Invoice #'])('proposes dated GNY totals in %s without losing evidence',heading=>{
    const mapping={policy:0,reference:1,amount:2,effective:3,transaction:4};
    const rows=prepareIntakeRows([['Policy',heading,...header.slice(2)],receipt,
      ['Agent totals','11/30/26','100.00','',''],['Report totals','','100.00','','']],mapping,'file',0,[policy],'c');
    const plan=planStatementReview(source,rows,[policy],[]);
    expect(plan).toMatchObject({reconciled:true,total:10000,earnings:1600});
    expect(plan.exclusions.map(r=>r.summaryLabel)).toEqual(['Agent totals','Report totals']);
    expect(plan.exclusions[0].sourceDetails).toEqual(rows[1].sourceDetails);
    expect(plan.exclusions[0].raw?.[1]).toBe('11/30/26');
    for(const conflict of [
      {...rows[1],effectiveDate:'2026-07-20'},
      {...rows[1],lineRef:'12/01/26'},
      {...rows[1],sourceDetails:{transactionId:'11/30/26',invoice:'INV-42'}},
      {...rows[1],sourceDetails:{transactionId:'TX-100'}},
      {...rows[1],sourceDetails:{invoiceLine:'INV / POL'}},
      {...rows[1],lineRef:'02/30/26',raw:['Agent totals','02/30/26','100.00'],sourceDetails:{invoice:'02/30/26'}},
    ]) expect(planStatementReview(source,[conflict],[policy],[]).exclusions).toHaveLength(0);
  });
  it.each([['RENEWAL','NEW'],['New business','RENEWAL'],['NEW','RENEWAL']] as const)(
    'requires individual review of %s against a %s term',(printed,transaction)=>{
      const term={...policy,transaction};
      const table=[header,[...receipt.slice(0,4),printed]];
      const mapping={policy:0,reference:1,amount:2,effective:3,transaction:4};
      const rows=prepareIntakeRows(table,mapping,'file',0,[term],'c');
      expect(rows[0].policyId).toBe('p');
      expect(planStatementReview(source,rows,[term],[])).toMatchObject({routine:[],earnings:0,exceptions:rows,changed:[]});
      const draft=prepareStatementImport(table,mapping,[term],'c');
      expect(draft.lines[0].policyId).toBe('');
      expect(draft.warnings[0]).toMatch(/term and rate/);
      const matching={...policy,transaction:transaction==='NEW'?'RENEWAL' as const:'NEW' as const};
      expect(planStatementReview(source,rows,[matching],[]).routine).toHaveLength(1);
  });
  it('does not exclude a real reference, transaction or renamed summary',()=>{
    const rows=parse([['Total','TX1','25','',''],['Information only','','30','','RECEIPT'],['Report totals','','100','','']]);
    rows[2].policyNumber='POL-1';
    expect(planStatementReview(source,rows,[policy],[]).changed).toEqual([]);
  });
  it('keeps conflicting, corrected, earlier, previously reviewed and locked receipts out of automatic confirmation',()=>{
    const [r]=parse([receipt]);
    for(const other of [{...r,note:'review'}, {...r,reviewedAt:'earlier'}, {...r,lineRef:'TX2'}, {...r,importIssue:'Check'},
      {...r,effectiveDate:''},{...r,sourceDetails:{insured:'Other account'}},{...r,postedCents:1000}])
      expect(planStatementReview(source,[other],[policy],[]).changed).toEqual([]);
    expect(planStatementReview(source,[r],[policy,{...policy,id:'other'}],[]).changed).toEqual([]);
    expect(planStatementReview(source,[r],[{...policy,receiptsFrom:'2026-12-14'}],[payment]).changed).toEqual([]);
    expect(planStatementReview(source,[r],[policy],[{...payment,allocations:[{rowId:r.id,amountCents:200}]}]).changed).toEqual([]);
    expect(planStatementReview(source,[r,{...r,id:'two',policyId:''}],[policy],[]).changed).toEqual([]);
  });
  it('keeps owner agency dollars and never projects a producer earning or changes the original decision',()=>{
    const owned={...policy,ownerWritten};
    const [r]=parse([receipt]);
    const plan=planStatementReview(source,[r],[owned],[]);
    expect(plan.earnings).toBe(0);
    expect(plan.agency).toBe(10000);
    expect(plan.proposed[0]).toMatchObject({reviewStatus:'INELIGIBLE',note:ownerWrittenReason});
    expect(rowIssues({...r,reviewStatus:'ELIGIBLE'},'c',[owned]).join()).toMatch(/owner-written/);
    expect(()=>appendEntry(owned,line({eligible:true}),statement(),'new')).toThrow(/owner-written/);
    expect(changedPolicyFacts(policyFactKey(policy),owned)).toEqual(expect.arrayContaining([expect.objectContaining({label:'Owner-written term'})]));
    expect(policy.entries).toEqual([]);
    expect(r.reviewStatus).toBe('PENDING');
  });
  it('waits for receipt verification, balanced rows and any necessary split allocations',()=>{
    expect(statementPrepared(source,[])).toBe(false);
    expect(statementPrepared({...source,needsReview:1},[payment])).toBe(false);
    expect(statementPrepared(source,[payment])).toBe(true);
    const half={...payment,totalCents:5000};
    expect(statementPrepared(source,[half])).toBe(false);
    expect(statementPrepared(source,[half,{...half,id:'second'}])).toBe(false);
    const allocated={...half,status:'POSTING' as const,review:{token:'approved'} as IntakeSettlement['review'],allocations:[{rowId:'row',amountCents:5000}]};
    expect(statementPrepared(source,[allocated,{...allocated,id:'second'}])).toBe(true);
  });
});
describe('payment proposals',()=>{
  const parts=(...amounts:number[])=>amounts.map((cents,i)=>({id:String(i),cents}));
  it('finds the only combination in cents, including a single partial balance',()=>{
    expect(suggestPortions(parts(4306,13149,36234),17455)).toEqual(parts(4306,13149));
    expect(suggestPortions(parts(13149),4306)).toEqual(parts(4306));
    expect(suggestPortions(parts(1,2,3),5)).toEqual(parts(1,2,3).slice(1));
  });
  it('never picks between competing exact, combined, partial or invalid candidates',()=>{
    for(const group of [parts(2,2),parts(2,1,1),parts(3,4),parts(-1,2),parts(2,0),parts(1,1,1)])
      expect(suggestPortions(group,2)).toEqual([]);
    expect(suggestPortions(parts(1,2,3),6,2)).toEqual([]);
  });
});
