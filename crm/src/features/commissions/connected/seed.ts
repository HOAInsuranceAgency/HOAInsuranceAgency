import type { State, Statement } from './types';

/** Fictional, explicitly labeled fixtures. Historical amounts are reproduced without private records. */
export function createSeed(scenario: 'monthly' | 'historical' | 'large' | 'agency' = 'monthly'): State {
  const historical = scenario === 'historical';
  const today = historical ? '2026-11-24' : '2026-12-09';
  const receipt1 = historical ? '2026-10-29' : '2026-12-07', receipt2 = historical ? '2026-11-09' : '2026-12-08';
  const statement = (id:string,name:string,carrierId:string,total:number,rows:Statement['rows']):Statement => ({ id,name,carrierId,total,rows,prepared:false,fingerprint:id,version:1,date:receipt1,sourceText:'', });
  const state: State = {
    schema:1, today, revision:0,
    employees:[{id:'avery',name:'Avery Brooks'},{id:'jamie',name:'Jamie Ellis'},{id:'owner',name:'Morgan Lee',owner:true}],
    carriers:[{id:'harbor',name:'Harbor Mutual'},{id:'summit',name:'Summit Specialty'}],
    accounts:[
      {id:'cedar',name:'Cedar Coast Condominium',workOwner:'avery',historyConfirmed:false,relationship:{name:'Lighthouse Management',from:'2026-01-01',classification:'GIM',approved:true}},
      {id:'south',name:'Orchard Gate Association',workOwner:'avery',historyConfirmed:false,relationship:{name:'Independent board',from:'2026-01-01',classification:'STANDARD',approved:true}},
      {id:'willow',name:'Willow Glen Association',workOwner:'avery',historyConfirmed:false,relationship:{name:'Lighthouse Management',from:'2026-01-01',classification:'GIM',approved:true}},
      {id:'maple',name:'Maple Grove Condominium',workOwner:'avery',historyConfirmed:false,relationship:{name:'Lighthouse Management',from:'2026-01-01',classification:'GIM',approved:true}},
      {id:'rock',name:'Rock Harbor Heights',workOwner:'owner',historyConfirmed:true,neverBound:true,relationship:{name:'Independent board',from:'2026-01-01',classification:'STANDARD',approved:true}},
    ],
    policies:[
      ['p1','cedar','TEST-BIP-D7318452-26-42','harbor','2026-08-28',982600,undefined],
      ['p2','south','TEST-BIP-00D6807921','harbor','2026-10-04',267600,'avery'],
      ['p3','willow','TEST-0105978555-LB','harbor','2026-08-26',142087,'avery'],
      ['p4','maple','SUM-2026-100','summit','2026-08-01',959380,'avery'],
      ['p5','maple','SUM-2026-200','summit','2026-08-01',959380,'avery'],
      ['quote','rock','QUOTE-ROCK-2026','harbor','2026-12-15',1250000,undefined],
    ].map(([id,accountId,number,carrierId,effective,premium,recipient])=>({id:id as string,accountId:accountId as string,number:number as string,carrierId:carrierId as string,effective:effective as string,expires:(effective as string).replace('2026','2027'),premium:premium as number,recipient:recipient as string|undefined,agencyBps:1500,transaction:'NEW',boundOn:id==='quote'?undefined:(effective as string),status:id==='quote'?'QUOTED':recipient?'TRACKED':'PENDING_SETUP',agreementId:recipient?'agreement-avery':undefined,version:1,authorized:true,carrierConfirmed:true,billingReady:true,setupOwner:'owner'})),
    agreements:[{id:'agreement-avery',name:'Avery · approved commission agreement',employeeId:'avery',from:'2026-01-01',newBps:2000,renewalBps:1600,gimNewBps:1000,gimRenewalBps:800,version:1,evidenceId:'agreement-doc'}, {id:'agreement-jamie',name:'Jamie · approved commission agreement',employeeId:'jamie',from:'2026-01-01',newBps:1600,renewalBps:1200,gimNewBps:1000,gimRenewalBps:800,version:1,evidenceId:'agreement-doc'}],
    statements:[
      statement('harbor-statement','Harbor Mutual · December statement','harbor',208842,[
        {id:'h1',policyNumber:'D7318452 BIP',reference:'H-001',amount:147389,effective:'2026-08-28',transaction:'NEW'},
        {id:'h2',policyNumber:'D6807921 BIP',reference:'H-002',amount:40140,effective:'2026-10-04',transaction:'NEW'},
        {id:'h3',policyNumber:'TEST-0105978555 LB',reference:'H-003',amount:21313,effective:'2026-08-26',transaction:'RENEWAL'},
        {id:'h-total',policyNumber:'TOTAL COMMISSION',reference:'',amount:208842,summary:true},
        {id:'h-premium',policyNumber:'YEAR TO DATE PREMIUM',reference:'',amount:2421633,summary:true},
      ]),
      statement('summit-statement','Summit Specialty · December statement','summit',287814,[
        {id:'s1',policyNumber:'SUM-2026-100',reference:'S-001',amount:143907,effective:'2026-08-01',transaction:'NEW'},
        {id:'s2',policyNumber:'SUM-2026-200',reference:'S-002',amount:143907,effective:'2026-08-01',transaction:'NEW'},
        {id:'s-total',policyNumber:'TOTAL COMMISSION',reference:'',amount:287814,summary:true},
      ]),
    ],
    receipts:[
      {id:'receipt-h',carrierId:'harbor',amount:208842,receivedOn:receipt1,reference:'HM-ACH-001',evidence:{kind:'document',id:'bank-h',version:1},verified:true,portions:{},kind:'DIRECT'},
      {id:'receipt-s',carrierId:'summit',amount:287814,receivedOn:receipt2,reference:'SS-CHECK-001',evidence:{kind:'document',id:'bank-s',version:1},verified:true,portions:{},kind:'DIRECT'},
    ],
    documents:[
      {id:'agreement-doc',name:'Approved fictional employee agreement',date:'2026-01-01',kind:'AGREEMENT',text:'Fictional agreement: Standard new 20%, renewal 16%; GIM new 10%, renewal 8%. Earlier accounts included. No first-bind cutoff. Owner/house business receives no employee commission.'},
      {id:'bank-h',name:'Harbor ACH receipt',date:receipt1,kind:'RECEIPT',amount:208842,text:'Fictional bank evidence. Harbor Mutual agency commission received: $2,088.42. Reference HM-ACH-001.'},
      {id:'bank-s',name:'Summit check receipt',date:receipt2,kind:'RECEIPT',amount:287814,text:'Fictional check receipt: $2,878.14, received on the recorded date. Deposit processing is a separate event.'},
    ], invoices:[],
    runs:[{id:'current',name:historical?'November payroll pattern · fictional':'December payroll · fictional',from:historical?'2026-10-01':'2026-12-01',cutoff:today,payday:historical?'2026-11-27':'2026-12-11',statementIds:[],status:'OPEN',snapshots:[],payments:[]},
      {id:'previous',name:'Earlier completed payroll · fictional',from:'2026-10-01',cutoff:'2026-10-23',payday:'2026-10-30',statementIds:[],status:'PAID',snapshots:[{version:1,fingerprint:'archived',approvedOn:'2026-10-24',approvedBy:'Morgan Lee',lines:[],total:1500,heldRows:[],cutoff:'2026-10-23',payday:'2026-10-30'}],submitted:{sentOn:'2026-10-26',evidence:{kind:'document',id:'archive-sent'},reportVersion:1},payments:[{id:'archive-payment',identity:'archive',employeeId:'avery',amount:1500,paidOn:'2026-10-30',reference:'Archived payroll confirmation',evidence:{kind:'document',id:'archive-paid'}}]},
    ],events:[{id:'seed',on:today,title:'Saved CRM records are ready',detail:'Fictional policies, dated agreements, relationships and two actual-receipt examples are available.'}],formats:{},
    settings:{reviewDays:2,handoffDays:1,processingDays:1,setupOwner:'owner',backupOwner:'owner',reportEmailsEnabled:false,paydayDay:11,cutoffDay:9,expectedCarrierIds:['harbor','summit']},
  };
  state.agreements.find(a=>a.id==='agreement-jamie')!.evidenceId='agreement-jamie-doc';
  state.documents.push({id:'agreement-jamie-doc',name:'Jamie approved fictional agreement',date:'2026-01-01',kind:'AGREEMENT',text:'Fictional Jamie agreement: Standard new 16%, renewal 12%; GIM new 10%, renewal 8%. Earlier accounts included. No first-bind cutoff.'});
  const archive=statement('archive-statement','Harbor · completed October source','harbor',15000,[{id:'archive-row',policyNumber:'D7318452 BIP',reference:'ARCHIVE-001',amount:15000,effective:'2026-08-28',transaction:'NEW',policyId:'p1'}]);
  archive.date='2026-10-23';archive.prepared=true;state.statements.push(archive);
  state.receipts.push({id:'archive-receipt',carrierId:'harbor',amount:15000,receivedOn:'2026-10-23',reference:'ARCHIVE-ACH',evidence:{kind:'document',id:'archive-bank'},verified:true,portions:{'archive-statement':15000},kind:'DIRECT'});
  state.documents.push(
    {id:'archive-bank',name:'Archived fictional bank receipt',date:'2026-10-23',kind:'RECEIPT',amount:15000,text:'Fictional agency receipt: $150.00. Reference ARCHIVE-ACH.'},
    {id:'archive-sent',name:'Archived fictional submission confirmation',date:'2026-10-26',kind:'SUBMISSION',runId:'previous',reportVersion:1,text:'Fictional report revision 1 was submitted on October 26.'},
    {id:'archive-paid',name:'Archived fictional payroll confirmation',date:'2026-10-30',kind:'PAYMENT',amount:1500,employeeId:'avery',runId:'previous',reportVersion:1,text:'Fictional payroll payment of $15.00 confirmed on October 30.'},
  );
  state.runs[1].statementIds=[archive.id];
  state.runs[1].snapshots[0].lines=[{rowId:'archive-row',statementId:archive.id,policyId:'p1',accountId:'cedar',receiptIds:['archive-receipt'],employeeId:'avery',agency:15000,shareBps:10000,rateBps:1000,employee:1500,agreementId:'agreement-avery',explanation:'Preserved approved calculation · GIM new business · 10% · rounded per source line'}];
  for(const s of state.statements){s.sourceText=['Policy,Reference,Commission,Effective,Transaction',...s.rows.map(r=>`${r.policyNumber},${r.reference},${(r.amount/100).toFixed(2)},${r.effective||''},${r.transaction||''}`)].join('\n');s.fingerprint=s.sourceText.trim();}
  if(historical) for(const s of state.statements)s.name=s.name.replace('December','October');
  if(scenario==='large') {
    const s=state.statements[1]; s.rows=Array.from({length:240},(_,i)=>({id:`large-${i}`,policyNumber:'SUM-2026-100',reference:`LARGE-${i+1}`,amount:1000,transaction:'NEW'})); s.total=240000;
    state.receipts[1].amount=240000; state.documents.find(d=>d.id==='bank-s')!.amount=240000;
    s.name='Summit · 240-row statement'; s.sourceText='Fictional saved-format statement, 240 transactions of $10.00.';s.fingerprint=s.sourceText;
  }
  if(scenario==='agency') {
    state.receipts=state.receipts.filter(r=>r.id!=='receipt-h');
    state.invoices=[{id:'invoice-h',name:'Harbor agency-bill reconciliation',carrierId:'harbor',statementId:'harbor-statement',collected:1500000,supplierDue:1291158,credits:0,receivedOn:receipt1,verifiedRetention:false}];
  }
  for(const r of state.receipts){const d=state.documents.find(d=>d.id===r.evidence.id);if(d){d.carrierId=r.carrierId;d.reference=r.reference;}}
  return state;
}
