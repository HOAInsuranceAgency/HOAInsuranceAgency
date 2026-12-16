import { expect, it } from 'vitest';
import {paymentExample} from '../../scripts/integrated-preview/paymentExample';
import {invoiceDisplayStatus} from '../../../shared/invoicePaymentStatus';
import {invoiceTotals} from '../../../shared/invoiceTotals';
it('retries a failed fictional payment without creating extra receivables or touching other invoices',()=>{
  const invoices:any[]=[{id:'other',status:'DRAFT'}],lines:any[]=[{id:'other'}];
  const step=(next?:string)=>paymentExample(invoices,lines,next);
  for(const state of ['DRAFT','SENT','PROCESSING','PAYMENT_FAILED','PROCESSING','PAID']){
    step(state);
    expect(step()).toBe(state);
    expect(invoiceDisplayStatus(invoices[1])).toBe(state);
    expect(invoiceTotals(lines.slice(1)).retail).toBe(1250);
    expect(invoices).toHaveLength(2);expect(lines).toHaveLength(2);
  }
  expect(()=>step('PAYMENT_FAILED')).toThrow();
  expect(step('RESET')).toBe('NONE');
  expect(invoices).toEqual([{id:'other',status:'DRAFT'}]);expect(lines).toEqual([{id:'other'}]);
});

it('isolates multiple bound policies, includes supplier charges once and excludes direct bill',()=>{
  const invoices:any[]=[],lines:any[]=[];
  const policy={id:'bound-one',accountId:'fresh',quoteId:'q',billType:'AGENCY',status:'ACTIVE',premium:1000,
    passThroughCharges:[{id:'tax',description:'Tax',kind:'TAX',amountCents:1250}]};
  const other={...policy,id:'bound-two',quoteId:'q2',premium:500};
  const run=(p:typeof policy,next?:string)=>paymentExample(invoices,lines,next,undefined,p);
  expect(()=>run({...policy,billType:'DIRECT'},'DRAFT')).toThrow(/agency-billed/);
  expect(()=>run({...policy,status:'DRAFT'},'DRAFT')).toThrow(/bound/);
  run(policy,'DRAFT');run(other,'DRAFT');run(other,'SENT');
  expect(invoiceTotals(lines.filter(l=>l.policyId===policy.id)).retail).toBe(1012.5);
  expect(()=>run({...policy,accountId:'another'},'SENT')).toThrow(/link/);
  run(policy,'RESET');
  expect(run(other)).toBe('SENT');
  expect(invoiceTotals(lines).retail).toBe(512.5);
  expect(invoices).toHaveLength(1);
});
