// @vitest-environment node
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import type {HandoffView, PolicyHandoff} from '../../../shared/policyHandoff';
import type {BillingRow} from '../../../shared/handoffFacts';

const h=vi.hoisted(()=>({
  rows:vi.fn(), get:vi.fn(), batch:vi.fn(), statuses:vi.fn(), groups:vi.fn(),
  invoices:vi.fn(), commit:vi.fn()
}));
vi.mock('@aws-sdk/client-cognito-identity-provider',()=>({
  CognitoIdentityProviderClient:class {send=h.groups},
  ListUsersInGroupCommand:class {constructor(public input:unknown){}},
  ListUsersCommand:class {constructor(public input:unknown){}},
  AdminListGroupsForUserCommand:class {constructor(public input:unknown){}},
}));
vi.mock('../../amplify/functions/communications/store',async original=>({
  ...await original<typeof import('../../amplify/functions/communications/store')>(),
  get:h.get,batchGet:h.batch,db:{send:h.statuses},commit:h.commit
}));
vi.mock('../../amplify/functions/communications/workflow',()=>({accountRows:h.rows}));
vi.mock('../../amplify/functions/communications/data',()=>({dataClient:async()=>({models:{
  Account:{get:async()=>({data:{
    id:'a',invoices:h.invoices,
    policies:async()=>({data:[{id:'p',accountId:'a',quoteId:'q',policyNumber:'ABC123'}]}),
  }})}
}})}));
import {policyHandoffOperation} from '../../amplify/functions/communications/policyHandoff';

const stored:PolicyHandoff={
  accountId:'a',policyId:'p',quoteId:'q',ownerId:'rep',createdAt:'2027-01-12T15:00:00Z',
  tasks:[{id:'invoicePreparation',label:'Review billing and invoice needs',ownerId:'rep',
    backupIds:[],status:'OPEN',provisional:false,dueAt:'2027-01-13T15:00:00Z'}]
};
const charge={accountId:'a',id:'bill',policyId:'p',dueAt:'2027-02-28'};
function invoices(...rows:BillingRow[]){
  h.invoices.mockResolvedValue({data:rows.map(i=>({...i,lines:async()=>({data:[]})}))});
}
async function read(){
  return await policyHandoffOperation('policyHandoffs',{accountId:'a'},'rep',false) as
    {handoffs:HandoffView[];accountEligibleIds:string[]};
}
async function billing(){return (await read()).handoffs[0].tasks[0];}

beforeEach(()=>{
  vi.clearAllMocks();
  vi.stubEnv('USER_ACCESS_TABLE','Access');
  h.rows.mockResolvedValue([{version:1,data:stored}]);
  h.get.mockImplementation(async key=>key==='workflow:a'?{data:{salespersonId:'rep'}}:undefined);
  h.groups.mockImplementation(async ({input})=>input.Username?{Groups:[{GroupName:'PRODUCER'}]}:
    {Users:input.Filter?[{Username:'rep',Enabled:true,Attributes:[{Name:'sub',Value:'rep'}]}]:[]});
  h.batch.mockResolvedValue(new Map([['eligibility:rep',{data:{userId:'rep',enabled:true}}]]));
  h.statuses.mockResolvedValue({Responses:{Access:[]}});
  invoices();
});
afterEach(()=>{vi.unstubAllEnvs();expect(h.commit).not.toHaveBeenCalled();});

it('rechecks eligibility on every account read without rewriting the assigned owner',async()=>{
  expect((await read()).accountEligibleIds).toEqual(['rep']);
  h.statuses.mockResolvedValueOnce({Responses:{Access:[{userId:'rep',disabled:true}]}});
  const disabled=await read();
  expect(disabled.accountEligibleIds).toEqual([]);
  expect(disabled.handoffs[0].tasks[0].ownerId).toBe('rep');
  h.get.mockResolvedValue(undefined);
  expect((await read()).accountEligibleIds).toEqual([]);
});
it('does not present a failed directory lookup as a valid roster',async()=>{
  h.groups.mockRejectedValueOnce(new Error('Team directory unavailable'));
  await expect(read()).rejects.toThrow('Team directory unavailable');
});
it.each(['PAYMENT_FAILED','REFUNDED','REVERSED','SENT'])('derives %s alerts from linked invoices and clears them on payment',async status=>{
  const failed={...charge,status,stripePaymentIntentId:'attempt'};
  invoices(failed);
  expect(await billing()).toMatchObject({status:'OPEN',payment:{needsAttention:true,dueOn:charge.dueAt}});
  invoices(failed,{...charge,id:'draft',dueAt:'2027-01-10',status:'DRAFT'});
  const mixed=await billing();
  expect(mixed.payment).toBeUndefined();
  expect(mixed.concurrentPaymentIssue).toMatchObject({needsAttention:true,dueOn:charge.dueAt});
  expect(mixed.evidence).toMatch(/payment issue.*draft/i);
  invoices({...failed,status:'PAID'},{...failed,id:'void',status:'VOID'},
    {...failed,id:'another',policyId:'other',quoteId:'q'},{...failed,id:'foreign',accountId:'b'});
  const paid=await billing();
  expect(paid.status).toBe('DONE');
  expect(paid.payment).toBeUndefined();
  expect(paid.concurrentPaymentIssue).toBeUndefined();
  expect(stored.tasks[0].status).toBe('OPEN');
});
