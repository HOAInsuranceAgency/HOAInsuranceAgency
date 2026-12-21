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
import { stagingApi, stagingAccounts } from '../../amplify/functions/crm-access/duplicate-stage';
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
  const table = 'amplify-d1nuh9rw1hcuxo-staging-branch-3787a09124-fictional';
  Object.assign(process.env, {
    ACCESS_API_ID: stagingApi,
    ACCOUNT_TABLE: stagingAccounts,
    COMMUNICATION_TABLE: table,
    ACTIVITY_TABLE: 'fictional-activities',
    HOA_MIGRATION_PREVIEW: 'false',
  });
  t.after(() => {
    process.env = env;
  });
  const accounts = new Map<string, Item>([[example.id, { ...example }]]);
  const data = new Map<string, Item>();
  // Only a local mock is used. Check conditions against the entire pre-transaction state.
  const send = async (cmd: any) => {
    const p = cmd.input;
    if (cmd.constructor.name === 'QueryCommand') {
      assert.equal(p.TableName, 'Policy-' + stagingApi + '-NONE');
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
      assert.ok(!p.TableName.startsWith('Policy-'));
      assert.ok(p.TableName.endsWith('-' + stagingApi + '-NONE'));
      if (p.TableName !== stagingAccounts) return { Items: [] };
      if (!p.ExclusiveStartKey) return { Items: [], LastEvaluatedKey: { id: 'cursor' } };
      return { Items: structuredClone([...accounts.values()]) };
    }
    if (cmd.constructor.name === 'GetCommand')
      return { Item: structuredClone((p.TableName === table ? data : accounts).get(p.Key.id)) };
    if (cmd.constructor.name === 'BatchGetCommand') {
      const keys = p.RequestItems[table].Keys;
      return {
        Responses: { [table]: structuredClone(keys.map((k: Item) => data.get(k.id)).filter(Boolean)) },
      };
    }
    assert.equal(cmd.constructor.name, 'TransactWriteCommand');
    for (const { Put, Update } of p.TransactItems) {
      if (Put) {
        const target = Put.TableName === stagingAccounts ? accounts : data;
        const old = target.get(Put.Item.id);
        if (
          old?.version !== Put.ExpressionAttributeValues?.[':v'] ||
          (old && Put.ConditionExpression.includes('attribute_not_exists'))
        )
          throw Object.assign(new Error('Conflict'), { name: 'ConditionalCheckFailedException' });
      } else {
        assert.equal(Update.TableName, stagingAccounts);
        assert.equal(accounts.get(Update.Key.id)?.updatedAt, Update.ExpressionAttributeValues[':old']);
      }
    }
    for (const { Put, Update } of p.TransactItems) {
      if (Put)
        (Put.TableName === stagingAccounts ? accounts : data).set(Put.Item.id, structuredClone(Put.Item));
      else
        for (const [key, field] of Object.entries(Update.ExpressionAttributeNames))
          if (key.startsWith('#p'))
            accounts.get(Update.Key.id)![String(field)] =
              Update.ExpressionAttributeValues[':p' + key.slice(2)];
    }
    return {};
  };
  t.mock.method(db, 'send', send);
  t.mock.method(accessDb, 'send', send);
  return { accounts, data, table };
}
const run = async <T>(input: Item, who = owner) => (await duplicateOperation(who, undefined, input)) as T;
test('retained staging only, active role and assignment protect review detail, audit and FEIN writes', async (t) => {
  const { accounts } = local(t);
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
      { Put: { TableName: stagingAccounts, Item: account, ConditionExpression: 'attribute_not_exists(id)' } },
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
test('staging edits require current proof and version, protect FEIN and retain audit history across requests', async (t) => {
  const { accounts } = local(t);
  const b = {
    ...example,
    id: 'example-b',
    name: 'Fictional North Cove',
    address: '9 Somewhere Lane',
    fein: '',
  };
  accounts.set(b.id, b);
  const edit = (patch: Item, proof?: string) =>
    run<Result>({
      op: 'edit',
      values: { id: b.id, duplicateVersion: Date.parse(stamp), ...patch },
      requestId: randomUUID(),
      proof,
    });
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
  const before = structuredClone(accounts);
  await run({ op: 'scan' });
  const summary = () => run<Summary>({ op: 'summary' });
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
  await run({ op: 'reopen', id: done.id, version: done.version, note: 'More evidence' });
  assert.ok((await summary()).reviews.some((x) => x.status === 'Pending'));
  await assert.rejects(run({ op: 'merge' }));
  const log = await run<AuditPage>({ op: 'audit' });
  assert.ok(log.events.some((x) => x.action === 'Owner decision reopened'));
  assert.deepEqual(accounts, before);
});

test('the CRM mutation accepts a reviewed lead, preserves its receipt, and refuses a mismatched warning or FEIN', async (t) => {
  const { accounts } = local(t);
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
  const { accounts } = local(t);
  accounts.set('inquiry', { ...example, id: 'inquiry', stage: 'LEAD', source: 'website-quote', fein: '' });
  const before = structuredClone(accounts);
  assert.equal((await run<Summary>({ op: 'summary' }, admin)).reviews.length, 0);
  const first = await run<Summary>({ op: 'summary' });
  assert.equal(first.reviews.length, 1);
  assert.equal(first.reviews[0].submittedBy, 'Website intake');
  assert.equal((await run<Summary>({ op: 'summary' })).reviews.length, 1);
  assert.deepEqual(accounts, before);
});
