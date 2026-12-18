import { createHash } from 'node:crypto';
import { QueryCommand } from '@aws-sdk/lib-dynamodb';
import { tableName } from '../crm-access/access';
import { collectCompletePages } from '../storage/pages';
import { db, get, table, type Data, type Transaction } from './store';

function claimKey(policy: Data, accountId: string, number: string) {
  const term = [accountId, policy.carrierId, policy.effectiveDate, number.trim().toUpperCase()];
  return { kind: 'POLICY_NUMBER', id: createHash('sha256').update(JSON.stringify(term)).digest('hex') };
}

// The account index can lag concurrent writes. Reserve the number alongside the
// policy and ledger revision, including when a bind creates the policy directly.
export async function reservePolicyNumber(
  policy: Data, accountId: string, policyId: string, number: string,
): Promise<Transaction> {
  const key = claimKey(policy, accountId, number);
  const existing = await get<{ policyId: string }>(key.kind, key.id);
  if (existing && existing.policyId !== policyId)
    throw new Error('This carrier policy number is already assigned for the term.');
  const writes: Transaction = [existing ? {
    ConditionCheck: {
      TableName: table(), Key: key, ConditionExpression: 'policyId = :policy',
      ExpressionAttributeValues: { ':policy': policyId },
    },
  } : {
    Put: {
      TableName: table(), Item: { ...key, policyId, accountId },
      ConditionExpression: 'attribute_not_exists(id)',
    },
  }];
  const previous = String(policy.policyNumber ?? '').trim();
  if (previous && previous !== policyId && previous.toUpperCase() !== number.trim().toUpperCase()) {
    writes.push({
      Delete: {
        TableName: table(), Key: claimKey(policy, accountId, previous),
        ConditionExpression: 'attribute_not_exists(id) OR policyId = :policy',
        ExpressionAttributeValues: { ':policy': policyId },
      },
    });
  }
  return writes;
}

export async function policyNumberClaim(policy: Data, accountId: string, policyId: string, number: string) {
  const index = process.env.COMMISSION_POLICY_ACCOUNT_INDEX;
  if (!index) throw new Error('Policy duplicate checking is not configured.');
  const peers = await collectCompletePages<Data>(async cursor => {
    const result = await db.send(new QueryCommand({
      TableName: tableName('Policy'), IndexName: index,
      KeyConditionExpression: 'accountId = :id', ExpressionAttributeValues: { ':id': accountId },
      ExclusiveStartKey: cursor, Limit: 100,
    }));
    return { items: result.Items ?? [], next: result.LastEvaluatedKey };
  }, { maxPages: 100, maxRows: 10000, error: () => new Error('Could not finish the duplicate policy check.') });
  const normalized = number.trim().toUpperCase();
  if (peers.some(p => p.id !== policyId && p.carrierId === policy.carrierId &&
      p.effectiveDate === policy.effectiveDate && String(p.policyNumber ?? '').trim().toUpperCase() === normalized))
    throw new Error('Another policy for this carrier and term already uses that number. Review the duplicate first.');
  return reservePolicyNumber(policy, accountId, policyId, number);
}
