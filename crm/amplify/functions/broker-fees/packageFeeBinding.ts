import type { PackageBrokerFee } from '../../../../shared/packageBrokerFees';
import { getRow, getModel, feePut, table, type Write } from './store';

/** Runs inside the carrier-confirmed bind transaction. The fee version also
 * serializes concurrent binds so the last policy durably books the package. */
export async function packageFeeBindingWrites(accountId:string,quoteId:string,at:string):Promise<Write[]> {
  const key=`package-fee-source:${accountId}:${quoteId}`;
  const claim=await getRow<{feeId:string}>(key);
  if(!claim)return[];
  const fee=await getRow<PackageBrokerFee>(claim.feeId);
  if(!fee||fee.kind!=='PACKAGE_FEE'||fee.accountId!==accountId||!fee.quoteIds.includes(quoteId))throw new Error('The package fee source needs reconciliation before binding.');
  if(fee.bookedAt)return[];
  const bound=new Set([...fee.boundQuoteIds??[],quoteId]);
  for(const id of fee.quoteIds) {
    const quote=await getModel<Record<string,unknown>>('Quote',id);
    if(!quote||quote.accountId!==accountId)throw new Error('The package coverage could not be verified.');
    if(quote.status==='BOUND')bound.add(id);
  }
  const booked=fee.quoteIds.every(id=>bound.has(id));
  return [
    {ConditionCheck:{TableName:table(),Key:{id:key},ConditionExpression:'feeId = :fee',ExpressionAttributeValues:{':fee':fee.id}}},
    feePut({...fee,boundQuoteIds:[...bound],...(booked?{bookedAt:at}:{}),updatedAt:at},fee),
  ];
}
