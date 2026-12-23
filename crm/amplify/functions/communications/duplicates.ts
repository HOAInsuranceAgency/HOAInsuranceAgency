import { parseAccessIndexes, resolveAccessIndex } from '../storage/index-config';
import { batchGetComplete } from '../storage/batchGet';
import {
  caseAccounts,
  pendingKey,
  references,
  buckets,
  membership,
  prefix,
  unique,
  links,
  indexWrites,
  membersOf,
  rowsById,
  stateKey,
  reviewKey,
  auditKey,
  slotKey,
  scanKey,
  webKey,
  type Meta,
  type Stored,
  type Change,
} from './duplicateIndex';
import { seeds } from './duplicateMaintenance';
import { fromRecord } from './duplicateAccount';
export { fromRecord } from './duplicateAccount';
import type { DatabaseSync } from 'node:sqlite';
import { QueryCommand } from '@aws-sdk/lib-dynamodb';
import { ReviewEngine, InputError } from '../duplicates/review';
import {
  attributes,
  keys,
  categories,
  type Account,
  type Audit,
  type AuditPage,
  type AuditRequest,
  type Request,
  type Result,
  type Summary,
  type User,
  type Review,
  type Retention,
} from '../../../../shared/duplicates/model';
import { policyHistory } from '../../../../shared/duplicates/master';
import { normalizedFein, maskFein, detect } from '../../../../shared/duplicateRules';
import { validCalendarDate } from '../../../../shared/renewalPolicy';
import { normalizePropertyType } from '../../../../shared/propertyType';
import { AccountAccess, tableName } from '../crm-access/access';
import { activeRole, type RoleRequest } from '../crm-access/active-role';
import { type Identity, id, AccessDenied } from '../crm-access/policy';
import { object } from '../api-input';
import { assertPreviewRead } from '../migration-readonly';
import { db, get, put, row, batchGet, commit, conflict, table, absent, type Row, type Write } from './store';

type Fields = Record<string, unknown>;
type Context = { access: AccountAccess; user: User; name: string };
const ensure = (ok: unknown, message: string) => {
  if (!ok) throw new InputError(message);
};
const string = (v: unknown) => (v == null ? '' : String(v));

function context(identity: Identity, request?: RoleRequest): Context {
  const role = activeRole(identity, request);
  assertPreviewRead(false);
  if (
    !process.env.ACCESS_API_ID ||
    process.env.ACCOUNT_TABLE !== tableName('Account') ||
    !role ||
    !identity.sub
  )
    throw new AccessDenied();
  const access = new AccountAccess(identity, undefined, request);
  const email = identity.claims?.email;
  return { access, user: role.toLowerCase() as User, name: typeof email === 'string' ? email : access.actor };
}

// Only these projected columns enter the in-memory matching engine.
const accountFields = [
  'id',
  'type',
  'stage',
  'source',
  'leadSource',
  'createdAt',
  'updatedAt',
  ...keys,
  ...attributes,
];
// Use the existing account relationship indexes and only fetch the records
// being reviewed. In particular, never scan the document or policy tables.
const indexes = {
  Contact: [
    'Contact.accountId',
    'accountId',
    'id',
    'name',
    'email',
    'phone',
    'isPrimary',
    'type',
    'validUntil',
  ],
  Policy: ['Policy.accountId', 'accountId', 'status', 'effectiveDate', 'expirationDate'],
  Quote: ['Quote.accountId', 'accountId', 'status', 'expirationDate'],
  Document: ['Document.entityId', 'entityId', 'entityType', 'name', 'category', 'createdAt'],
} as const;

async function relatedRows(model: keyof typeof indexes, accountId: string) {
  const [configKey, partition, ...columns] = indexes[model];
  const error = () => new Error('Missing duplicate review index for ' + configKey);
  const IndexName = resolveAccessIndex(parseAccessIndexes(process.env.ACCESS_INDEXES, error), configKey, {
    error,
  });
  const names = Object.fromEntries([partition, ...columns].map((field, i) => ['#f' + i, field]));
  const rows: Fields[] = [];
  let key: Fields | undefined;
  do {
    const page = await db.send(
      new QueryCommand({
        TableName: tableName(model),
        IndexName,
        KeyConditionExpression: '#f0 = :id',
        ExpressionAttributeValues: { ':id': accountId },
        ExpressionAttributeNames: names,
        ProjectionExpression: Object.keys(names).join(','),
        ExclusiveStartKey: key,
      }),
    );
    rows.push(...(page.Items ?? []));
    if (rows.length > 500) throw Error('Too many related records. Please review this account separately.');
    key = page.LastEvaluatedKey;
  } while (key);
  return rows;
}

function reviewIds(input: Fields, stored: Map<string, Row<Stored>>) {
  const ids = new Set<string>();
  if (input.op === 'summary' && Array.isArray(input.focus)) {
    for (const key of input.focus.slice(0, 2)) if (id(key)) ids.add(id(key));
  }
  const include = (rid: string) => {
    const raw = stored.get(rid)?.data.body;
    if (!raw) return;
    const review = JSON.parse(raw) as Review;
    if (input.op === 'summary' && review.status !== 'Pending') return;
    for (const a of [review.a, review.b, ...(review.group?.accounts ?? [])]) if (a.id) ids.add(a.id);
  };
  if (input.op === 'summary' && input.queue === true) for (const key of stored.keys()) include(key);
  if (['extend', 'group', 'decide', 'reopen'].includes(id(input.op))) {
    include(id(input.id));
    if (input.op === 'extend') ids.add(id(input.accountId));
    if (Array.isArray(input.items)) for (const item of input.items) include(id(object(item).id));
  }
  return ids;
}

async function directory(
  ctx: Context | null,
  details: Set<string>,
  accounts: Account[],
  relevant: Set<string>,
) {
  accounts.sort((a, b) => a.id.localeCompare(b.id));
  const contactByAccount = new Map<string, Fields[]>();
  const policies: Fields[] = [],
    quotes: Fields[] = [],
    documents: Fields[] = [];
  const relatedIds = accounts.filter((a) => relevant.has(a.id));
  if (relatedIds.length > 100)
    throw new Error('Too many linked accounts to verify. Ask the Owner to investigate.');
  for (let i = 0; i < relatedIds.length; i += 8) {
    await Promise.all(
      relatedIds.slice(i, i + 8).map(async (a) => {
        const contacts = await relatedRows('Contact', a.id);
        contactByAccount.set(
          a.id,
          contacts.sort((a, b) => string(a.id).localeCompare(string(b.id))),
        );
        if (!details.has(a.id)) return;
        const [p, q, d] = await Promise.all([
          relatedRows('Policy', a.id),
          relatedRows('Quote', a.id),
          relatedRows('Document', a.id),
        ]);
        policies.push(...p);
        quotes.push(...q);
        documents.push(...d);
      }),
    );
  }
  const baseline = new Map(accounts.map((a) => [a.id, a]));
  const allowed = new Set<string>();
  if (ctx) {
    await ctx.access.prefetchAccounts(relatedIds.map((a) => a.id));
    await Promise.all(
      relatedIds.map(async (a) => {
        if (await ctx.access.canAccount(a.id)) allowed.add(a.id);
      }),
    );
  }
  const empty = () => Object.fromEntries(categories.map((k) => [k, [] as string[]])) as Retention;
  const retention: NonNullable<Summary['retention']> = {
    asOf: new Date().toISOString(),
    included: ['Contacts', 'Policies', 'Quotes', 'Documents'],
    records: {},
    totals: Object.fromEntries(categories.map((k) => [k, 0])) as Record<keyof Retention, number>,
    contacts: {},
  };
  for (const a of accounts) {
    const related = contactByAccount.get(a.id) ?? [];
    const current = related.filter((c) => !c.validUntil);
    const c = current.find((x) => x.isPrimary) ?? current[0];
    if (c) {
      a.contactName = string(c.name);
      a.contactEmail = string(c.email);
      a.contactPhone = string(c.phone);
      a.contactType = string(c.type);
    }
    if (!details.has(a.id)) continue;
    const rel = empty();
    rel.Contacts = related.map((c) => [c.name, c.type, c.email, c.phone].filter(Boolean).join(' · '));
    retention.contacts![a.id] = related.map((c) => ({
      name: string(c.name),
      type: string(c.type),
      phone: string(c.phone),
      email: string(c.email),
      isPrimary: c.isPrimary === true,
      validUntil: string(c.validUntil),
    }));
    rel.Policies = policies
      .filter((p) => p.accountId === a.id)
      .map((p) => ['Policy', p.status, p.effectiveDate, p.expirationDate].join(' · '));
    rel.Quotes = quotes
      .filter((q) => q.accountId === a.id)
      .map((q) => ['Quote', q.status, q.expirationDate].join(' · '));
    rel.Documents = documents
      .filter((d) => d.entityType === 'ACCOUNT' && d.entityId === a.id)
      .map((d) => [d.name, d.category, string(d.createdAt).slice(0, 10)].join(' · '));
    retention.records[a.id] = rel;
    for (const k of categories) retention.totals[k] += rel[k].length;
    a.history = policyHistory(rel);
    a.retained = Object.fromEntries(categories.map((k) => [k, rel[k].length])) as Record<
      keyof Retention,
      number
    >;
    a.related = categories
      .filter((k) => rel[k].length)
      .map((k) => rel[k].length + ' ' + k)
      .join(' · ');
  }
  return { baseline, allowed, retention: details.size ? retention : undefined };
}

async function auditPage(ctx: Context, req: AuditRequest): Promise<AuditPage> {
  if (!ctx.access.admin) throw new AccessDenied();
  const meta = (await get<Meta>(stateKey))?.data;
  const before = req.before ?? (meta?.seq ?? 0) + 1;
  ensure(Number.isSafeInteger(before) && before > 0, 'Invalid audit cursor.');
  let seq = Math.min(before - 1, meta?.seq ?? 0);
  const filters =
    req.before === undefined && !req.export
      ? { actors: meta?.actors ?? [], actions: meta?.actions ?? [] }
      : undefined;
  const events: Audit[] = [];
  const query = string(req.query).trim().toLowerCase();
  const limit = req.export ? 100 : 30;
  let bytes = 0;
  const stop = Math.max(0, seq - 120);
  while (seq > stop) {
    const ids = Array.from({ length: Math.min(seq - stop, 40) }, (_, i) => auditKey(seq - i));
    const batch = await batchGet<Audit>(ids);
    for (const key of ids) {
      const event = batch.get(key)?.data;
      if (!event) throw new Error('Audit batch unavailable. Refresh and try again.');
      if (
        (!req.actor || req.actor === event.actor) &&
        (!req.action || req.action === event.action) &&
        (!query || JSON.stringify(event).toLowerCase().includes(query))
      ) {
        bytes += Buffer.byteLength(JSON.stringify(event));
        if (events.length >= limit || bytes > 2000000)
          return { events, nextBefore: seq + 1, pageBefore: before, filters };
        events.push(event);
      }
      seq--;
    }
  }
  return { events, filters, pageBefore: before, ...(seq > 0 ? { nextBefore: seq + 1 } : {}) };
}

// The SQLite engine is request-local. Only the CRM DynamoDB transaction
// can publish results. The conditional metadata version serializes identity
// changes, including two saves that both saw the same FEIN as unassigned.
// Always re-read the current account after looking up a candidate. An index
// hit by itself never authorizes the caller or establishes a duplicate.
async function readAccounts(ids: string[]) {
  const names = Object.fromEntries(unique(accountFields).map((field, i) => ['#c' + i, field]));
  const rows = await batchGetComplete<Fields>({
    table: tableName('Account'),
    send: (command) => db.send(command),
    keys: unique(ids).map((id) => ({ id })),
    read: {
      ConsistentRead: true,
      ExpressionAttributeNames: names,
      ProjectionExpression: Object.keys(names).join(','),
    },
    maxKeys: 720,
    attempts: 4,
    concurrency: 3,
    sizeError: () => new Error('Too many accounts in this case. Ask an Owner to review it.'),
    incompleteError: () => new Error('Duplicate check incomplete. Try again.'),
  });
  return rows.map(fromRecord);
}
async function loadCaseData(ctx: Context | null, input: Fields, meta: Meta, targets: Account[]) {
  const op = id(input.op);
  const focus = op === 'summary' && Array.isArray(input.focus) ? input.focus.slice(0, 2).map(id) : [];
  const search = [...targets];
  let current: Account | undefined;
  if (['check', 'report', 'propose', 'create', 'edit'].includes(op)) {
    const value = op === 'edit' ? object(input.values) : object(input.draft);
    if (id(value.id)) {
      current = (await readAccounts([id(value.id)]))[0];
      if (!current || !ctx || !(await ctx.access.canAccount(current.id))) throw new AccessDenied();
    }
    const lookup = fromRecord({ ...current, ...value });
    if (current && value.fein === maskFein(current.fein)) lookup.fein = current.fein;
    search.push(lookup);
  }
  const matched = await membersOf(unique(search.flatMap((a) => buckets(meta.secret, a, true))));
  const direct = unique([...focus, ...search.map((a) => a.id), id(input.compareId), id(input.accountId)]);
  const candidates = await readAccounts([...direct, ...matched]);
  const relevant = unique([
    ...direct,
    ...candidates.filter((b) => search.some((a) => detect(a, b))).map((a) => a.id),
  ]);
  const stored = new Map<string, Row<Stored>>();
  const load = async (keys: string[]) => {
    const missing = unique(keys).filter((key) => !stored.has(key));
    if (missing.length + stored.size > 240)
      throw new Error('Too many linked reviews for this operation. Investigate this group separately.');
    const batch = await rowsById<Stored>(missing.map(reviewKey));
    if (batch.size !== missing.length) throw Error('Incomplete review history. Please refresh.');
    for (const key of missing) stored.set(key, batch.get(reviewKey(key))!);
  };
  let nextBefore: number | undefined;
  if (op === 'summary' && ctx?.user === 'owner' && input.queue !== false) {
    const total = meta.count ?? 0;
    const before = typeof input.before === 'number' ? input.before : total + 1;
    ensure(Number.isSafeInteger(before) && before > 0, 'Invalid queue cursor.');
    const end = Math.min(total, before - 1);
    const keys = Array.from({ length: Math.min(20, end) }, (_, i) => slotKey(end - i));
    const slots = await rowsById<{ id: string }>(keys);
    ensure(slots.size === keys.length, 'Review history changed. Please reload.');
    await load(keys.map((k) => slots.get(k)!.data.id));
    if (end > keys.length) nextBefore = end - keys.length + 1;
  }
  const deciding = ['decide', 'reopen', 'group', 'extend'].includes(op);
  if (deciding)
    await load([
      id(input.id),
      ...(Array.isArray(input.items) ? input.items.map((v) => id(object(v).id)) : []),
    ]);
  // Only expand the graph for comparisons and Owner decisions. Ordinary
  // saves and account reads only require the history of their own candidates.
  const linked = () => unique([...stored.values()].flatMap((item) => caseAccounts(item.data)));
  let frontier = unique([...relevant, ...linked()]);
  const seen = new Set<string>();
  for (let depth = 0; frontier.length; depth++) {
    if (depth >= 12) throw new Error('Review links are too deep. Ask an Owner to investigate.');
    frontier.forEach((a) => seen.add(a));
    await load(await membersOf(frontier.map(membership)));
    if (!deciding && op !== 'summary') break;
    frontier = linked().filter((key) => !seen.has(key));
  }
  const detail = ctx?.user === 'owner' ? reviewIds(input, stored) : new Set<string>();
  const directoryIds = unique([...relevant, ...(op === 'summary' || deciding ? linked() : []), ...detail]);
  const known = new Map(candidates.map((a) => [a.id, a]));
  const more = await readAccounts(directoryIds.filter((key) => !known.has(key)));
  const selected = [...candidates, ...more];
  const records = await directory(ctx, detail, selected, new Set(directoryIds));
  return { records, stored, nextBefore };
}

async function session(ctx: Context | null, input: Fields, accountId?: string, targets: Account[] = []) {
  const prior = await get<Meta>(stateKey);
  if (!prior?.data.ready)
    throw new InputError('The CRM is preparing its duplicate index. Please try again shortly.');
  const meta = prior.data;
  const { records, stored, nextBefore } = await loadCaseData(ctx, input, meta, targets);
  const savedAt = new Date().toISOString();
  const writes: Write[] = [];
  let engineDb!: DatabaseSync;
  const store = new ReviewEngine(':memory:', {
    kind: 'hosted',
    baseline: records.baseline,
    retention: records.retention,
    actor: ctx?.access.actor ?? 'system',
    displayName: ctx?.name ?? 'Website intake',
    canRead: (key) => records.allowed.has(key),
    accountId,
    savedAt,
    restore(local) {
      engineDb = local;
      local.prepare('INSERT INTO metadata VALUES (1,?)').run(meta.secret);
      const insert = local.prepare('INSERT INTO reviews VALUES (?,?,?,?)');
      for (const { data: item } of [...stored.values()].sort(
        (a, b) => (a.data.order ?? 0) - (b.data.order ?? 0),
      )) {
        insert.run(item.id, item.pair, item.fingerprint, item.body);
      }
    },
  });
  async function changes(next?: Account, previous?: Account) {
    let count = meta.count ?? 0;
    const changes: Change[] = next
      ? links(next.id, previous ? buckets(meta.secret, previous) : [], buckets(meta.secret, next))
      : [];
    const after = engineDb.prepare('SELECT * FROM reviews ORDER BY rowid').all() as unknown as Stored[];
    for (const entry of after) {
      const old = stored.get(entry.id);
      if (old?.data.body !== entry.body || old.data.pair !== entry.pair) {
        entry.order = old?.data.order ?? ++count;
        if (!old) writes.push(put(row('DUPLICATE_INDEX', slotKey(entry.order), { id: entry.id })));
        changes.push(...links(entry.id, references(old?.data), references(entry)));
        writes.push(put(row('DUPLICATE_REVIEW', reviewKey(entry.id), { ...entry }, { previous: old }), old));
      }
    }
    writes.push(...(await indexWrites(changes)));
    const log = engineDb.prepare('SELECT * FROM audit ORDER BY seq').all();
    const actors = new Set(meta.actors),
      actions = new Set(meta.actions);
    let seq = meta.seq;
    for (const event of log) {
      if (event.onceKey) {
        const key = prefix + 'seen:' + event.onceKey;
        if (await get(key)) continue;
        writes.push(put(row('DUPLICATE_WARNING', key, { seq: seq + 1 })));
      }
      const { time, actor, role, action, subject } = event;
      const data = {
        seq: ++seq,
        time,
        actor,
        role,
        action,
        subject,
        detail: {
          ...JSON.parse(String(event.detail)),
          actorId: role === 'System' ? 'system' : ctx?.access.actor,
        },
      };
      writes.push(put(row('DUPLICATE_AUDIT', auditKey(seq), data)));
      actors.add(String(actor));
      actions.add(String(action));
    }
    if (!prior || writes.length) {
      writes.push(
        put(
          row(
            'DUPLICATE_STATE',
            stateKey,
            {
              count,
              seq,
              ready: true,
              secret: meta.secret,
              actors: [...actors].slice(-200).sort(),
              actions: [...actions].sort(),
            },
            { previous: prior },
          ),
          prior,
        ),
      );
    }
    return writes;
  }
  return { store, records, changes, savedAt, nextBefore };
}
const editable = new Set([
  'name',
  'legalName',
  'address',
  'city',
  'state',
  'zip',
  'fein',
  'unitCount',
  'notes',
  'currentAgent',
  'currentPolicyExpiration',
  'aiExtractionAppliedAt',
  'totalInsuredValue',
  ...attributes.filter((k) => k !== 'contactType'),
]);
const numbers = new Set(['unitCount', 'totalInsuredValue', 'annualRevenue', 'rentalPct', 'milesToCoast']);
const flags = new Set(['coastal', 'firewallsVerified']);
function editFields(input: Fields) {
  const patch: Fields = {};
  for (const [key, value] of Object.entries(input)) {
    if (key === 'id' || key === 'duplicateVersion') continue;
    ensure(editable.has(key), 'This field cannot be changed here.');
    if (key === 'aiExtractionAppliedAt')
      ensure(
        typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value)),
        'Invalid extraction time.',
      );
    if (value == null || value === '') {
      patch[key] = null;
      continue;
    }
    if (numbers.has(key))
      ensure(
        typeof value === 'number' &&
          Number.isFinite(value) &&
          value >= 0 &&
          (key !== 'unitCount' || (Number.isInteger(value) && value <= 2147483647)) &&
          (key !== 'rentalPct' || value <= 100),
        'Invalid number.',
      );
    else if (flags.has(key)) ensure(typeof value === 'boolean', 'Choose yes or no.');
    else
      ensure(
        typeof value === 'string' && value.length <= (key === 'notes' ? 10000 : key === 'name' ? 200 : 500),
        'Invalid field value.',
      );
    if (key === 'fein') ensure(!String(value).includes('•'), 'Enter the complete FEIN.');
    if (key === 'legalEntityType')
      ensure(
        [
          'CORPORATION',
          'INDIVIDUAL',
          'JOINT_VENTURE',
          'LLC',
          'NOT_FOR_PROFIT',
          'PARTNERSHIP',
          'SUBCHAPTER_S_CORP',
          'TRUST',
        ].includes(String(value)),
        'Invalid legal entity type.',
      );
    if (key === 'propertyType') ensure(!!normalizePropertyType(value), 'Choose a valid property type.');
    if (key === 'currentPolicyExpiration') ensure(validCalendarDate(String(value)), 'Invalid date.');
    patch[key] =
      key === 'propertyType'
        ? normalizePropertyType(value)
        : typeof value === 'string'
          ? value.trim()
          : value;
  }
  ensure(Object.keys(patch).length, 'Choose a field to change.');
  return patch;
}
function updateWrite(base: Account, patch: Fields, actor: string, at: string): Write {
  const names: Record<string, string> = { '#at': 'updatedAt', '#stage': 'stage' };
  const values: Fields = { ':old': base.updatedAt, ':stage': base.stage };
  const set = Object.entries({ ...patch, lastWriteBy: actor, updatedAt: at }).map(([k, v], i) => {
    names['#p' + i] = k;
    values[':p' + i] = v;
    return '#p' + i + ' = :p' + i;
  });
  return {
    Update: {
      TableName: tableName('Account'),
      Key: { id: base.id },
      UpdateExpression: 'SET ' + set.join(', '),
      ConditionExpression: '#at = :old AND #stage = :stage',
      ExpressionAttributeNames: names,
      ExpressionAttributeValues: values,
    },
  };
}
// Recheck the authorization that granted the edit at commit time. The account
// itself is already in this transaction, so fold its conditions into the update.
async function editGuards(ctx: Context, base: Account): Promise<Write[]> {
  if (ctx.access.admin) return [];
  const checks: Write[] = [absent('deleted-account:' + base.id)];
  if (await ctx.access.ownsAccount(base.id)) {
    checks.push({
      ConditionCheck: {
        TableName: table(),
        Key: { id: 'workflow:' + base.id },
        ConditionExpression: '#data.#owner = :actor',
        ExpressionAttributeNames: { '#data': 'data', '#owner': 'salespersonId' },
        ExpressionAttributeValues: { ':actor': ctx.access.actor },
      },
    });
  } else {
    const capability = await ctx.access.capabilityChecks(base.id, 'edit');
    checks.push(...capability.filter((c) => c.ConditionCheck?.TableName !== tableName('Account')));
  }
  return checks;
}

async function scanBatch(ctx: Context) {
  const stop = Date.now() + 6000;
  let added = 0,
    more = false,
    checked = 0;
  for (let i = 0; i < 40 && Date.now() < stop; i++) {
    const prior = await get<{ cursor?: string }>(scanKey);
    const page = await seeds(prior?.data.cursor);
    const targets = page.accounts;
    const tx = await session(ctx, { op: 'scan' }, undefined, targets);
    try {
      const result = tx.store.scanAccounts(
        ctx.user,
        false,
        targets.map((a) => a.id),
      );
      added += result.added;
      checked += targets.length;
      const limited = result.added === 12;
      const cursor = limited ? prior?.data.cursor : page.next;
      more = limited || !!cursor;
      const writes = await tx.changes();
      writes.push(put(row('DUPLICATE_INDEX', scanKey, { cursor }, { previous: prior }), prior));
      await commit(writes);
      if (!more || added >= 12) break;
    } finally {
      tx.store.close();
    }
  }
  return {
    added,
    message:
      added +
      (added === 1 ? ' new review pair. ' : ' new review pairs. ') +
      checked +
      ' accounts checked. ' +
      (more ? 'Scan again to continue.' : 'Scan complete.'),
  };
}

export async function processInquiry(pending: Row<{ id: string }>) {
  const account = (await readAccounts([pending.data.id]))[0];
  const tx = await session(null, { op: 'website' }, undefined, account ? [account] : []);
  try {
    const result = tx.store.scanAccounts('owner', true, account ? [account.id] : []);
    const writes = await tx.changes(account ? { ...account } : undefined);
    if (result.added < 12)
      writes.push({
        Delete: {
          TableName: table(),
          Key: { id: pending.id },
          ConditionExpression: '#v = :v',
          ExpressionAttributeNames: { '#v': 'version' },
          ExpressionAttributeValues: { ':v': pending.version },
        },
      });
    await commit(writes);
  } finally {
    tx.store.close();
  }
}

async function visibleFlags(ctx: Context, input: Fields) {
  const ids = unique(Array.isArray(input.ids) ? input.ids.map(id) : []);
  ensure(ids.length <= 100, 'Check up to 100 accounts at once.');
  const flagged = await rowsById<{ ids: string[] }>(ids.map(pendingKey));
  const matches = ids.filter((key) => flagged.get(pendingKey(key))?.data.ids.length);
  await ctx.access.prefetchAccounts(matches);
  return (
    await Promise.all(matches.map(async (key) => ((await ctx.access.canAccount(key)) ? key : '')))
  ).filter(Boolean);
}

// An edit from Front already has a guarded account write, ownership check,
// deletion check and link revision in its transaction. Use those together with
// the same reviewed index and audit writes as the CRM editor.
type FrontEdit = { updatedAt: string; writes: Write[] };
async function review(ctx: Context, input: Fields, front?: FrontEdit) {
  const op = id(input.op);
  if (op === 'audit') return auditPage(ctx, input as AuditRequest);
  if (op === 'flags') return visibleFlags(ctx, input);
  const owner = ctx.user === 'owner';
  if (
    ![
      'check',
      'summary',
      'propose',
      'report',
      'edit',
      'scan',
      'group',
      'reopen',
      'extend',
      'decide',
    ].includes(op)
  )
    throw new AccessDenied();
  if (!owner && ['scan', 'group', 'reopen', 'extend', 'decide'].includes(op)) throw new AccessDenied();
  if (op === 'scan') return scanBatch(ctx);
  const raw = object(input.draft);
  if (op === 'check' && raw.id === '' && input.session && !input.compareId) {
    const previous = await get<{ accountId: string; frontFingerprint?: string }>(
      'manual:' + ctx.access.actor + ':' + id(input.session),
    );
    if (previous && !previous.data.frontFingerprint) {
      await ctx.access.requireAccount(previous.data.accountId);
      return { recoveredId: previous.data.accountId, matches: [], changed: false, invalid: false, proof: '' };
    }
  }
  const tx = await session(ctx, input);
  let saved: Account | undefined, previous: Account | undefined;
  try {
    let response: unknown;
    let update: Write | undefined;
    let guards: Write[] = [];
    if (op === 'edit') {
      const values = object(input.values);
      const base = tx.records.baseline.get(id(values.id));
      if (!base || !tx.records.allowed.has(base.id)) throw new AccessDenied();
      ensure(base.version === values.duplicateVersion, 'This record changed. Reopen it before saving.');
      if (front) ensure(base.stage === 'LEAD' && base.updatedAt === front.updatedAt, 'This lead changed. Reopen it before saving.');
      const patch = editFields(values);
      await ctx.access.write('Account', 'update', { id: base.id, ...patch });
      const draft = { ...base, attributes: { ...base.attributes } };
      for (const k of attributes)
        if (Object.hasOwn(patch, k)) draft.attributes[k] = patch[k] as string | number | boolean | null;
      for (const k of keys) if (Object.hasOwn(patch, k)) draft[k] = string(patch[k]);
      const result = tx.store.run(ctx.user, {
        op: 'save',
        draft,
        proof: id(input.proof),
        channel: 'Account edit',
        requestId: id(input.requestId),
      }) as Result;
      if (!result.blocked && result.id) {
        if (Object.hasOwn(patch, 'fein')) patch.fein = normalizedFein(draft.fein) || null;
        saved = draft;
        previous = base;
        if (!front) {
          guards = await editGuards(ctx, base);
          update = updateWrite(base, patch, ctx.access.actor, tx.savedAt);
        }
      }
      response = result;
    } else {
      response = tx.store.run(ctx.user, input as Request);
      if (op === 'summary') return { ...(response as Summary), nextBefore: tx.nextBefore };
    }
    const writes = await tx.changes(saved, previous);
    if (saved && previous && /website/i.test(saved.source)) {
      const old = await get(webKey(saved.id));
      writes.push(put(row('DUPLICATE_INTAKE', webKey(saved.id), { id: saved.id }, { previous: old }), old));
    }
    if (saved && front) writes.push(...front.writes);
    if (update) writes.push(...guards, update);
    await commit(writes);
    return response;
  } finally {
    tx.store.close();
  }
}

export async function commitFrontEdit(
  identity: Identity, request: RoleRequest | undefined, accountId: string, updatedAt: string,
  fields: Fields, check: Fields, writes: Write[],
) {
  const result = await review(context(identity, request), {
    op: 'edit', values: { ...fields, id: accountId, duplicateVersion: Date.parse(updatedAt) },
    proof: id(check.proof), requestId: id(check.requestId) || crypto.randomUUID(),
  }, { writes, updatedAt }) as Result;
  if (result.blocked || !result.id) throw new InputError(result.message);
}

export async function duplicateOperation(
  identity: Identity,
  request: RoleRequest | undefined,
  input: Fields,
) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await review(context(identity, request), input);
    } catch (e) {
      if (attempt > 1 || !conflict(e)) throw e;
    }
  }
}

// Create from the validated CRM fields. The browser cannot substitute a
// different name or address in its duplicate check to bypass a warning.
export async function duplicateCreate(
  identity: Identity,
  request: RoleRequest | undefined,
  account: Fields,
  accountId: string,
  requestId: string,
  check: Fields,
) {
  const ctx = context(identity, request);
  if (account.currentPolicyExpiration)
    ensure(validCalendarDate(String(account.currentPolicyExpiration)), 'Invalid date.');
  const submitted = object(check.draft);
  const draft = fromRecord({
    ...account,
    id: '',
    fein: submitted.fein,
    contactName: submitted.contactName,
    contactEmail: submitted.contactEmail,
    contactPhone: submitted.contactPhone,
  });
  draft.version = 0;
  const tx = await session(ctx, { op: 'create', draft }, accountId);
  try {
    const checked = tx.store.run(ctx.user, {
      op: 'save',
      draft,
      requestId,
      channel: 'New lead',
      proof: id(check.proof),
    }) as Result;
    const writes = await tx.changes(checked.blocked || !checked.id ? undefined : { ...draft, id: accountId });
    if (checked.blocked || !checked.id) {
      await commit(writes);
      throw new InputError(checked.message);
    }
    const fein = normalizedFein(draft.fein);
    if (fein) account.fein = fein;
    account.createdAt = tx.savedAt;
    account.updatedAt = tx.savedAt;
    return writes;
  } finally {
    tx.store.close();
  }
}
