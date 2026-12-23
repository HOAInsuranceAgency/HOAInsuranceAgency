import {GetCommand,QueryCommand} from '@aws-sdk/lib-dynamodb';
import {automaticTask,currentHandoff,type BillingRow,type LineLink,type PolicyKey} from '../../../../shared/handoffFacts';
import type {PolicyHandoff} from '../../../../shared/policyHandoff';
import {collectCompletePages} from '../storage/pages';
import {db} from '../communications/store';

// Use only the generated account and invoice indexes. Never infer a paid account from
// a partial page, and avoid reading the same invoice history once per bound policy.
async function related<T>(model:'INVOICE'|'LINE', key:'accountId'|'invoiceId', value:string){
  return collectCompletePages<T>(async cursor=>{
    const page=await db.send(new QueryCommand({
      TableName:process.env['HANDOFF_'+model+'_TABLE'],IndexName:process.env['HANDOFF_'+model+'_INDEX'],
      KeyConditionExpression:key+' = :id',ExpressionAttributeValues:{':id':value},ExclusiveStartKey:cursor,
      ProjectionExpression:model==='LINE'?'invoiceId, accountId, policyId':
        'id, accountId, policyId, quoteId, groupedPolicyIds, #st, stripePaymentIntentId, sourcePricingVersion, sentAt, stripePaymentLinkId, paymentUrl, brokerFeeFinanceUrl, remittanceCarrierCents, remittanceCommissionCents, remittanceInterestCents, remittanceBrokerFeeCents',
      ...(model==='INVOICE'?{ExpressionAttributeNames:{'#st':'status'}}:{}),
    }));
    return {items:(page.Items??[]) as T[],next:page.LastEvaluatedKey};
  },{maxPages:100,maxRows:10000,error:()=>new Error('Could not verify all linked invoices for reminders.')});
}

async function billing(accountId:string){
  const invoices=(await related<BillingRow>('INVOICE','accountId',accountId)).filter(i=>i.accountId===accountId&&i.status!=='VOID');
  const lines:LineLink[]=[];
  for(let n=0;n<invoices.length;n+=6){
    const page=await Promise.all(invoices.slice(n,n+6).map(i=>related<LineLink>('LINE','invoiceId',i.id)));
    lines.push(...page.flat());
  }
  return {invoices,lines};
}

export async function reminderHandoffs(sources:PolicyHandoff[]){
  const result:PolicyHandoff[]=[];
  const accounts=new Map<string,ReturnType<typeof billing>>();
  for(let i=0;i<sources.length;i+=5){
    result.push(...await Promise.all(sources.slice(i,i+5).map(async h=>{
      if(!h.tasks.some(t=>automaticTask(t.id)))return h;
      const policy=(await db.send(new GetCommand({TableName:process.env.HANDOFF_POLICY_TABLE,Key:{id:h.policyId},ConsistentRead:true,
        ProjectionExpression:'id, accountId, quoteId, commissionSnapshotId, billType, clientBillingSelected, brokerFee, ipfsAmountFinanced, ipfsAgreementRef, ipfsConfirmedAt, ipfsConfirmedBy'}))).Item as PolicyKey|undefined;
      if(h.tasks.some(t=>t.id==='invoicePreparation')&&!accounts.has(h.accountId))accounts.set(h.accountId,billing(h.accountId));
      const records=await accounts.get(h.accountId);
      return currentHandoff(h,policy,records?.invoices??[],records?.lines??[]);
    })));
  }
  return result;
}
