// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import { BatchGetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
const h=vi.hoisted(()=>({send:vi.fn()}));
vi.mock('../../amplify/functions/broker-fees/store',()=>({db:{send:h.send},table:()=> 'fees',modelTable:(model:string)=>model}));
import { packageFeeRows, packageFeeViews } from '../../amplify/functions/broker-fees/packageFeeReads';
const fee={id:'package-fee:one',kind:'PACKAGE_FEE',accountId:'a',quoteIds:['q'],policyIds:[],amountCents:10000,receipts:[],coverageConfirmed:false};
beforeEach(()=>vi.clearAllMocks());
it('queries only package rows in the account partition',async()=>{
  h.send.mockResolvedValue({Items:[fee]});
  expect(await packageFeeRows('a')).toEqual([fee]);
  expect(h.send.mock.calls[0][0].input).toMatchObject({IndexName:'account',KeyConditionExpression:'accountId = :key AND begins_with(id, :prefix)',ExpressionAttributeValues:{':key':'a',':prefix':'package-fee:'}});
});
it('does not read coverage for fixed bookings',async()=>{
  h.send.mockResolvedValue({Items:[{...fee,bookedAt:'2026-12-08T00:00:00Z'}]});
  expect((await packageFeeViews())[0].booked).toBe(true);
  expect(h.send).toHaveBeenCalledOnce();expect(h.send.mock.calls[0][0]).toBeInstanceOf(QueryCommand);
});
it('batches and deduplicates pending source reads instead of starting one request per fee',async()=>{
  h.send.mockImplementation(async command=>command instanceof QueryCommand?{Items:Array.from({length:50},(_,i)=>({...fee,id:`package-fee:${i}`}))}:{Responses:{Quote:[{id:'q',accountId:'a',status:'BOUND'}]}});
  expect((await packageFeeViews()).every(f=>f.booked)).toBe(true);
  expect(h.send).toHaveBeenCalledTimes(2);
  const batch=h.send.mock.calls[1][0];expect(batch).toBeInstanceOf(BatchGetCommand);
  expect(batch.input.RequestItems.Quote.Keys).toEqual([{id:'q'}]);
});
it('fails closed when a pending source is missing or belongs to a different account',async()=>{
  h.send.mockImplementation(async command=>command instanceof QueryCommand?{Items:[fee]}:{Responses:{Quote:[{id:'q',accountId:'foreign',status:'BOUND'}]}});
  await expect(packageFeeViews()).rejects.toThrow('could not be loaded completely');
});
