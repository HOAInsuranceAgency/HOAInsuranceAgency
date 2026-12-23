import {digestChunks, digestReceipts} from './digestReceipts';
import {reminderBatch} from './reminderSources';
import {reminderProgress} from './reminderProgress';
import {SendEmailCommand} from '@aws-sdk/client-sesv2';
import {reviewRoutes,recipient,deliveryKey,permitted} from './routes';
import type {PolicyHandoff} from '../../../../shared/policyHandoff';
import type {BindingRecord} from '../../../../shared/bindingWorkflow';
import {readWorkflowSettings} from '../communications/salesWorkflowSettings';
import {get,row,put,commit,check,type Row} from '../communications/store';
import {activeTeamUserCheck} from '../crm-access/user-status';
import {workflowReminderPlan} from '../../../../shared/workflowReminders';
import {TransactionalMailClient} from '../transactional-mail/client';
import {MailDeliveryError} from '../transactional-mail/contract';
const mail=new TransactionalMailClient('report');
type Event={trigger?:string;scheduleArn?:string;scheduledAt?:string};
type Delivery={state:'SENDING'|'SENT'|'FAILED'|'UNKNOWN';userId:string;recipient:string;subject:string;text:string;messageId?:string;itemKeys:string[]};
export function verifyReminderSchedule(event:Event,now=Date.now()){
 const scheduled=Date.parse(event.scheduledAt??'');
 if(!process.env.SALES_REMINDER_SCHEDULE_ARN||event.trigger!=='scheduled'||event.scheduleArn!==process.env.SALES_REMINDER_SCHEDULE_ARN||!Number.isFinite(scheduled)||scheduled>now+60000||now-scheduled>3600000)throw new Error('Unrecognized or expired workflow reminder schedule.');
}
export async function handler(event:Event){
 if(process.env.SALES_REMINDERS_ENABLED!=='true'||process.env.COMMUNICATION_ENV!=='main'||process.env.HOA_MIGRATION_PREVIEW==='true'||process.env.HOA_MIGRATION_BUSINESS_HELD==='true')return {skipped:true};
 verifyReminderSchedule(event);
 if(process.env.HOA_TRANSACTIONAL_MAIL_PROVIDER!=='ses')throw new Error('Durable reminder delivery is not configured.');
 const {saved,settings}=await readWorkflowSettings();
 if(!saved)throw new Error('Save workflow owners and calendar before enabling reminders.');
 const now=new Date().toISOString(),window=workflowReminderPlan(now,settings,[],[]);
 if(!window.routine&&!window.staffed)return {queuedForBusinessDay:true};
 const progress=await reminderProgress();
 const batch=await reminderBatch(progress.start);
 const {rows,notices,people,handoffs,bindings,plan}=await reviewRoutes(now,settings,undefined,batch);
 const base=process.env.CRM_BASE_URL;if(!base||!/^https:\/\//.test(base))throw new Error('Configure the secure CRM link before enabling reminders.');
 let sent=0,failed=rows.some(r=>['UNROUTED','FAILED','UNKNOWN','SENDING'].includes(r.state));
 for(const group of notices.flatMap(notice=>digestChunks(notice))){
    const person=people.get(group.userId)!;
    const key=deliveryKey(group.userId,group.key);
    if(await get<Delivery>(key))continue;
   // Recheck availability immediately before reserving a notice. Task access is
   // checked again on the linked CRM screen; messages carry no client names or pay.
   const current=await recipient(person.userId);if(!current||current.email!==person.email){failed=true;continue;}
    if(group.items.some(i=>!permitted(current,i.kind==='PAYROLL'?'PAYROLL':i.kind==='CALENDAR'||i.ownerKey?'ADMIN':'ACCOUNT'))){failed=true;continue;}
    if(!(await Promise.all(group.items.map(async i=>!i.accountId||
       !await get('deleted-account:'+i.accountId)&&await current.access.canAccount(i.accountId)))).every(Boolean)){failed=true;continue;}
   const sources:Row<unknown>[]=[...handoffs,...bindings].filter(source=>group.items.some(item=>source.kind==='POLICY_HANDOFF'?item.kind==='TASK'&&item.key.startsWith(`handoff:${(source.data as PolicyHandoff).policyId}:`):item.kind==='BINDING'&&item.key.startsWith(`binding:${(source.data as BindingRecord).quoteId}:`)));
   if(sources.length>90)throw new Error('Too many workflow sources in one notice. Review reminder batching before enabling delivery.');
   const sourceChecks=sources.map(source=>check(source));
   const subject=group.key.startsWith('digest')?'HOA Insurance · Your workflow follow-up':'HOA Insurance · Time-sensitive follow-up';
   const text=['HOA INSURANCE AGENCY','Insurance built for associations','',...group.items.map(i=>`${i.label}${i.dueAt?` — ${new Date(i.dueAt).toLocaleString('en-US',{timeZone:settings.timezone})} (${settings.timezone})`:''}\n${base.replace(/\/$/,'')}${i.path}`),'','Sign in to review current records. A reminder does not bind coverage, complete a task, approve payroll or record payment. No staffed after-hours coverage.'].join('\n\n');
   const reserved=row<Delivery>('SALES_REMINDER_DELIVERY',key,{state:'SENDING',userId:person.userId,recipient:person.email,subject,text,itemKeys:group.items.map(i=>i.key)});
   const receipts=group.key.startsWith('digest:')
     ? digestReceipts(person.userId,plan.date,key,group.items) : [];
   try{await commit([put(reserved),check(saved),activeTeamUserCheck(person.userId),...sourceChecks,...receipts]);}catch(e){if(['TransactionCanceledException','ConditionalCheckFailedException'].includes((e as Error).name))continue;throw e;}
   let attempted=false;
   try{
    attempted=true;const result=await mail.send(new SendEmailCommand({FromEmailAddress:process.env.SALES_REMINDER_FROM,Destination:{ToAddresses:[person.email]},Content:{Simple:{Subject:{Data:subject},Body:{Text:{Data:text}}}}}),{idempotencyKey:key,subject,text});
    if(!result.MessageId)throw new Error('Delivery acceptance was not confirmed.');
    await commit([put(row('SALES_REMINDER_DELIVERY',key,{...reserved.data,state:'SENT',messageId:result.MessageId},{previous:reserved}),reserved)]);sent++;
   }catch(e){const state=attempted&&!(e instanceof MailDeliveryError&&e.state!=='UNKNOWN')?'UNKNOWN':'FAILED';await commit([put(row('SALES_REMINDER_DELIVERY',key,{...reserved.data,state},{previous:reserved}),reserved)]);failed=true;}
 }
 await progress.advance(batch.next);
 if(failed)throw new Error('Workflow reminders need review: unavailable ownership, account access or delivery.');
 return {sent};
}
