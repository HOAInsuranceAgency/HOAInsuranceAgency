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
    return {Users:({ADMIN:['admin'],OWNER:['owner']}[GroupName as string]??[]).map(user)};
  });
  h.read.mockImplementation(async(key:string)=>key==='workflow:a'?{data:{salespersonId:'rep'}}:undefined);
  h.batch.mockImplementation(async(keys:string[])=>new Map(keys.map(id=>[id,{id,data:{userId:id.slice(12),enabled:id!=='eligibility:missing'}}])));
  h.statuses.mockResolvedValue({Responses:{Access:[{userId:'revoked',disabled:true}]}});
});
afterEach(()=>vi.unstubAllEnvs());

it('checks only global roles and the assigned rep, using both disable controls in batches',async()=>{
  const result=await workflowAccess('a');
  expect([...result.accountIds].sort()).toEqual(['admin','owner','rep']);
  expect(h.read.mock.calls).toEqual([['workflow:a']]);
  expect(h.groups.mock.calls.map(([command])=>command.input.GroupName).filter(Boolean).sort()).toEqual(['ADMIN','ADMIN','OWNER']);
  expect(h.batch).toHaveBeenCalledOnce();
  expect(h.batch.mock.calls[0][0].sort()).toEqual(['admin','missing','owner','rep','revoked'].map(id=>'eligibility:'+id));
  expect(h.statuses).toHaveBeenCalledOnce();
  expect(h.statuses.mock.calls[0][0].input.RequestItems.Access.ConsistentRead).toBe(true);
});
it('rejects a stale assignment when the rep no longer holds a CRM role',async()=>{
  const fn=h.groups.getMockImplementation()!;
  h.groups.mockImplementation((command)=>command.input.Username?{Groups:[]}:fn(command));
  expect((await workflowAccess('a')).accountIds.has('rep')).toBe(false);
});
