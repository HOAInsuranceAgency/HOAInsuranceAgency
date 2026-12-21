import type { Review } from '../../../../shared/duplicates/model';
import { createHmac } from 'node:crypto';
import { duplicateBuckets, type Identity } from '../../../../shared/duplicateRules';
import { batchGet, put, row, table, type Row, type Write } from './store';

export const prefix = 'duplicate-review:v1:';
export const stateKey = prefix + 'state';
export const reviewKey = (key: string) => prefix + 'case:' + key;
export const auditKey = (seq: number) => prefix + 'audit:' + seq;
export const slotKey = (slot: number) => prefix + 'slot:' + slot;
export const membership = (id: string) => prefix + 'member:' + id;
export const webKey = (id: string) => prefix + 'website:' + id;
export const scanKey = prefix + 'manual';
export type Meta = {
  secret: string;
  seq: number;
  count?: number;
  ready?: boolean;
  ids?: string[];
  actors: string[];
  actions: string[];
};
export type Stored = { id: string; pair: string; fingerprint: string; body: string; order?: number };
export type Change = { key: string; add?: string; remove?: string };
export const unique = (values: Iterable<string>) => [...new Set(values)].filter(Boolean);
export const buckets = (secret: string, identity: Identity, lookup = false) =>
  duplicateBuckets(identity, lookup).map(
    (value) => prefix + 'match:' + createHmac('sha256', secret).update(value).digest('hex'),
  );
export const links = (id: string, oldKeys: string[], newKeys: string[]): Change[] => [
  ...oldKeys.filter((key) => !newKeys.includes(key)).map((key) => ({ key, remove: id })),
  ...newKeys.filter((key) => !oldKeys.includes(key)).map((key) => ({ key, add: id })),
];

export async function rowsById<T>(keys: string[]) {
  const records = new Map<string, Row<T>>();
  const ids = unique(keys);
  for (let start = 0; start < ids.length; start += 100)
    for (const [key, record] of await batchGet<T>(ids.slice(start, start + 100))) records.set(key, record);
  return records;
}

// Packed posting lists in the existing server-only table. Every page uses a
// consistent primary-key read. A conditional page write joins the account
// transaction. Never truncate a candidate set or treat an incomplete read as clear.
type Page = { ids: string[]; more: boolean };
const pageSize = 80;
const pageId = (key: string, page: number) => (page ? key + ':page:' + page : key);
async function pages(keys: string[]) {
  const records = new Map<string, Row<Page>>();
  const lists = new Map<string, string[]>();
  let pending = unique(keys);
  let read = 0;
  for (let page = 0; pending.length; page++) {
    read += pending.length;
    if (read > 720 || page >= 10)
      throw Error('Too many candidates to verify safely. Ask the Owner to review the match.');
    const batch = await rowsById<Page>(pending.map((key) => pageId(key, page)));
    const next: string[] = [];
    for (const key of pending) {
      const item = batch.get(pageId(key, page));
      if (!item && page) throw Error('Incomplete duplicate index. Please retry.');
      if (item) records.set(item.id, item);
      lists.set(key, [...(lists.get(key) ?? []), ...(item?.data.ids ?? [])]);
      if (item?.data.more) next.push(key);
    }
    pending = next;
  }
  return { records, lists };
}
export async function membersOf(keys: string[]) {
  const { lists } = await pages(keys);
  const ids = unique([...lists.values()].flat());
  if (ids.length > 600) throw Error('Too many matches to verify safely. Ask the Owner to review the match.');
  return ids;
}
export async function indexWrites(changes: Change[]): Promise<Write[]> {
  const writes: Write[] = [];
  const { records, lists } = await pages(changes.map((c) => c.key));
  for (const { key, add, remove } of changes) {
    const ids = lists.get(key)!;
    if (remove && ids.includes(remove)) ids.splice(ids.indexOf(remove), 1);
    if (add && !ids.includes(add)) ids.push(add);
  }
  for (const [key, ids] of lists) {
    if (ids.length > pageSize * 10) throw Error('Duplicate index capacity exceeded. Nothing was saved.');
    for (let i = 0; i === 0 || i < ids.length; i += pageSize) {
      const keyId = pageId(key, i / pageSize);
      const prior = records.get(keyId);
      const data = { ids: ids.slice(i, i + pageSize), more: ids.length > i + pageSize };
      if (prior?.data.more === data.more && JSON.stringify(prior.data.ids) === JSON.stringify(data.ids))
        continue;
      writes.push(put(row('DUPLICATE_INDEX', keyId, data, { previous: prior }), prior));
    }
    // Remove any unlinked overflow pages before regrowing the list.
    for (let i = Math.max(1, Math.ceil(ids.length / pageSize)); records.has(pageId(key, i)); i++) {
      const previous = records.get(pageId(key, i))!;
      writes.push({
        Delete: {
          TableName: table(),
          Key: { id: previous.id },
          ConditionExpression: '#v=:v',
          ExpressionAttributeNames: { '#v': 'version' },
          ExpressionAttributeValues: { ':v': previous.version },
        },
      });
    }
  }
  return writes;
}

export const caseAccounts = (stored?: Stored) => {
  if (!stored) return [];
  const r = JSON.parse(stored.body) as Review;
  return unique([r.a.id, r.b.id, ...(r.group?.accounts ?? []).map((a) => a.id)]);
};
export const pendingKey = (key: string) => prefix + 'pending:' + key;
export function references(entry?: Stored) {
  if (!entry) return [];
  const ids = caseAccounts(entry);
  return [
    ...ids.map(membership),
    ...(JSON.parse(entry.body).status === 'Pending' ? ids.map(pendingKey) : []),
  ];
}
