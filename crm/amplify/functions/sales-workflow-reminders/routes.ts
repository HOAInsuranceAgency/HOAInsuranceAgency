import { dailyHistory } from './digestReceipts';
import {AdminListGroupsForUserCommand,CognitoIdentityProviderClient} from '@aws-sdk/client-cognito-identity-provider';
import {GetCommand} from '@aws-sdk/lib-dynamodb';
import {reminderHandoffs} from './handoffFacts';
import {workflowReminderPlan,type ReminderCycle} from '../../../../shared/workflowReminders';
import {get,db,hash,batchGet} from '../communications/store';
import {reminderSourcePage, type reminderBatch} from './reminderSources';
import {enabledUser,UnavailableTeammateError} from '../communications/workflow';
import {teamUserDisabled} from '../crm-access/user-status';
import {AccountAccess} from '../crm-access/access';
import {list as commissionList} from '../commissions/store';
import {validateDigestWindow, type SalesWorkflowSettings} from '../../../../shared/salesWorkflowSettings';
import {routeReminders,type DeliveryRecord,type Channel} from '../../../../shared/reminderRouting';
const cognito=new CognitoIdentityProviderClient();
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
export async function reviewRoutes(now:string,settings:SalesWorkflowSettings,preview?:{nextToken?:string}, scheduled?: Awaited<ReturnType<typeof reminderBatch>>){
 validateDigestWindow(settings);
 const [{handoffs,bindings,nextToken},cycles]=await Promise.all([
   scheduled ? {...scheduled,nextToken:undefined} : reminderSourcePage(preview?.nextToken), preview?.nextToken ? undefined : commissionList<ReminderCycle>('PAYROLL_CYCLE'),
 ]);
 const plan=workflowReminderPlan(now,settings,await reminderHandoffs(handoffs.map(r=>r.data)),bindings.map(r=>r.data),cycles);
  // Calendar and payroll notices are agency-wide, so include them only once.
  if(preview?.nextToken)plan.items=plan.items.filter(item=>item.kind!=='CALENDAR' && item.kind!=='PAYROLL');
  const ids=[...new Set(plan.items.flatMap(item=>item.accountId?['deleted-account:'+item.accountId]:[]))];
  const deleted=new Set<string>();
  for(let i=0;i<ids.length;i+=100){
    const page=await batchGet(ids.slice(i,i+100));
    for(const key of page.keys())deleted.add(key);
  }
  const people=new Map<string,Recipient|undefined>();
  const receipts=new Map<string,ReturnType<typeof dailyHistory>>();
  const result=await routeReminders(plan,settings,async(id,account,channel)=>{
    if(!people.has(id))people.set(id,await recipient(id));
    const person=people.get(id);
    if(!person)return 'Unavailable teammate or unverified email';
    if(!permitted(person,channel))return channel==='PAYROLL'?'Payroll requires Owner access':'Administrator access required';
    if(account){
      if(deleted.has('deleted-account:'+account))return 'Account removed';
      if(!await person.access.canAccount(account))return 'No account access';
    }
    return undefined;
  },async(id,key,itemKey)=>{
    if(!itemKey)return (await get<DeliveryRecord>(deliveryKey(id,key)))?.data;
    if(!receipts.has(id))receipts.set(id,dailyHistory(id,plan.date,plan.items));
    const {matches,legacy}=await receipts.get(id)!;
    return matches.get(itemKey) ?? legacy;
  });
  return {...result,plan,people,handoffs,bindings,nextToken};
}
