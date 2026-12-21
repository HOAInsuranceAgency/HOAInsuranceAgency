import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { QueryCommand, ScanCommand } from '@aws-sdk/lib-dynamodb';
import { ReviewEngine, InputError } from '../duplicates/review';
import {
  blank,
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
import { normalizedFein } from '../../../../shared/duplicateRules';
import { validCalendarDate } from '../../../../shared/renewalPolicy';
import { normalizePropertyType } from '../../../../shared/propertyType';
import { AccountAccess, tableName } from '../crm-access/access';
import { activeRole, type RoleRequest } from '../crm-access/active-role';
import { type Identity, id, AccessDenied } from '../crm-access/policy';
import { object } from '../api-input';
import { assertPreviewRead } from '../migration-readonly';
import { db, get, put, row, batchGet, commit, conflict, table, absent, type Row, type Write } from './store';

type Fields = Record<string, unknown>;
type Meta = { secret: string; ids: string[]; seq: number; actors: string[]; actions: string[] };
type Stored = { id: string; pair: string; fingerprint: string; body: string };
type Context = { access: AccountAccess; user: User; name: string };
const prefix = 'duplicate-review:v1:';
const stateKey = prefix + 'state';
const reviewKey = (key: string) => prefix + 'case:' + key;
const auditKey = (seq: number) => prefix + 'audit:' + seq;
const ensure = (ok: unknown, message: string) => {
  if (!ok) throw new InputError(message);
};
const string = (v: unknown) => (v == null ? '' : String(v));
const ts = (v: unknown) => Date.parse(string(v)) || 1;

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

// Match the whole book consistently, independent of the caller. Never use
// a list filtered down to the caller's visibility. Mask restricted hits afterwards.
async function scan(model: 'Account' | 'Contact', columns: string[]) {
  const names = Object.fromEntries([...new Set(columns)].map((field, i) => ['#f' + i, field]));
  const rows: Fields[] = [];
  let key: Fields | undefined;
  do {
    const page = await db.send(
      new ScanCommand({
        TableName: tableName(model),
        ConsistentRead: true,
        ExclusiveStartKey: key,
        ExpressionAttributeNames: names,
        ProjectionExpression: Object.keys(names).join(','),
      }),
    );
    rows.push(...(page.Items ?? []));
    key = page.LastEvaluatedKey;
  } while (key);
  return rows;
}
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
export function fromRecord(value: Fields) {
  const a = blank();
  for (const k of keys) a[k] = string(value[k]);
  a.id = string(value.id);
  a.stage = value.stage === 'CLIENT' ? 'CLIENT' : 'LEAD';
  a.type = value.type === 'PERSONAL' || value.type === 'COMMERCIAL_OTHER' ? value.type : 'ASSOCIATION';
  a.createdAt = string(value.createdAt);
  a.updatedAt = string(value.updatedAt);
  a.version = ts(a.updatedAt);
  a.source = string(value.source || value.leadSource || 'CRM');
  a.fein = normalizedFein(a.fein) ?? a.fein;
  a.attributes = Object.fromEntries(attributes.filter((k) => value[k] != null).map((k) => [k, value[k]]));
  return a;
}
// Use the existing account relationship indexes and only fetch the records
// being reviewed. In particular, never scan the document or policy tables.
const indexes = {
  Policy: ['gsi-Account.policies', 'accountId', 'status', 'effectiveDate', 'expirationDate'],
  Quote: ['gsi-Account.quotes', 'accountId', 'status', 'expirationDate'],
  Document: ['documentsByEntityId', 'entityId', 'entityType', 'name', 'category', 'createdAt'],
} as const;

async function relatedRows(model: keyof typeof indexes, accountId: string) {
  const [IndexName, partition, ...columns] = indexes[model];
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

async function directory(ctx: Context, details: Set<string>) {
  const [records, contacts] = await Promise.all([
    scan('Account', accountFields),
    scan('Contact', ['id', 'accountId', 'name', 'email', 'phone', 'isPrimary', 'type', 'validUntil']),
  ]);
  // DynamoDB scan order can change between checking and saving a draft.
  contacts.sort((a, b) => string(a.id).localeCompare(string(b.id)));
  const accounts = records.map(fromRecord).sort((a, b) => a.id.localeCompare(b.id));
  const policies: Fields[] = [],
    quotes: Fields[] = [],
    documents: Fields[] = [];
  const relatedIds = accounts.filter((a) => details.has(a.id));
  for (let i = 0; i < relatedIds.length; i += 4) {
    await Promise.all(
      relatedIds.slice(i, i + 4).map(async (a) => {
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
  await ctx.access.prefetchAccounts([...baseline.keys()]);
  const allowed = new Set<string>();
  await Promise.all(
    accounts.map(async (a) => {
      if (await ctx.access.canAccount(a.id)) allowed.add(a.id);
    }),
  );
  const empty = () => Object.fromEntries(categories.map((k) => [k, [] as string[]])) as Retention;
  const retention: NonNullable<Summary['retention']> = {
    asOf: new Date().toISOString(),
    included: ['Contacts', 'Policies', 'Quotes', 'Documents'],
    records: {},
    totals: Object.fromEntries(categories.map((k) => [k, 0])) as Record<keyof Retention, number>,
    contacts: {},
  };
  for (const a of accounts) {
    const related = contacts.filter((c) => c.accountId === a.id);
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
  while (seq > 0) {
    const ids = Array.from({ length: Math.min(seq, 40) }, (_, i) => auditKey(seq - i));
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
        if (events.length >= limit || bytes > 2000000) return { events, nextBefore: seq + 1, filters };
        events.push(event);
      }
      seq--;
    }
  }
  return { events, filters };
}

// The SQLite engine is request-local. Only the CRM DynamoDB transaction
// can publish results. The conditional metadata version serializes identity
// changes, including two saves that both saw the same FEIN as unassigned.
async function session(ctx: Context, input: Fields, accountId?: string) {
  const prior = await get<Meta>(stateKey);
  const meta: Meta = prior?.data ?? { secret: randomUUID(), ids: [], seq: 0, actors: [], actions: [] };
  const stored = new Map<string, Row<Stored>>();
  for (let i = 0; i < meta.ids.length; i += 80) {
    const items = await batchGet<Stored>(meta.ids.slice(i, i + 80).map(reviewKey));
    for (const record of items.values()) stored.set(record.data.id, record);
  }
  if (stored.size !== meta.ids.length) throw new Error('Incomplete review history. Please refresh.');
  const records = await directory(ctx, ctx.user === 'owner' ? reviewIds(input, stored) : new Set());
  const savedAt = new Date().toISOString();
  const writes: Write[] = [];
  let engineDb!: DatabaseSync;
  const store = new ReviewEngine(':memory:', {
    kind: 'hosted',
    baseline: records.baseline,
    retention: records.retention,
    actor: ctx.access.actor,
    displayName: ctx.name,
    canRead: (key) => records.allowed.has(key),
    accountId,
    savedAt,
    restore(local) {
      engineDb = local;
      local.prepare('INSERT INTO metadata VALUES (1,?)').run(meta.secret);
      const insert = local.prepare('INSERT INTO reviews VALUES (?,?,?,?)');
      for (const key of meta.ids) {
        const item = stored.get(key)!.data;
        insert.run(item.id, item.pair, item.fingerprint, item.body);
      }
    },
  });
  async function changes() {
    const ids: string[] = [];
    const after = engineDb.prepare('SELECT * FROM reviews ORDER BY rowid').all() as unknown as Stored[];
    for (const entry of after) {
      const old = stored.get(entry.id);
      ids.push(entry.id);
      if (old?.data.body !== entry.body || old.data.pair !== entry.pair) {
        writes.push(put(row('DUPLICATE_REVIEW', reviewKey(entry.id), { ...entry }, { previous: old }), old));
      }
    }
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
          actorId: role === 'System' ? 'system' : ctx.access.actor,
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
            { ids, seq, secret: meta.secret, actors: [...actors].sort(), actions: [...actions].sort() },
            { previous: prior },
          ),
          prior,
        ),
      );
    }
    return writes;
  }
  return { store, records, changes, savedAt };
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

async function review(ctx: Context, input: Fields) {
  const op = id(input.op);
  if (op === 'audit') return auditPage(ctx, input as AuditRequest);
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
  let newWebsitePairs = 0;
  try {
    let response: unknown;
    let update: Write | undefined;
    let guards: Write[] = [];
    if (op === 'edit') {
      const values = object(input.values);
      const base = tx.records.baseline.get(id(values.id));
      if (!base || !tx.records.allowed.has(base.id)) throw new AccessDenied();
      ensure(base.version === values.duplicateVersion, 'This record changed. Reopen it before saving.');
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
        guards = await editGuards(ctx, base);
        update = updateWrite(base, patch, ctx.access.actor, tx.savedAt);
      }
      response = result;
    } else if (op === 'scan') {
      response = tx.store.scanAccounts(ctx.user, false);
    } else {
      if (op === 'summary' && owner) newWebsitePairs = tx.store.scanAccounts(ctx.user, true).added;
      response = tx.store.run(ctx.user, input as Request);
    }
    const writes = await tx.changes();
    if (update) writes.push(...guards, update);
    await commit(writes);
    if (newWebsitePairs && input.queue === true) {
      // The first queue load may have discovered new web inquiries after the relationship queries ran.
      const fresh = await session(ctx, input);
      try {
        return fresh.store.run(ctx.user, { op: 'summary' });
      } finally {
        fresh.store.close();
      }
    }
    return response;
  } finally {
    tx.store.close();
  }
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
  const tx = await session(ctx, {}, accountId);
  try {
    const checked = tx.store.run(ctx.user, {
      op: 'save',
      draft,
      requestId,
      channel: 'New lead',
      proof: id(check.proof),
    }) as Result;
    const writes = await tx.changes();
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
