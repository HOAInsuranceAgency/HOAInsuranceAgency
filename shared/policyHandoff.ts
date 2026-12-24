import type {DeadlineKind} from './salesWorkflowSettings';
export interface DeadlineChange { id: DeadlineKind; previous: string; proposed: string; from: string; days: number }
export interface PaymentFollowUp { dueOn?: string; issuedAt?: string; needsAttention: boolean }
export interface HandoffTask {
  startedAt?: string;
  targetDays?: number;
  internalDueAt?: string;
  awaitingStart?: 'BINDER_RECEIPT' | 'BILLING_INPUTS';
  payment?: PaymentFollowUp;
  // A live payment alert can coexist with unfinished preparation on another invoice.
  concurrentPaymentIssue?: PaymentFollowUp;
  id:DeadlineKind;label:string;ownerId:string;backupIds:string[];requestedOwnerId?:string;acceptedAt?:string;dueAt:string;carrierPromisedAt?:string;provisional:boolean;status:'OPEN'|'WAITING'|'DONE';evidence?:string;nextFollowUpAt?:string;completedAt?:string;completedBy?:string;}
export interface PolicyNumberChange {
 id:string; previousNumber:string; proposedNumber:string; policyVersion:string;
 evidence:string; requestedBy:string; requestedAt:string; status:'PENDING'|'APPLIED'|'REJECTED';
 reviewedBy?:string; reviewedAt?:string; reviewEvidence?:string;
}
export interface PolicyHandoff {accountId:string;policyId:string;quoteId:string;ownerId:string;requestedOwnerId?:string;acceptedAt?:string;tasks:HandoffTask[];createdAt:string;policyNumberChange?:PolicyNumberChange;discrepancy?:{description:string;reportedAt:string;reportedBy:string;resolvedAt?:string;resolvedBy?:string;resolution?:string};}
export interface HandoffView extends PolicyHandoff {dateChanges?:DeadlineChange[];missingPolicyNumber?:boolean;version:number;escalations:Record<string,'NONE'|'OWNER'|'MANAGER'|'ADMINISTRATOR'>;escalationTargets?:Record<string,string>;calendarReviewNeeded?:boolean;}

/** Waiting on prerequisites is not overdue work. Shared by the panel and routing. */
export function handoffTaskBlocked(handoff:PolicyHandoff,task:HandoffTask):string|undefined {
 if(task.awaitingStart)return task.awaitingStart==='BINDER_RECEIPT'?'Awaiting binder receipt':'Awaiting billing inputs';
 if(task.payment&&!task.payment.dueOn&&!task.payment.issuedAt&&!task.payment.needsAttention)return 'Check invoice terms';
 if(!['policyReview','policyDelivery'].includes(task.id))return;
 if(handoff.policyNumberChange?.status==='PENDING')return 'Policy number review pending';
 if(handoff.discrepancy&&!handoff.discrepancy.resolvedAt)return 'Resolve the policy discrepancy';
 const prior=task.id==='policyReview'?'policyCollection':'policyReview';
 if(handoff.tasks.find(t=>t.id===prior)?.status!=='DONE')return 'Waiting on the preceding step';
}
export function handoffTaskActionAt(task:HandoffTask):string {
 const dates = [task.dueAt, task.internalDueAt, task.carrierPromisedAt, task.status === 'WAITING' ? task.nextFollowUpAt : undefined];
 return dates.filter((value): value is string => !!value).reduce((first, value) =>
   !first || Date.parse(value) < Date.parse(first) ? value : first, '');
}

/** Only inherited, unfinished servicing work follows a transfer. */
export function inheritedWork(handoff: PolicyHandoff) {
 return handoff.tasks.filter(t => t.status !== 'DONE' && !t.acceptedAt && !t.requestedOwnerId &&
   t.ownerId === handoff.ownerId && ['binderDelivery','policyCollection','policyReview','policyDelivery','discrepancyTriage'].includes(t.id));
}
