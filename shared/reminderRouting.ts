import type { SalesWorkflowSettings } from './salesWorkflowSettings';
import type { ReminderItem, workflowReminderPlan } from './workflowReminders';

type Plan = ReturnType<typeof workflowReminderPlan>;
export type DeliveryRecord = {state:'SENT'|'SENDING'|'UNKNOWN'|'FAILED'; itemKeys?:string[]};
export type RouteState = DeliveryRecord['state'] | 'READY' | 'QUEUED' | 'UNROUTED' | 'COVERED';
export interface RouteReview {
  kind: ReminderItem['kind'];
  label: string;
  path: string;
  userId?: string;
  dueAt?: string;
  externalAt?: string;
  state: RouteState;
  route: 'Owner'|'Backup'|'Manager'|'Administrator'|'Payroll'|'Unassigned';
  reason: string;
  fallback?: boolean;
}
export interface ReminderPreview {
  nextToken?: string;
  asOf: string;
  timezone: string;
  nextDigestAt: string;
  routine: boolean;
  staffed: boolean;
  saved: boolean;
  rows: RouteReview[];
}
export type Channel = 'ACCOUNT'|'ADMIN'|'PAYROLL';
type Check = (userId:string, accountId:string|undefined, channel:Channel)=>Promise<string|undefined>;
type History = (userId:string, key:string, itemKey?:string)=>Promise<DeliveryRecord|undefined>;
export type Notice = {userId:string;key:string;items:(ReminderItem & {channel:Channel})[]};
const historyReason:Record<DeliveryRecord['state'],string>={
  SENT:'Already accepted for delivery',
  SENDING:'Awaiting confirmation. Check delivery history.',
  UNKNOWN:'Acceptance uncertain. Verify before any retry.',
  FAILED:'Confirmed failure. Review delivery history before recovery.',
};

// Resolve recipients once, in owner-before-escalation order. Both the no-send
// report and scheduled worker use these decisions, including duplicate checks.
export async function routeReminders(plan:Plan, settings:SalesWorkflowSettings, check:Check, history:History) {
  const rows:RouteReview[]=[], notices=new Map<string,Notice>();
  const chosen=new Map<string,RouteReview>(), histories=new Map<string,Promise<DeliveryRecord|undefined>>();
  const read=(user:string,key:string)=>{
    const id=user+':'+key;
    if(!histories.has(id))histories.set(id,history(user,key));
    return histories.get(id)!;
  };
  const admin=settings.owners.administrator;
  const administrators=[admin.primaryUserId,...admin.backupUserIds].filter(Boolean);
  const payroll=settings.owners.payrollCalendar;
  const payrollIds=[payroll.primaryUserId,...payroll.backupUserIds].filter(Boolean);
  const digestKey='digest:'+plan.date;
  for(const item of plan.items){
    const ownerRow=item.ownerKey ? chosen.get(item.ownerKey) : undefined;
    const owner=ownerRow?.userId;
    const manager=owner && item.level==='MANAGER' ? settings.managers.find(m=>m.userId===owner)?.managerId : undefined;
    // At the owner deadline the handoff shows an administrator if nobody assigned can act.
    // Later escalation levels already have their own manager or administrator notice.
    const overdueTask=item.kind==='TASK' && item.level==='OWNER';
    const ids=item.ownerKey ? [manager,...administrators]
      : overdueTask ? [...item.candidates,...administrators] : item.candidates;
    const notes=new Set<string>();
    if(item.ownerKey && item.level==='MANAGER' && !manager)notes.add('No eligible owner or assigned manager');
    if(!item.ownerKey && !item.primary)notes.add('Primary unassigned');
    const row:RouteReview={kind:item.kind,label:item.label,path:item.path,state:'UNROUTED',route:'Unassigned',
      reason:'',dueAt:item.dueAt,externalAt:item.externalAt};
    rows.push(row);
    let channel:Channel='ACCOUNT';
    for(const id of new Set(ids)){
      if(!id)continue;
      const adminFallback=overdueTask && !item.candidates.includes(id);
      channel=item.kind==='PAYROLL'?'PAYROLL':item.ownerKey||item.kind==='CALENDAR'||adminFallback?'ADMIN':'ACCOUNT';
      const reason=await check(id,item.accountId,channel);
      if(reason){notes.add(reason);continue;}
      row.userId=id;
      row.route=item.ownerKey ? (id===manager?'Manager':'Administrator')
        : item.kind==='PAYROLL' && !payrollIds.includes(id) ? 'Administrator'
        : adminFallback || (!item.primary && administrators.includes(id)) ? 'Administrator'
        : id!==item.primary ? 'Backup' : item.kind==='PAYROLL' ? 'Payroll' : item.kind==='CALENDAR' ? 'Administrator' : 'Owner';
      break;
    }
    if(notes.size)row.fallback=true;
    const user=row.userId;
    if(!user){row.reason=[...notes,'Review ownership and permissions'].join(' · ');continue;}
    chosen.set(item.key,row);
    // A routine task queued for tomorrow cannot cover an urgent escalation today.
    if(ownerRow && user===owner && (ownerRow.state==='READY'||ownerRow.state==='SENT')){
      row.state='COVERED';row.reason='Same recipient as the task. One notice only.';
      continue;
    }
    const urgent=item.urgency==='URGENT', urgentKey='urgent:'+item.key;
    const digest=await history(user,digestKey,item.key);
    // An urgent receipt deduplicates that alert, not the next daily digest.
    const newDigest=plan.routine && !digest;
    const existing=digest?.itemKeys?.includes(item.key) ? digest
      : urgent && !newDigest ? await read(user,urgentKey) : undefined;
    let key='';
    if(existing){
      row.state=existing.state;notes.add(historyReason[existing.state]);
    }else if(newDigest){
      key=digestKey;
    }else if(urgent && plan.staffed){
      key=urgentKey;
    }else{
      row.state='QUEUED';
      notes.add(urgent?'Next staffed window':digest?'Next digest · today’s digest already reserved':'Next business digest');
    }
    if(key){
      row.state='READY'; notes.add(key===digestKey?'Daily digest':'Urgent follow-up');
      const ref=user+':'+key;
      const notice=notices.get(ref)??{userId:user,key,items:[]};
      notice.items.push({...item,channel});
      notices.set(ref,notice);
    }
    row.reason=[...notes].join(' · ');
  }
  return {rows,notices:[...notices.values()]};
}
