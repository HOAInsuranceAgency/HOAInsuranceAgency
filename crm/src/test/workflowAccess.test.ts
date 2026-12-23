// @vitest-environment node
import {it,expect,vi,beforeEach,afterEach} from 'vitest';
const h=vi.hoisted(()=>({read:vi.fn(),batch:vi.fn(),statuses:vi.fn(),groups:vi.fn()}));
vi.mock('@aws-sdk/client-cognito-identity-provider',()=>({
  CognitoIdentityProviderClient:class{send=h.groups},
  ListUsersInGroupCommand:class{constructor(public input:unknown){}},
  ListUsersCommand:class{constructor(public input:unknown){}},
  AdminListGroupsForUserCommand:class{constructor(public input:unknown){}},
}));
vi.mock('../../amplify/functions/communications/store',()=>({get:h.read,batchGet:h.batch,db:{send:h.statuses}}));
import {workflowAccess} from '../../amplify/functions/communications/workflowAccess';
const user=(id:string)=>({Username:id,Enabled:id!=='disabled',Attributes:[{Name:'sub',Value:id}]});
beforeEach(()=>{
  vi.clearAllMocks();
  vi.stubEnv('USER_ACCESS_TABLE','Access');
  h.groups.mockImplementation(async({input:{GroupName,NextToken,Filter,Username}})=>{
    if(Filter)return {Users:[user('rep')]};
    if(Username)return {Groups:[{GroupName:'PRODUCER'}]};
    if(GroupName==='ADMIN'&&!NextToken)return {Users:['revoked','disabled','missing'].map(user),NextToken:'more'};
    return {Users:({ADMIN:['admin'],OWNER:['owner'],STAFF:['finance'],PRODUCER:['rep','other']}[GroupName as string]??[]).map(user)};
  });
  h.read.mockImplementation(async(key:string)=>key==='workflow:a'?{data:{salespersonId:'rep'}}:undefined);
  h.batch.mockImplementation(async(keys:string[])=>new Map(keys.map(id=>[id,{id,data:{userId:id.slice(12),enabled:id!=='eligibility:missing'}}])));
  h.statuses.mockResolvedValue({Responses:{Access:[{userId:'revoked',disabled:true}]}});
});
afterEach(()=>vi.unstubAllEnvs());

it('checks only global roles and the assigned rep, using both disable controls in batches',async()=>{
  const result=await workflowAccess('a');
  expect([...result.accountIds].sort()).toEqual(['admin','owner','rep']);
  expect([...result.globalIds].sort()).toEqual(['admin','owner']);
  expect([...result.ownerIds]).toEqual(['owner']);
  expect(h.read.mock.calls).toEqual([['workflow:a'],['settings:salesperson-access:v1']]);
  expect(h.groups.mock.calls.map(([command])=>command.input.GroupName).filter(Boolean).sort()).toEqual(['ADMIN','ADMIN','OWNER']);
  expect(h.batch).toHaveBeenCalledOnce();
  expect(h.batch.mock.calls[0][0].sort()).toEqual(['admin','missing','owner','rep','revoked'].map(id=>'eligibility:'+id));
  expect(h.statuses).toHaveBeenCalledOnce();
  expect(h.statuses.mock.calls[0][0].input.RequestItems.Access.ConsistentRead).toBe(true);
});
it('keeps the full agency directory for settings and limits a transfer to its named candidates',async()=>{
  expect([...(await workflowAccess()).enabled].sort()).toEqual(['admin','finance','other','owner','rep']);
  h.batch.mockClear();
  expect([...(await workflowAccess('a',['other','owner','revoked'])).accountIds]).toEqual(['owner']);
  expect(h.batch.mock.calls[0][0].sort()).toEqual(['eligibility:owner','eligibility:revoked']);
});
it('rejects a stale assignment when the rep no longer holds a CRM role',async()=>{
  const fn=h.groups.getMockImplementation()!;
  h.groups.mockImplementation((command)=>command.input.Username?{Groups:[]}:fn(command));
  expect((await workflowAccess('a')).accountIds.has('rep')).toBe(false);
});

it('checks shared edit access for the owner picker, named transfers and changed permissions', async()=>{
  vi.stubEnv('ACCESS_TABLES',JSON.stringify({Account:'Accounts'}));
  vi.stubEnv('COMMUNICATION_TABLE','Communication');
  const defaults=h.groups.getMockImplementation()!;
  h.groups.mockImplementation(async command=>command.input.Filter
    ? {Users:[user('other')]} : defaults(command));
  const policy={visibility:'ALL',level:'EDIT',send:false,invoice:false,bind:false};
  h.read.mockImplementation(async key=>key==='workflow:a'?{data:{salespersonId:'rep'}}:
    key==='settings:salesperson-access:v1'?{version:3,data:{policy}}:undefined);
  let disabled=false;
  h.statuses.mockImplementation(async cmd=>cmd.input.TableName==='Accounts'
    ? {Item:{id:'a',stage:'CLIENT'}}
    : {Responses:{Access:disabled?[{userId:'other',disabled:true}]:[]}});
  expect((await workflowAccess('a')).accountIds.has('other')).toBe(true);
  h.groups.mockClear();
  const named=await workflowAccess('a',['other']);
  expect([...named.accountIds]).toEqual(['other']);
  expect(named.globalIds.has('other')).toBe(false);
  expect(named.sharedChecks?.map(w=>w.ConditionCheck?.TableName)).toEqual(['Communication','Accounts']);
  expect(h.groups.mock.calls.some(([c])=>c.input.GroupName==='PRODUCER')).toBe(false);
  disabled=true;
  expect((await workflowAccess('a',['other'])).accountIds.size).toBe(0);
  disabled=false; policy.level='COLLABORATE';
  expect((await workflowAccess('a',['other'])).accountIds.size).toBe(0);
  policy.level='EDIT';policy.visibility='LEADS';
  expect((await workflowAccess('a',['other'])).accountIds.size).toBe(0);
});
