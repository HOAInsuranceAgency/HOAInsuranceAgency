import {SendEmailCommand} from '@aws-sdk/client-sesv2';
import {AdminListGroupsForUserCommand,CognitoIdentityProviderClient} from '@aws-sdk/client-cognito-identity-provider';
import {GetCommand} from '@aws-sdk/lib-dynamodb';
import {reminderHandoffs} from './handoffFacts';
import {workflowReminderPlan,type ReminderItem,type ReminderCycle} from '../../../../shared/workflowReminders';
import type {PolicyHandoff} from '../../../../shared/policyHandoff';
import type {BindingRecord} from '../../../../shared/bindingWorkflow';
import {readWorkflowSettings} from '../communications/salesWorkflowSettings';
import {get,query,row,put,commit,check,db,hash,type Row} from '../communications/store';
import {readCompleteRows} from '../communications/completeReads';
import {enabledUser,UnavailableTeammateError} from '../communications/workflow';
import {teamUserDisabled,activeTeamUserCheck} from '../crm-access/user-status';
import {AccountAccess} from '../crm-access/access';
import {TransactionalMailClient} from '../transactional-mail/client';
import {MailDeliveryError} from '../transactional-mail/contract';
import {list as commissionList} from '../commissions/store';
const cognito=new CognitoIdentityProviderClient(),mail=new TransactionalMailClient('report');
type Event={trigger?:string;scheduleArn?:string;scheduledAt?:string};
type Delivery={state:'SENDING'|'SENT'|'FAILED'|'UNKNOWN';userId:string;recipient:string;subject:string;text:string;messageId?:string;itemKeys:string[]};
export function verifyReminderSchedule(event:Event,now=Date.now()){
 const scheduled=Date.parse(event.scheduledAt??'');
 if(!process.env.SALES_REMINDER_SCHEDULE_ARN||event.trigger!=='scheduled'||event.scheduleArn!==process.env.SALES_REMINDER_SCHEDULE_ARN||!Number.isFinite(scheduled)||scheduled>now+60000||now-scheduled>3600000)throw new Error('Unrecognized or expired workflow reminder schedule.');
}
async function records<T>(kind:string){
 const indexed=await readCompleteRows(cursor=>query<T>('kind',kind,cursor),'account','Workflow reminders could not read all current work.');
 const current:Row<T>[]=[];
 for(let i=0;i<indexed.length;i+=10){
  const batch=await Promise.all(indexed.slice(i,i+10).map(r=>get<T>(r.id)));
  current.push(...batch.filter((r):r is Row<T>=>!!r&&r.kind===kind));
 }
 return current;
}
async function recipient(userId:string){
 if(await teamUserDisabled(userId))return;
 let user;try{user=await enabledUser(userId);}catch(e){if(e instanceof UnavailableTeammateError)return;throw e;}
 const email=user.Attributes?.find(a=>a.Name==='email')?.Value;
 if(!email||user.Attributes?.find(a=>a.Name==='email_verified')?.Value!=='true')return;
 const groups:string[]=[];let nextToken:string|undefined;
 do{const response=await cognito.send(new AdminListGroupsForUserCommand({UserPoolId:process.env.USER_POOL_ID,Username:user.Username??userId,NextToken:nextToken}));groups.push(...(response.Groups??[]).flatMap(g=>g.GroupName?[g.GroupName]:[]));nextToken=response.NextToken;}while(nextToken);
 if(!groups.some(g=>['OWNER','ADMIN','STAFF','PRODUCER'].includes(g)))return;
 const access=new AccountAccess({sub:userId,groups},async(model,id)=>model==='Communication'?await get(id):(await db.send(new GetCommand({TableName:process.env.ACCOUNT_TABLE,Key:{id},ConsistentRead:true}))).Item);
 return {userId,email,access};
}
export async function handler(event:Event){
 if(process.env.SALES_REMINDERS_ENABLED!=='true'||process.env.COMMUNICATION_ENV!=='main'||process.env.HOA_MIGRATION_PREVIEW==='true'||process.env.HOA_MIGRATION_BUSINESS_HELD==='true')return {skipped:true};
 verifyReminderSchedule(event);
 if(process.env.HOA_TRANSACTIONAL_MAIL_PROVIDER!=='ses')throw new Error('Durable reminder delivery is not configured.');
 const {saved,settings}=await readWorkflowSettings();
 if(!saved)throw new Error('Save workflow owners and calendar before enabling reminders.');
 const now=new Date().toISOString(),window=workflowReminderPlan(now,settings,[],[]);
 if(!window.routine&&!window.staffed)return {queuedForBusinessDay:true};
 const [handoffs,bindings,cycles]=await Promise.all([records<PolicyHandoff>('POLICY_HANDOFF'),records<BindingRecord>('BINDING_WORKFLOW'),commissionList<ReminderCycle>('PAYROLL_CYCLE')]);
 const plan=workflowReminderPlan(now,settings,await reminderHandoffs(handoffs.map(r=>r.data)),bindings.map(r=>r.data),cycles);
 if(!plan.routine&&!plan.staffed)return {queuedForBusinessDay:true};
 const people=new Map<string,Awaited<ReturnType<typeof recipient>>>();
 const deliveries=new Map<string,{person:NonNullable<Awaited<ReturnType<typeof recipient>>>;items:ReminderItem[]}>();
 const unassigned:string[]=[];
 for(const item of plan.items){
  if(!plan.routine&&!(plan.staffed&&item.urgency==='URGENT'))continue;
  let chosen:NonNullable<Awaited<ReturnType<typeof recipient>>>|undefined;
  for(const id of [...new Set(item.candidates)]){
   if(!people.has(id))people.set(id,await recipient(id));
   const person=people.get(id);if(!person)continue;
   if(item.accountId){if(await get(`deleted-account:${item.accountId}`)||!await person.access.canAccount(item.accountId))continue;}
   // Payroll notices contain calendar instructions only, never amounts or employee pay.
   chosen=person;break;
  }
  if(!chosen){unassigned.push(item.key);continue;}
  const group=deliveries.get(chosen.userId)??{person:chosen,items:[]};group.items.push(item);deliveries.set(chosen.userId,group);
 }
 const base=process.env.CRM_BASE_URL;if(!base||!/^https:\/\//.test(base))throw new Error('Configure the secure CRM link before enabling reminders.');
 let sent=0,failed=false;
 for(const {person,items} of deliveries.values()){
  // Daily digest and urgent follow-ups have separate stable delivery identities.
  const groups=[...(plan.routine?[{key:`digest:${plan.date}`,items}]:[]),...items.filter(i=>i.urgency==='URGENT'&&plan.staffed).map(item=>({key:`urgent:${item.key}`,items:[item]}))];
  for(const group of groups){
   if(group.key.startsWith('urgent:')){const digest=await get<Delivery>(`sales-reminder:${hash(person.userId+':digest:'+plan.date)}`);if(digest?.data.itemKeys?.includes(group.items[0].key))continue;}
   const key=`sales-reminder:${hash(person.userId+':'+group.key)}`,old=await get<Delivery>(key);
   if(old){if(old.data.state!=='SENT')failed=true;continue;}
   // Recheck availability immediately before reserving a notice. Task access is
   // checked again on the linked CRM screen; messages carry no client names or pay.
   const current=await recipient(person.userId);if(!current||current.email!==person.email)continue;
   if(group.items.some(i=>i.accountId)&&!(await Promise.all(group.items.filter(i=>i.accountId).map(i=>current.access.canAccount(i.accountId!)))).every(Boolean))continue;
   const sources:Row<unknown>[]=[...handoffs,...bindings].filter(source=>group.items.some(item=>source.kind==='POLICY_HANDOFF'?item.kind==='TASK'&&item.key.startsWith(`handoff:${(source.data as PolicyHandoff).policyId}:`):item.kind==='BINDING'&&item.key.startsWith(`binding:${(source.data as BindingRecord).quoteId}:`)));
   if(sources.length>90)throw new Error('Too many workflow sources in one notice. Review reminder batching before enabling delivery.');
   const sourceChecks=sources.map(source=>check(source));
   const subject=group.key.startsWith('digest')?'HOA Insurance · Your workflow follow-up':'HOA Insurance · Time-sensitive follow-up';
   const text=['HOA INSURANCE AGENCY','Insurance built for associations','',...group.items.map(i=>`${i.label}${i.dueAt?` — ${new Date(i.dueAt).toLocaleString('en-US',{timeZone:settings.timezone})} (${settings.timezone})`:''}\n${base.replace(/\/$/,'')}${i.path}`),'','Sign in to review current records. A reminder does not bind coverage, complete a task, approve payroll or record payment. No staffed after-hours coverage.'].join('\n\n');
   const reserved=row<Delivery>('SALES_REMINDER_DELIVERY',key,{state:'SENDING',userId:person.userId,recipient:person.email,subject,text,itemKeys:group.items.map(i=>i.key)});
   try{await commit([put(reserved),check(saved),activeTeamUserCheck(person.userId),...sourceChecks]);}catch(e){if(['TransactionCanceledException','ConditionalCheckFailedException'].includes((e as Error).name))continue;throw e;}
   let attempted=false;
   try{
    attempted=true;const result=await mail.send(new SendEmailCommand({FromEmailAddress:process.env.SALES_REMINDER_FROM,Destination:{ToAddresses:[person.email]},Content:{Simple:{Subject:{Data:subject},Body:{Text:{Data:text}}}}}),{idempotencyKey:key,subject,text});
    if(!result.MessageId)throw new Error('Delivery acceptance was not confirmed.');
    await commit([put(row('SALES_REMINDER_DELIVERY',key,{...reserved.data,state:'SENT',messageId:result.MessageId},{previous:reserved}),reserved)]);sent++;
   }catch(e){const state=attempted&&!(e instanceof MailDeliveryError&&e.state!=='UNKNOWN')?'UNKNOWN':'FAILED';await commit([put(row('SALES_REMINDER_DELIVERY',key,{...reserved.data,state},{previous:reserved}),reserved)]);failed=true;}
  }
 }
 if(unassigned.length||failed)throw new Error('Workflow reminders need review: unavailable ownership, account access or delivery.');
 return {sent};
}
