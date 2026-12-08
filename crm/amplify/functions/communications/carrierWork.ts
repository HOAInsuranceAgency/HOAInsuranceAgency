import { QueryCommand } from '@aws-sdk/lib-dynamodb';
import { collectCompletePages } from '../storage/pages';
import type { CarrierLossFact, CarrierWorkEntry } from '../../../../shared/carrierWork';
import { audit, commit, db, get, put, row } from './store';
import { dataClient } from './data';

/** Account access and edit capability are enforced by the CRM gateway. */
export async function carrierWorkOperation(operation: string, input: Record<string, unknown>, actor: string) {
  const accountId = typeof input.accountId === 'string' ? input.accountId : '';
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(accountId)) throw new Error('Choose a valid account.');
  const key = `carrier-work:${accountId}`;
  const previous = await get<{ entries: CarrierWorkEntry[] }>(key);
  const entries = previous?.data.entries ?? [];
  if (operation === 'carrierWork') {
    const apiId = process.env.ACCESS_API_ID, index = process.env.CARRIER_LOSS_ACCOUNT_INDEX;
    if (!apiId || !index) throw new Error('Account loss lookup is not configured.');
    const losses = await collectCompletePages<CarrierLossFact>(async cursor => {
      const result = await db.send(new QueryCommand({
        TableName: `Loss-${apiId}-NONE`, IndexName: index,
        KeyConditionExpression: 'accountId = :account',
        ExpressionAttributeValues: { ':account': accountId },
        ProjectionExpression: 'accountId, dateOfLoss, amountPaid, amountReserved',
        ExclusiveStartKey: cursor, Limit: 100,
      }));
      const items = (result.Items ?? []).map(item => {
        if (item.accountId !== accountId) throw new Error('Could not verify account loss history.');
        return { dateOfLoss: item.dateOfLoss, amountPaid: item.amountPaid, amountReserved: item.amountReserved } as CarrierLossFact;
      });
      return { items, next: result.LastEvaluatedKey };
    }, { maxPages: 20, maxRows: 2000, error: () => new Error('Could not load complete account loss history.') });
    return { work: { accountId, entries, version: previous?.version ?? 0 }, losses };
  }
  if (operation !== 'updateCarrierWork') throw new Error('Unknown carrier work action.');
  if (!Number.isInteger(input.version) || input.version !== (previous?.version ?? 0)) throw new Error('Carrier work changed. Refresh before saving.');
  const carrierId = typeof input.carrierId === 'string' ? input.carrierId : '';
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(carrierId) || !['add', 'remove'].includes(String(input.action))) throw new Error('Choose a carrier and action.');
  const client = await dataClient();
  const account = await client.models.Account.get({ id: accountId });
  if (account.errors?.length || !account.data) throw new Error('Could not load the account.');
  if (input.action === 'add') {
    const carrier = await client.models.Carrier.get({ id: carrierId });
    if (carrier.errors?.length || !carrier.data?.appointed) throw new Error('Choose an appointed carrier.');
  }
  const exists = entries.some(entry => entry.carrierId === carrierId);
  if ((input.action === 'add') === exists) return { work: { accountId, entries, version: previous?.version ?? 0 } };
  if (input.action === 'add' && entries.length >= 50) throw new Error('Review the existing 50 carriers before adding another.');
  const nextEntries = input.action === 'remove' ? entries.filter(entry => entry.carrierId !== carrierId)
    : [...entries, { carrierId, addedAt: new Date().toISOString(), addedBy: actor }];
  const next = row('CARRIER_WORK', key, { entries: nextEntries }, { previous, accountId });
  await commit([put(next, previous), audit(accountId, actor, input.action === 'add' ? 'Added carrier to work list' : 'Removed carrier from work list', { carrierId })]);
  return { work: { accountId, entries: nextEntries, version: next.version } };
}
