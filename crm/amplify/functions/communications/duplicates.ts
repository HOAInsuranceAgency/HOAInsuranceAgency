import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { QueryCommand, ScanCommand } from '@aws-sdk/lib-dynamodb';
import { ReviewStore, InputError } from '../../../scripts/duplicate-preview/store';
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
  type Retention,
} from '../../../src/features/duplicates/model';
import { policyHistory } from '../../../src/features/duplicates/master';
import { normalizedFein } from '../../../../shared/duplicateRules';
import { normalizePropertyType } from '../../../../shared/propertyType';
import { AccountAccess } from '../crm-access/access';
import { activeRole, type RoleRequest } from '../crm-access/active-role';
import { type Identity, object, id, AccessDenied } from '../crm-access/policy';
import { duplicateStage, stagingApi, stagingAccounts } from '../crm-access/duplicate-stage';
import { db, get, put, row, batchGet, commit, conflict, type Row, type Write } from './store';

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
  if (!duplicateStage() || process.env.ACCOUNT_TABLE !== stagingAccounts || !role || !identity.sub)
    throw new AccessDenied();
  const access = new AccountAccess(identity, undefined, request);
  const email = identity.claims?.email;
  return { access, user: role.toLowerCase() as User, name: typeof email === 'string' ? email : access.actor };
}

// Staging has a small account book. Read every DynamoDB page consistently, never
// a list filtered down to the caller's visibility. Mask restricted hits afterwards.
async function scan(model: 'Account' | 'Contact' | 'Quote' | 'Document', columns: string[]) {
  const names = Object.fromEntries([...new Set(columns)].map((field, i) => ['#f' + i, field]));
  const rows: Fields[] = [];
  let key: Fields | undefined;
  do {
    const page = await db.send(
      new ScanCommand({
        TableName: model + '-' + stagingApi + '-NONE',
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
// The CRM role can query the policy relationship index. It cannot scan
// the policy table. Keep the fanout bounded and follow each page.
async function policyHistoryForAccounts(accounts: Account[]) {
  const policies: Fields[] = [];
  for (let start = 0; start < accounts.length; start += 8) {
    await Promise.all(
      accounts.slice(start, start + 8).map(async (account) => {
        let key: Fields | undefined;
        do {
          const page = await db.send(
            new QueryCommand({
              TableName: 'Policy-' + stagingApi + '-NONE',
              IndexName: 'gsi-Account.policies',
              KeyConditionExpression: 'accountId = :id',
              ExpressionAttributeValues: { ':id': account.id },
              ProjectionExpression: 'accountId, #status, effectiveDate, expirationDate',
              ExpressionAttributeNames: { '#status': 'status' },
              ExclusiveStartKey: key,
            }),
          );
          policies.push(...(page.Items ?? []));
          key = page.LastEvaluatedKey;
        } while (key);
      }),
    );
  }
  return policies;
}
async function directory(ctx: Context, details: boolean) {
  const [records, contacts, quotes, documents] = await Promise.all([
    scan('Account', accountFields),
    scan('Contact', ['accountId', 'name', 'email', 'phone', 'isPrimary', 'type', 'validUntil']),
    details ? scan('Quote', ['accountId', 'status', 'expirationDate']) : [],
    details ? scan('Document', ['entityType', 'entityId', 'name', 'category', 'createdAt']) : [],
  ]);
  const accounts = records.map(fromRecord);
  const policies = details ? await policyHistoryForAccounts(accounts) : [];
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
    if (!details) continue;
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
  return { baseline, allowed, retention: details ? retention : undefined };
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

// The SQLite engine is request-local. Only the staging DynamoDB transaction
// can publish results. The conditional metadata version serializes identity
// changes, including two saves that both saw the same FEIN as unassigned.
async function session(ctx: Context, details: boolean, accountId?: string) {
  const prior = await get<Meta>(stateKey);
  const meta: Meta = prior?.data ?? { secret: randomUUID(), ids: [], seq: 0, actors: [], actions: [] };
  const stored = new Map<string, Row<Stored>>();
  for (let i = 0; i < meta.ids.length; i += 80) {
    const items = await batchGet<Stored>(meta.ids.slice(i, i + 80).map(reviewKey));
    for (const record of items.values()) stored.set(record.data.id, record);
  }
  if (stored.size !== meta.ids.length) throw new Error('Incomplete review history. Please refresh.');
  const records = await directory(ctx, details);
  const savedAt = new Date().toISOString();
  const writes: Write[] = [];
  let engineDb!: DatabaseSync;
  const store = new ReviewStore(':memory:', {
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
    persist() {
      /* Deltas are committed below with the account and its receipt. */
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
        detail: { ...JSON.parse(String(event.detail)), actorId: ctx.access.actor },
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
    if (key === 'currentPolicyExpiration') ensure(/^\d{4}-\d{2}-\d{2}$/.test(String(value)), 'Invalid date.');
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
  const names: Record<string, string> = { '#at': 'updatedAt' };
  const values: Fields = { ':old': base.updatedAt };
  const set = Object.entries({ ...patch, lastWriteBy: actor, updatedAt: at }).map(([k, v], i) => {
    names['#p' + i] = k;
    values[':p' + i] = v;
    return '#p' + i + ' = :p' + i;
  });
  return {
    Update: {
      TableName: stagingAccounts,
      Key: { id: base.id },
      UpdateExpression: 'SET ' + set.join(', '),
      ConditionExpression: '#at = :old',
      ExpressionAttributeNames: names,
      ExpressionAttributeValues: values,
    },
  };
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
  const tx = await session(
    ctx,
    owner && ['summary', 'scan', 'group', 'extend', 'decide', 'reopen'].includes(op),
  );
  try {
    let response: unknown;
    let update: Write | undefined;
    if (op === 'edit') {
      const values = object(input.values);
      const base = tx.records.baseline.get(id(values.id));
      if (!base || !tx.records.allowed.has(base.id)) throw new AccessDenied();
      ensure(base.version === values.duplicateVersion, 'This record changed. Reopen it before saving.');
      const patch = editFields(values);
      await ctx.access.write('Account', 'update', { id: base.id, ...patch });
      const draft = { ...base };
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
        update = updateWrite(base, patch, ctx.access.actor, tx.savedAt);
      }
      response = result;
    } else if (op === 'scan') {
      response = tx.store.scanStaging(ctx.user, false);
    } else {
      if (op === 'summary' && owner) tx.store.scanStaging(ctx.user, true);
      response = tx.store.run(ctx.user, input as Request);
    }
    const writes = await tx.changes();
    if (update) writes.push(update);
    await commit(writes);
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
  const ctx = context(identity, request);
  for (let attempt = 0; ; attempt++) {
    try {
      return await review(ctx, input);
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
  const tx = await session(ctx, false, accountId);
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
