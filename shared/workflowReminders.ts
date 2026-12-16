import type { SalesWorkflowSettings } from './salesWorkflowSettings';
import { agencyClock, agencyInstant, businessDay, calendarRenewalNeeded, internalDeadline } from './salesWorkflowCalendar';
import { taskRouting } from './handoffEscalation';
import type { PolicyHandoff } from './policyHandoff';
import type { BindingRecord } from './bindingWorkflow';
export interface ReminderItem { key:string; kind:'TASK'|'BINDING'|'CALENDAR'|'PAYROLL'; candidates:string[]; accountId?:string; label:string; dueAt?:string; path:string; urgency:'ROUTINE'|'URGENT'; }
export interface ReminderCycle { id:string; revision:number; status:string; cutoff:string; hrDueOn:string; }
/** Pure calendar planning: never sends mail, approves payroll or changes coverage. */
export function workflowReminderPlan(now:string, settings:SalesWorkflowSettings, handoffs:PolicyHandoff[], bindings:BindingRecord[], cycles?:ReminderCycle[]) {
 const local=agencyClock(now,settings),day=businessDay(local.date,settings);
 const routine=day.open&&local.time>=settings.digestAt&&local.time<day.closeAt!;
 const staffed=day.open&&local.time>=settings.openAt&&local.time<day.closeAt!;
 const horizon=internalDeadline(now,settings.escalations.upcomingDays,settings).dueAt;
 const items:ReminderItem[]=[];
 const administrator=[settings.owners.administrator.primaryUserId,...settings.owners.administrator.backupUserIds].filter(Boolean);
 for(const handoff of handoffs)for(const task of handoff.tasks){
  const route=taskRouting(handoff,task,now,settings);
  if(!route)continue;
  const {dueAt,urgent,level,candidates,targets}=route;
  if(Date.parse(dueAt)>Date.parse(horizon)&&!urgent)continue;
  const base=`handoff:${handoff.policyId}:${task.id}:${dueAt}`;
  items.push({key:base,kind:'TASK',candidates,accountId:handoff.accountId,label:task.label,dueAt,path:`/accounts/${encodeURIComponent(handoff.accountId)}?tab=policies`,urgency:urgent?'URGENT':'ROUTINE'});
  if(level==='MANAGER'||level==='ADMINISTRATOR'){
   items.push({key:`${base}:${level}:${dueAt}`,kind:'TASK',candidates:targets,accountId:handoff.accountId,label:`${level==='MANAGER'?'Manager':'Administrator'} follow-up: ${task.label}`,dueAt,path:`/accounts/${encodeURIComponent(handoff.accountId)}?tab=policies`,urgency:'URGENT'});
  }
 }
 for(const binding of bindings){
  if(binding.state!=='REQUESTED'||Date.parse(binding.followUpAt)>Date.parse(horizon))continue;
  items.push({key:`binding:${binding.quoteId}:${binding.requestedAt}`,kind:'BINDING',candidates:[binding.requestedBy,...settings.owners.servicing.backupUserIds].filter(Boolean),accountId:binding.accountId,label:'Follow up on carrier binding request',dueAt:binding.followUpAt,path:`/accounts/${encodeURIComponent(binding.accountId)}?tab=quotes`,urgency:binding.carrierDeadlineAt&&Date.parse(binding.carrierDeadlineAt)<=Date.parse(now)?'URGENT':'ROUTINE'});
 }
 if(calendarRenewalNeeded(now,settings)||local.date<settings.calendarFrom)items.push({key:`calendar:${settings.calendarFrom}:${settings.calendarThrough}`,kind:'CALENDAR',candidates:administrator,label:'Review the agency holiday calendar',path:'/settings',urgency:'ROUTINE'});
 if(cycles&&!cycles.some(c=>c.id===local.date.slice(0,7)&&c.status!=='CANCELLED'))items.push({key:`payroll-calendar:${local.date.slice(0,7)}`,kind:'PAYROLL',candidates:[settings.owners.payrollCalendar.primaryUserId,...settings.owners.payrollCalendar.backupUserIds,...administrator].filter(Boolean),label:'Set up the current payroll calendar',path:'/commissions',urgency:'ROUTINE'});
 for(const cycle of (cycles??[]).filter(c=>c.status==='OPEN')){
  const alertHorizon=agencyClock(internalDeadline(now,settings.escalations.payrollAlertDays,settings).dueAt,settings).date;
  if(cycle.cutoff>alertHorizon)continue;
  const candidates=[settings.owners.payrollCalendar.primaryUserId,...settings.owners.payrollCalendar.backupUserIds].filter(Boolean);
  items.push({key:`payroll:${cycle.id}:${cycle.revision}`,kind:'PAYROLL',candidates:candidates.length?candidates:administrator,label:local.date>cycle.cutoff?'Payroll cutoff passed: review or explicitly hold unresolved receipts':'Payroll receipt cutoff approaching: review unresolved receipts',dueAt:agencyInstant(cycle.cutoff,'23:59',settings),path:'/commissions',urgency:local.date>cycle.cutoff?'URGENT':'ROUTINE'});
 }
 return {date:local.date,routine,staffed,items};
}

export interface WorkflowReminderStatus { releaseEnabled:boolean; nextToken?:string; deliveries:{id:string;state:string;userId:string;updatedAt:string}[]; }
