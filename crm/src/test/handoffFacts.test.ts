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

it('clears IPFS billing only on confirmed external collection and keeps conflicting charges visible',()=>{
  const financed={...policy,billType:'AGENCY',ipfsAmountFinanced:4000,ipfsAgreementRef:'private-agreement',
    ipfsConfirmedAt:'2027-01-04T14:00:00Z',ipfsConfirmedBy:'private-staff'};
  const complete=currentHandoff(base,financed,[],[]);
  expect(get(complete)).toEqual(['DONE','OPEN','OPEN']);
  expect(complete.tasks[0].evidence).toContain('IPFS');
  expect(JSON.stringify(complete)).not.toContain('private-');
  for(const missing of [{ipfsAgreementRef:' '},{ipfsConfirmedBy:null},{ipfsConfirmedAt:'invalid'},
      {ipfsAmountFinanced:0},{ipfsAmountFinanced:null},{accountId:'other'},{billType:'DIRECT'}]){
    expect(get(currentHandoff(complete,{...financed,...missing},[paid],[]))[0]).toBe('OPEN');
  }
  expect(get(currentHandoff(complete,financed,[{...paid,status:'SENT'}],[]))[0]).toBe('OPEN');
  expect(get(currentHandoff(complete,financed,[{...paid,status:'VOID'}],[]))[0]).toBe('DONE');
});

it('keeps collections under the original invoice terms, including a payment failure and a reopened draft',()=>{
  const invoice={...paid,status:'SENT',dueAt:'2027-01-18',stripePaymentIntentId:'failed'};
  const issued=currentHandoff(base,policy,[paid,invoice],[]);
  expect(issued.tasks[0]).toMatchObject({payment:{dueOn:'2027-01-18',needsAttention:true},status:'OPEN',label:'Review payment issue'});
  expect(issued.tasks[0].evidence).toContain('Preparation complete');
  expect(currentHandoff(base,policy,[invoice,{...paid,status:'DRAFT'}],[]).tasks[0].payment).toBeUndefined();
  expect(currentHandoff(base,policy,[paid],[]).tasks[0].status).toBe('DONE');
});

it.each(['OPEN','WAITING'] as const)('requires receipt even for a legacy %s binder with a guessed date',status=>{
  const input:PolicyHandoff={...base,tasks:[{...base.tasks[0],id:'binderDelivery',status},base.tasks[0]]};
  const read=currentHandoff(input,policy,[],[]);
  expect(read.tasks.map(t=>t.awaitingStart)).toEqual(['BINDER_RECEIPT','BILLING_INPUTS']);
  expect(input.tasks.some(t=>t.awaitingStart)).toBe(false);
});
