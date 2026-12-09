import {expect,it} from 'vitest';
import {readPaymentConfirmation} from '../../../shared/commissionPaymentEvidence';
import type {CommissionBatch} from '../../../shared/commissions';
const batches=[{id:'b',producerId:'employee1',producerName:'Avery'}] as CommissionBatch[];
const csv=(row:string)=>'Employee,Payment date,Amount,Reference\n'+row;
it('reads actual confirmation dates and amounts without planned payroll defaults',()=>{
  expect(readPaymentConfirmation(csv('Avery,2026-11-27,536.80,PAY-1'),batches,'2026-12-09')).toEqual([{batchId:'b',producerName:'Avery',occurredOn:'2026-11-27',amountCents:53680,reference:'PAY-1'}]);
});
it.each(['Avery,,536.80,PAY-1','Avery,2027-01-01,536.80,PAY-1','Avery,2026-02-30,536.80,PAY-1','Avery,2026-11-27,0,PAY-1','Avery,2026-11-27,536.801,PAY-1','Avery,2026-11-27,536.80,','Unknown,2026-11-27,536.80,PAY-1'])('rejects missing, ambiguous or invalid evidence: %s',row=>{
  expect(()=>readPaymentConfirmation(csv(row),batches,'2026-12-09')).toThrow();
});
it('rejects duplicate employees and ambiguous names instead of guessing which payment applies',()=>{
  const row='Avery,2026-11-27,536.80,PAY-1';
  expect(()=>readPaymentConfirmation(csv(row+'\n'+row),batches,'2026-12-09')).toThrow('one payment');
  expect(()=>readPaymentConfirmation(csv(row),[...batches,{...batches[0],id:'b2',producerId:'employee2'}],'2026-12-09')).toThrow('ambiguous');
});
