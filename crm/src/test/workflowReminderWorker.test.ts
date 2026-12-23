// @vitest-environment node
import {beforeEach,afterEach,expect,it,vi} from 'vitest';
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
import {handler,verifyReminderSchedule} from '../../amplify/functions/sales-workflow-reminders/handler';
const event=()=>({trigger:'scheduled',scheduleArn:'approved',scheduledAt:new Date().toISOString()});
beforeEach(()=>{vi.clearAllMocks();vi.useFakeTimers();vi.setSystemTime(new Date('2027-01-04T13:15:00Z'));h.rows.clear();h.disabled.clear();h.denied.clear();h.cycles=[{id:'2027-01',revision:1,status:'OPEN',cutoff:'2027-01-29',hrDueOn:'2027-02-01'}];h.race=false;
 for(const [key,value] of Object.entries({SALES_REMINDERS_ENABLED:'true',COMMUNICATION_ENV:'main',HOA_MIGRATION_PREVIEW:'false',HOA_MIGRATION_BUSINESS_HELD:'false',HOA_TRANSACTIONAL_MAIL_PROVIDER:'ses',SALES_REMINDER_SCHEDULE_ARN:'approved',CRM_BASE_URL:'https://crm.example.invalid',SALES_REMINDER_FROM:'internal@example.invalid'}))vi.stubEnv(key,value);
 const settings=structuredClone(DEFAULT_SALES_WORKFLOW_SETTINGS);settings.owners.administrator.primaryUserId='admin';settings.owners.payrollCalendar.primaryUserId='hr';
 h.rows.set('settings',{id:'settings',version:1,data:settings});
 h.rows.set('handoff:p',{id:'handoff:p',kind:'POLICY_HANDOFF',version:1,data:{accountId:'a',policyId:'p',quoteId:'q',ownerId:'rep',tasks:[{id:'policyCollection',label:'Obtain issued policy',ownerId:'rep',backupIds:['backup'],dueAt:'2027-01-05T22:00:00Z',status:'OPEN',provisional:false}]}});
 h.people.mockImplementation(async(id:string)=>({Username:id,Enabled:true,Attributes:[{Name:'email',Value:id+'@example.invalid'},{Name:'email_verified',Value:'true'}]}));h.groups.mockResolvedValue({Groups:[{GroupName:'PRODUCER'}]});h.send.mockResolvedValue({MessageId:'accepted'});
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
it('does not send outside the business calendar or when release/staging gates are closed',async()=>{
 vi.setSystemTime(new Date('2027-01-02T15:00:00Z'));expect(await handler(event())).toEqual({queuedForBusinessDay:true});
 vi.stubEnv('COMMUNICATION_ENV','staging');expect(await handler(event())).toEqual({skipped:true});vi.stubEnv('COMMUNICATION_ENV','main');vi.stubEnv('SALES_REMINDERS_ENABLED','false');expect(await handler(event())).toEqual({skipped:true});expect(h.send).not.toHaveBeenCalled();
});
it('keeps uncertain acceptance for review and never blindly resends',async()=>{
 h.send.mockRejectedValue(new Error('Connection lost after send'));await expect(handler(event())).rejects.toThrow('need review');await expect(handler(event())).rejects.toThrow('need review');expect(h.send).toHaveBeenCalledOnce();expect([...h.rows.values()].find(r=>r.kind==='SALES_REMINDER_DELIVERY').data.state).toBe('UNKNOWN');
});
it('does not send a task snapshot changed before reservation',async()=>{h.race=true;expect(await handler(event())).toEqual({sent:0});expect(h.send).not.toHaveBeenCalled();});
it('does not duplicate an urgent item already included in the morning digest',async()=>{
 const task=h.rows.get('handoff:p').data.tasks[0];task.id='discrepancyTriage';task.label='Resolve discrepancy';h.rows.get('settings').data.managers=[{userId:'rep',managerId:'rep'}];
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
