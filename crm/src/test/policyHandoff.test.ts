// @vitest-environment node
import {beforeEach,afterEach,it,expect,vi} from 'vitest';
const h=vi.hoisted(()=>({rows:new Map<string,any>(),commit:vi.fn(),policy:vi.fn()}));
vi.mock('../../amplify/functions/communications/store',async original=>({...await original<typeof import('../../amplify/functions/communications/store')>(),get:async(id:string)=>h.rows.get(id),commit:h.commit}));
vi.mock('../../amplify/functions/communications/data',()=>({dataClient:async()=>({models:{Account:{get:async({id}:{id:string})=>({data:{id,invoices:async()=>({data:[]})}})},Policy:{get:h.policy,list:async()=>({data:[(await h.policy()).data]})},Invoice:{list:async()=>({data:[]})},InvoiceLine:{list:async()=>({data:[]})}}})}));
vi.mock('../../amplify/functions/communications/workflow',()=>({accountRows:async()=>[...h.rows.values()].filter(r=>r.kind==='POLICY_HANDOFF')}));
vi.mock('../../amplify/functions/communications/workflowAccess',()=>({workflowAccess:async()=>({accountIds:new Set(['rep'])})}));
import {newPolicyHandoff,policyHandoffOperation} from '../../amplify/functions/communications/policyHandoff';
import {DEFAULT_SALES_WORKFLOW_SETTINGS,SALES_WORKFLOW_SETTINGS_KEY} from '../../../shared/salesWorkflowSettings';
import {row} from '../../amplify/functions/communications/store';
beforeEach(()=>{vi.clearAllMocks();h.rows.clear();vi.useFakeTimers();vi.setSystemTime(new Date('2027-01-15T15:00:00Z'));vi.stubEnv('COMMUNICATION_TABLE','Communications');vi.stubEnv('ACTIVITY_TABLE','Activities');vi.stubEnv('POLICY_TABLE','Policies');h.policy.mockResolvedValue({data:{id:'p',accountId:'a',updatedAt:'original'}});h.commit.mockImplementation(async(writes:any[])=>{for(const w of writes)if(w.Put)h.rows.set(w.Put.Item.id,w.Put.Item);});});
afterEach(()=>{vi.useRealTimers();vi.unstubAllEnvs();});
async function seed(){const result=await newPolicyHandoff('a','p','q','rep',new Date().toISOString(),true);for(const w of result.writes)if(w.Put)h.rows.set(w.Put.Item!.id,w.Put.Item);return h.rows.get('handoff:p');}
it('routes servicing to the rep and flags unassigned HR without inventing an owner',async()=>{const handoff=await seed();expect(handoff.data.ownerId).toBe('rep');expect(handoff.data.tasks.find((t:any)=>t.id==='binderDelivery')).toMatchObject({ownerId:'rep',dueAt:'2027-01-19T22:00:00.000Z'});expect(handoff.data.tasks.find((t:any)=>t.id==='commissionSetup')).toMatchObject({ownerId:'',status:'OPEN'});});
it('uses configured finance and HR owners with backups',async()=>{const settings=structuredClone(DEFAULT_SALES_WORKFLOW_SETTINGS);settings.owners.billing={primaryUserId:'finance',backupUserIds:['backup']};settings.owners.commission={primaryUserId:'hr',backupUserIds:['owner']};h.rows.set(SALES_WORKFLOW_SETTINGS_KEY,row('SALES_WORKFLOW_SETTINGS',SALES_WORKFLOW_SETTINGS_KEY,{settings,updatedBy:'admin'}));const handoff=await seed();expect(handoff.data.tasks.find((t:any)=>t.id==='invoicePreparation')).toMatchObject({ownerId:'finance',backupIds:['backup']});expect(handoff.data.tasks.find((t:any)=>t.id==='commissionSetup').ownerId).toBe('hr');});
it('requires a future date and keeps optional evidence for waiting tasks',async()=>{await seed();const input={accountId:'a',policyId:'p',version:1,action:'TASK',taskId:'policyCollection',status:'WAITING',evidence:'Carrier expects delivery'};await expect(policyHandoffOperation('updatePolicyHandoff',{...input,nextFollowUpAt:'2027-01-01T15:00:00Z'},'rep',false)).rejects.toThrow('future');await policyHandoffOperation('updatePolicyHandoff',{...input,nextFollowUpAt:'2027-01-20T15:00:00Z'},'rep',false);expect(h.rows.get('handoff:p').data.tasks.find((t:any)=>t.id==='policyCollection')).toMatchObject({status:'WAITING',nextFollowUpAt:'2027-01-20T15:00:00.000Z'});});
it.each(['policyReview','policyDelivery','commissionSetup'])('cannot prematurely complete %s',async(taskId)=>{await seed();await expect(policyHandoffOperation('updatePolicyHandoff',{accountId:'a',policyId:'p',version:1,action:'TASK',taskId,status:'DONE',evidence:'Reviewed'},'rep',false)).rejects.toThrow();expect(h.commit).not.toHaveBeenCalled();});
it('rejects stale and unrelated task updates',async()=>{await seed();const input={accountId:'a',policyId:'p',version:1,action:'TASK',taskId:'binderDelivery',status:'DONE',evidence:'Sent binder'};await expect(policyHandoffOperation('updatePolicyHandoff',input,'unrelated',false)).rejects.toThrow('Only');await expect(policyHandoffOperation('updatePolicyHandoff',{...input,version:0},'rep',false)).rejects.toThrow('Refresh');});
it('keeps the existing owner until the requested teammate accepts',async()=>{await seed();h.rows.set('eligibility:service',row('ELIGIBILITY','eligibility:service',{userId:'service',enabled:true}));const input={accountId:'a',policyId:'p',version:1,action:'REQUEST_OWNER',userId:'service'};await policyHandoffOperation('updatePolicyHandoff',input,'rep',false);expect(h.rows.get('handoff:p').data.ownerId).toBe('rep');await expect(policyHandoffOperation('updatePolicyHandoff',{...input,version:2,action:'ACCEPT_OWNER'},'rep',false)).rejects.toThrow('requested teammate');await policyHandoffOperation('updatePolicyHandoff',{...input,version:2,action:'ACCEPT_OWNER'},'service',false);expect(h.rows.get('handoff:p').data.ownerId).toBe('service');});

it('does not escalate tasks whose prerequisites are still outstanding',async()=>{
  await seed();vi.setSystemTime(new Date('2027-03-01T15:00:00Z'));
  const result=await policyHandoffOperation('policyHandoffs',{accountId:'a'},'rep',false) as any;
  expect(result.handoffs[0].escalations.policyReview).toBe('NONE');expect(result.handoffs[0].escalations.policyDelivery).toBe('NONE');
  expect(result.handoffs[0].escalations.policyCollection).not.toBe('NONE');
});

it.each([' Policy  number pending ', ' Pending ', 'tBd', 'BOUND-1234', 'p'])('refuses a display value or internal key (%s) as a final number',async policyNumber=>{
  const row=await seed();
  await expect(policyHandoffOperation('updatePolicyHandoff',{accountId:'a',policyId:'p',version:1,action:'PROPOSE_POLICY_NUMBER',policyNumber,evidence:'Page 1'},'rep',false)).rejects.toThrow('final policy number');
  h.policy.mockResolvedValue({data:{id:'p',accountId:'a',updatedAt:'original',policyNumber}});
  row.data.tasks.find((t:any)=>t.id==='policyCollection').status='DONE';
  const view=await policyHandoffOperation('policyHandoffs',{accountId:'a'},'rep',false);
  expect(view).toMatchObject({handoffs:[{missingPolicyNumber:true}]});
  expect(row.data).not.toHaveProperty('missingPolicyNumber');
  await expect(policyHandoffOperation('updatePolicyHandoff',{accountId:'a',policyId:'p',version:1,action:'TASK',taskId:'policyReview',status:'DONE'},'rep',false)).rejects.toThrow('final policy number');
  expect(h.commit).not.toHaveBeenCalled();
});
it('reopens downstream review and delivery when the policy collection is reopened',async()=>{
  const handoff=await seed();for(const t of handoff.data.tasks.filter((t:any)=>['policyCollection','policyReview','policyDelivery'].includes(t.id))){t.status='DONE';t.completedAt='2027-01-15T15:00:00Z';t.evidence='Original reference';}
  await policyHandoffOperation('updatePolicyHandoff',{accountId:'a',policyId:'p',version:1,action:'TASK',taskId:'policyCollection',status:'OPEN'},'rep',false);
  for(const task of h.rows.get('handoff:p').data.tasks.filter((t:any)=>['policyReview','policyDelivery'].includes(t.id))){expect(task.status).toBe('OPEN');expect(task.completedAt).toBeUndefined();expect(task.evidence).toContain('Original reference');}
});

it('refuses transferring ownership to an unconfigured or disabled teammate',async()=>{await seed();await expect(policyHandoffOperation('updatePolicyHandoff',{accountId:'a',policyId:'p',version:1,action:'REQUEST_OWNER',userId:'disabled'},'rep',false)).rejects.toThrow('enabled teammate');expect(h.commit).not.toHaveBeenCalled();});


it('changes backups immediately but keeps task ownership until the requested teammate accepts',async()=>{
 await seed();for(const id of ['service','backup'])h.rows.set(`eligibility:${id}`,row('ELIGIBILITY',`eligibility:${id}`,{userId:id,enabled:true}));
 const input={accountId:'a',policyId:'p',version:1,action:'TASK_RESPONSIBILITY',taskId:'binderDelivery',userId:'service',backupIds:['backup','backup']};
 await policyHandoffOperation('updatePolicyHandoff',input,'rep',false);
 const task=()=>h.rows.get('handoff:p').data.tasks.find((t:any)=>t.id==='binderDelivery');
 expect(task()).toMatchObject({ownerId:'rep',requestedOwnerId:'service',backupIds:['backup']});
 await expect(policyHandoffOperation('updatePolicyHandoff',{...input,version:2,action:'ACCEPT_TASK_OWNER'},'backup',false)).rejects.toThrow('requested teammate');
 await policyHandoffOperation('updatePolicyHandoff',{...input,version:2,action:'ACCEPT_TASK_OWNER'},'service',false);
 expect(task()).toMatchObject({ownerId:'service',acceptedAt:'2027-01-15T15:00:00.000Z'});expect(task().requestedOwnerId).toBeUndefined();
});
it('rejects disabled backups and unauthorized task reassignment without a partial write',async()=>{
 await seed();const input={accountId:'a',policyId:'p',version:1,action:'TASK_BACKUPS',taskId:'binderDelivery',backupIds:['disabled']};
 await expect(policyHandoffOperation('updatePolicyHandoff',input,'rep',false)).rejects.toThrow('enabled teammate');
 await expect(policyHandoffOperation('updatePolicyHandoff',input,'unrelated',false)).rejects.toThrow('Only');expect(h.commit).not.toHaveBeenCalled();
});
it('requires fresh eligibility when accepting a handoff',async()=>{
 const handoff=await seed();handoff.data.requestedOwnerId='disabled';
 await expect(policyHandoffOperation('updatePolicyHandoff',{accountId:'a',policyId:'p',version:1,action:'ACCEPT_OWNER'},'disabled',false)).rejects.toThrow('enabled teammate');
});
it('pauses completed policy review and delivery for discrepancy resolution and requires a fresh review',async()=>{
 const handoff=await seed();for(const task of handoff.data.tasks.filter((t:any)=>['policyCollection','policyReview','policyDelivery'].includes(t.id))){task.status='DONE';task.evidence='Original PDF';task.completedAt='2027-01-15T15:00:00Z';}
 h.policy.mockResolvedValue({data:{id:'p',accountId:'a',policyNumber:'P123',updatedAt:'original'}});
 await policyHandoffOperation('updatePolicyHandoff',{accountId:'a',policyId:'p',version:1,action:'REPORT_DISCREPANCY',evidence:'Wind deductible does not match carrier confirmation'},'rep',false);
 const current=()=>h.rows.get('handoff:p').data;
 expect(current().tasks.find((t:any)=>t.id==='discrepancyTriage')).toMatchObject({status:'OPEN',ownerId:'rep',dueAt:'2027-01-19T22:00:00.000Z'});
 expect(current().tasks.find((t:any)=>t.id==='policyDelivery').status).toBe('OPEN');
 const update={accountId:'a',policyId:'p',version:2,action:'TASK',status:'DONE',evidence:'Reviewed'};
 await expect(policyHandoffOperation('updatePolicyHandoff',{...update,taskId:'policyReview'},'rep',false)).rejects.toThrow('discrepancy');
 await policyHandoffOperation('updatePolicyHandoff',{...update,taskId:'discrepancyTriage',evidence:'Carrier endorsement E123 corrects deductible'},'rep',false);
 expect(current().discrepancy).toMatchObject({resolvedBy:'rep',resolution:'Carrier endorsement E123 corrects deductible'});
 expect(current().tasks.find((t:any)=>t.id==='policyReview').status).toBe('OPEN');
 await expect(policyHandoffOperation('updatePolicyHandoff',{...update,version:3,taskId:'policyDelivery'},'rep',false)).rejects.toThrow('policy review');
 await policyHandoffOperation('updatePolicyHandoff',{...update,version:3,taskId:'policyReview'},'rep',false);
 expect(current().tasks.find((t:any)=>t.id==='policyReview').status).toBe('DONE');
});
it('reopening a discrepancy restores its delivery gate and keeps the prior resolution in the audit',async()=>{
 const handoff=await seed();handoff.data.discrepancy={description:'Wrong deductible',reportedBy:'rep',reportedAt:'old',resolvedBy:'rep',resolvedAt:'old',resolution:'Previous endorsement'};handoff.data.tasks.push({id:'discrepancyTriage',ownerId:'rep',backupIds:[],status:'DONE',label:'Resolve policy discrepancy',dueAt:'2027-01-19T22:00:00Z'});
 await policyHandoffOperation('updatePolicyHandoff',{accountId:'a',policyId:'p',version:1,action:'TASK',taskId:'discrepancyTriage',status:'OPEN'},'rep',false);
 expect(h.rows.get('handoff:p').data.discrepancy.resolvedAt).toBeUndefined();
 const audit=h.commit.mock.calls[0][0].find((w:any)=>w.Put?.TableName==='Activities');expect(audit.Put.Item.changes).toContain('Previous endorsement');
});

it('allows the current owner to cancel a pending task transfer without changing responsibility',async()=>{
 const handoff=await seed();handoff.data.tasks[0].requestedOwnerId='service';
 await policyHandoffOperation('updatePolicyHandoff',{accountId:'a',policyId:'p',version:1,action:'TASK_RESPONSIBILITY',taskId:handoff.data.tasks[0].id,userId:'rep',backupIds:[]},'rep',false);
 expect(h.rows.get('handoff:p').data.tasks[0]).toMatchObject({ownerId:'rep'});expect(h.rows.get('handoff:p').data.tasks[0].requestedOwnerId).toBeUndefined();
});

it('requires source evidence and pauses dependent tasks while a policy number awaits review',async()=>{
 const handoff=await seed();handoff.data.tasks.find((t:any)=>t.id==='policyCollection').status='DONE';
 const input={accountId:'a',policyId:'p',version:1,action:'PROPOSE_POLICY_NUMBER',policyNumber:'FINAL-123',evidence:'Issued carrier PDF, declarations page'};
 await expect(policyHandoffOperation('updatePolicyHandoff',{...input,evidence:''},'rep',false)).rejects.toThrow('reference');
 await policyHandoffOperation('updatePolicyHandoff',input,'rep',false);
 expect(h.rows.get('handoff:p').data.policyNumberChange).toMatchObject({status:'PENDING',proposedNumber:'FINAL-123',policyVersion:'original'});
 await expect(policyHandoffOperation('updatePolicyHandoff',{...input,version:2},'rep',false)).rejects.toThrow('pending');
 await expect(policyHandoffOperation('updatePolicyHandoff',{...input,version:2,action:'TASK',taskId:'policyReview',status:'DONE'},'rep',false)).rejects.toThrow('pending final');
 vi.setSystemTime(new Date('2027-03-01T15:00:00Z'));const view=await policyHandoffOperation('policyHandoffs',{accountId:'a'},'rep',false) as any;
 expect(view.handoffs[0].escalations.policyReview).toBe('NONE');
});

it('keeps a carrier delivery promise exact and escalates the earlier promise even when follow-up is later',async()=>{
 await seed();
 await policyHandoffOperation('updatePolicyHandoff',{accountId:'a',policyId:'p',version:1,action:'TASK',taskId:'policyCollection',status:'WAITING',evidence:'Carrier promises Saturday noon',carrierPromisedAt:'2027-01-16T12:00:00-05:00',nextFollowUpAt:'2027-01-26T15:00:00Z'},'rep',false);
 const task=h.rows.get('handoff:p').data.tasks.find((t:any)=>t.id==='policyCollection');
 expect(task).toMatchObject({dueAt:'2027-01-16T17:00:00.000Z',carrierPromisedAt:'2027-01-16T17:00:00.000Z',provisional:false});
 const settings=structuredClone(DEFAULT_SALES_WORKFLOW_SETTINGS);settings.managers=[{userId:'rep',managerId:'manager'}];
 h.rows.set(SALES_WORKFLOW_SETTINGS_KEY,row('SALES_WORKFLOW_SETTINGS',SALES_WORKFLOW_SETTINGS_KEY,{settings}));
 vi.setSystemTime(new Date('2027-01-21T23:00:00Z'));
 const view=await policyHandoffOperation('policyHandoffs',{accountId:'a'},'rep',false) as any;
 expect(view.handoffs[0].escalations.policyCollection).toBe('MANAGER');expect(view.handoffs[0].escalationTargets.policyCollection).toBe('manager');
 expect(view.handoffs[0].escalations.policyReview).toBe('NONE');
});
it('refuses promises on unrelated tasks and does not reset a deadline on invalid input',async()=>{
 await seed();
 await expect(policyHandoffOperation('updatePolicyHandoff',{accountId:'a',policyId:'p',version:1,action:'TASK',taskId:'binderDelivery',status:'WAITING',evidence:'Test',carrierPromisedAt:'2027-01-20T15:00:00Z',nextFollowUpAt:'2027-01-18T15:00:00Z'},'rep',false)).rejects.toThrow('issued policy');
 expect(h.commit).not.toHaveBeenCalled();
});

it('escalates a missed carrier promise before a later follow-up and clears it on completion',async()=>{
 const settings=structuredClone(DEFAULT_SALES_WORKFLOW_SETTINGS);
 settings.managers=[{userId:'rep',managerId:'manager'}];
 settings.owners.administrator.primaryUserId='admin';
 h.rows.set(SALES_WORKFLOW_SETTINGS_KEY,row('SALES_WORKFLOW_SETTINGS',SALES_WORKFLOW_SETTINGS_KEY,{settings,updatedBy:'admin'}));
 await seed();
 const task={accountId:'a',policyId:'p',taskId:'policyCollection',action:'TASK'};
 const view=async()=>((await policyHandoffOperation('policyHandoffs',{accountId:'a'},'rep',false)) as any).handoffs[0];
 await policyHandoffOperation('updatePolicyHandoff',{...task,version:1,status:'WAITING',evidence:'Awaiting issue',carrierPromisedAt:'2027-01-15T17:00:00Z',nextFollowUpAt:'2027-02-01T17:00:00Z'},'rep',false);
 expect((await view()).escalations.policyCollection).toBe('NONE');
 vi.setSystemTime(new Date('2027-01-15T17:00:00Z'));
 expect((await view()).escalationTargets.policyCollection).toBe('manager');
 vi.setSystemTime(new Date('2027-01-26T22:00:00Z'));
 expect((await view()).escalationTargets.policyCollection).toBe('admin');
 await policyHandoffOperation('updatePolicyHandoff',{...task,version:2,status:'DONE',evidence:'Issued policy received'},'rep',false);
 expect((await view()).escalations.policyCollection).toBe('NONE');
 expect((await view()).escalationTargets.policyCollection).toBeUndefined();
});

it('links a completed task to the policy and actor when no note is supplied',async()=>{
  await seed();
  await policyHandoffOperation('updatePolicyHandoff',{accountId:'a',policyId:'p',version:1,action:'TASK',taskId:'binderDelivery',status:'DONE'},'rep',false);
  expect(h.rows.get('handoff:p').data.tasks[0]).toMatchObject({completedBy:'rep',evidence:expect.stringContaining('p · Deliver binder · Completed')});
});
it.each(['invoicePreparation','commissionSetup'])('protects %s from manual overrides',async taskId=>{
  await seed();
  await expect(policyHandoffOperation('updatePolicyHandoff',{accountId:'a',policyId:'p',version:1,action:'TASK',taskId,status:'OPEN'},'rep',false)).rejects.toThrow(/automatically/);
  expect(h.commit).not.toHaveBeenCalled();
});
