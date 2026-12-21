import {
  backfillDuplicates,
  runDuplicateMaintenance,
} from '../../amplify/functions/communications/duplicateMaintenance';
import { stateKey, auditKey, webKey } from '../../amplify/functions/communications/duplicateIndex';
import { duplicateBuckets, detect } from '../../../shared/duplicateRules';
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  duplicateOperation,
  duplicateCreate,
  fromRecord,
} from '../../amplify/functions/communications/duplicates';
import { db, commit, type Write } from '../../amplify/functions/communications/store';
import { db as accessDb } from '../../amplify/functions/crm-access/access';
const testApi = 'fictional-api',
  testAccounts = 'Account-fictional-api-NONE';
import { handler as authorize } from '../../amplify/functions/crm-access/handler';
import type { AuditPage, Check, Result, Summary } from '../../src/features/duplicates/model';

const owner = { sub: 'fictional-reviewer', groups: ['OWNER', 'STAFF'] },
  admin = { sub: 'fictional-admin', groups: ['ADMIN'] },
  staff = { sub: 'fictional-staff', groups: ['STAFF'] };
const stamp = '2026-01-02T00:00:00Z';
type Item = Record<string, any>;
const example = {
  id: 'example-a',
  name: 'Quills Reach HOA',
  address: '18 Bayview Road',
  city: 'Testville',
  state: 'RI',
  source: 'Phone',
  stage: 'CLIENT',
  type: 'ASSOCIATION',
  fein: '000009326',
  updatedAt: stamp,
};
function local(t: TestContext) {
  const env = { ...process.env };
  const table = 'Communication-' + testApi + '-NONE';
  delete process.env.ACCESS_INDEXES;
  Object.assign(process.env, {
    CRM_LIVE_ENDPOINT: '',
    ACCESS_API_ID: testApi,
    CONTACT_ACCOUNT_INDEX: 'contactsByAccount',
    LEAD_DELETION_POLICY_INDEX: 'gsi-Account.policies',
    DASHBOARD_QUOTE_ACCOUNT_INDEX: 'gsi-Account.quotes',
    DOCUMENT_ENTITY_INDEX: 'configured-document-index',
    ACCOUNT_TABLE: testAccounts,
    COMMUNICATION_TABLE: table,
    ACTIVITY_TABLE: 'fictional-activities',
    HOA_MIGRATION_PREVIEW: 'false',
  });
  t.after(() => {
    process.env = env;
  });
  const accounts = new Map<string, Item>([[example.id, { ...example }]]);
  const data = new Map<string, Item>();
  const queries: string[] = [];
  let scans = 0;
  const hook: { beforeWrite?: () => void; failContacts?: string } = {};
  // Only a local mock is used. Check conditions against the entire pre-transaction state.
  const send = async (cmd: any) => {
    const p = cmd.input;
    if (cmd.constructor.name === 'QueryCommand') {
      const key = p.ExpressionAttributeValues[':id'];
      if (p.TableName === table) {
        assert.equal(p.IndexName, 'kind');
        const pending = [...data.values()]
          .filter(
            (r) => r.kind === 'DUPLICATE_INTAKE' && (!p.ExclusiveStartKey || r.id > p.ExclusiveStartKey.id),
          )
          .sort((a, b) => a.id.localeCompare(b.id));
        const items = pending.slice(0, p.Limit);
        return {
          Items: items,
          LastEvaluatedKey:
            items.length < pending.length ? { kind: 'DUPLICATE_INTAKE', id: items.at(-1)!.id } : undefined,
        };
      }
      if (p.TableName === 'Contact-' + testApi + '-NONE') {
        assert.equal(p.IndexName, 'contactsByAccount');
        if (hook.failContacts && hook.failContacts === key) throw Error('Simulated lookup outage');
        return { Items: [] };
      }
      queries.push(key);
      if (p.TableName === 'Document-' + testApi + '-NONE') {
        assert.equal(p.IndexName, 'configured-document-index');
        return {
          Items: [
            { entityType: 'ACCOUNT', entityId: key, name: 'Example filing' },
            { entityType: 'POLICY', entityId: key, name: 'Wrong parent' },
          ],
        };
      }
      if (p.TableName === 'Quote-' + testApi + '-NONE') {
        assert.equal(p.IndexName, 'gsi-Account.quotes');
        return { Items: [] };
      }
      assert.equal(p.TableName, 'Policy-' + testApi + '-NONE');
      assert.equal(p.IndexName, 'gsi-Account.policies');
      if (p.ExpressionAttributeValues[':id'] !== example.id) return { Items: [] };
      return p.ExclusiveStartKey
        ? {
            Items: [
              {
                accountId: example.id,
                status: 'ACTIVE',
                effectiveDate: '2026-01-01',
                expirationDate: '2027-01-01',
              },
            ],
          }
        : { Items: [], LastEvaluatedKey: { id: 'next' } };
    }
    if (cmd.constructor.name === 'ScanCommand') {
      scans++;
      assert.equal(p.TableName, testAccounts);
      assert.equal(p.Limit, 6);
      assert.ok(p.TableName.endsWith('-' + testApi + '-NONE'));
      if (p.TableName !== testAccounts) return { Items: [] };
      if (!p.ExclusiveStartKey) return { Items: [], LastEvaluatedKey: { id: 'cursor' } };
      return { Items: structuredClone([...accounts.values()]) };
    }
    if (cmd.constructor.name === 'GetCommand')
      return { Item: structuredClone((p.TableName === table ? data : accounts).get(p.Key.id)) };
    if (cmd.constructor.name === 'BatchGetCommand') {
      const name = Object.keys(p.RequestItems)[0];
      const keys = p.RequestItems[name].Keys;
      const records = name === testAccounts ? accounts : data;
      return {
        Responses: { [name]: structuredClone(keys.map((k: Item) => records.get(k.id)).filter(Boolean)) },
      };
    }
    assert.equal(cmd.constructor.name, 'TransactWriteCommand');
    hook.beforeWrite?.();
    for (const { Put, Update, ConditionCheck, Delete } of p.TransactItems) {
      if (Delete) {
        assert.equal(data.get(Delete.Key.id)?.version, Delete.ExpressionAttributeValues[':v']);
        continue;
      }
      if (ConditionCheck) {
        assert.equal(ConditionCheck.TableName, table);
        const old = data.get(ConditionCheck.Key.id);
        if (
          ConditionCheck.ConditionExpression === 'attribute_not_exists(id)'
            ? !!old
            : old?.data.salespersonId !== ConditionCheck.ExpressionAttributeValues[':actor']
        )
          throw Object.assign(new Error('Conflict'), { name: 'ConditionalCheckFailedException' });
        continue;
      }
      if (Put) {
        const target = Put.TableName === testAccounts ? accounts : data;
        const old = target.get(Put.Item.id);
        if (
          old?.version !== Put.ExpressionAttributeValues?.[':v'] ||
          (old && Put.ConditionExpression.includes('attribute_not_exists'))
        )
          throw Object.assign(new Error('Conflict'), { name: 'ConditionalCheckFailedException' });
      } else {
        assert.equal(Update.TableName, testAccounts);
        assert.equal(accounts.get(Update.Key.id)?.updatedAt, Update.ExpressionAttributeValues[':old']);
      }
    }
    for (const { Put, Update, Delete } of p.TransactItems) {
      if (Delete) {
        data.delete(Delete.Key.id);
        continue;
      }
      if (Put) (Put.TableName === testAccounts ? accounts : data).set(Put.Item.id, structuredClone(Put.Item));
      else if (Update)
        for (const [key, field] of Object.entries(Update.ExpressionAttributeNames))
          if (key.startsWith('#p'))
            accounts.get(Update.Key.id)![String(field)] =
              Update.ExpressionAttributeValues[':p' + key.slice(2)];
    }
    return {};
  };
  t.mock.method(db, 'send', send);
  t.mock.method(accessDb, 'send', send);
  return { accounts, data, table, hook, queries, scans: () => scans };
}
const run = async <T>(input: Item, who = owner) => (await duplicateOperation(who, undefined, input)) as T;
test('Account table binding, active role and assignment protect review detail, audit and FEIN writes', async (t) => {
  const { accounts } = local(t);
  await backfillDuplicates(Infinity);
  const draft = fromRecord({ name: 'Restricted example', fein: '00-0009326' });
  const check = await run<Check>({ op: 'check', draft }, staff);
  assert.equal(check.matches[0].reason, 'fein');
  assert.equal(check.matches[0].record, undefined);
  assert.doesNotMatch(JSON.stringify(check), /Quills|example-a/);
  for (const op of ['scan', 'group', 'decide', 'extend', 'reopen', 'merge'])
    await assert.rejects(run({ op }, admin));
  await assert.rejects(run({ op: 'audit' }, staff));
  await assert.rejects(duplicateOperation(owner, { headers: { 'x-crm-role': 'STAFF' } }, { op: 'scan' }));
  await assert.rejects(
    authorize({
      mode: 'write',
      model: 'Account',
      operation: 'update',
      identity: owner,
      arguments: { input: { id: example.id, fein: '000009326' } },
    }),
    /duplicate-checked/,
  );
  assert.equal(accounts.size, 1);
  process.env.ACCESS_API_ID = 'different-api';
  await assert.rejects(run({ op: 'summary' }));
});
test('FEIN check and manual creation use authoritative data, an atomic receipt and one winning transaction', async (t) => {
  const { accounts, table, data } = local(t);
  await backfillDuplicates(Infinity);
  const requestId = randomUUID();
  const fields = {
    name: 'Fictional Ashcrest Circle',
    type: 'ASSOCIATION',
    stage: 'LEAD',
    leadSource: 'PHONE',
  };
  const checked = { draft: { ...fields, fein: '00-0085427' } };
  const prepare = async (key: string, req: string) => {
    const account = { ...fields, id: key };
    const writes = await duplicateCreate(owner, undefined, account, key, req, checked);
    return [
      ...writes,
      { Put: { TableName: testAccounts, Item: account, ConditionExpression: 'attribute_not_exists(id)' } },
      {
        Put: {
          TableName: table,
          Item: { id: 'manual:' + owner.sub + ':' + req, data: { accountId: key } },
          ConditionExpression: 'attribute_not_exists(id)',
        },
      },
    ] as Write[];
  };
  const [one, two] = await Promise.all([prepare('one', requestId), prepare('two', randomUUID())]);
  await commit(one);
  await assert.rejects(commit(two), /Conflict/);
  assert.equal(accounts.get('one')!.fein, '000085427');
  const retry = await run<Check>({ op: 'check', draft: fromRecord(checked.draft), session: requestId });
  assert.equal(retry.recoveredId, 'one');
  assert.equal(retry.matches.length, 0);
  await assert.rejects(prepare('three', randomUUID()), /FEIN/);
  const summary = await run<Summary>({ op: 'summary' });
  assert.equal(summary.reviews.filter((x) => x.reason === 'fein').length, 1);
  assert.equal(accounts.size, 2);
  assert.ok(!('audit' in summary));
  assert.doesNotMatch(JSON.stringify([...data.values()]), /000085427|00-0085427/);
  const audit = await run<AuditPage>({ op: 'audit' }, admin);
  assert.ok(
    audit.events.some((e) => e.action === 'Duplicate FEIN blocked' && e.detail.actorId === owner.sub),
  );
});
test('CRM edits require current proof and version, protect FEIN and retain audit history across requests', async (t) => {
  const { accounts } = local(t);
  const b = {
    ...example,
    id: 'example-b',
    name: 'Fictional North Cove',
    address: '9 Somewhere Lane',
    fein: '',
  };
  accounts.set(b.id, b);
  await backfillDuplicates(Infinity);
  const edit = (patch: Item, proof?: string) =>
    run<Result>({
      op: 'edit',
      values: { id: b.id, duplicateVersion: Date.parse(stamp), ...patch },
      requestId: randomUUID(),
      proof,
    });
  await assert.rejects(edit({ currentPolicyExpiration: '2027-02-29' }), /Invalid date/);
  const collision = await edit({ fein: '00-0009326' });
  assert.equal(collision.blocked, true);
  assert.equal(b.fein, '');
  const name = 'Quills Rech HOA';
  assert.equal((await edit({ name })).blocked, true);
  const draft = fromRecord({ ...b, name });
  const check = await run<Check>({ op: 'check', draft });
  assert.equal(check.matches[0].reason, 'name');
  const saved = await edit({ name }, check.proof);
  assert.equal(saved.id, b.id);
  assert.equal(b.name, name);
  await assert.rejects(edit({ name: 'Stale' }), /changed/);
  const log = await run<AuditPage>({ op: 'audit', query: 'Saved separately' });
  assert.equal(log.events.length, 1);
});
test('Owner scans, draft, decision, reopening and audit survive new sessions without modifying accounts', async (t) => {
  const { accounts } = local(t);
  const b = {
    ...example,
    id: 'example-b',
    stage: 'LEAD',
    name: 'Quills Rech HOA',
    fein: '',
    address: '18 Bayveiw Rd',
  };
  accounts.set(b.id, b);
  await backfillDuplicates(Infinity);
  const before = structuredClone(accounts);
  await run({ op: 'scan' });
  const summary = () => run<Summary>({ op: 'summary', queue: true });
  const first = await summary();
  assert.equal(first.retention?.records[example.id].Policies.length, 1);
  const pair = first.reviews[0];
  assert.ok(pair);
  await run({
    op: 'decide',
    id: pair.id,
    version: pair.version,
    status: 'Save draft',
    plan: pair.plan,
    note: 'Review field choices',
  });
  const draft = (await summary()).reviews[0];
  assert.ok(draft.draft);
  await run({
    op: 'decide',
    id: draft.id,
    version: draft.version,
    status: 'False positive',
    plan: draft.plan,
    note: 'Distinct fictional examples',
  });
  const done = (await summary()).reviews[0];
  assert.equal(done.status, 'False positive');
  assert.equal((await run<{ added: number }>({ op: 'scan' })).added, 0);
  await run({ op: 'reopen', id: done.id, version: done.version, note: 'More evidence' });
  assert.ok((await summary()).reviews.some((x) => x.status === 'Pending'));
  await assert.rejects(run({ op: 'merge' }));
  const log = await run<AuditPage>({ op: 'audit' });
  assert.ok(log.events.some((x) => x.action === 'Owner decision reopened'));
  assert.deepEqual(accounts, before);
});

test('the CRM mutation accepts a reviewed lead, preserves its receipt, and refuses a mismatched warning or FEIN', async (t) => {
  const { accounts } = local(t);
  await backfillDuplicates(Infinity);
  const { handler } = await import('../../amplify/functions/communications/handler');
  const submit = async (operation: string, input: Item) => {
    const args = { operation, input: JSON.stringify(input) };
    await authorize({ mode: 'custom-pre', field: 'communicationWrite', identity: owner, arguments: args });
    return (await handler({
      identity: owner as unknown as NonNullable<Parameters<typeof handler>[0]['identity']>,
      arguments: args,
    })) as Item;
  };
  const fields = { name: 'Quills Rech HOA', type: 'ASSOCIATION', leadSource: 'PHONE' };
  const draft = fromRecord(fields);
  const requestId = randomUUID();
  const checked = await submit('duplicateReview', { op: 'check', draft, session: requestId });
  assert.equal(checked.ok, true, checked.error);
  assert.equal(checked.result.matches[0].reason, 'name');
  const unsafe = await submit('createLead', { fields, requestId, duplicateCheck: { draft, proof: 'stale' } });
  assert.equal(unsafe.ok, false);
  assert.match(unsafe.error, /confirm/);
  const duplicateCheck = { draft, proof: checked.result.proof };
  const created = await submit('createLead', { fields, requestId, duplicateCheck });
  assert.equal(created.ok, true, created.error);
  assert.equal(accounts.get(created.id)?.name, fields.name);
  assert.equal((await submit('createLead', { fields, requestId, duplicateCheck })).id, created.id);
  const blocked = await submit('createLead', {
    fields,
    requestId: randomUUID(),
    duplicateCheck: { draft: { ...draft, fein: example.fein } },
  });
  assert.equal(blocked.ok, false);
  assert.match(blocked.error, /FEIN/);
  assert.equal(accounts.size, 2);
  const denied = await submit('duplicateReview', { op: 'merge' });
  assert.equal(denied.ok, false);
});

test('website matches surface for Owner review once, without changing the submitted account', async (t) => {
  const { accounts, queries, scans, data } = local(t);
  accounts.set('unrelated', {
    ...example,
    id: 'unrelated',
    name: 'Fictional Alpine Springs',
    address: '85 Unrelated Street',
    fein: '',
  });
  accounts.set('inquiry', { ...example, id: 'inquiry', stage: 'LEAD', source: 'website-quote', fein: '' });
  const before = structuredClone(accounts);
  await backfillDuplicates(Infinity);
  const pages = scans();
  const size = data.size;
  assert.equal((await run<Summary>({ op: 'summary' })).reviews.length, 0);
  assert.equal(data.size, size);
  assert.equal((await run<Summary>({ op: 'summary' }, admin)).reviews.length, 0);
  await runDuplicateMaintenance(Infinity);
  await runDuplicateMaintenance(Infinity);
  assert.equal(scans(), pages);
  assert.equal(queries.length, 0);
  const first = await run<Summary>({ op: 'summary', queue: true });
  assert.deepEqual(new Set(queries), new Set([example.id, 'inquiry']));
  assert.equal(first.retention?.records[example.id].Documents.length, 1);
  assert.match(first.retention?.records[example.id].Documents[0] ?? '', /Example filing/);
  queries.length = 0;
  assert.equal(first.reviews.length, 1);
  assert.equal(first.reviews[0].submittedBy, 'Website intake');
  assert.equal((await run<Summary>({ op: 'summary' })).reviews.length, 1);
  await run<Summary>({ op: 'summary', queue: true, focus: [example.id] }, staff);
  assert.equal(queries.length, 0);
  assert.deepEqual(accounts, before);
});

test('an assignment change during an edit prevents both the account write and its audit receipt', async (t) => {
  const { accounts, data, hook } = local(t);
  await backfillDuplicates(Infinity);
  const initial = data.size;
  const key = 'workflow:' + example.id;
  const assign = (salespersonId: string) => data.set(key, { id: key, data: { salespersonId } });
  assign(staff.sub);
  const edit = () =>
    run<Result>(
      {
        op: 'edit',
        values: { id: example.id, notes: 'Revised note', duplicateVersion: Date.parse(stamp) },
        requestId: randomUUID(),
      },
      staff,
    );
  hook.beforeWrite = () => {
    assign('another-staff-member');
  };
  await assert.rejects(edit(), /denied|unauthorized|access|permission/i);
  assert.deepEqual(accounts.get(example.id), example);
  assert.equal(data.size, initial + 1);
  hook.beforeWrite = undefined;
  assign(staff.sub);
  assert.equal((await edit()).id, example.id);
  assert.equal(accounts.get(example.id)?.notes, 'Revised note');
});
test('a database page returning the same matches in reverse order keeps the confirmation valid', async (t) => {
  const { accounts } = local(t);
  accounts.set('example-b', { ...example, id: 'example-b', fein: '' });
  await backfillDuplicates(Infinity);
  const draft = fromRecord({ name: 'Quills Rech HOA', leadSource: 'PHONE' });
  const first = await run<Check>({ op: 'check', draft });
  assert.equal(first.matches.length, 2);
  accounts.delete(example.id);
  accounts.set(example.id, { ...example });
  const next = await run<Check>({ op: 'check', draft });
  assert.equal(next.proof, first.proof);
  assert.equal((await run<AuditPage>({ op: 'audit', action: 'Warning displayed' })).events.length, 1);
});

test('direct account identity mutations cannot bypass the duplicate workflow', async (t) => {
  local(t);
  for (const key of ['name', 'legalName', 'address', 'city', 'state', 'zip', 'fein']) {
    await assert.rejects(
      authorize({
        mode: 'write',
        model: 'Account',
        operation: 'update',
        identity: owner,
        arguments: { input: { id: example.id, [key]: 'new' } },
      }),
      /duplicate-checked/,
    );
  }
  await assert.rejects(
    authorize({
      mode: 'write',
      model: 'Account',
      operation: 'create',
      identity: owner,
      arguments: { input: { name: 'Demo' } },
    }),
    /duplicate-checked/,
  );
});

test('checks and saving never scan the book, and a partially built index fails closed', async (t) => {
  const { data, scans, accounts } = local(t);
  const draft = fromRecord({ name: 'Quills Rech HOA', leadSource: 'PHONE' });
  assert.equal(await backfillDuplicates(0), false);
  await assert.rejects(run({ op: 'check', draft }), /preparing/);
  await assert.rejects(
    duplicateCreate(owner, undefined, { name: draft.name, leadSource: 'PHONE' }, 'next', randomUUID(), {
      draft,
    }),
    /preparing/,
  );
  assert.equal(accounts.size, 1);
  await backfillDuplicates(Infinity);
  const prior = scans();
  const check = await run<Check>({ op: 'check', draft });
  assert.equal(check.matches.length, 1);
  const edited = await run<Result>({
    op: 'edit',
    values: { id: example.id, name: 'Fictional Arbor Residence', duplicateVersion: Date.parse(stamp) },
    requestId: randomUUID(),
  });
  assert.equal(edited.id, example.id);
  assert.equal((await run<Check>({ op: 'check', draft })).matches.length, 0);
  const similar = fromRecord({ name: 'Fictional Arbor Residnce', leadSource: 'PHONE' });
  assert.equal((await run<Check>({ op: 'check', draft: similar })).matches[0].record?.id, example.id);
  assert.equal(scans(), prior);
  assert.doesNotMatch(JSON.stringify([...data.values()]), /000009326/);
});
test('bounded audit search can continue past a page with no matches', async (t) => {
  const { data } = local(t);
  await backfillDuplicates(Infinity);
  data.get(stateKey)!.data.seq = 125;
  for (let i = 1; i <= 125; i++)
    data.set(auditKey(i), {
      id: auditKey(i),
      data: { seq: i, action: 'Sample', actor: i === 2 ? 'Earlier' : 'Tester' },
    });
  const first = await run<AuditPage>({ op: 'audit', actor: 'Earlier' }, admin);
  assert.equal(first.events.length, 0);
  assert.equal(first.nextBefore, 6);
  assert.equal(first.pageBefore, 126);
  const next = await run<AuditPage>({ op: 'audit', actor: 'Earlier', before: first.nextBefore }, admin);
  assert.deepEqual(
    next.events.map((event) => event.seq),
    [2],
  );
  assert.equal(next.nextBefore, undefined);
});
test('a staging case list is migrated without losing the case, badge or audit', async (t) => {
  const { data, accounts } = local(t);
  accounts.set('second', { ...example, id: 'second', fein: '' });
  await backfillDuplicates(Infinity);
  await run({ op: 'scan' });
  const result = await run<Summary>({ op: 'summary', queue: true });
  const old = data.get(stateKey)!;
  const key = result.reviews[0].id;
  const before = (await run<AuditPage>({ op: 'audit' })).events;
  for (const [id, r] of data) if (r.kind === 'DUPLICATE_INDEX') data.delete(id);
  old.data.ids = [key];
  delete old.data.ready;
  delete old.data.count;
  await backfillDuplicates(Infinity);
  assert.equal(data.get(stateKey)?.data.ids, undefined);
  assert.equal(data.get(stateKey)?.data.count, 1);
  assert.deepEqual((await run<Summary>({ op: 'summary', queue: true })).reviews, result.reviews);
  assert.deepEqual(await run<string[]>({ op: 'flags', ids: [example.id] }), [example.id]);
  assert.deepEqual(await run<string[]>({ op: 'flags', ids: [example.id] }, staff), []);
  assert.deepEqual((await run<AuditPage>({ op: 'audit' })).events, before);
});
test('indexed candidate keys retain fuzzy spelling, transpositions, aliases and FEIN matches', () => {
  const verify = (left: Parameters<typeof detect>[0], right: Parameters<typeof detect>[1]) => {
    if (!detect(left, right)) return;
    const query = new Set(duplicateBuckets(left, true));
    assert.ok(
      duplicateBuckets(right).some((key) => query.has(key)),
      left.name + ' / ' + right.name,
    );
  };
  for (let n = 3; n <= 24; n++) {
    const text = 'abcdefghijklmnopqrstuvwx'.slice(0, n);
    const variants = (s: string, i: number) => [
      s.slice(0, i) + 'z' + s.slice(i),
      s.slice(0, i) + s.slice(i + 1),
      s.slice(0, i) + 'x' + s.slice(i + 1),
      s.slice(0, i) +
        s
          .slice(i, i + 2)
          .split('')
          .reverse()
          .join('') +
        s.slice(i + 2),
    ];
    for (let i = 0; i < n; i++)
      for (const changed of variants(text, i)) {
        for (const name of [changed, ...variants(changed, Math.floor(changed.length / 2))]) {
          verify({ name: text }, { name });
          verify({ name }, { name: text });
        }
      }
  }
  verify({ name: 'One', legalName: 'Quills Reach HOA' }, { name: 'Quills Rech Association' });
  verify({ name: 'One', fein: '00-0009326' }, { name: 'Two', fein: '000009326' });
  verify(
    { name: 'One', address: '12 Maple Dr', zip: '12345' },
    { name: 'Two', address: '12 Mapple Drive', zip: '12345-0010' },
  );
  verify(
    { name: 'One', address: '12 Maple Dr', city: 'Testville', state: 'RI' },
    { name: 'Two', address: '12 Mapple Drive', city: 'Testville', state: 'RI' },
  );
});

test('nullable CRM fields are normalized before both initial indexing and a manual scan', async (t) => {
  const { accounts } = local(t);
  accounts.set('other', {
    ...example,
    id: 'other',
    name: 'Fictional Juniper HOA',
    legalName: null,
    fein: null,
    address: null,
    city: null,
    state: null,
    zip: null,
    source: null,
    leadSource: 'PHONE',
  });
  assert.equal(await backfillDuplicates(Infinity), true);
  const checked = await run<Check>({
    op: 'check',
    draft: fromRecord({ name: 'Fictional Juniper HOA', leadSource: 'PHONE' }),
  });
  assert.equal(checked.matches[0]?.record?.id, 'other');
  await run({ op: 'scan' });
});

test('a failed website inquiry is retried without starving later pages or dropping its marker', async (t) => {
  const { accounts, data, hook } = local(t);
  const first = 'a-first',
    last = 'z-last';
  await backfillDuplicates(Infinity);
  accounts.set(first, {
    ...example,
    id: first,
    stage: 'LEAD',
    source: 'website-quote',
    name: 'Fictional Alpine View',
    address: '305 Mountain Lane',
    fein: '',
  });
  accounts.set(last, { ...example, id: last, stage: 'LEAD', source: 'website-quote', fein: '' });
  const marker = (id: string, retryAt?: number) =>
    data.set(webKey(id), { id: webKey(id), kind: 'DUPLICATE_INTAKE', data: { id, retryAt }, version: 1 });
  marker(first);
  for (let n = 0; n < 10; n++) marker('b-' + n, Date.now() + 600000);
  marker(last);
  hook.failContacts = first;
  await runDuplicateMaintenance(Infinity);
  const failed = data.get(webKey(first))!;
  assert.equal(failed.data.failures, 1);
  assert.ok(failed.data.retryAt > Date.now());
  assert.ok(failed.data.lastFailedAt);
  assert.ok(data.has(webKey(last)));
  await runDuplicateMaintenance(Infinity);
  assert.equal(data.has(webKey(last)), false);
  assert.equal((await run<Summary>({ op: 'summary' })).reviews.length, 1);
  await runDuplicateMaintenance(Infinity);
  assert.equal(data.get(webKey(first))?.version, failed.version);
  hook.failContacts = undefined;
  failed.data.retryAt = 0;
  await runDuplicateMaintenance(Infinity);
  await runDuplicateMaintenance(Infinity);
  assert.equal(data.has(webKey(first)), false);
  assert.equal((await run<Summary>({ op: 'summary' })).reviews.length, 1);
});

test('an Owner can add an unlisted third account by current version and reload all three pairs', async (t) => {
  const { accounts } = local(t);
  const third = {
    ...example,
    id: 'example-c',
    name: 'Fictional North Cove',
    fein: '',
    address: '9 Somewhere Lane',
  };
  accounts.set('example-b', {
    ...example,
    id: 'example-b',
    name: 'Quills Rech HOA',
    stage: 'LEAD',
    fein: '',
  });
  accounts.set(third.id, third);
  const before = structuredClone(accounts);
  await backfillDuplicates(Infinity);
  await run({ op: 'scan' });
  const queue = () => run<Summary>({ op: 'summary', queue: true });
  const pair = await queue();
  assert.equal(pair.reviews.length, 1);
  assert.equal(
    pair.accounts.some((a) => a.id === third.id),
    false,
  );
  const selected = await run<Summary>({ op: 'summary', queue: false, focus: [third.id] });
  const version = selected.accounts.find((a) => a.id === third.id)!.version;
  const request = {
    op: 'extend',
    items: pair.reviews.map(({ id, version }) => ({ id, version })),
    accountId: third.id,
    accountVersion: version,
    note: 'Verify fictional ownership filing',
  };
  await assert.rejects(run(request, staff));
  await assert.rejects(run({ ...request, accountVersion: version - 1 }));
  const result = await run<Result>(request);
  assert.equal(result.group?.length, 3);
  assert.equal((await queue()).reviews.length, 3);
  assert.deepEqual(accounts, before);
});
