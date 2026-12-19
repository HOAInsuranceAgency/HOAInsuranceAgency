import {AdminListGroupsForUserCommand,CognitoIdentityProviderClient} from '@aws-sdk/client-cognito-identity-provider';
import {GetCommand} from '@aws-sdk/lib-dynamodb';
import {reminderHandoffs} from './handoffFacts';
import {workflowReminderPlan,type ReminderCycle} from '../../../../shared/workflowReminders';
import type {PolicyHandoff} from '../../../../shared/policyHandoff';
import type {BindingRecord} from '../../../../shared/bindingWorkflow';
import {get,query,db,hash,type Row} from '../communications/store';
import {readCompleteRows} from '../communications/completeReads';
import {enabledUser,UnavailableTeammateError} from '../communications/workflow';
import {teamUserDisabled} from '../crm-access/user-status';
import {AccountAccess} from '../crm-access/access';
import {list as commissionList} from '../commissions/store';
import {validateDigestWindow, type SalesWorkflowSettings} from '../../../../shared/salesWorkflowSettings';
import {routeReminders,type DeliveryRecord,type Channel} from '../../../../shared/reminderRouting';
const cognito=new CognitoIdentityProviderClient();
async function records<T>(kind:string){
 const indexed=await readCompleteRows(cursor=>query<T>('kind',kind,cursor),'account','Workflow reminders could not read all current work.');
 const current:Row<T>[]=[];
 for(let i=0;i<indexed.length;i+=10){
  const batch=await Promise.all(indexed.slice(i,i+10).map(r=>get<T>(r.id)));
  current.push(...batch.filter((r):r is Row<T>=>!!r&&r.kind===kind));
 }
 return current;
}
export async function recipient(userId:string){
 if(await teamUserDisabled(userId))return;
 const member=await get<{userId:string;enabled:boolean}>('eligibility:'+userId);
 if(!member?.data.enabled||member.data.userId!==userId)return;
 let user;try{user=await enabledUser(userId);}catch(e){if(e instanceof UnavailableTeammateError)return;throw e;}
 const email=user.Attributes?.find(a=>a.Name==='email')?.Value;
 if(!email||user.Attributes?.find(a=>a.Name==='email_verified')?.Value!=='true')return;
 const groups:string[]=[];let nextToken:string|undefined;
 do{const response=await cognito.send(new AdminListGroupsForUserCommand({UserPoolId:process.env.USER_POOL_ID,Username:user.Username??userId,NextToken:nextToken}));groups.push(...(response.Groups??[]).flatMap(g=>g.GroupName?[g.GroupName]:[]));nextToken=response.NextToken;}while(nextToken);
 if(!groups.some(g=>['OWNER','ADMIN','STAFF','PRODUCER'].includes(g)))return;
 const access=new AccountAccess({sub:userId,groups},async(model,id)=>model==='Communication'?await get(id):(await db.send(new GetCommand({TableName:process.env.ACCOUNT_TABLE,Key:{id},ConsistentRead:true}))).Item);
 return {userId,email,access,groups};
}

export function deliveryKey(userId:string,key:string){
  return 'sales-reminder:'+hash(userId+':'+key);
}

type Recipient=NonNullable<Awaited<ReturnType<typeof recipient>>>;
export function permitted(person:Recipient,channel:Channel){
  if(channel==='PAYROLL')return person.groups.includes('OWNER');
  return channel==='ACCOUNT'||person.groups.some(g=>g==='ADMIN'||g==='OWNER');
}

// Read only. No mail client, reservation or delivery mutation in this module.
export async function reviewRoutes(now:string,settings:SalesWorkflowSettings){
 validateDigestWindow(settings);
 const [handoffs,bindings,cycles]=await Promise.all([records<PolicyHandoff>('POLICY_HANDOFF'),records<BindingRecord>('BINDING_WORKFLOW'),commissionList<ReminderCycle>('PAYROLL_CYCLE')]);
 const plan=workflowReminderPlan(now,settings,await reminderHandoffs(handoffs.map(r=>r.data)),bindings.map(r=>r.data),cycles);
  const people=new Map<string,Recipient|undefined>();
  const result=await routeReminders(plan,settings,async(id,account,channel)=>{
    if(!people.has(id))people.set(id,await recipient(id));
    const person=people.get(id);
    if(!person)return 'Unavailable teammate or unverified email';
    if(!permitted(person,channel))return channel==='PAYROLL'?'Payroll requires Owner access':'Administrator access required';
    if(account){
      if(await get('deleted-account:'+account))return 'Account removed';
      if(!await person.access.canAccount(account))return 'No account access';
    }
    return undefined;
  },async(id,key)=>(await get<DeliveryRecord>(deliveryKey(id,key)))?.data);
  return {...result,plan,people,handoffs,bindings};
}
