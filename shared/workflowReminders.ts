import type { SalesWorkflowSettings } from './salesWorkflowSettings';
import { agencyClock, agencyInstant, businessDay, calendarRenewalNeeded, escalationLevel, internalDeadline, nextBusinessDate } from './salesWorkflowCalendar';
import { taskFollowUps, taskRouting } from './handoffEscalation';
import type { PolicyHandoff } from './policyHandoff';
import type { BindingRecord } from './bindingWorkflow';
export type ReminderLevel = 'NONE'|'OWNER'|'MANAGER'|'ADMINISTRATOR';
export interface ReminderItem {
  level?: ReminderLevel;
  ownerKey?: string;
  primary?: string;
  externalAt?: string;
  key:string; kind:'TASK'|'BINDING'|'CALENDAR'|'PAYROLL'; candidates:string[]; accountId?:string; label:string; dueAt?:string; path:string; urgency:'ROUTINE'|'URGENT'; }
export interface ReminderCycle { id:string; revision:number; status:string; cutoff:string; hrDueOn:string; }
/** Pure calendar planning: never sends mail, approves payroll or changes coverage. */
export function workflowReminderPlan(now:string, settings:SalesWorkflowSettings, handoffs:PolicyHandoff[], bindings:BindingRecord[], cycles?:ReminderCycle[]) {
 const local=agencyClock(now,settings),day=businessDay(local.date,settings);
 const routine=day.open&&local.time>=settings.digestAt&&local.time<day.closeAt!;
 const staffed=day.open&&local.time>=settings.openAt&&local.time<day.closeAt!;
 const horizon=internalDeadline(now,settings.escalations.upcomingDays,settings).dueAt;
 const items:ReminderItem[]=[];
 const administrator=[settings.owners.administrator.primaryUserId,...settings.owners.administrator.backupUserIds].filter(Boolean);
 for(const handoff of handoffs)for(const task of handoff.tasks.flatMap(taskFollowUps)){
  const route=taskRouting(handoff,task,now,settings);
  if(!route)continue;
  const {dueAt,actionAt,urgent,level,candidates,targets}=route;
  if(actionAt&&Date.parse(actionAt)>Date.parse(horizon)&&!urgent)continue;
  // An unrelated draft opening or closing must not reset the alert or
  // consume its identity in a routine preparation reminder.
  const deadlineKey=task.payment?.needsAttention ? 'payment-issue:'+(actionAt??'upon-receipt')
    : task.payment ? 'payment:'+actionAt : actionAt;
  const base=`handoff:${handoff.policyId}:${task.id}:${deadlineKey}`;
  items.push({key:base,kind:'TASK',candidates,level,primary:task.ownerId,externalAt:task.carrierPromisedAt,accountId:handoff.accountId,label:level==='OWNER'?'Overdue · '+task.label:task.label,dueAt,path:`/accounts/${encodeURIComponent(handoff.accountId)}?tab=policies`,urgency:urgent?'URGENT':'ROUTINE'});
  if(level==='MANAGER'||level==='ADMINISTRATOR'){
   items.push({key:`${base}:${level}:${deadlineKey}`,kind:'TASK',candidates:targets,level,ownerKey:base,externalAt:task.carrierPromisedAt,accountId:handoff.accountId,label:`${level==='MANAGER'?'Manager':'Administrator'} follow-up: ${task.label}`,dueAt,path:`/accounts/${encodeURIComponent(handoff.accountId)}?tab=policies`,urgency:'URGENT'});
  }
 }
 for(const binding of bindings){
  if(binding.state!=='REQUESTED')continue;
  const externalAt=binding.carrierDeadlineAt;
  const dueAt=externalAt && Date.parse(externalAt)<Date.parse(binding.followUpAt)?externalAt:binding.followUpAt;
  if(Date.parse(dueAt)>Date.parse(horizon))continue;
  const urgent=!!externalAt && Date.parse(externalAt)<=Date.parse(now);
  const level=escalationLevel(dueAt,now,settings,urgent);
  const key=`binding:${binding.quoteId}:${binding.requestedAt}`;
  const item:ReminderItem={key,kind:'BINDING',level,primary:binding.requestedBy,externalAt,
    candidates:[binding.requestedBy,...settings.owners.servicing.backupUserIds].filter(Boolean),
    accountId:binding.accountId,label:level==='OWNER'?'Overdue · Follow up on carrier binding request':'Follow up on carrier binding request',
    dueAt,path:`/accounts/${encodeURIComponent(binding.accountId)}?tab=quotes`,urgency:urgent?'URGENT':'ROUTINE'};
  items.push(item);
  if(level==='MANAGER'||level==='ADMINISTRATOR'){
    const manager=settings.managers.find(m=>m.userId===binding.requestedBy)?.managerId;
    items.push({...item,key:`${key}:${level}:${dueAt}`,ownerKey:key,urgency:'URGENT',
      candidates:level==='MANAGER'&&manager?[manager,...administrator]:administrator,
      label:(level==='MANAGER'?'Manager':'Administrator')+' follow-up · Awaiting carrier confirmation'});
  }
 }
 if(calendarRenewalNeeded(now,settings)||local.date<settings.calendarFrom)items.push({key:`calendar:${settings.calendarFrom}:${settings.calendarThrough}`,kind:'CALENDAR',primary:settings.owners.administrator.primaryUserId,candidates:administrator,label:'Review the agency holiday calendar',path:'/settings?tab=agency&section=workflow',urgency:'ROUTINE'});
 if(cycles&&!cycles.some(c=>c.id===local.date.slice(0,7)&&c.status!=='CANCELLED'))items.push({key:`payroll-calendar:${local.date.slice(0,7)}`,kind:'PAYROLL',primary:settings.owners.payrollCalendar.primaryUserId,candidates:[settings.owners.payrollCalendar.primaryUserId,...settings.owners.payrollCalendar.backupUserIds,...administrator].filter(Boolean),label:'Set up the current payroll calendar',path:'/commissions',urgency:'ROUTINE'});
 for(const cycle of (cycles??[]).filter(c=>c.status==='OPEN')){
  const alertHorizon=agencyClock(internalDeadline(now,settings.escalations.payrollAlertDays,settings).dueAt,settings).date;
  if(cycle.cutoff>alertHorizon)continue;
  const candidates=[settings.owners.payrollCalendar.primaryUserId,...settings.owners.payrollCalendar.backupUserIds].filter(Boolean);
  items.push({key:`payroll:${cycle.id}:${cycle.revision}`,kind:'PAYROLL',primary:settings.owners.payrollCalendar.primaryUserId,candidates:[...candidates,...administrator],label:local.date>cycle.cutoff?'Payroll cutoff passed: review or explicitly hold unresolved receipts':'Payroll receipt cutoff approaching: review unresolved receipts',dueAt:agencyInstant(cycle.cutoff,'23:59',settings),path:'/commissions',urgency:local.date>cycle.cutoff?'URGENT':'ROUTINE'});
 }
 const digestDate=day.open && local.time<settings.digestAt ? local.date : nextBusinessDate(local.date,settings).date;
 return {date:local.date,routine,staffed,items,nextDigestAt:agencyInstant(digestDate,settings.digestAt,settings)};
}

export interface WorkflowReminderStatus { releaseEnabled:boolean; nextToken?:string; deliveries:{id:string;state:string;userId:string;updatedAt:string}[]; }
