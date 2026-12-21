import { randomUUID } from 'node:crypto';
import { ScanCommand } from '@aws-sdk/lib-dynamodb';
import { assertPreviewRead } from '../migration-readonly';
import { tableName } from '../crm-access/access';
import { commit, db, get, put, row, query, save, conflict, type Write, type Row } from './store';
import {
  references,
  reviewKey,
  slotKey,
  rowsById,
  type Stored,
  buckets,
  indexWrites,
  links,
  prefix,
  stateKey,
  webKey,
  type Meta,
  type Change,
} from './duplicateIndex';
import { fromRecord } from './duplicateAccount';

type Bookmark = { cursor?: string; done?: boolean };
const checkpoint = prefix + 'backfill';
export async function seeds(cursor?: string) {
  const fields = [
    'id',
    'name',
    'legalName',
    'address',
    'city',
    'state',
    'zip',
    'source',
    'leadSource',
    'fein',
  ];
  const names = Object.fromEntries(fields.map((key, i) => ['#' + i, key]));
  const result = await db.send(
    new ScanCommand({
      TableName: tableName('Account'),
      Limit: 6,
      ConsistentRead: true,
      ProjectionExpression: Object.keys(names).join(','),
      ExpressionAttributeNames: names,
      ExclusiveStartKey: cursor ? { id: cursor } : undefined,
    }),
  );
  return {
    accounts: (result.Items ?? []).map(fromRecord),
    next: result.LastEvaluatedKey?.id as string | undefined,
  };
}

// Preserve cases written by the initial staging build. Advance the count
// only after slots, account membership and decisions are durable together.
async function migrateHistory(prior: Row<Meta>, deadline: number) {
  const ids = prior.data.ids ?? [];
  while ((prior.data.count ?? 0) < ids.length && Date.now() < deadline) {
    const start = prior.data.count ?? 0;
    const group = ids.slice(start, start + 4);
    const stored = await rowsById<Stored>(group.map(reviewKey));
    const writes: Write[] = [],
      changes: Change[] = [];
    for (const [i, id] of group.entries()) {
      const record = stored.get(reviewKey(id));
      if (!record) throw Error('Review history is incomplete. Restore the missing case before proceeding.');
      const order = start + i + 1;
      writes.push(
        put(row('DUPLICATE_REVIEW', record.id, { ...record.data, order }, { previous: record }), record),
        put(row('DUPLICATE_INDEX', slotKey(order), { id })),
      );
      changes.push(...links(id, [], references(record.data)));
    }
    const count = start + group.length;
    const next = row(
      'DUPLICATE_STATE',
      stateKey,
      { ...prior.data, count, ids: count === ids.length ? undefined : ids },
      { previous: prior },
    );
    await commit([...writes, ...(await indexWrites(changes)), put(next, prior)]);
    prior = next;
  }
  return prior;
}

// The scheduled index worker runs independently of normal reads and of
// outbound delivery. Resume from the last transactionally committed page.
export async function backfillDuplicates(deadline: number) {
  let prior = await get<Meta>(stateKey);
  if (prior?.data.ready) return true;
  if (prior?.data.ids?.length) {
    prior = await migrateHistory(prior, deadline);
    if (prior.data.ids?.length) return false;
  }
  const meta = prior?.data ?? { secret: randomUUID(), seq: 0, actions: [], actors: [] };
  let progress = await get<Bookmark>(checkpoint);
  for (let n = 0; n < 100 && Date.now() < deadline; n++) {
    const page = await seeds(progress?.data.cursor);
    const changes: Change[] = [];
    const writes: Write[] = [];
    for (const account of page.accounts) {
      changes.push(...links(account.id, [], buckets(meta.secret, account)));
      if (/website/i.test(account.source ?? '') && !(await get(webKey(account.id))))
        writes.push(put(row('DUPLICATE_INTAKE', webKey(account.id), { id: account.id })));
    }
    const next = row(
      'DUPLICATE_INDEX',
      checkpoint,
      { cursor: page.next, done: !page.next },
      { previous: progress },
    );
    writes.push(...(await indexWrites(changes)), put(next, progress));
    if (!page.next)
      writes.push(
        put(row('DUPLICATE_STATE', stateKey, { ...meta, ready: true }, { previous: prior }), prior),
      );
    else if (!prior && !progress) writes.push(put(row('DUPLICATE_STATE', stateKey, meta)));
    await commit(writes);
    if (!page.next) return true;
    progress = next;
    if (!prior) prior = await get<Meta>(stateKey);
  }
  return false;
}

export async function runDuplicateMaintenance(deadline: number) {
  assertPreviewRead(false);
  if (!process.env.ACCESS_API_ID || tableName('Account') !== process.env.ACCOUNT_TABLE)
    throw Error('Duplicate index is not configured');
  if (!(await backfillDuplicates(deadline)) || Date.now() >= deadline) return;
  // Save the next position before attempting each inquiry. A slow item,
  // timeout or failure must not monopolize the next scheduled invocation.
  const cursorKey = prefix + 'intake-cursor';
  let cursor = await get<{ token?: string }>(cursorKey);
  for (let n = 0; n < 10 && Date.now() < deadline; n++) {
    const page = await query<Inquiry>('kind', 'DUPLICATE_INTAKE', cursor?.data.token, 1);
    if (page.nextToken || cursor?.data.token)
      cursor = await save(
        row('DUPLICATE_INDEX', cursorKey, { token: page.nextToken }, { previous: cursor }),
        cursor,
      );
    const item = page.items[0];
    if (item) await attemptInquiry(item);
    if (!page.nextToken) break;
  }
}

type Inquiry = { id: string; failures?: number; retryAt?: number; lastFailedAt?: string };
async function attemptInquiry(candidate: Row<Inquiry>) {
  let pending: Row<Inquiry> | undefined;
  try {
    pending = await get<Inquiry>(candidate.id);
    if (!pending || pending.kind !== 'DUPLICATE_INTAKE' || (pending.data.retryAt ?? 0) > Date.now()) return;
    const { processInquiry } = await import('./duplicates');
    await processInquiry(pending);
  } catch (error) {
    // Never include record contents in operational logs. A concurrent edit
    // has its own marker, and a conditional write must not replace it.
    if (!pending || conflict(error)) return;
    const failures = (pending.data.failures ?? 0) + 1;
    const retryAt = Date.now() + Math.min(3600000, 60000 * 2 ** Math.min(6, failures - 1));
    try {
      await save(
        row(
          'DUPLICATE_INTAKE',
          pending.id,
          { id: pending.data.id, failures, retryAt, lastFailedAt: new Date().toISOString() },
          { previous: pending },
        ),
        pending,
      );
      console.warn('Duplicate inquiry deferred for retry', { failures });
    } catch (writeError) {
      if (!conflict(writeError)) console.error('Could not record duplicate inquiry retry');
    }
  }
}
