import { QueryCommand } from '@aws-sdk/lib-dynamodb';
import { collectCompletePages } from '../storage/pages';
import { batchGetComplete } from '../storage/batchGet';
import { packageFeeView, type PackageBrokerFee, type PackageFeeSource } from '../../../../shared/packageBrokerFees';
import { db, table, modelTable } from './store';

export async function packageFeeRows(accountId?: string): Promise<PackageBrokerFee[]> {
  return collectCompletePages<PackageBrokerFee>(async cursor => {
    const result = await db.send(new QueryCommand({TableName:table(),IndexName:accountId?'account':'kind',
      KeyConditionExpression:accountId?'accountId = :key AND begins_with(id, :prefix)':'#kind = :key',
      ...(accountId?{}:{ExpressionAttributeNames:{'#kind':'kind'}}),
      ExpressionAttributeValues:{':key':accountId??'PACKAGE_FEE',...(accountId?{':prefix':'package-fee:'}:{})},ExclusiveStartKey:cursor,Limit:100}));
    return {items:(result.Items??[]).filter(row=>row.kind==='PACKAGE_FEE') as PackageBrokerFee[],next:result.LastEvaluatedKey};
  },{maxPages:100,maxRows:5000,error:()=>new Error('Package fees could not be loaded completely.')});
}

/** Fixed bookings need no source rereads. Remaining quote statuses are joined
 * once in bounded batches, never one GetItem per package or per policy. */
export async function packageFeeViews(accountId?: string) {
  const fees=await packageFeeRows(accountId);
  const pending=fees.filter(f=>!f.bookedAt&&!f.coverageConfirmed&&!f.policyIds.length&&!f.receipts.length);
  const ids=[...new Set(pending.flatMap(f=>f.quoteIds))];
  const error=()=>new Error('Package coverage could not be loaded completely.');
  const rows=ids.length?await batchGetComplete<PackageFeeSource>({
    table:modelTable('Quote'),keys:ids.map(id=>({id})),send:command=>db.send(command),
    maxKeys:5000,attempts:4,concurrency:4,
    read:{ConsistentRead:true,ProjectionExpression:'#id, accountId, #status',ExpressionAttributeNames:{'#id':'id','#status':'status'}},
    sizeError:error,incompleteError:error,
  }):[];
  const quotes=new Map(rows.map(row=>[row.id,row]));
  for(const fee of pending)for(const id of fee.quoteIds)if(quotes.get(id)?.accountId!==fee.accountId)throw error();
  return fees.map(fee=>packageFeeView(fee,fee.quoteIds.flatMap(id=>quotes.get(id)?[quotes.get(id)!]:[])));
}
