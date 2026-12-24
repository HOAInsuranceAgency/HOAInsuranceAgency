import {DEFAULT_SALES_WORKFLOW_SETTINGS, SALES_WORKFLOW_SETTINGS_KEY, type SalesWorkflowSettings} from '../../../shared/salesWorkflowSettings';
import {workflowReminderPlan} from '../../../shared/workflowReminders';
import {routeReminders} from '../../../shared/reminderRouting';
import {currentHandoff} from '../../../shared/handoffFacts';
import type {PolicyHandoff} from '../../../shared/policyHandoff';
import type {BindingRecord} from '../../../shared/bindingWorkflow';
import {policyHandoffOperation,newPolicyHandoff} from '../../amplify/functions/communications/policyHandoff';
import {workflowSettingsOperation} from '../../amplify/functions/communications/salesWorkflowSettings';
import {reminderPreview} from '../../amplify/functions/communications/reminderPreview';

export const team=[
  {userId:'rep',name:'Alex Sales',salesperson:true,enabled:true},
  {userId:'backup',name:'Morgan Finance',enabled:true},
  {userId:'hr',name:'Casey HR',enabled:true},
  {userId:'manager',name:'Jordan Manager',enabled:true},
  {userId:'admin',name:'Sam Administrator',enabled:true},
  {userId:'other',name:'Taylor Sales',salesperson:true,enabled:true},
];
const globalIds=new Set(['backup','hr','manager','admin']);
const accountIds=new Set([...globalIds,'rep']);
export const workflowAccess=async()=>({eligibility:db,enabled:new Set(team.map(u=>u.userId)),ownerIds:new Set(['admin','hr']),accountIds,globalIds});
export const friendlyError=(e:Error)=>e.message;
export const randomUUID=()=>crypto.randomUUID();
export const deliveryId=(v:string)=>v;
export const activeTeamUserCheck=()=>({});
export const check=()=>({});
export const readCompleteModels=async(read:()=>Promise<{data:unknown[]}>)=>(await read()).data;
export const audit=()=>({});
export const absent=()=>({});
export const put=(entry:RecordRow)=>({Put:{Item:entry}});
export const reviewPolicyNumber=async()=>{throw new Error('Policy numbers are outside this review.');};
type RecordRow={kind:string;id:string;version:number;data:unknown};
const db=new Map<string,RecordRow>();
export function row(kind:string,id:string,data:unknown,opts?:{previous?:RecordRow}){
  return {id,kind,data,version:(opts?.previous?.version??0)+1};
}
export async function commit(writes:{Put?:{Item:RecordRow}}[]){
  for(const w of writes)if(w.Put)db.set(w.Put.Item.id,structuredClone(w.Put.Item));
}
export const get=async(id:string)=>structuredClone(db.get(id));
export const accountRows=async()=>structuredClone([...db.values()].filter(r=>r.kind==='POLICY_HANDOFF'));
const policy={id:'maple',accountId:'maple-run',policyNumber:'DEMO-2027',billType:'AGENCY',updatedAt:'demo'};
export const dataClient=async()=>({models:{Policy:{get:async()=>({data:policy}),list:async()=>({data:[policy]})}}});
const daysAgo=(n:number)=>new Date(Date.now()-86400000*n).toISOString();
export const scenario={actor:'admin',issued:false,repUnavailable:true};
export const readHandoffBilling=async()=>({invoices:scenario.issued?[{id:'test',policyId:'maple',accountId:'maple-run',number:'DEMO-1',status:'SENT',dueAt:daysAgo(-8).slice(0,10)}]:[],lines:[]});

async function seed(){
  for(const user of team)db.set('eligibility:'+user.userId,row('ELIGIBILITY','eligibility:'+user.userId,user));
  const settings=structuredClone(DEFAULT_SALES_WORKFLOW_SETTINGS);
  settings.owners.servicing.backupUserIds=['backup'];
  settings.owners.administrator.primaryUserId='admin';
  settings.owners.payrollCalendar.primaryUserId='hr';
  settings.owners.commission.primaryUserId='hr';
  settings.managers=[{userId:'rep',managerId:'admin'},{userId:'backup',managerId:'manager'}];
  db.set(SALES_WORKFLOW_SETTINGS_KEY,row('SALES_WORKFLOW_SETTINGS',SALES_WORKFLOW_SETTINGS_KEY,{settings}));
  const init=await newPolicyHandoff('maple-run','maple','quote','rep',daysAgo(8),true);
  await commit(init.writes as {Put?:{Item:RecordRow}}[]);
  // Fictional calendar extension for inspecting historical target corrections.
  settings.calendarFrom='2026-12-01';
  settings.closures.unshift({date:'2026-12-16',closeAt:null,label:'Example closure · local only'});
}
let ready:Promise<void>|undefined;
export async function reviewRoutes(now:string,settings:SalesWorkflowSettings){
  const {invoices,lines}=await readHandoffBilling();
  const handoffs=(await accountRows()).map(r=>currentHandoff(r.data as PolicyHandoff,policy,invoices,lines));
  const bind={accountId:'maple-run',quoteId:'demo',state:'REQUESTED',requestedAt:daysAgo(6),
    requestedBy:'rep',followUpAt:daysAgo(4),carrierDeadlineAt:daysAgo(1)} as BindingRecord;
  const plan=workflowReminderPlan(now,settings,handoffs,[bind],[]);
  const {rows}=await routeReminders(plan,settings,async(id,account,channel)=>{
    if(id==='rep'&&scenario.repUnavailable)return 'Unverified email';
    if(channel==='PAYROLL'&&!['admin','hr'].includes(id))return 'Payroll requires Owner access';
    if(account&&!accountIds.has(id))return 'No account access';
  },async()=>undefined);
  return {plan,rows};
}
export async function communicationRequest(op:string,input:Record<string,unknown>={}){
  await (ready??=seed());
  const actor=scenario.actor, admin=globalIds.has(actor);
  switch(op){
    case 'team':return {team};
    case 'salesWorkflowSettings':
    case 'saveSalesWorkflowSettings':return workflowSettingsOperation(op,input,'admin',true);
    case 'salesWorkflowReminderStatus':return {releaseEnabled:false,deliveries:[]};
    case 'salesWorkflowReminderPreview':return reminderPreview(true,input);
    case 'handoffResources':return {policies:[{policyId:'maple',documents:[],
      invoices:(await readHandoffBilling()).invoices.map(i=>({...i,shared:false}))}],checkedAt:new Date().toISOString()};
    case 'policyHandoffs':
    case 'updatePolicyHandoff':return policyHandoffOperation(op,input,actor,admin,actor==='admin'||actor==='hr');
    default:throw new Error('Only workflow review actions are available locally.');
  }
}
