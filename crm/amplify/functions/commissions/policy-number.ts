import {carrierPolicyNumber} from '../../../../shared/policyNumber';
import {internalDeadline} from '../../../../shared/salesWorkflowCalendar';
import {sendCrmWrite} from '../live-write';
import {createHash} from 'node:crypto';
import {QueryCommand} from '@aws-sdk/lib-dynamodb';
import {AccountAccess,tableName} from '../crm-access/access';
import {activeRole} from '../crm-access/active-role';
import {collectCompletePages} from '../storage/pages';
import {required} from '../../../../shared/commissions';
import type {PolicyHandoff} from '../../../../shared/policyHandoff';
import {SALES_WORKFLOW_SETTINGS_KEY} from '../../../../shared/salesWorkflowSettings';
import {readWorkflowSettings} from '../communications/salesWorkflowSettings';
import {get as getCommunication,row,put,check,absent,audit} from '../communications/store';
import {get,commit,db,type Data,type Transaction} from './store';
import type {Event} from './handler';

/** Only a policy reference changes. Financial entries and frozen payroll remain untouched. */
export async function reviewPolicyNumber(event:Event,input:Data){
 const actor=required(event.identity?.sub,'a signed-in user'),role=activeRole(event.identity,event.request);
 const {saved,settings}=await readWorkflowSettings();
 if(role!=='OWNER'&&(role!=='ADMIN'||!settings.policyNumberApproverIds.includes(actor)))throw new Error('Only a configured policy-number administrator or active Owner can approve this correction.');
 const policyId=required(input.policyId,'a policy'),accountId=required(input.accountId,'an account');
 const access=new AccountAccess(event.identity,undefined,event.request),policy=await access.requireRecord('Policy',policyId);
 if(policy.accountId!==accountId)throw new Error('Choose a policy on this account.');
 const handoff=await getCommunication<PolicyHandoff>(`handoff:${policyId}`),request=handoff?.data.policyNumberChange;
 if(!handoff||handoff.data.accountId!==accountId||handoff.version!==input.version||!request||request.id!==input.requestId||request.status!=='PENDING')throw new Error('Refresh the pending policy-number review.');
 const reviewEvidence=required(input.evidence,'the review evidence',2000);
 if(!['APPROVE','REJECT'].includes(String(input.decision)))throw new Error('Approve or return the policy-number proposal.');
 const at=new Date().toISOString(),data=structuredClone(handoff.data),extras:Transaction=[saved?check(saved):absent(SALES_WORKFLOW_SETTINGS_KEY),absent(`deleted-account:${accountId}`)];
 data.policyNumberChange={...request,status:input.decision==='APPROVE'?'APPLIED':'REJECTED',reviewedBy:actor,reviewedAt:at,reviewEvidence};
 const changes:Parameters<typeof commit>[0]=[];
 if(input.decision==='APPROVE'){
  if(!carrierPolicyNumber(request.proposedNumber,policyId))throw new Error('Return this proposal for correction. Enter the final carrier policy number.');
  if(policy.updatedAt!==request.policyVersion||(policy.policyNumber??'')!==request.previousNumber)throw new Error('The policy changed after this proposal. Return it and review a fresh correction.');
  extras.push(await policyNumberClaim(policy,accountId,policyId,request.proposedNumber));
  const snapshot=await get<Data & {id:string;version:number}>('POLICY',policyId),pending=await get<Data & {id:string;version:number}>('PENDING_SETUP',policyId);
  if(!snapshot&&!pending||policy.commissionSnapshotId&&!snapshot)throw new Error('The tracked commission record is unavailable.');
  if(snapshot)changes.push({kind:'POLICY',value:{...snapshot,policyNumber:request.proposedNumber},previous:snapshot});
  else if(pending)changes.push({kind:'PENDING_SETUP',value:{...pending,policyNumber:request.proposedNumber},previous:pending});
  extras.push({Update:{TableName:tableName('Policy'),Key:{id:policyId},UpdateExpression:'SET policyNumber = :number, updatedAt = :at, lastWriteBy = :actor',ConditionExpression:'updatedAt = :old',ExpressionAttributeValues:{':number':request.proposedNumber,':at':at,':actor':actor,':old':request.policyVersion}}});
  // Issued documents keep their original reference. The updated policy needs fresh review/delivery.
  for(const task of data.tasks.filter(t=>['policyReview','policyDelivery'].includes(t.id))){task.status='OPEN';if(task.id==='policyReview')Object.assign(task,internalDeadline(at,settings.deadlines.policyReview,settings));delete task.completedAt;delete task.completedBy;delete task.nextFollowUpAt;}
 }else extras.push({ConditionCheck:{TableName:tableName('Policy'),Key:{id:policyId},ConditionExpression:'updatedAt = :at',ExpressionAttributeValues:{':at':policy.updatedAt}}});
 const next=row('POLICY_HANDOFF',handoff.id,data,{accountId,previous:handoff});
 extras.push(put(next,handoff),audit(accountId,actor,'Reviewed final policy number',{policyId,request:data.policyNumberChange}));
 await sendCrmWrite(commit(changes,actor,extras));
 return {version:next.version};
}

/** Both ways of changing the linked number must reserve the same carrier term. */
export async function policyNumberClaim(policy: Data, accountId: string, policyId: string, number: string) {
  if(!process.env.COMMISSION_POLICY_ACCOUNT_INDEX)throw new Error('Policy duplicate checking is not configured.');
  const peers=await collectCompletePages<Record<string,unknown>>(async cursor=>{
   const result=await db.send(new QueryCommand({TableName:tableName('Policy'),IndexName:process.env.COMMISSION_POLICY_ACCOUNT_INDEX,KeyConditionExpression:'accountId = :id',ExpressionAttributeValues:{':id':accountId},ExclusiveStartKey:cursor,Limit:100}));
   return {items:result.Items??[],next:result.LastEvaluatedKey};
  },{maxPages:100,maxRows:10000,error:()=>new Error('Could not finish the duplicate policy check.')});
  const normalized=number.trim().toUpperCase();
  if(peers.some(p=>p.id!==policyId&&p.carrierId===policy.carrierId&&p.effectiveDate===policy.effectiveDate&&String(p.policyNumber??'').trim().toUpperCase()===normalized))throw new Error('Another policy for this carrier and term already uses that number. Review the duplicate first.');
  const claimId=`policy-number:${createHash('sha256').update(JSON.stringify([accountId,policy.carrierId,policy.effectiveDate,normalized])).digest('hex')}`;
  const claim=await getCommunication<{policyId:string}>(claimId);
  if(claim&&claim.data.policyId!==policyId)throw new Error('This carrier policy number is already assigned for the term.');
  return claim ? check(claim) : put(row('POLICY_NUMBER',claimId,{policyId,accountId},{accountId}));
}
