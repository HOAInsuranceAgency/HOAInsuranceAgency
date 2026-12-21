import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { detect, normalizedFein, type Identity } from '../../../shared/duplicateRules';
import {
  blank,
  defaultProposal,
  type Check,
  type AuditPage,
  type Call,
  type Request,
  type Result,
  type Account,
} from '../../src/features/duplicates/model';
import { auditFile } from '../../src/features/duplicates/audit';
import { latestPairReviews, ReviewStore } from './store';
import { reviewState as summary } from './testState';
import { examples } from './examples';

const cases: [string, Identity & { id?: string }, Identity & { id?: string }, string][] = [
  [
    'name, street typo, aliases',
    { name: 'Qulils Reach HOA', address: '18 Bayveiw Rd.' },
    { name: 'Quill’s Reach Homeowners Association', address: '18 Bayview Road' },
    'both',
  ],
  [
    'name only, alternate legal name',
    { name: 'Pine Hills Condo Assn', address: '10 Foxglove St' },
    { name: 'PHC', address: '10 Cambridge St', legalName: 'Pine Hills Condominium Association' },
    'name',
  ],
  [
    'suffix and ZIP+4',
    { name: 'Alpha', zip: '01001-1234', address: '73 North Lake Street' },
    { name: 'Beta', address: '73 N Lake St' },
    'address',
  ],
  [
    'name without address',
    { name: 'Ceder Ridge HOA' },
    { name: 'Cedar Ridge Homeowners Association' },
    'name',
  ],
  [
    'same street different numbers',
    { name: '', address: '12 Oak St' },
    { name: '', address: '21 Oak St' },
    'none',
  ],
  [
    'same street different direction',
    { name: '', address: '15 E Derby Rd' },
    { name: '', address: '15 W Derby Rd' },
    'none',
  ],
  [
    'same building different units',
    { name: '', address: '28 South St Apt 4B' },
    { name: '', address: '28 South St #4C' },
    'none',
  ],
  [
    'owner vs association street',
    { name: 'Leslie Mar', type: 'PERSONAL', address: '25 Lincoln Street' },
    { name: 'Lincoln HOA', address: '25 Lincoln St' },
    'shared building',
  ],
  [
    'same street different association phases',
    { name: 'Harbor HOA Phase II', address: '18 Beach Rd' },
    { name: 'Harbor HOA Phase III', address: '18 Beach Rd' },
    'address',
  ],
  [
    'distant same name',
    { name: 'Watergate HOA', address: '44 Broad St' },
    { name: 'Watergate Association', city: 'Antler', state: 'TX', zip: '75000', address: '44 Broad St' },
    'name',
  ],
  [
    'same ID in both lists',
    { name: 'Peak HOA', id: '99', address: '1 Elm St' },
    { name: 'Peak HOA', id: '99', address: '1 Elm St' },
    'self',
  ],
  [
    'shared FEIN alternate location',
    { name: 'A', fein: '01-2345678', address: '11 Ash St' },
    { name: 'X', fein: '012345678', address: '20 Pine Rd' },
    'block',
  ],
  ['bad number', { name: 'A', fein: '12-1234', address: '' }, { name: 'A', address: '' }, 'invalid'],
  [
    'different FEINs',
    { name: 'New Wave HOA', fein: '01-2345678', address: '7 Maple Dr' },
    { name: 'New Wave HOA', fein: '02-3456789', address: '7 Maple Drive' },
    'different FEINs',
  ],
  [
    'empty FEINs and boilerplate only',
    { name: 'HOA', address: '' },
    { name: 'Homeowners Association', address: '' },
    'none',
  ],
  [
    'spelling similarity, different places',
    { name: 'Pine Lake', address: '3 Field St' },
    { name: 'Pine Lane', address: '66 Post St' },
    'name',
  ],
  [
    'no short fuzzy match',
    { name: 'Elk', address: '1 Chapel St' },
    { name: 'Elm', address: '5 Chapel St' },
    'none',
  ],
  [
    'long name 2 typos',
    { name: 'Bridgwater Glens HOA', address: '' },
    { name: 'Bridgewater Glen Condo Association', address: '' },
    'name',
  ],
  ['numeric place', { name: '112 Maple Place Condo' }, { name: '122 Maple Place Condo' }, 'none'],
  [
    'numbered streets',
    { name: '', address: '200 11th Street' },
    { name: '', address: '200 12th St' },
    'none',
  ],
  ['phase roman vs number', { name: 'Southview Phase II HOA' }, { name: 'Southview Phase 2 HOA' }, 'name'],
  ['shared mailbox', { name: '', address: 'PO Box 14' }, { name: '', address: 'PO Box 14' }, 'none'],
  ['generic only + Inc.', { name: 'The HOA Inc.' }, { name: 'The Association, Inc.' }, 'none'],
  [
    'abbreviation dotted HOA',
    { name: 'Kings Court H.O.A.' },
    { name: 'Kings Court Homeowners Association' },
    'name',
  ],
  ['wrong suffix', { name: '', address: '61 Highland St' }, { name: '', address: '61 Highland Ave' }, 'none'],
  ['short typo', { name: '', address: '10 Oka St' }, { name: '', address: '10 Oak St' }, 'address'],
  [
    'directions trailing',
    { name: '', address: '811 Oakridge Drive E' },
    { name: '', address: '811 Oakridge Drive W' },
    'none',
  ],
  [
    'different building numbers',
    { name: '', address: '98 Main St Bldg 1' },
    { name: '', address: '98 Main St Bldg 2' },
    'none',
  ],
  [
    'different structure types',
    { name: 'Wharf View Master HOA', address: '9 Brown St' },
    { name: 'Wharf View Condo Association', address: '9 Brown St' },
    'address',
  ],
  [
    'state contradiction',
    { name: '', state: 'RI', address: '24 Main St' },
    { name: '', address: '24 Main St' },
    'none',
  ],
  ['two digit names', { name: 'One West 12th Street' }, { name: 'One West 13th Street' }, 'none'],
  [
    'missing locality',
    { name: '', city: '', state: '', zip: '', address: '101 Main St' },
    { name: '', address: '101 Main St' },
    'none',
  ],
  ['common plural names', { name: 'Orchardstone Estates' }, { name: 'Orchardstone Estate' }, 'name'],
  ['short name typography', { name: 'Bay Oaks Condo Association' }, { name: 'BayOaks HOA' }, 'name'],
  ['complex label', { name: 'Elm Grove Condo Trust' }, { name: 'Elm Grove Condominium Trust' }, 'name'],
  [
    'missing one apartment',
    { name: '', address: '14 Angel Way #4B' },
    { name: '', address: '14 Angel Way' },
    'address',
  ],
];
const local = { city: 'Norwick', state: 'MA', zip: '01001' };
for (const [name, a, b, want] of cases)
  test(name, () => {
    const result =
      a.id && a.id === b.id
        ? 'self'
        : normalizedFein(a.fein) === null
          ? 'invalid'
          : a.fein && b.fein && normalizedFein(a.fein) !== normalizedFein(b.fein) && detect(a, b)
            ? 'different FEINs'
            : (detect({ ...local, ...a }, { ...local, ...b }) ?? 'none');
    assert.equal(
      result,
      ({ 'shared building': 'shared', block: 'fein' } as Record<string, string>)[want] ?? want,
    );
  });
const save = (store: ReviewStore, draft: Account, proof?: string, requestId: string = crypto.randomUUID()) =>
  store.run('owner', { op: 'save', draft, proof, requestId }) as Result;
test('database uniqueness, retry receipts, leading zero and self edits', () => {
  const s = new ReviewStore(':memory:');
  const draft = { ...blank(), name: 'A fresh account', fein: '00-0123456' };
  const id = crypto.randomUUID(),
    created = save(s, draft, undefined, id);
  assert.ok(created.id);
  assert.deepEqual(save(s, draft, undefined, id), created);
  const stale = summary(s).accounts.find((a) => a.id === created.id)!;
  assert.ok(save(s, { ...stale, notes: 'Edited' }).id);
  assert.throws(() => save(s, stale), /changed/);
  assert.equal(save(s, { ...draft, fein: '000123456', name: 'Second property' }).blocked, true);
  assert.equal(save(s, { ...draft, fein: 'abcdef' }).blocked, true);
  assert.equal(summary(s).accounts.length, 7);
  assert.doesNotMatch(JSON.stringify(summary(s).audit), /000123456|00-0123456/);
  s.close();
});
test('review, permission boundaries, stale proposals, merge unavailable', () => {
  const s = new ReviewStore(':memory:');
  const start = summary(s),
    r = start.reviews[0];
  const cmd = {
    op: 'decide',
    id: r.id,
    version: 1,
    status: 'Confirmed duplicate',
    note: 'Ready',
    plan: r.plan,
  } as const;
  assert.throws(() => s.run('admin', cmd), /Owner/);
  assert.equal(summary(s, 'admin').reviews.length, 0);
  for (const user of ['producer', 'staff'] as const) {
    assert.throws(() => s.run(user, { op: 'audit' }), /Owners and Admins/);
    assert.throws(() => s.run(user, { op: 'audit', export: true }), /Owners and Admins/);
  }
  assert.throws(() => s.run('owner', { op: 'merge' } as never), /disabled/);
  save(s, { ...r.b, notes: 'Second user edit' });
  assert.equal(summary(s).reviews[0].stale, true);
  assert.throws(() => s.run('owner', cmd), /changed/);
  s.run('owner', { ...cmd, status: 'Declined', note: 'Account edited' });
  assert.throws(() => s.run('owner', cmd), /already/);
  assert.equal(summary(s).accounts.length, start.accounts.length);
  s.close();
});
test('restricted matches hide names and IDs, but still block duplicate FEIN and reach Owner', () => {
  const s = new ReviewStore(':memory:');
  const draft = { ...blank(), name: 'Test', fein: '02-3456789' };
  const check = s.run('producer', { op: 'check', draft }) as Check;
  assert.equal(check.matches[0].reason, 'fein');
  assert.doesNotMatch(JSON.stringify(check), /Cedar Ridge|client-103|Casey/);
  assert.ok((s.run('producer', { op: 'save', draft, requestId: crypto.randomUUID() }) as Result).blocked);
  assert.equal(summary(s).reviews[0].reason, 'fein');
  assert.equal(summary(s).accounts.length, 6);
  s.close();
});
test('fuzzy confirmation, closing one pair, revised proposals and merge-free decisions', () => {
  const s = new ReviewStore(':memory:');
  const draft = { ...blank(), ...examples['Both fields'] };
  const c = s.run('owner', { op: 'check', draft }) as Check;
  assert.ok(save(s, draft).blocked);
  const { id } = save(s, draft, c.proof);
  const a = summary(s).accounts.find((x) => x.id === id)!;
  const hit = (s.run('owner', { op: 'check', draft: a }) as Check).matches[0];
  const plan = defaultProposal({ a, b: hit.record! });
  const request = { op: 'propose', draft: a, token: hit.token, note: 'Check these', plan } as const;
  s.run('owner', request);
  s.run('owner', request);
  const before = summary(s),
    r = before.reviews[0];
  assert.equal(before.reviews.length, 2);
  s.run('owner', {
    op: 'decide',
    id: r.id,
    version: r.version,
    status: 'Related but separate',
    note: 'Two associations',
    plan,
  });
  assert.ok(
    !(s.run('owner', { op: 'check', draft: a }) as Check).matches.some(
      (m) => m.record?.id === hit.record!.id,
    ),
  );
  const second = before.reviews[1];
  s.run('owner', {
    op: 'decide',
    id: second.id,
    version: second.version,
    status: 'Confirmed duplicate',
    note: 'Checked',
    plan: {
      ...second.plan,
      checks: { verified: ['identity' as const], identityNote: 'Verified against the application' },
    },
  });
  assert.deepEqual(before.accounts, summary(s).accounts);
  s.close();
});
test('reporting a cleared conflict cannot turn into account creation', () => {
  const s = new ReviewStore(':memory:');
  const draft = { ...blank(), ...examples['FEIN conflict'] };
  const check = s.run('owner', { op: 'check', draft }) as Check;
  const token = check.matches[0].token;
  const account = check.matches[0].record!;
  const changed = { ...account, fein: '049876543' };
  const verified = s.run('owner', { op: 'check', draft: changed }) as Check;
  assert.equal(save(s, changed, verified.proof).id, account.id);
  assert.throws(() => s.run('owner', { op: 'report', draft, token }), /conflict has changed/);
  assert.equal(summary(s).accounts.length, 6);
  s.close();
});
test('proposals from either direction preserve the previous snapshot and prevent stale approval', () => {
  const s = new ReviewStore(':memory:');
  const first = summary(s).reviews[0];
  const draft = first.b;
  const match = (s.run('producer', { op: 'check', draft }) as Check).matches[0];
  const plan = defaultProposal({ a: draft, b: match.record! });
  plan.choices.unitCount = 'b';
  s.run('producer', { op: 'propose', draft, token: match.token, plan, note: 'Use the updated count' });
  const latest = summary(s);
  assert.equal(latest.reviews.length, 1);
  assert.equal(latest.reviews[0].version, 2);
  assert.equal(latest.reviews[0].plan.choices.unitCount, 'b');
  assert.deepEqual(latest.audit[0].detail.before, first);
  assert.throws(
    () =>
      s.run('owner', {
        op: 'decide',
        id: first.id,
        version: 1,
        status: 'Confirmed duplicate',
        plan: first.plan,
        note: '',
      }),
    /Refresh/,
  );
  s.close();
});
test('a confirmation cannot save two FEINs or join conflicting legal entities', () => {
  const s = new ReviewStore(':memory:');
  const draft = { ...blank(), ...examples['Both fields'], fein: '72-8877788' };
  const match = (s.run('owner', { op: 'check', draft }) as Check).matches.find((m) => m.conflict)!;
  const plan = defaultProposal({ a: draft, b: match.record! });
  s.run('owner', { op: 'propose', draft, token: match.token, plan, note: '' });
  const r = summary(s).reviews[0];
  assert.throws(
    () =>
      s.run('owner', { op: 'decide', id: r.id, version: 1, status: 'Confirmed duplicate', plan, note: '' }),
    /different FEINs/,
  );
  assert.equal(summary(s).accounts.length, 6);
  s.close();
});
test('summaries omit audit rows, filters search the whole log and exports use stable batches', async (t) => {
  const s = new ReviewStore(':memory:');
  t.after(() => s.close());
  const record = (name: string) => save(s, { ...blank(), name, fein: 'invalid' });
  for (let i = 0; i < 205; i++) record('Fictional audit example ' + i);
  for (const user of ['owner', 'admin', 'producer', 'staff'] as const) {
    assert.equal('audit' in s.run(user, { op: 'summary' }), false);
  }
  const first = s.run('admin', { op: 'audit' }) as AuditPage;
  assert.equal(first.events.length, 30);
  assert.ok(first.filters?.actions.includes('Sample records loaded'));
  assert.ok(first.filters?.actors.includes('Local intake'));
  assert.equal(first.nextBefore, first.events.at(-1)!.seq);
  record('While paging');
  const next = s.run('admin', { op: 'audit', before: first.nextBefore }) as AuditPage;
  assert.equal(next.events[0].seq, first.nextBefore! - 1);
  assert.equal(next.filters, undefined);
  assert.throws(() => s.run('owner', { op: 'audit', before: -1 }), /cursor/);
  const all = summary(s);
  const filter = {
    op: 'audit',
    action: 'Review requested',
    actor: 'Local intake',
    query: all.reviews[0].id.toUpperCase(),
  } as const;
  const filtered = s.run('owner', filter) as AuditPage;
  assert.equal(filtered.events.length, 1);
  assert.equal(filtered.events[0].action, filter.action);
  assert.equal((s.run('admin', { ...filter, actor: 'Nobody' }) as AuditPage).events.length, 0);
  assert.equal((s.run('admin', { ...filter, action: 'Other' }) as AuditPage).events.length, 0);
  assert.equal((s.run('admin', { ...filter, query: '%' }) as AuditPage).events.length, 0);
  const sizes: number[] = [];
  const api: Call = async <T>(request: Request) => {
    assert.equal(request.op, 'audit');
    const page = s.run('owner', request) as AuditPage;
    sizes.push(page.events.length);
    if (sizes.length === 1) record('During export');
    return page as T;
  };
  const file = await auditFile(api, new AbortController().signal);
  assert.deepEqual(sizes, [200, all.audit.length - 200]);
  assert.deepEqual(JSON.parse(await file.text()), all.audit);
  assert.equal(summary(s).audit.length, all.audit.length + 1);
  assert.doesNotMatch(await file.text(), /012345678|01-2345678/);
});

test('website intake, durable review and append-only masked log', () => {
  const folder = mkdtempSync(join(tmpdir(), 'hoa-dupes-')),
    path = join(folder, 'test.sqlite');
  let s = new ReviewStore(path);
  const result = s.run('producer', {
    op: 'website',
    draft: { ...blank(), ...examples['Both fields'] },
    requestId: crypto.randomUUID(),
  }) as Result;
  assert.ok(result.id);
  const before = summary(s);
  s.close();
  s = new ReviewStore(path);
  assert.deepEqual(summary(s), before);
  assert.ok(before.reviews.some((r) => r.a.id === result.id));
  assert.doesNotMatch(JSON.stringify(before), /012345678|01-2345678/);
  const db = new DatabaseSync(path);
  const plan = db.prepare('EXPLAIN QUERY PLAN ' + latestPairReviews).all('["a/b","a/c"]');
  assert.ok(plan.some((step) => /SEARCH reviews USING INDEX reviews_by_pair/.test(String(step.detail))));
  assert.ok(!plan.some((step) => /SCAN reviews\b/.test(String(step.detail))));
  assert.throws(() => db.exec('DELETE FROM audit'), /Append only/);
  assert.throws(() => db.exec("UPDATE audit SET subject='Modified'"), /Append only/);
  assert.throws(
    () => db.exec('INSERT INTO accounts (id,body) VALUES (\'id2\',\'{"fein":"012345678"}\')'),
    /UNIQUE/,
  );
  db.close();
  s.close();
  rmSync(join(folder, 'test.sqlite'));
  rmSync(folder, { recursive: true });
});
