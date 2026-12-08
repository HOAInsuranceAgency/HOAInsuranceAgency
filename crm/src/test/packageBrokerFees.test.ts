// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import { packageFeeView, packageFeeReport, type PackageBrokerFee } from '../../../shared/packageBrokerFees';
import { brokerFeeBalances } from '../lib/brokerFeeReporting';
import { calculateEmployeeProfitability } from '../../../shared/employeeProfitability';
const h=vi.hoisted(()=>({get:vi.fn(),model:vi.fn(),fee:vi.fn(),transact:vi.fn(),access:vi.fn()}));
vi.mock('../../amplify/functions/broker-fees/store',()=>({
  getRow:h.get,getModel:h.model,getFee:h.fee,transact:h.transact,table:()=> 'fees',modelTable:(n:string)=>n,
  db:{send:vi.fn()},feePut:(next:unknown,previous:unknown)=>({Put:{next,previous}}),
  versionCheck:(table:string,row:unknown)=>({ConditionCheck:{table,row}}),
}));
vi.mock('../../amplify/functions/crm-access/access',()=>({AccountAccess:class{requireRecord=h.access;}}));
vi.mock('../../amplify/functions/crm-access/user-status',()=>({activeTeamUserCheck:(actor:string)=>({ConditionCheck:{actor}})}));
import { packageFeeAction } from '../../amplify/functions/broker-fees/packageFees';
import { packageFeeBindingWrites } from '../../amplify/functions/broker-fees/packageFeeBinding';
const event={identity:{sub:'owner',groups:['OWNER']}};
const input={op:'savePackage',accountId:'a',id:'package-fee:test',version:0,name:'Package',quoteIds:['q1','q2'],policyIds:[],amountCents:1000000,effectiveDate:'2026-11-05',collectionMethod:'IPFS',financingReference:'37774432',documentId:'d',sourceReference:'Final PFA',coverageConfirmed:false};
const base:PackageBrokerFee={...input,kind:'PACKAGE_FEE',receipts:[],createdAt:'2026-12-01T00:00:00Z',updatedAt:'2026-12-01T00:00:00Z',updatedBy:'owner',version:1,collectionMethod:'IPFS'};
beforeEach(()=>{vi.clearAllMocks();h.get.mockResolvedValue(undefined);h.fee.mockResolvedValue(undefined);h.access.mockResolvedValue({id:'a',updatedAt:'2026-12-01T00:00:00Z'});h.model.mockImplementation(async(model:string,id:string)=>model==='Document'?{id,entityType:'ACCOUNT',entityId:'a',accountId:'a',s3Key:'documents/ACCOUNT/a/d/file.pdf',updatedAt:'one'}:{id,accountId:'a',brokerFee:0,status:'QUOTED',updatedAt:'one'});});
it('books a package once only after all quotes are bound, without multiplying the fee',()=>{
  const quotes=[{id:'q1',accountId:'a',status:'BOUND'},{id:'q2',accountId:'a',status:'QUOTED'}];
  expect(packageFeeView(base,quotes).booked).toBe(false);
  const fee=packageFeeView(base,quotes.map(q=>({...q,status:'BOUND'})));
  expect(brokerFeeBalances([packageFeeReport(fee)]).booked).toBe(10000);
});
it('reports receipts and refunds separately without reopening refunded charges',()=>{
  const fee=packageFeeView({...base,coverageConfirmed:true,receipts:[
    {id:'r1',kind:'RECEIPT',amountCents:400000,receivedOn:'2026-12-01',reference:'ACH1',documentId:'d',actor:'owner',recordedAt:base.createdAt},
    {id:'r2',kind:'REFUND',amountCents:100000,receivedOn:'2026-12-02',reference:'ACH2',documentId:'d',actor:'owner',recordedAt:base.createdAt},
  ]},[]);
  expect(brokerFeeBalances([packageFeeReport(fee)])).toMatchObject({booked:10000,netCollected:3000,refunded:1000,uncollected:6000});
});
it('includes package revenue in profitability without inventing another policy',()=>{
  const fee=packageFeeReport(packageFeeView({...base,coverageConfirmed:true},[]));
  const result=calculateEmployeeProfitability({from:'2026-01-01',to:'2026-12-31',employees:[],policies:[fee],assignments:{},compensations:{}});
  expect(result.totals).toMatchObject({policyCount:0,brokerFeeCents:1000000,grossCommissionCents:0});
});
it('saves an auditable fee and transactional claims for each quote, never an invoice',async()=>{
  const result=await packageFeeAction(event,input);
  expect(result.package).toMatchObject({amountCents:1000000,booked:false,version:1});
  const writes=h.transact.mock.calls[0][0];
  expect(writes.filter((w:any)=>w.Put?.Item?.kind==='PACKAGE_FEE_SOURCE')).toHaveLength(2);
  expect(writes.some((w:any)=>w.Put?.Item?.kind==='PACKAGE_FEE_AUDIT')).toBe(true);
  const accountWrite=writes.find((w:any)=>w.Update?.TableName==='Account').Update;
  expect(accountWrite.UpdateExpression).toContain('updatedAt = :now');
  expect(Date.parse(accountWrite.ExpressionAttributeValues[':now'])).toBeGreaterThan(Date.parse(accountWrite.ExpressionAttributeValues[':old']));
  expect(writes.some((w:any)=>w.Put?.TableName==='Invoice')).toBe(false);
});
it.each(['pending','',undefined])('rejects unfinished evidence before retaining it: %s',async s3Key=>{
  h.model.mockImplementation(async(model:string,key:string)=>model==='Document'?{id:key,entityId:'a',entityType:'ACCOUNT',s3Key,updatedAt:'one'}:{id:key,accountId:'a',brokerFee:0,updatedAt:'one'});
  await expect(packageFeeAction(event,input)).rejects.toThrow('upload to finish');
  expect(h.transact).not.toHaveBeenCalled();
});
it('rejects foreign coverage, existing policy fees and stale versions',async()=>{
  h.model.mockResolvedValue({id:'q1',accountId:'other'});
  await expect(packageFeeAction(event,input)).rejects.toThrow('unavailable');
  h.model.mockResolvedValue({id:'q1',accountId:'a',brokerFee:500,updatedAt:'one'});
  await expect(packageFeeAction(event,input)).rejects.toThrow('already includes');
  h.get.mockResolvedValue(base);
  await expect(packageFeeAction(event,input)).rejects.toThrow('changed');
  expect(h.transact).not.toHaveBeenCalled();
});
it('locks booked terms and demands evidence when reconciling historical coverage',async()=>{
  await expect(packageFeeAction(event,{...input,coverageConfirmed:true,documentId:''})).rejects.toThrow('supporting document');
  h.get.mockResolvedValue({...base,coverageConfirmed:true});
  await expect(packageFeeAction(event,{...input,version:1})).rejects.toThrow('locked');
});
it('requires admin for mutations and agency reports but scopes account reads',async()=>{
  const producer={identity:{sub:'producer',groups:['PRODUCER']}};
  await expect(packageFeeAction(producer,input)).rejects.toThrow('administrators');
  await expect(packageFeeAction(producer,{op:'packageReport'})).rejects.toThrow('administrators');
  expect(h.transact).not.toHaveBeenCalled();
});
it('limits settlements and creates an account-wide unique payment reference',async()=>{
  h.get.mockResolvedValue({...base,coverageConfirmed:true});
  const payment={op:'packageReceipt',accountId:'a',id:base.id,version:1,kind:'RECEIPT',amountCents:200000,receivedOn:'2026-12-01',reference:'ACH1',documentId:'d'};
  const result=await packageFeeAction(event,payment);
  expect(result.package).toMatchObject({collectedCents:200000,version:2});
  expect(h.transact.mock.calls[0][0].some((w:any)=>w.Put?.Item?.kind==='PACKAGE_FEE_RECEIPT'&&w.Put.ConditionExpression==='attribute_not_exists(id)')).toBe(true);
  await expect(packageFeeAction(event,{...payment,amountCents:1000001})).rejects.toThrow('exceeds');
  await expect(packageFeeAction(event,{...payment,kind:'REFUND'})).rejects.toThrow('exceeds');
  await expect(packageFeeAction(event,{...payment,receivedOn:'2099-01-01'})).rejects.toThrow('future');
});
it('persists booking in the last policy bind transaction and never unbooks received fees',async()=>{
  h.get.mockImplementation(async(key:string)=>key.startsWith('package-fee-source:')?{feeId:base.id}:base);
  h.model.mockImplementation(async(_model:string,key:string)=>({id:key,accountId:'a',status:key==='q1'?'BOUND':'QUOTED'}));
  const writes=await packageFeeBindingWrites('a','q2','2026-12-08T12:00:00Z');
  expect(writes[0]).toMatchObject({ConditionCheck:{Key:{id:'package-fee-source:a:q2'},ExpressionAttributeValues:{':fee':base.id}}});
  expect(writes[1]).toMatchObject({Put:{previous:{version:1},next:{bookedAt:'2026-12-08T12:00:00Z'}}});
  const booked={...base,bookedAt:'2026-12-08T12:00:00Z'};
  expect(packageFeeView(booked,[{id:'q1',accountId:'a',status:'QUOTED'}]).booked).toBe(true);
});
it('rejects a policy and its originating quote selected together',async()=>{
  h.model.mockImplementation(async(model:string,key:string)=>model==='Policy'?{id:key,accountId:'a',quoteId:'q1',brokerFee:0,updatedAt:'one'}:{id:key,accountId:'a',brokerFee:0,updatedAt:'one'});
  await expect(packageFeeAction(event,{...input,policyIds:['p1'],coverageConfirmed:true})).rejects.toThrow('not both');
});
