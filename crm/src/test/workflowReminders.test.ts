// @vitest-environment node
import {currentHandoff} from '../../../shared/handoffFacts';
import {handoffView} from '../../../shared/handoffEscalation';
import {expect,it} from 'vitest';
import {DEFAULT_SALES_WORKFLOW_SETTINGS} from '../../../shared/salesWorkflowSettings';
import {workflowReminderPlan} from '../../../shared/workflowReminders';
import type {PolicyHandoff} from '../../../shared/policyHandoff';
const settings=()=>{const s=structuredClone(DEFAULT_SALES_WORKFLOW_SETTINGS);s.owners.administrator.primaryUserId='admin';s.owners.payrollCalendar.primaryUserId='hr';s.managers=[{userId:'rep',managerId:'manager'}];return s;};
const handoff=():PolicyHandoff=>({accountId:'a',policyId:'p',quoteId:'q',ownerId:'rep',createdAt:'2027-01-04T15:00:00Z',tasks:[{id:'policyCollection',label:'Obtain policy',status:'OPEN',ownerId:'rep',backupIds:['backup'],dueAt:'2027-01-06T22:00:00Z',provisional:false},{id:'policyReview',label:'Review policy',status:'OPEN',ownerId:'rep',backupIds:[],dueAt:'2027-01-06T22:00:00Z',provisional:false}]});
it('uses the saved 8:15 digest and excludes dependent tasks',()=>{
 expect(workflowReminderPlan('2027-01-04T13:14:00Z',settings(),[handoff()],[]).routine).toBe(false);
 const plan=workflowReminderPlan('2027-01-04T13:15:00Z',settings(),[handoff()],[]);expect(plan.routine).toBe(true);expect(plan.staffed).toBe(false);expect(plan.items).toHaveLength(1);expect(plan.items[0].candidates).toEqual(['rep','backup']);
});
it('queues holidays, weekends and early-closure afternoons without moving exact promises',()=>{
 for(const at of ['2027-01-01T15:00:00Z','2027-01-02T15:00:00Z','2027-11-24T17:01:00Z']){const plan=workflowReminderPlan(at,settings(),[handoff()],[]);expect(plan.routine).toBe(false);expect(plan.staffed).toBe(false);}
 const h=handoff();h.tasks[0].status='WAITING';h.tasks[0].nextFollowUpAt='2027-01-12T22:00:00Z';h.tasks[0].carrierPromisedAt='2027-01-09T17:00:00Z';
 const plan=workflowReminderPlan('2027-01-11T15:00:00Z',settings(),[h],[]);expect(plan.items[0]).toMatchObject({dueAt:'2027-01-06T22:00:00Z',urgency:'URGENT'});expect(plan.items.some(i=>i.candidates[0]==='manager')).toBe(true);
});
it('respects business-day payroll alerts and never proposes payroll approval',()=>{
 const cycle={id:'2027-01',revision:1,status:'OPEN',cutoff:'2027-01-20',hrDueOn:'2027-01-25'};
 // Monday is a saved holiday: Friday is two business days before Wednesday.
 const plan=workflowReminderPlan('2027-01-15T15:00:00Z',settings(),[],[],[cycle]);expect(plan.items.find(i=>i.kind==='PAYROLL')).toMatchObject({candidates:['hr','admin'],path:'/commissions'});
 expect(workflowReminderPlan('2027-01-14T15:00:00Z',settings(),[],[],[cycle]).items.some(i=>i.kind==='PAYROLL')).toBe(false);
 expect(workflowReminderPlan('2027-01-21T15:00:00Z',settings(),[],[],[{...cycle,status:'APPROVED'}]).items.some(i=>i.kind==='PAYROLL')).toBe(false);
});
it('reminds administrators about a calendar gap and ignores completed tasks',()=>{
 const h=handoff();h.tasks.forEach(t=>t.status='DONE');const plan=workflowReminderPlan('2028-01-03T14:00:00Z',settings(),[h],[]);expect(plan.items).toMatchObject([{kind:'CALENDAR',candidates:['admin']}]);
});

it('routes a missed promise to the same manager and then administrator in handoff and reminders',()=>{
 const s=settings(),h=handoff(),task=h.tasks[0];
 Object.assign(task,{status:'WAITING',nextFollowUpAt:'2027-01-29T22:00:00Z',carrierPromisedAt:'2027-01-08T17:00:00Z'});
 for(const [at,level,target] of [['2027-01-08T17:00:00Z','MANAGER','manager'],['2027-01-19T22:00:00Z','ADMINISTRATOR','admin']]){
  const view=handoffView(h,2,at,s);
  expect(view.escalations).toMatchObject({policyCollection:level,policyReview:'NONE'});
  expect(view.escalationTargets).toEqual({policyCollection:target});
  const plan=workflowReminderPlan(at,s,[h],[]);
  expect(plan.items.find(i=>i.key.includes(level))?.candidates[0]).toBe(target);
 }
 task.status='DONE';
 expect(handoffView(h,3,'2027-01-19T22:00:00Z',s).escalations.policyCollection).toBe('NONE');
});
it('routes immediate discrepancy review to the configured administrator backup without a manager',()=>{
 const s=settings(),h=handoff(),at='2027-01-04T15:00:00Z';
 s.managers=[];s.owners.administrator={primaryUserId:'',backupUserIds:['acting']};
 h.tasks[0].id='discrepancyTriage';
 expect(handoffView(h,1,at,s).escalationTargets).toEqual({discrepancyTriage:'acting'});
 expect(workflowReminderPlan(at,s,[h],[]).items.find(i=>i.key.includes('MANAGER'))?.candidates).toEqual(['acting']);
});

it('escalates unanswered binds on owner, manager and administrator days and stops after confirmation',()=>{
  const s=settings();
  const b={state:'REQUESTED',accountId:'a',requestedBy:'rep',quoteId:'q',followUpAt:'2027-01-04T22:00:00Z',requestedAt:'2026-12-30T15:00:00Z'} as import('../../../shared/bindingWorkflow').BindingRecord;
  for(const [date,level,target] of [['05','OWNER','rep'],['06','MANAGER','manager'],['11','ADMINISTRATOR','admin']]){
    const plan=workflowReminderPlan('2027-01-'+date+'T22:00:00Z',s,[],[b]);
    expect(plan.items.at(-1)).toMatchObject({level,candidates:expect.arrayContaining([target])});
  }
  expect(workflowReminderPlan('2027-01-06T22:00:00Z',s,[],[{...b,state:'CONFIRMED'}]).items).toEqual([]);
});
it('ignores receipt and preparation clocks until ready and uses the actual payment date after issue',()=>{
  const s=settings(),h=handoff(),t=h.tasks[0];
  Object.assign(t,{id:'invoicePreparation',awaitingStart:'BILLING_INPUTS'});
  const plan=()=>workflowReminderPlan('2027-01-11T13:20:00Z',s,[h],[]);
  expect(plan().items).toEqual([]);
  delete t.awaitingStart;t.payment={dueOn:'2027-01-25',needsAttention:false};
  expect(plan().items).toEqual([]);
  t.payment.dueOn='2027-01-12';
  expect(plan().items).toMatchObject([{dueAt:'2027-01-13T04:59:00.000Z'}]);
});

it('uses the recorded issue time for due-upon-receipt follow-up without printing a due date',()=>{
  const h=handoff(), s=settings();
  Object.assign(h.tasks[0],{id:'invoicePreparation',dueAt:'2026-12-01T15:00:00Z'});
  const invoice={id:'i',accountId:'a',policyId:'p',status:'SENT',sentAt:'2027-01-04T15:00:00Z'};
  const current=currentHandoff(h,{id:'p',accountId:'a'},[invoice],[]);
  const plan=workflowReminderPlan('2027-01-07T16:00:00Z',s,[current],[]);
  expect(plan.items).toMatchObject([{level:'MANAGER',urgency:'ROUTINE'},{ownerKey:plan.items[0]?.key,urgency:'URGENT'}]);
  expect(plan.items.every(i=>!i.dueAt)).toBe(true);
  expect(current.tasks[0].payment?.dueOn).toBeUndefined();
  expect(h.tasks[0].dueAt).toBe('2026-12-01T15:00:00Z');
});

it('shows the manager of the eligible acting owner when the primary has lost access',()=>{
  const s=settings();s.managers.push({userId:'backup',managerId:'acting-manager'});
  const view=handoffView(handoff(),1,'2027-01-11T15:00:00Z',s,new Set(['backup','acting-manager','admin']));
  expect(view.escalationTargets?.policyCollection).toBe('acting-manager');
});

it('keeps a started draft target separate from a payment alert and removes only the alert after payment',()=>{
  const h=handoff(),s=settings(),at='2027-01-04T15:00:00Z';
  Object.assign(h.tasks[0],{id:'invoicePreparation',label:'Prepare invoices',startedAt:at});
  const invoice={id:'i',accountId:'a',policyId:'p',status:'SENT',stripePaymentIntentId:'failed',dueAt:'2027-01-20'};
  const draft={id:'d',accountId:'a',policyId:'p',status:'DRAFT'};
  const policy={id:'p',accountId:'a'};
  const current=currentHandoff(h,policy,[invoice,draft],[]);
  expect(current.tasks[0].evidence).toContain('draft');
  expect(current.tasks[0].evidence).toContain('payment failed');
  expect(handoffView(current,1,at,s).escalationTargets?.invoicePreparation).toBe('manager');
  const plan=workflowReminderPlan(at,s,[current],[]);
  expect(plan.items).toEqual(expect.arrayContaining([
    expect.objectContaining({label:'Prepare invoices',urgency:'ROUTINE',dueAt:'2027-01-06T22:00:00Z'}),
    expect.objectContaining({label:'Review payment issue',urgency:'URGENT',dueAt:'2027-01-21T04:59:00.000Z'}),
  ]));
  expect(new Set(plan.items.map(item=>item.key)).size).toBe(3);
  const paid=currentHandoff(current,policy,[{...invoice,status:'PAID'},draft],[]);
  const preparation=plan.items.find(item=>item.label==='Prepare invoices')!;
  const alert=plan.items.find(item=>item.label==='Review payment issue')!;
  expect(workflowReminderPlan(at,s,[paid],[]).items).toMatchObject([{label:'Prepare invoices',key:preparation.key}]);
  const finishedDraft=currentHandoff(current,policy,[invoice,{...draft,status:'PAID'}],[]);
  expect(workflowReminderPlan(at,s,[finishedDraft],[]).items[0].key).toBe(alert.key);
});

it.each(['SENT','PARTIALLY_PAID','PROCESSING'])('keeps a %s payment deadline when another invoice is a draft',status=>{
  const h=handoff(),s=settings(),now='2027-01-07T16:00:00Z';
  Object.assign(h.tasks[0],{id:'invoicePreparation',label:'Prepare invoices',awaitingStart:'BILLING_INPUTS',dueAt:''});
  const policy={id:'p',accountId:'a'};
  const invoice={id:'i',accountId:'a',policyId:'p',status,dueAt:'2027-01-04'};
  const draft={...invoice,id:'draft',status:'DRAFT',dueAt:'2026-12-15'};
  const issued=currentHandoff(h,policy,[invoice],[]);
  const mixed=currentHandoff(h,policy,[draft,invoice],[]);
  const plan=workflowReminderPlan(now,s,[mixed],[]);
  expect(plan.items).toEqual(workflowReminderPlan(now,s,[issued],[]).items);
  expect(plan.items[0]).toMatchObject({label:expect.stringContaining('Track invoice payment'),urgency:'ROUTINE',dueAt:'2027-01-05T04:59:00.000Z'});
  expect(mixed.tasks[0]).toMatchObject({awaitingStart:'BILLING_INPUTS',concurrentPaymentIssue:{dueOn:invoice.dueAt,needsAttention:false}});
  expect(handoffView(mixed,1,now,s).escalations.invoicePreparation).toBe(handoffView(issued,1,now,s).escalations.invoicePreparation);
  const paid=currentHandoff(h,policy,[draft,{...invoice,status:'PAID'}],[]);
  expect(workflowReminderPlan(now,s,[paid],[]).items).toEqual([]);
});

it('keeps separate reminders when draft preparation and payment fall at the same instant',()=>{
  const h=handoff(),s=settings(),now='2027-01-04T15:00:00Z';
  const invoice={id:'issued',accountId:'a',policyId:'p',status:'SENT',sentAt:now};
  const draft={id:'draft',accountId:'a',policyId:'p',status:'DRAFT'};
  Object.assign(h.tasks[0],{id:'invoicePreparation',label:'Prepare invoices',startedAt:now,dueAt:now});
  const current=currentHandoff(h,{id:'p',accountId:'a'},[invoice,draft],[]);
  const {items}=workflowReminderPlan(now,s,[current],[]);
  expect(items.map(i=>i.label)).toEqual(['Prepare invoices','Track invoice payment']);
  expect(new Set(items.map(i=>i.key)).size).toBe(2);
});
