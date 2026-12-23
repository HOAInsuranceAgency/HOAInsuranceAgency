// @vitest-environment node
import {beforeEach,afterEach,expect,it,vi} from 'vitest';
import {handoffView} from '../../../shared/handoffEscalation';
import {DEFAULT_SALES_WORKFLOW_SETTINGS} from '../../../shared/salesWorkflowSettings';
const h=vi.hoisted(()=>({rows:new Map<string,any>(),read:vi.fn(),send:vi.fn(),people:vi.fn(),groups:vi.fn(),disabled:new Set<string>(),denied:new Set<string>(),cycles:[] as any[],race:false}));
vi.mock('@aws-sdk/client-cognito-identity-provider',()=>({CognitoIdentityProviderClient:class{send=h.groups},AdminListGroupsForUserCommand:class{constructor(public input:any){}}}));
vi.mock('../../amplify/functions/communications/workflow',()=>({enabledUser:h.people,UnavailableTeammateError:class extends Error{}}));
vi.mock('../../amplify/functions/crm-access/user-status',()=>({teamUserDisabled:async(id:string)=>h.disabled.has(id),activeTeamUserCheck:(id:string)=>({active:id})}));
vi.mock('../../amplify/functions/crm-access/access',()=>({AccountAccess:class{constructor(private identity:any){}async canAccount(id:string){return !h.denied.has(this.identity.sub+':'+id);}}}));
vi.mock('../../amplify/functions/transactional-mail/client',()=>({TransactionalMailClient:class{send=h.send}}));
vi.mock('../../amplify/functions/commissions/store',()=>({list:async()=>h.cycles}));
vi.mock('../../amplify/functions/communications/salesWorkflowSettings',()=>({readWorkflowSettings:async()=>({saved:h.rows.get('settings'),settings:h.rows.get('settings').data})}));
vi.mock('../../amplify/functions/communications/store',()=>({
 get:async(id:string)=>structuredClone(h.rows.get(id)),table:()=> 'communications',
 batchGet:async(ids:string[])=>new Map(ids.filter(id=>h.rows.has(id)).map(id=>[id,structuredClone(h.rows.get(id))])),
 hash:(s:string)=>encodeURIComponent(s),row:(kind:string,id:string,data:any,opts:any={})=>({kind,id,data,version:(opts.previous?.version??0)+1}),put:(next:any,old:any)=>({put:next,old}),check:(source:any)=>({check:source}),db:{send:(command:any)=>['work','kind'].includes(command.input.IndexName)
   ? {Items:[...h.rows.values()].filter(r=>r.kind===command.input.ExpressionAttributeValues[':partition'])}
   : h.read(command)},
 commit:async(writes:any[])=>{if(h.race){h.race=false;throw Object.assign(new Error('Race'),{name:'TransactionCanceledException'});}for(const w of writes){if(w.check&&h.rows.get(w.check.id)?.version!==w.check.version)throw Object.assign(new Error('Race'),{name:'TransactionCanceledException'});if(w.put&&(w.old?h.rows.get(w.put.id)?.version!==w.old.version:h.rows.has(w.put.id)))throw Object.assign(new Error('Race'),{name:'TransactionCanceledException'});}for(const w of writes)if(w.put)h.rows.set(w.put.id,structuredClone(w.put));}
}));
import {reminderPreview} from '../../amplify/functions/communications/reminderPreview';
import {handler,verifyReminderSchedule} from '../../amplify/functions/sales-workflow-reminders/handler';
const event=()=>({trigger:'scheduled',scheduleArn:'approved',scheduledAt:new Date().toISOString()});
beforeEach(()=>{vi.clearAllMocks();vi.useFakeTimers();vi.setSystemTime(new Date('2027-01-04T13:15:00Z'));h.rows.clear();h.disabled.clear();h.denied.clear();h.cycles=[{id:'2027-01',revision:1,status:'OPEN',cutoff:'2027-01-29',hrDueOn:'2027-02-01'}];h.race=false;
 for(const [key,value] of Object.entries({SALES_REMINDERS_ENABLED:'true',COMMUNICATION_ENV:'main',HOA_MIGRATION_PREVIEW:'false',HOA_MIGRATION_BUSINESS_HELD:'false',HOA_TRANSACTIONAL_MAIL_PROVIDER:'ses',SALES_REMINDER_SCHEDULE_ARN:'approved',CRM_BASE_URL:'https://crm.example.invalid',SALES_REMINDER_FROM:'internal@example.invalid'}))vi.stubEnv(key,value);
 const settings=structuredClone(DEFAULT_SALES_WORKFLOW_SETTINGS);settings.owners.administrator.primaryUserId='admin';settings.owners.payrollCalendar.primaryUserId='hr';
 for(const id of ['rep','backup','admin','hr','manager','lead'])h.rows.set('eligibility:'+id,{id:'eligibility:'+id,kind:'ELIGIBILITY',data:{enabled:true,userId:id}});
 h.rows.set('settings',{id:'settings',version:1,data:settings});
 h.rows.set('handoff:p',{id:'handoff:p',kind:'POLICY_HANDOFF',version:1,data:{accountId:'a',policyId:'p',quoteId:'q',ownerId:'rep',tasks:[{id:'policyCollection',label:'Obtain issued policy',ownerId:'rep',backupIds:['backup'],dueAt:'2027-01-05T22:00:00Z',status:'OPEN',provisional:false}]}});
 h.people.mockImplementation(async(id:string)=>({Username:id,Enabled:true,Attributes:[{Name:'email',Value:id+'@example.invalid'},{Name:'email_verified',Value:'true'}]}));h.groups.mockImplementation(async({input}:any)=>({Groups:[{GroupName:['admin','hr','manager','lead'].includes(input.Username)?'OWNER':'PRODUCER'}]}));h.send.mockResolvedValue({MessageId:'accepted'});
});
afterEach(()=>{vi.useRealTimers();vi.unstubAllEnvs();});
it('runs a fictional digest through reservation, durable transport and acceptance exactly once',async()=>{
 expect(await handler(event())).toEqual({sent:1});expect(await handler(event())).toEqual({sent:0});expect(h.send).toHaveBeenCalledOnce();
 expect(h.send.mock.calls[0][1]).toMatchObject({subject:'HOA Insurance · Your workflow follow-up'});expect(h.send.mock.calls[0][1].text).toContain('/accounts/a?tab=policies');
 expect([...h.rows.values()].find(r=>r.kind==='SALES_REMINDER_DELIVERY').data).toMatchObject({state:'SENT',recipient:'rep@example.invalid',messageId:'accepted'});
});
it('uses an eligible backup and suppresses inaccessible/deleted accounts',async()=>{
 h.disabled.add('rep');await handler(event());expect(h.send.mock.calls[0][0].input.Destination.ToAddresses).toEqual(['backup@example.invalid']);
 h.rows.forEach((r,k)=>{if(r.kind==='SALES_REMINDER_DELIVERY')h.rows.delete(k);});h.send.mockClear();h.denied.add('backup:a');await expect(handler(event())).rejects.toThrow('need review');expect(h.send).not.toHaveBeenCalled();
 h.rows.set('deleted-account:a',{id:'deleted-account:a',version:1,data:{}});h.denied.clear();await expect(handler(event())).rejects.toThrow('need review');expect(h.send).not.toHaveBeenCalled();
});
it('routes an overdue task to the administrator shown in the handoff when the owner and backup are unavailable',async()=>{
  vi.setSystemTime(new Date('2027-01-07T15:00:00Z'));
  h.disabled.add('rep');h.disabled.add('backup');
  const view=handoffView(h.rows.get('handoff:p').data,1,new Date().toISOString(),h.rows.get('settings').data,new Set(['admin']));
  expect(view.escalations.policyCollection).toBe('OWNER');
  expect(view.escalationTargets?.policyCollection).toBe('admin');
  const preview=await reminderPreview(true,{version:1});
  expect(preview.rows).toMatchObject([{state:'READY',route:'Administrator',userId:'admin',fallback:true}]);
  expect(h.send).not.toHaveBeenCalled();
  expect(await handler(event())).toEqual({sent:1});
  expect(h.send.mock.calls[0][0].input.Destination.ToAddresses).toEqual(['admin@example.invalid']);
  expect(await handler(event())).toEqual({sent:0});
});
it('keeps an overdue task unrouted if the fallback lacks administrator or account access',async()=>{
  vi.setSystemTime(new Date('2027-01-07T15:00:00Z'));
  h.disabled.add('rep');h.disabled.add('backup');
  h.groups.mockResolvedValueOnce({Groups:[{GroupName:'PRODUCER'}]});
  expect((await reminderPreview(true,{version:1})).rows[0]).toMatchObject({state:'UNROUTED',reason:expect.stringContaining('Administrator access required')});
  h.denied.add('admin:a');
  await expect(handler(event())).rejects.toThrow('need review');
  h.denied.clear();
  // Losing the administrator role between routing and reservation must stop delivery.
  h.groups.mockResolvedValueOnce({Groups:[{GroupName:'ADMIN'}]}).mockResolvedValueOnce({Groups:[{GroupName:'PRODUCER'}]});
  await expect(handler(event())).rejects.toThrow('need review');
  expect(h.send).not.toHaveBeenCalled();
});
it('does not send outside the business calendar or when release/staging gates are closed',async()=>{
 vi.setSystemTime(new Date('2027-01-02T15:00:00Z'));expect(await handler(event())).toEqual({queuedForBusinessDay:true});
 vi.stubEnv('COMMUNICATION_ENV','staging');expect(await handler(event())).toEqual({skipped:true});vi.stubEnv('COMMUNICATION_ENV','main');vi.stubEnv('SALES_REMINDERS_ENABLED','false');expect(await handler(event())).toEqual({skipped:true});expect(h.send).not.toHaveBeenCalled();
});
it('keeps uncertain acceptance for review and never blindly resends',async()=>{
 h.send.mockRejectedValue(new Error('Connection lost after send'));await expect(handler(event())).rejects.toThrow('need review');await expect(handler(event())).rejects.toThrow('need review');expect(h.send).toHaveBeenCalledOnce();expect([...h.rows.values()].find(r=>r.kind==='SALES_REMINDER_DELIVERY').data.state).toBe('UNKNOWN');
});
it('does not send a task snapshot changed before reservation',async()=>{h.race=true;expect(await handler(event())).toEqual({sent:0});expect(h.send).not.toHaveBeenCalled();});
it('does not duplicate an urgent item already included in the morning digest',async()=>{
 const task=h.rows.get('handoff:p').data.tasks[0];task.id='discrepancyTriage';task.label='Resolve discrepancy';h.rows.get('settings').data.managers=[{userId:'rep',managerId:'manager'}];
 await handler(event());const count=h.send.mock.calls.length;vi.setSystemTime(new Date('2027-01-04T14:00:00Z'));await handler(event());expect(h.send).toHaveBeenCalledTimes(count);
});
it('rejects untrusted and expired schedule invocations',()=>{expect(()=>verifyReminderSchedule({...event(),scheduleArn:'other'})).toThrow('Unrecognized');expect(()=>verifyReminderSchedule({...event(),scheduledAt:'2026-01-01T00:00:00Z'})).toThrow('expired');});

it('omits settled billing and reviewed setup from reminders and checks every invoice page',async()=>{
  const handoff=h.rows.get('handoff:p').data;
  handoff.tasks=['invoicePreparation','commissionSetup'].map(id=>({...handoff.tasks[0],label:id,id}));
  const policy={id:'p',accountId:'a',commissionSnapshotId:'p'};
  h.read.mockImplementation(async({input}:any)=>{
    if(input.Key)return {Item:policy};
    if(!input.ExpressionAttributeNames)return {Items:[{accountId:'a',invoiceId:'one',policyId:'p'}]};
    if(input.ExclusiveStartKey)return {Items:[{accountId:'a',id:'one',status:'PAID'}]};
    return {Items:[],LastEvaluatedKey:{id:'prior'}};
  });
  expect(await handler(event())).toEqual({sent:0});
  expect(h.send).not.toHaveBeenCalled();
  expect(h.read).toHaveBeenCalledTimes(4);
});

it('reads the binding evidence for IPFS and suppresses an unnecessary invoice reminder',async()=>{
  const handoff=h.rows.get('handoff:p').data;
  handoff.tasks=[{...handoff.tasks[0],id:'invoicePreparation',label:'Billing'}];
  const policy={id:'p',accountId:'a',billType:'AGENCY',ipfsAmountFinanced:4000,
    ipfsAgreementRef:'test',ipfsConfirmedAt:'2027-01-03T11:00:00Z',ipfsConfirmedBy:'rep'};
  h.read.mockImplementation(async({input}:any)=>{
    if(!input.Key)return {Items:[]};
    const fields=input.ProjectionExpression.split(/,\s*/);
    return {Item:Object.fromEntries(Object.entries(policy).filter(([k])=>fields.includes(k)))};
  });
  expect(await handler(event())).toEqual({sent:0});
  expect(h.send).not.toHaveBeenCalled();
});

it('resumes historical pages without delaying indexed work or duplicating a digest',async()=>{
 const source=h.rows.get('handoff:p');
 const before=vi.spyOn((await import('../../amplify/functions/communications/store')).db,'send');
 const cursors:string[]=[];
 before.mockImplementation(async({input}:any)=>{
   if(input.IndexName==='work')return {Items:[source]};
   const id=Number(input.ExclusiveStartKey?.id??0);
   if(input.ExpressionAttributeValues[':partition']!=='POLICY_HANDOFF')return {Items:[]};
   cursors.push(String(id));
   return id<6 ? {Items:[],LastEvaluatedKey:{kind:'POLICY_HANDOFF',id:String(id+1)}} : {Items:[]};
 });
 try {
   expect(await handler(event())).toEqual({sent:1});
   expect(cursors).toEqual(['0','1','2','3']);
   expect(h.rows.get('sales-reminder:progress').data.legacy).toBeTruthy();
   expect(await handler(event())).toEqual({sent:0});
   expect(cursors.slice(4)).toEqual(['4','5','6']);
   expect(h.rows.get('sales-reminder:progress').data.legacy).toBeUndefined();
   expect(h.send).toHaveBeenCalledOnce();
 } finally {before.mockRestore();}
});

it('denies preview to non-admins, checks versions and never reserves, sends or exposes mail details',async()=>{
  const before=structuredClone(h.rows);
  vi.stubEnv('SALES_REMINDERS_ENABLED','false');
  await expect(reminderPreview(false,{})).rejects.toThrow('administrator');
  await expect(reminderPreview(true,{version:2})).rejects.toThrow('Reload');
  expect(h.people).not.toHaveBeenCalled();
  const preview=await reminderPreview(true,{version:1});
  expect(preview.rows).toMatchObject([{userId:'rep',state:'READY',route:'Owner'}]);
  expect(JSON.stringify(preview)).not.toContain('@example.invalid');
  expect(h.rows).toEqual(before);expect(h.send).not.toHaveBeenCalled();
  expect(await handler(event())).toEqual({skipped:true});
});
it('routes escalation to the effective backup’s manager, and flags inaccessible accounts',async()=>{
  vi.setSystemTime(new Date('2027-01-07T16:00:00Z'));
  h.rows.get('handoff:p').data.tasks[0].dueAt='2027-01-04T22:00:00Z';
  h.disabled.add('rep');
  const saved=h.rows.get('settings').data;
  saved.managers=[{userId:'rep',managerId:'manager'},{userId:'backup',managerId:'lead'}];
  expect((await reminderPreview(true,{version:1})).rows).toMatchObject([
    {userId:'backup',route:'Backup'},{userId:'lead',route:'Manager'}]);
  h.denied.add('backup:a');
  expect((await reminderPreview(true,{version:1})).rows[0]).toMatchObject({state:'UNROUTED',reason:expect.stringContaining('No account access')});
  h.denied.clear();
  expect(await handler(event())).toEqual({sent:2});
  expect(h.send.mock.calls.map(c=>c[0].input.Destination.ToAddresses[0]).sort()).toEqual(['backup@example.invalid','lead@example.invalid']);
});
it('uses an authorized payroll fallback for both missing calendar and approaching cutoff',async()=>{
  h.rows.delete('handoff:p');h.disabled.add('hr');
  h.cycles[0].cutoff='2027-01-05';
  for(const cycles of [h.cycles,[]]){
    h.cycles=cycles;
    const result=await reminderPreview(true,{version:1});
    expect(result.rows).toMatchObject([{kind:'PAYROLL',userId:'admin',route:'Administrator'}]);
  }
  h.groups.mockResolvedValue({Groups:[{GroupName:'ADMIN'}]});
  expect((await reminderPreview(true,{version:1})).rows[0].state).toBe('UNROUTED');
  expect(h.send).not.toHaveBeenCalled();
});
it.each(['SENT','UNKNOWN','FAILED','SENDING'])('reports %s without a second attempt or an exposed delivery body',async state=>{
  const key='sales-reminder:'+encodeURIComponent('rep:digest:2027-01-04');
  h.rows.set(key,{data:{state,text:'internal body',itemKeys:['handoff:p:policyCollection:2027-01-05T22:00:00Z']}});
  const preview=await reminderPreview(true,{version:1});
  expect(preview.rows[0].state).toBe(state);
  expect(JSON.stringify(preview)).not.toContain('internal body');
  if(state==='SENT')expect(await handler(event())).toEqual({sent:0});
  else await expect(handler(event())).rejects.toThrow('need review');
  expect(h.send).not.toHaveBeenCalled();
});
it('uses draft managers for a no-send binding preview and preserves the active settings',async()=>{
  h.rows.delete('handoff:p');
  h.rows.set('bind:q',{id:'bind:q',kind:'BINDING_WORKFLOW',data:{state:'REQUESTED',quoteId:'q',requestedAt:'2026-12-30T15:00:00Z',requestedBy:'rep',accountId:'a',followUpAt:'2027-01-06T15:00:00Z',carrierDeadlineAt:'2027-01-04T12:00:00Z'}});
  const draft=structuredClone(h.rows.get('settings').data);
  draft.managers=[{userId:'rep',managerId:'lead'}];
  const preview=await reminderPreview(true,{version:1,settings:draft});
  expect(preview.saved).toBe(false);
  expect(preview.rows).toMatchObject([{userId:'rep',dueAt:'2027-01-04T12:00:00Z'},{userId:'lead',route:'Manager'}]);
  expect(h.rows.get('settings').data.managers).toEqual([]);
  expect(h.send).not.toHaveBeenCalled();
});

it('flags a missing teammate record and recovers after an administrator restores the assignment',async()=>{
  const member=h.rows.get('eligibility:rep');
  h.rows.delete('eligibility:rep');h.disabled.add('backup');
  expect((await reminderPreview(true,{version:1})).rows[0].state).toBe('UNROUTED');
  h.rows.set('eligibility:rep',member);
  expect((await reminderPreview(true,{version:1})).rows[0]).toMatchObject({userId:'rep',state:'READY'});
  expect(h.send).not.toHaveBeenCalled();
});

it('includes an unresolved alert in the next digest without repeating the urgent notice',async()=>{
  const task=h.rows.get('handoff:p').data.tasks[0];
  task.ownerId='admin';
  expect(await handler(event())).toEqual({sent:1});
  vi.setSystemTime(new Date('2027-01-04T15:00:00Z'));
  task.id='discrepancyTriage';
  expect(await handler(event())).toEqual({sent:1});
  expect(await handler(event())).toEqual({sent:0});
  vi.setSystemTime(new Date('2027-01-05T13:15:00Z'));
  expect((await reminderPreview(true,{version:1})).rows).toMatchObject([
    {userId:'admin',state:'READY',reason:'Daily digest'}, {state:'COVERED'}]);
  expect(await handler(event())).toEqual({sent:1});
  expect(await handler(event())).toEqual({sent:0});
  expect(h.send.mock.calls[2][1].subject).toContain('Your workflow follow-up');
});

it('keeps the urgent escalation when the same administrator’s routine reminder is queued',async()=>{
  vi.setSystemTime(new Date('2027-01-12T15:00:00Z'));
  Object.assign(h.rows.get('handoff:p').data.tasks[0],{ownerId:'admin',dueAt:'2027-01-04T15:00:00Z'});
  h.rows.set('sales-reminder:'+encodeURIComponent('admin:digest:2027-01-12'),{data:{state:'SENT',itemKeys:['other']}});
  expect((await reminderPreview(true,{version:1})).rows).toMatchObject([
    {userId:'admin',state:'QUEUED'}, {userId:'admin',route:'Administrator',state:'READY'}]);
  expect(await handler(event())).toEqual({sent:1});
  expect(h.send.mock.calls[0][1].subject).toContain('Time-sensitive');
  expect(await handler(event())).toEqual({sent:0});
});

it.each(['PAYMENT_FAILED','REFUNDED','REVERSED'])('flags %s upon receipt without using a preparation date as a payment deadline',async status=>{
  Object.assign(h.rows.get('handoff:p').data.tasks[0],{id:'invoicePreparation',internalDueAt:'2026-12-15T15:00:00Z'});
  const invoice={id:'i',accountId:'a',policyId:'p',status};
  h.read.mockImplementation(async({input}:any)=>input.Key ? {Item:{id:'p',accountId:'a'}} :
    {Items:input.ExpressionAttributeNames?[invoice]:[]});
  const preview=async()=> (await reminderPreview(true,{version:1})).rows;
  const rows=await preview();
  expect(rows).toMatchObject([{label:'Review payment issue',state:'READY',userId:'rep'},
    {userId:'admin',state:'READY',label:'Manager follow-up: Review payment issue'}]);
  expect(rows.every(row=>!row.dueAt)).toBe(true);
  expect(h.send).not.toHaveBeenCalled();
  expect(await handler(event())).toEqual({sent:2});
  vi.setSystemTime(new Date('2027-01-04T15:30:00Z'));
  expect(await handler(event())).toEqual({sent:0});
  invoice.status='SENT';
  expect(await preview()).toEqual([]);
});

it.each(['PAYMENT_FAILED','REFUNDED','REVERSED'])('keeps %s visible alongside a separate draft without starting its clock',async status=>{
  const task=h.rows.get('handoff:p').data.tasks[0];
  Object.assign(task,{id:'invoicePreparation',label:'Prepare invoices',awaitingStart:'BILLING_INPUTS',dueAt:''});
  const invoice={id:'i',accountId:'a',policyId:'p',status};
  const draft={...invoice,id:'draft',status:'DRAFT',dueAt:'2027-02-01'};
  h.read.mockImplementation(async({input}:any)=>input.Key ? {Item:{id:'p',accountId:'a'}} :
    {Items:input.ExpressionAttributeNames?[draft,invoice]:[]});
  const preview=async()=> (await reminderPreview(true,{version:1})).rows;
  const rows=await preview();
  expect(rows).toMatchObject([{label:'Review payment issue',userId:'rep',state:'READY'},
    {userId:'admin',state:'READY',label:'Manager follow-up: Review payment issue'}]);
  expect(rows.every(row=>!row.dueAt)).toBe(true);
  expect(task.awaitingStart).toBe('BILLING_INPUTS');
  expect(h.send).not.toHaveBeenCalled();
  expect(await handler(event())).toEqual({sent:2});
  expect(await handler(event())).toEqual({sent:0});
  invoice.status='PAID';
  expect(await preview()).toEqual([]);
});

it('covers all 21 tasks for one rep across two pages, then skips every retry even if a page changes', async () => {
  const source=h.rows.get('handoff:p');
  h.rows.delete('handoff:p');
  const work=Array.from({length:21},(_,i)=>{
    const id='handoff:p'+i;
    const row={...source,id,data:{...source.data,policyId:'p'+i}};
    h.rows.set(id,row);
    return row;
  });
  const spy=vi.spyOn((await import('../../amplify/functions/communications/store')).db,'send');
  spy.mockImplementation(async({input}:any)=>{
    if(input.IndexName!=='work')return {Items:[]};
    const start=input.ExclusiveStartKey?work.findIndex(r=>r.id===input.ExclusiveStartKey.id)+1:0;
    const items=work.slice(start,start+input.Limit);
    return {Items:items, LastEvaluatedKey:start+items.length<work.length
      ? {id:items.at(-1)!.id,workKind:'WORKFLOW_REMINDER',workAt:'2027-01-04'} : undefined};
  });
  try {
    expect(await handler(event())).toEqual({sent:1});
    expect(await handler(event())).toEqual({sent:1});
    const notices=[...h.rows.values()].filter(r=>r.kind==='SALES_REMINDER_DELIVERY');
    expect(notices.map(r=>r.data.itemKeys.length)).toEqual([20,1]);
    expect(new Set(notices.flatMap(r=>r.data.itemKeys)).size).toBe(21);
    work.reverse();
    expect(await handler(event())).toEqual({sent:0});
    expect(await handler(event())).toEqual({sent:0});
    expect(h.send).toHaveBeenCalledTimes(2);
  } finally {spy.mockRestore();}
});
