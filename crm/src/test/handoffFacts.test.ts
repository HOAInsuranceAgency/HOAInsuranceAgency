import {it,expect} from 'vitest';
import {currentHandoff, invoicesForPolicy} from '../../../shared/handoffFacts';
import type {PolicyHandoff} from '../../../shared/policyHandoff';
const policy={id:'p',accountId:'a',quoteId:'q',commissionSnapshotId:null};
const base:PolicyHandoff={accountId:'a',policyId:'p',quoteId:'q',ownerId:'rep',createdAt:'now',
  tasks:(['invoicePreparation','commissionSetup','policyCollection'] as const).map(id=>({
    id,label:id,ownerId:'rep',backupIds:[],provisional:false,dueAt:'soon',status:'OPEN',
  }))};
const paid={accountId:'a',id:'bill',policyId:'p',status:'PAID'};
const get=(h:PolicyHandoff)=>h.tasks.map(t=>t.status);
it('counts all active charges and recomputes both ways without affecting manual tasks',()=>{
  const complete=currentHandoff(base,{...policy,commissionSnapshotId:'p'},[paid,{...paid,id:'void',status:'VOID'}],[]);
  expect(get(complete)).toEqual(['DONE','DONE','OPEN']);
  expect(get(base)).toEqual(['OPEN','OPEN','OPEN']);
  for(const status of ['DRAFT','SENT','PROCESSING','PAYMENT_FAILED','PARTIALLY_PAID','REFUNDED','REVERSED']){
    expect(get(currentHandoff(complete,policy,[paid,{...paid,id:'other',status}],[]))).toEqual(get(base));
  }
  expect(get(currentHandoff(complete,policy,[],[]))).toEqual(get(base));
  expect(get(currentHandoff(complete,undefined,[paid],[]))).toEqual(get(base));
});
it('matches current account, grouped policies, line items and pre-bind quotes, respecting explicit links',()=>{
  const invoices=[paid,{...paid,id:'other',accountId:'b'},{...paid,id:'group',policyId:'x',groupedPolicyIds:['x','p']},
    {...paid,id:'wrong',policyId:'x',quoteId:'q'},{...paid,id:'quote',policyId:undefined,quoteId:'q'},
    {...paid,id:'lines',policyId:undefined},{...paid,id:'foreign',policyId:undefined}];
  expect(invoicesForPolicy(policy,invoices,[{invoiceId:'lines',accountId:'a',policyId:'p'},
    {invoiceId:'foreign',accountId:'b',policyId:'p'}]).map(i=>i.id)).toEqual(['bill','group','quote','lines']);
});
it('requires explicit direct billing with no agency charges to clear an invoice-free policy',()=>{
  const direct={...policy,billType:'DIRECT',clientBillingSelected:true};
  expect(get(currentHandoff(base,direct,[],[]))[0]).toBe('DONE');
  expect(get(currentHandoff(base,{...direct,brokerFee:50},[],[]))[0]).toBe('OPEN');
  expect(get(currentHandoff(base,direct,[{...paid,status:'SENT'}],[]))[0]).toBe('OPEN');
});
