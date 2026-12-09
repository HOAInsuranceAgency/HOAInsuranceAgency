import { getFee, versionCheck, modelTable, table, transact, type Write } from '../broker-fees/store';
import type { AccountAccess } from './access';
import { AccessDenied, id, type RecordData } from './policy';
import { activeTeamUserCheck } from './user-status';
import { quoteDeletionReason } from '../../../../shared/quoteDeletion';

type Context = { model?: string; field?: string; operation?: string; arguments?: RecordData; nativeConditions?: unknown; nativeAuthFilter?: unknown };
const object = (value: unknown): RecordData => value && typeof value === 'object' && !Array.isArray(value) ? value as RecordData : {};
/** Runs after native model authorization, before the native delete. The
 * transaction owns deletion; the generated resolver only returns its result. */
export async function deleteQuoteAtomically(access: AccountAccess, context: Context) {
  if (context.model !== 'Quote' || context.field !== 'deleteQuote' || context.operation !== 'delete' || !access.admin) throw new AccessDenied();
  const args = object(context.arguments), input = object(args.input);
  if (Object.keys(input).some(key => key !== 'id') || Object.keys(args).some(key => !['input','condition'].includes(key)) || args.condition != null ||
      (Array.isArray(context.nativeConditions) ? context.nativeConditions.length : context.nativeConditions != null) || Object.keys(object(context.nativeAuthFilter)).length)
    throw new Error('Refresh the quote before deleting; conditional deletion is not supported.');
  await access.write('Quote', 'delete', input);
  const quote = await access.requireRecord('Quote', id(input.id));
  const reason = quoteDeletionReason(quote); if (reason) throw new Error(reason);
  if (typeof quote.updatedAt !== 'string') throw new Error('The quote version is unavailable. Refresh before deleting.');
  const accountId = String(quote.accountId), plan = await access.get('Communication', `commercial:${accountId}`);
  const options = object(plan?.data).options;
  if (options != null && !Array.isArray(options)) throw new Error('Package history could not be verified.');
  if ((options as {quoteIds?:string[]}[] | undefined)?.some(option => option.quoteIds?.includes(String(quote.id))))
    throw new Error('Remove this quote from its package options before deleting it.');
  const writes: Write[] = [activeTeamUserCheck(access.actor)];
  // Package saves check this same quote version. The plan fence catches a
  // concurrent package publication that commits first without editing it.
  writes.push({ConditionCheck:{TableName:modelTable('Communication'),Key:{id:`commercial:${accountId}`},...(plan ? {ConditionExpression:'#data = :data',ExpressionAttributeNames:{'#data':'data'},ExpressionAttributeValues:{':data':plan.data}} : {ConditionExpression:'attribute_not_exists(id)'})}});
  const fee = await getFee(String(quote.id));
  if (fee && (fee.signedAt || fee.submittedCents > 0 || fee.collectedCents > 0 || fee.refundedCents > 0 || fee.policyId || fee.issuedInvoiceIds?.length || fee.issuedLoanIds?.length)) throw new Error('Quotes with fee history must be retained.');
  if (fee) writes.push(versionCheck(table(), fee));
  for (const key of [...(fee ? [] : [`fee:${quote.id}`]), `package-fee-source:${accountId}:${quote.id}`])
    writes.push({ConditionCheck:{TableName:table(),Key:{id:key},ConditionExpression:'attribute_not_exists(id)'}});
  const names: Record<string,string> = {}, values: RecordData = {}, conditions: string[] = [];
  // Compare protected fields as well as time: native metadata writes may reuse
  // a millisecond, but may never hide a newly bound or published source.
  for (const [index,field] of ['updatedAt','accountId','status','presentedAt','bindAuthorizedAt','ipfsRegisteredPolicyId','ipfsQuoteRef','sourcePricingInvoiceId','sourcePricingLoanId','brokerFee'].entries()) {
    const name=`#f${index}`, token=`:f${index}`; names[name]=field;
    if (Object.hasOwn(quote,field)) { conditions.push(`${name} = ${token}`); values[token]=quote[field]; }
    else conditions.push(`attribute_not_exists(${name})`);
  }
  writes.push({Delete:{TableName:modelTable('Quote'),Key:{id:quote.id},ConditionExpression:conditions.join(' AND '),ExpressionAttributeNames:names,ExpressionAttributeValues:values}});
  await transact(writes);
  return {committed:true,quote};
}
