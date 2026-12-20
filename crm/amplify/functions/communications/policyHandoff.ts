import {workflowAccess} from './workflowAccess';
import {activityReference,automaticTask,currentHandoff} from '../../../../shared/handoffFacts';
import {carrierPolicyNumber} from '../../../../shared/policyNumber';
import {readHandoffBilling} from './handoffFacts';
import {readCompleteModels} from './completeReads';
import {randomUUID} from 'node:crypto';
import {readWorkflowSettings} from './salesWorkflowSettings';
import {SALES_WORKFLOW_SETTINGS_KEY,type DeadlineKind,type OwnerRole} from '../../../../shared/salesWorkflowSettings';
import {internalDeadline,externalDeadline} from '../../../../shared/salesWorkflowCalendar';
import {handoffView} from '../../../../shared/handoffEscalation';
import type {PolicyHandoff,HandoffTask,HandoffView} from '../../../../shared/policyHandoff';
import {get,row,put,check,absent,commit,audit,type Write} from './store';
import {accountRows} from './workflow';
import {dataClient} from './data';
import {deliveryId} from './businessDeliverySources';

export async function newPolicyHandoff(accountId:string,policyId:string,quoteId:string,repId:string,at:string,commissionPending:boolean){
  const {saved,settings}=await readWorkflowSettings();
  const definitions:[DeadlineKind,string,OwnerRole][]=[['binderDelivery','Deliver binder','servicing'],['policyCollection','Obtain issued policy','servicing'],['policyReview','Review policy and final number','servicing'],['policyDelivery','Deliver reviewed policy','servicing'],['invoicePreparation','Review billing and invoice needs','billing'],...(commissionPending?[['commissionSetup','Complete commission setup','commission'] as [DeadlineKind,string,OwnerRole]]:[])];
  const tasks:HandoffTask[]=definitions.map(([id,label,role])=>{const target=internalDeadline(at,settings.deadlines[id],settings);return {id,label,ownerId:role==='servicing'?repId:settings.owners[role].primaryUserId,backupIds:settings.owners[role].backupUserIds,...target,status:'OPEN'};});
  const data:PolicyHandoff={accountId,policyId,quoteId,ownerId:repId,tasks,createdAt:at};
  return {writes:[saved?check(saved):absent(SALES_WORKFLOW_SETTINGS_KEY),put(row('POLICY_HANDOFF',`handoff:${policyId}`,data,{accountId}))]};
}
export async function policyHandoffOperation(operation:string,input:Record<string,unknown>,actor:string,admin:boolean,owner=false){
  const accountId=deliveryId(input.accountId,'account'); const {saved,settings}=await readWorkflowSettings();
  if(operation==='policyHandoffs'){
    const now=new Date().toISOString();
    const entries=await accountRows<PolicyHandoff>(accountId,'POLICY_HANDOFF');
    if(!entries.length)return {handoffs:[],actorId:actor,administrator:admin,canApprovePolicyNumber:owner||admin&&settings.policyNumberApproverIds.includes(actor)};
    const client=await dataClient();
    const [policies,{invoices,lines},{accountIds}]=await Promise.all([
      readCompleteModels(nextToken=>client.models.Policy.list({filter:{accountId:{eq:accountId}},nextToken}),'relations','Could not verify policy setup.'),
      readHandoffBilling(accountId),
      workflowAccess(accountId)
    ]);
    const handoffs:HandoffView[]=entries.map(r=>{
      const policy=policies.find(p=>p.id===r.data.policyId);
      const view=handoffView(currentHandoff(r.data,policy,invoices,lines),r.version,now,settings);
      return {...view, missingPolicyNumber: !carrierPolicyNumber(policy?.policyNumber,r.data.policyId)};
    });
    return {handoffs,accountEligibleIds:[...accountIds],actorId:actor,administrator:admin,canApprovePolicyNumber:owner||admin&&settings.policyNumberApproverIds.includes(actor)};
  }
  const policyId=deliveryId(input.policyId,'policy'),previous=await get<PolicyHandoff>(`handoff:${policyId}`);
  if(!previous||previous.data.accountId!==accountId||input.version!==previous.version)throw new Error('Refresh the policy handoff before saving.');
  const p=previous.data,data=structuredClone(p),at=new Date().toISOString(),ownerChecks:Write[]=[];
  const policy=(await (await dataClient()).models.Policy.get({id:policyId})).data;
  if(!policy||policy.accountId!==accountId)throw new Error('The policy could not be verified.');
  async function enabledTeammate(value:unknown){
    const userId=deliveryId(value,'task owner'),teammate=await get<{userId:string;enabled:boolean}>(`eligibility:${userId}`);
    if(!teammate?.data.enabled||teammate.data.userId!==userId)throw new Error('Choose an enabled teammate from the agency team.');
    if(!ownerChecks.some(w=>w.ConditionCheck?.Key?.id===teammate.id))ownerChecks.push(check(teammate));
    return userId;
  }
  function reopenReview(reason:string){
    for(const task of data.tasks.filter(t=>['policyReview','policyDelivery'].includes(t.id))){
      task.status='OPEN';delete task.completedAt;delete task.completedBy;delete task.nextFollowUpAt;
      task.evidence=`${reason}. Previous reference: ${task.evidence||'none'}`.slice(0,2000);
    }
  }
  if(input.action==='PROPOSE_POLICY_NUMBER'){
    const review=data.tasks.find(t=>t.id==='policyReview');
    if(!admin&&actor!==p.ownerId&&actor!==review?.ownerId&&!review?.backupIds.includes(actor))throw new Error('Only the servicing owner, reviewer or administrator can propose a policy number.');
    if(p.policyNumberChange?.status==='PENDING')throw new Error('Review the pending number change before proposing another.');
    if(input.missingNumberVersion!==undefined && (input.missingNumberVersion!==policy.updatedAt ||
      carrierPolicyNumber(policy.policyNumber,policyId)))
      throw new Error('This policy changed. Check the latest number before suggesting one from a statement.');
    const proposedNumber=typeof input.policyNumber==='string'?input.policyNumber.trim():'';
    const evidence=typeof input.evidence==='string'?input.evidence.trim():'';
    if(!carrierPolicyNumber(proposedNumber,policyId)||proposedNumber.length>128||/[\x00-\x1f]/.test(proposedNumber))throw new Error('Enter the carrier’s final policy number (up to 128 characters).');
    if(proposedNumber===(policy.policyNumber??''))throw new Error('This is already the recorded policy number.');
    if(!evidence||evidence.length>2000)throw new Error('Record the issued policy or carrier confirmation reference.');
    data.policyNumberChange={id:randomUUID(),previousNumber:policy.policyNumber??'',proposedNumber,policyVersion:policy.updatedAt,evidence,requestedBy:actor,requestedAt:at,status:'PENDING'};
  }else if(input.action==='REQUEST_OWNER'){
    if(!admin&&p.ownerId!==actor)throw new Error('The current owner or administrator must request a handoff.');
    const userId=await enabledTeammate(input.userId);
    if(userId===p.ownerId)throw new Error('Choose the teammate taking over the handoff.');
    // Assignment never grants access; the receiving user must already have access to accept.
    data.requestedOwnerId=userId;
  }else if(input.action==='ACCEPT_OWNER'){
    if(p.requestedOwnerId!==actor)throw new Error('Only the requested teammate can accept ownership.');
    await enabledTeammate(actor);
    data.ownerId=actor;delete data.requestedOwnerId;data.acceptedAt=at;
  }else if(['REQUEST_TASK_OWNER','ACCEPT_TASK_OWNER','TASK_BACKUPS','TASK_RESPONSIBILITY'].includes(String(input.action))){
    const task=data.tasks.find(t=>t.id===input.taskId);
    if(!task)throw new Error('Choose a handoff task.');
    if(input.action==='ACCEPT_TASK_OWNER'){
      if(task.requestedOwnerId!==actor)throw new Error('Only the requested teammate can accept this task.');
      await enabledTeammate(actor);task.ownerId=actor;task.backupIds=task.backupIds.filter(id=>id!==actor);delete task.requestedOwnerId;task.acceptedAt=at;
    }else{
      if(!admin&&actor!==p.ownerId&&actor!==task.ownerId)throw new Error('Only the handoff owner, task owner or administrator can change task responsibility.');
      if(input.action==='REQUEST_TASK_OWNER'||input.action==='TASK_RESPONSIBILITY'&&input.userId!==task.ownerId){
        const userId=await enabledTeammate(input.userId);
        if(userId===task.ownerId)throw new Error('Choose a different task owner.');
        task.requestedOwnerId=userId;
      }else if(input.action==='TASK_RESPONSIBILITY'){delete task.requestedOwnerId;}
      if(input.action==='TASK_BACKUPS'||input.action==='TASK_RESPONSIBILITY'){
        if(!Array.isArray(input.backupIds)||input.backupIds.length>20)throw new Error('Choose up to 20 backup teammates.');
        const ids=[...new Set(input.backupIds)];
        task.backupIds=[];
        for(const id of ids){const verified=await enabledTeammate(id);if(verified!==task.ownerId)task.backupIds.push(verified);}
      }
    }
  }else if(input.action==='REPORT_DISCREPANCY'){
    const review=data.tasks.find(t=>t.id==='policyReview');
    if(!admin&&actor!==p.ownerId&&actor!==review?.ownerId&&!review?.backupIds.includes(actor))throw new Error('Only the handoff owner, policy reviewer, backup or administrator can report a discrepancy.');
    if(data.discrepancy&&!data.discrepancy.resolvedAt)throw new Error('Resolve the current discrepancy before opening another.');
    const description=typeof input.evidence==='string'?input.evidence.trim():'';
    if(!description||description.length>2000)throw new Error('Describe the policy discrepancy (up to 2,000 characters).');
    data.discrepancy={description,reportedAt:at,reportedBy:actor};
    const task:HandoffTask={id:'discrepancyTriage',label:'Resolve policy discrepancy',ownerId:review?.ownerId||data.ownerId,backupIds:review?.backupIds??[],...internalDeadline(at,settings.deadlines.discrepancyTriage,settings),status:'OPEN'};
    data.tasks=data.tasks.filter(t=>t.id!=='discrepancyTriage');data.tasks.push(task);
    reopenReview('Policy discrepancy reported');
  }else if(input.action==='TASK'){
    const task=data.tasks.find(t=>t.id===input.taskId);
    if(!task)throw new Error('Choose a handoff task.');
    if(!admin&&actor!==p.ownerId&&actor!==task.ownerId&&!task.backupIds.includes(actor))throw new Error('Only the handoff owner, task owner, backup or administrator can update this task.');
    if(!['OPEN','WAITING','DONE'].includes(String(input.status)))throw new Error('Choose an outstanding, waiting or completed status.');
    if(automaticTask(task.id))throw new Error('Billing and HR tasks update automatically from the linked records.');
    const evidence=activityReference(task,String(input.status),policy.policyNumber||policyId,at,typeof input.evidence==='string'?input.evidence.trim():'');
    if(input.status==='DONE'){
      if(['policyReview','policyDelivery'].includes(task.id)&&data.discrepancy&&!data.discrepancy.resolvedAt)throw new Error('Resolve the policy discrepancy before review or delivery.');
      if(task.id==='discrepancyTriage'){
        if(!data.discrepancy)throw new Error('The policy discrepancy could not be verified.');
        data.discrepancy.resolvedAt=at;data.discrepancy.resolvedBy=actor;data.discrepancy.resolution=evidence;
        const review=data.tasks.find(t=>t.id==='policyReview');if(review)Object.assign(review,internalDeadline(at,settings.deadlines.policyReview,settings));
      }
      if(['policyReview','policyDelivery'].includes(task.id)&&data.policyNumberChange?.status==='PENDING')throw new Error('Review the pending final policy number before completing policy review or delivery.');
      if(task.id==='policyReview'&&(!carrierPolicyNumber(policy.policyNumber,policyId)||data.tasks.find(t=>t.id==='policyCollection')?.status!=='DONE'))throw new Error('Obtain the issued policy and record its final policy number before completing review.');
      if(task.id==='policyDelivery'&&data.tasks.find(t=>t.id==='policyReview')?.status!=='DONE')throw new Error('Complete policy review before delivery.');
      task.completedAt=at;task.completedBy=actor;delete task.nextFollowUpAt;
    }else {delete task.completedAt;delete task.completedBy;}
    if(input.carrierPromisedAt!==undefined){
      if(task.id!=='policyCollection'||input.status!=='WAITING')throw new Error('A carrier promise applies to an issued policy awaiting collection.');
      const promised=externalDeadline(String(input.carrierPromisedAt)).dueAt;
      if(Date.parse(promised)<=Date.parse(at))throw new Error('Choose a future carrier promise; retain missed promises in the follow-up reference.');
      task.carrierPromisedAt=promised;task.dueAt=promised;task.provisional=false;
    }
    if(input.status==='WAITING'){const next=externalDeadline(String(input.nextFollowUpAt)).dueAt;if(Date.parse(next)<=Date.parse(at))throw new Error('Choose a future follow-up time.');task.nextFollowUpAt=next;}
    task.status=input.status as HandoffTask['status'];task.evidence=evidence;
    if(task.id==='discrepancyTriage'&&task.status!=='DONE'&&data.discrepancy){
      delete data.discrepancy.resolvedAt;delete data.discrepancy.resolvedBy;delete data.discrepancy.resolution;
      reopenReview('Policy discrepancy reopened');
    }
    if(task.status==='OPEN')delete task.nextFollowUpAt;
    // A reopened source invalidates subsequent review/delivery completion, while the
    // prior state is retained in the activity audit below.
    if(task.status!=='DONE'&&['policyCollection','policyReview'].includes(task.id)){
      for(const downstream of data.tasks.filter(t=>t.id==='policyDelivery'||task.id==='policyCollection'&&t.id==='policyReview')){
        downstream.status='OPEN';delete downstream.completedAt;delete downstream.completedBy;delete downstream.nextFollowUpAt;
        downstream.evidence=`Reopened after ${task.label.toLowerCase()}. Previous reference: ${downstream.evidence||'none'}`.slice(0,2000);
      }
    }
    if(task.id==='policyCollection'&&task.status==='DONE') {const review=data.tasks.find(t=>t.id==='policyReview');if(review&&review.status!=='DONE')Object.assign(review,internalDeadline(at,settings.deadlines.policyReview,settings));}
    if(task.id==='policyReview'&&task.status==='DONE') {const delivery=data.tasks.find(t=>t.id==='policyDelivery');if(delivery&&delivery.status!=='DONE')Object.assign(delivery,internalDeadline(at,settings.deadlines.policyDelivery,settings));}
  }else throw new Error('Choose a handoff action.');
  const next=row('POLICY_HANDOFF',previous.id,data,{accountId,previous});
  await commit([put(next,previous),...ownerChecks,saved?check(saved):absent(SALES_WORKFLOW_SETTINGS_KEY),absent(`deleted-account:${accountId}`),{ConditionCheck:{TableName:process.env.POLICY_TABLE!,Key:{id:policyId},ConditionExpression:'updatedAt = :at',ExpressionAttributeValues:{':at':policy.updatedAt}}},audit(accountId,actor,'Updated post-bind handoff',{policyId,action:input.action,taskId:input.taskId,previous:p,next:data})]);
  return {version:next.version};
}
