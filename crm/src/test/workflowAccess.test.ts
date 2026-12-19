// @vitest-environment node
import {it,expect,vi} from 'vitest';
const h=vi.hoisted(()=>({read:vi.fn(),groups:vi.fn()}));
vi.mock('@aws-sdk/client-cognito-identity-provider',()=>({
  CognitoIdentityProviderClient:class{send=h.groups},
  ListUsersInGroupCommand:class{constructor(public input:unknown){}},
}));
vi.mock('../../amplify/functions/communications/store',()=>({get:h.read}));
vi.mock('../../amplify/functions/crm-access/user-status',()=>({teamUserDisabled:async(id:string)=>id==='revoked'}));
import {workflowAccess} from '../../amplify/functions/communications/workflowAccess';
it('uses every group page, both disable controls and actual account assignment',async()=>{
  const user=(id:string)=>({Enabled:id!=='disabled',Attributes:[{Name:'sub',Value:id}]});
  h.groups.mockImplementation(async({input:{GroupName,NextToken}})=>{
    if(GroupName==='ADMIN'&&!NextToken)return {Users:['revoked','disabled','missing'].map(user),NextToken:'more'};
    return {Users:({ADMIN:['admin'],OWNER:['owner'],STAFF:['finance'],PRODUCER:['rep','other']}[GroupName as string]??[]).map(user)};
  });
  h.read.mockImplementation(async(key:string)=>key==='workflow:a'?{data:{salespersonId:'rep'}}:
    {data:{userId:key.slice(12),enabled:key!=='eligibility:missing'}});
  const result=await workflowAccess('a');
  expect([...result.accountIds].sort()).toEqual(['admin','owner','rep']);
  expect([...result.globalIds].sort()).toEqual(['admin','owner']);
  expect([...result.ownerIds]).toEqual(['owner']);
});
