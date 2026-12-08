import { createHash, randomUUID } from 'node:crypto';
import { activeRole, type RoleRequest } from '../crm-access/active-role';
import { AccountAccess } from '../crm-access/access';
import { activeTeamUserCheck } from '../crm-access/user-status';
import { id, type Identity } from '../crm-access/policy';
import { clientChargeTotals } from '../../../../shared/clientCharges';
import { assertPackageSources, packageFeeAmount, packageFeeDate, packageFeeView, type PackageBrokerFee, type PackageFeeSource } from '../../../../shared/packageBrokerFees';
import { table, getRow, getModel, getFee, feePut, transact, versionCheck, modelTable, type Write } from './store';
import { packageFeeViews } from './packageFeeReads';
export { packageFeeViews } from './packageFeeReads';

const text = (value: unknown, max = 300) => typeof value === 'string' && value.trim().length <= max ? value.trim() : '';
const sourceIds = (value: unknown): string[] => {
  if (!Array.isArray(value) || value.length > 10 || value.some(v => !id(v))) throw new Error('Choose up to ten valid coverage records.');
  return [...new Set(value.map(id))];
};
const sourceKey = (account: string, source: string) => `package-fee-source:${account}:${source}`;
type Source = PackageFeeSource & { updatedAt?: string; version?: number };
async function sources(fee: Pick<PackageBrokerFee,'quoteIds'|'policyIds'|'accountId'>) {
  const reads = [...fee.quoteIds.map(key => ({ model:'Quote', key })), ...fee.policyIds.map(key => ({ model:'Policy', key }))];
  const rows = await Promise.all(reads.map(async source => {
    const row = await getModel<Source & Record<string,unknown>>(source.model,source.key);
    if (!row || row.accountId !== fee.accountId) throw new Error('A coverage record is unavailable. Refresh before continuing.');
    return { model:source.model,row };
  }));
  for(const source of [...rows])if(source.model==='Policy'&&source.row.quoteId&&!rows.some(s=>s.model==='Quote'&&s.row.id===source.row.quoteId)) {
    const row=await getModel<Source & Record<string,unknown>>('Quote',source.row.quoteId);
    if(!row||row.accountId!==fee.accountId)throw new Error('The policy source quote is unavailable.');
    rows.push({model:'Quote',row});
  }
  return rows;
}
async function evidence(accountId: string, documentId: string) {
  const doc = documentId && await getModel<Record<string,unknown>>('Document',documentId);
  if (!doc || doc.entityType !== 'ACCOUNT' || doc.entityId !== accountId || doc.accountId != null && doc.accountId !== accountId) throw new Error('Select a supporting document attached to this account.');
  if(typeof doc.s3Key!=='string'||!doc.s3Key.trim()||doc.s3Key==='pending')throw new Error('Wait for the evidence file upload to finish before saving.');
  return versionCheck(modelTable('Document'),doc as {id:string;updatedAt:string});
}
function retainDocument(documentId:string):Write {
  return {Put:{TableName:table(),Item:{id:`package-fee-document:${documentId}`,kind:'PACKAGE_FEE_DOCUMENT',documentId}}};
}
/** Writes only accounting records: never signs, binds, invoices, or moves money. */
export async function packageFeeAction(event:{identity?:Identity;request?:RoleRequest},input:Record<string,unknown>) {
  const role=activeRole(event.identity,event.request);
  if(input.op==='packageReport') {
    if(!['ADMIN','OWNER'].includes(role??'')) throw new Error('Only administrators can read the agency package fee report.');
    return {ok:true,packages:await packageFeeViews()};
  }
  const accountId=id(input.accountId);
  const access=new AccountAccess(event.identity,undefined,event.request);
  const account=await access.requireRecord('Account',accountId);
  if(input.op==='packageList')return {ok:true,packages:await packageFeeViews(accountId)};
  if(!['ADMIN','OWNER'].includes(role??''))throw new Error('Only administrators can reconcile package broker fees.');
  const actor=event.identity!.sub!;
  const accountTime=Date.parse(String(account.updatedAt));
  if(!Number.isFinite(accountTime))throw new Error('Refresh the account before saving package fees.');
  const now=new Date(Math.max(Date.now(),accountTime+1)).toISOString();
  const feeId=text(input.id,100);
  if(!/^package-fee:[a-zA-Z0-9_-]{1,70}$/.test(feeId))throw new Error('Use a valid package fee identifier.');
  const previous=await getRow<PackageBrokerFee>(feeId);
  if(previous && (previous.kind!=='PACKAGE_FEE'||previous.accountId!==accountId))throw new Error('Package fee belongs to another account.');
  if(input.version!==(previous?.version??0))throw new Error('Package fee changed. Refresh before saving.');
  const checks:Write[]=[activeTeamUserCheck(actor)];
  checks.push({Update:{TableName:modelTable('Account'),Key:{id:accountId},UpdateExpression:'SET brokerFeeHistory = :yes, updatedAt = :now, lastWriteBy = :actor',ConditionExpression:'updatedAt = :old',ExpressionAttributeValues:{':yes':true,':old':account.updatedAt,':now':now,':actor':actor}}});
  checks.push({ConditionCheck:{TableName:modelTable('Communication'),Key:{id:`deleted-account:${accountId}`},ConditionExpression:'attribute_not_exists(id)'}});
  let next:PackageBrokerFee;
  if(input.op==='savePackage') {
    if(previous && packageFeeView(previous,(await sources(previous)).filter(s=>s.model==='Quote').map(s=>s.row)).booked)throw new Error('Booked package terms are locked. Record receipts or refunds against the original fee.');
    const quoteIds=sourceIds(input.quoteIds),policyIds=sourceIds(input.policyIds);
    if(quoteIds.length+policyIds.length>10)throw new Error('Select up to ten coverage records.');
    const name=text(input.name,150),reference=text(input.financingReference),sourceReference=text(input.sourceReference,1000),documentId=id(input.documentId);
    const method=input.collectionMethod;
    if(!name||!['DIRECT','IPFS','HOA_FINANCE'].includes(String(method))||method!=='DIRECT'&&!reference)throw new Error('Enter a package name, collection method and financing reference when financed.');
    next={id:feeId,kind:'PACKAGE_FEE',accountId,version:(previous?.version??0)+1,name,quoteIds,policyIds,
      amountCents:packageFeeAmount(input.amountCents),effectiveDate:packageFeeDate(input.effectiveDate),
      collectionMethod:method as PackageBrokerFee['collectionMethod'],financingReference:reference,documentId,sourceReference,
      coverageConfirmed:input.coverageConfirmed===true,receipts:[],createdAt:previous?.createdAt??now,updatedAt:now,updatedBy:actor};
    const resolved=await sources(next); assertPackageSources(accountId,resolved.map(s=>s.row));
    if(resolved.some(s=>s.model==='Policy'&&s.row.quoteId&&quoteIds.includes(s.row.quoteId)))throw new Error('Select the bound policy or its quote, not both.');
    const explicit=new Set([...quoteIds,...policyIds]);
    next.policyCostCents=clientChargeTotals(resolved.filter(s=>explicit.has(s.row.id)).map(s=>s.row)).clientTotalCents;
    next.policyCostBasis='RECORDED_COVERAGE';
    if(input.policyCostCents!=null) {
      if(!next.coverageConfirmed)throw new Error('An agreement coverage-cost correction requires confirmed existing coverage.');
      next.policyCostCents=packageFeeAmount(input.policyCostCents);
      next.policyCostBasis='AGREEMENT';
    }
    next.boundQuoteIds=resolved.filter(s=>s.model==='Quote'&&s.row.status==='BOUND').map(s=>s.row.id);
    if(packageFeeView(next,resolved.filter(s=>s.model==='Quote').map(s=>s.row)).booked)next.bookedAt=now;
    if(!sourceReference||!documentId)throw new Error('A package fee requires a source reference and supporting document.');
    if(policyIds.length && !next.coverageConfirmed)throw new Error('Confirm the existing coverage and attach its supporting document.');
    if(documentId)checks.push(await evidence(accountId,documentId),retainDocument(documentId));
    for(const source of resolved) {
      checks.push(versionCheck(modelTable(source.model),source.row));
      if(source.model==='Quote') {
        if(await getFee(source.row.id))throw new Error('This coverage already has a policy fee ledger. Reconcile it before creating a package fee.');
        checks.push({ConditionCheck:{TableName:table(),Key:{id:`fee:${source.row.id}`},ConditionExpression:'attribute_not_exists(id)'}});
      }
    }
    // Claim canonical quote IDs, including a policy's originating quote, so a
    // package cannot be duplicated by selecting the policy in a second form.
    const claimed=[...new Set(resolved.flatMap(s=>[s.row.id,...(s.row.quoteId?[s.row.quoteId]:[])]))];
    const oldSources=previous?await sources(previous):[];
    const oldClaims=[...new Set(oldSources.flatMap(s=>[s.row.id,...(s.row.quoteId?[s.row.quoteId]:[])]))];
    for(const source of claimed)checks.push({Put:{TableName:table(),Item:{id:sourceKey(accountId,source),kind:'PACKAGE_FEE_SOURCE',accountId,feeId},ConditionExpression:'attribute_not_exists(id) OR feeId = :fee',ExpressionAttributeValues:{':fee':feeId}}});
    for(const source of oldClaims.filter(s=>!claimed.includes(s)))checks.push({Delete:{TableName:table(),Key:{id:sourceKey(accountId,source)},ConditionExpression:'feeId = :fee',ExpressionAttributeValues:{':fee':feeId}}});
  } else if(input.op==='packageReceipt') {
    if(!previous)throw new Error('Package fee not found.');
    const view=packageFeeView(previous,(await sources(previous)).filter(s=>s.model==='Quote').map(s=>s.row));
    if(!view.booked)throw new Error('Confirm coverage before recording a receipt.');
    const kind=input.kind,reference=text(input.reference),documentId=id(input.documentId),amountCents=packageFeeAmount(input.amountCents);
    if(!['RECEIPT','REFUND'].includes(String(kind))||!reference)throw new Error('Enter the actual payment reference.');
    if(kind==='RECEIPT'&&view.collectedCents+amountCents>previous.amountCents||kind==='REFUND'&&amountCents>view.collectedCents-view.refundedCents)throw new Error('Receipt or refund exceeds the available fee balance.');
    checks.push(await evidence(accountId,documentId),retainDocument(documentId));
    const receiptId='package-fee-receipt:'+createHash('sha256').update(JSON.stringify([accountId,reference.toLowerCase()])).digest('hex');
    checks.push({Put:{TableName:table(),Item:{id:receiptId,kind:'PACKAGE_FEE_RECEIPT',accountId,feeId},ConditionExpression:'attribute_not_exists(id)'}});
    if(previous.receipts.length>=100)throw new Error('This package has reached its receipt history limit.');
    const receivedOn=packageFeeDate(input.receivedOn);
    if(receivedOn>now.slice(0,10))throw new Error('A future payment cannot be recorded as received.');
    next={...previous,version:previous.version+1,updatedAt:now,updatedBy:actor,receipts:[...previous.receipts,{id:randomUUID(),kind:kind as 'RECEIPT'|'REFUND',amountCents,reference,documentId,receivedOn,actor,recordedAt:now}]};
  } else throw new Error('Unknown package fee operation.');
  // feePut increments the stored version; audit and receipts commit together.
  checks.push(feePut({...next,version:previous?.version??0},previous),{Put:{TableName:table(),Item:{id:`package-fee-audit:${randomUUID()}`,kind:'PACKAGE_FEE_AUDIT',accountId,feeId,actor,at:now,previous:previous??null,current:next},ConditionExpression:'attribute_not_exists(id)'}});
  await transact(checks);
  return {ok:true,package:packageFeeView(next,(await sources(next)).filter(s=>s.model==='Quote').map(s=>s.row))};
}
