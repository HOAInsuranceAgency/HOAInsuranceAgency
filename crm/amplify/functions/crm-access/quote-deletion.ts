import {accountModels, db, modelTable} from '../broker-fees/store';
import {QueryCommand} from '@aws-sdk/lib-dynamodb';
import {parseAccessIndexes, resolveAccessIndex} from '../storage/index-config';
import {collectCompletePages} from '../storage/pages';
import {query} from '../communications/store';
import {readCompleteRows} from '../communications/completeReads';
import {quoteDeletionReason} from '../../../../shared/quoteDeletion';
import type {RecordData} from './policy';
async function quoteDocuments(accountId:string, quoteId:string) {
 const error=()=>new Error('Could not verify linked quote documents. Try again.');
 const index=resolveAccessIndex(parseAccessIndexes(process.env.ACCESS_INDEXES,error),'Document.entityId',{error});
 // Modern documents remain under the account, including multi-quote anchors.
 // Retain legacy quote-rooted documents too; never rely on the browser's check.
 const groups=await Promise.all([accountId,quoteId].map(entityId=>collectCompletePages<RecordData>(async cursor=>{
  const page=await db.send(new QueryCommand({TableName:modelTable('Document'),IndexName:index,KeyConditionExpression:'entityId = :entity',ExpressionAttributeValues:{':entity':entityId},ExclusiveStartKey:cursor,Limit:100}));
  return {items:(page.Items??[]) as RecordData[],next:page.LastEvaluatedKey};
 },{maxPages:100,maxRows:5000,maxBytes:2_000_000,error})));
 return groups.flat().some(d=>d.entityType==='ACCOUNT'&&d.entityId===accountId&&(d.quoteId===quoteId||Array.isArray(d.quoteIds)&&d.quoteIds.includes(quoteId))||d.entityType==='QUOTE'&&d.entityId===quoteId);
}
export async function assertQuoteDeletion(quote:RecordData,get:(model:string,id:string)=>Promise<RecordData|undefined>){
 const base=quoteDeletionReason(quote);if(base)throw new Error(base);
 const accountId=String(quote.accountId),id=String(quote.id);
 const [plan,binding,proposals,policies,invoices,loans,document]=await Promise.all([
  get('Communication',`commercial:${accountId}`),get('Communication',`binding:${id}`),readCompleteRows(cursor=>query<any>('account',accountId,cursor,100,'PROPOSAL_ACCEPTANCE#'),'account','Could not verify proposal history. Try again.'),accountModels<RecordData>('Policy',accountId),accountModels<RecordData>('Invoice',accountId),accountModels<RecordData>('PfLoan',accountId),quoteDocuments(accountId,id)
 ]);
 const reason=quoteDeletionReason(quote,{
  package:(plan?.data as any)?.options?.some((o:any)=>o.quoteIds?.includes(id)),binding:!!binding,
  proposal:proposals.some(p=>[...(p.data.quotes??[]),...(p.data.optionalQuotes??[])].some((q:{id:string})=>q.id===id)||p.data.alternatives?.some((a:{quoteIds?:string[]})=>a.quoteIds?.includes(id))),
  policy:policies.some(p=>p.quoteId===id),billing:[...invoices,...loans].some(p=>p.quoteId===id),document
 });
 if(reason)throw new Error(reason);
}
