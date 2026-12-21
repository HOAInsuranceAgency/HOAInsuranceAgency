import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ReviewStore, type PrivateCopy } from '../duplicate-preview/store';
import {
  blank,
  type Account,
  type Summary,
  type Check,
  type Result,
  defaultProposal,
} from '../../src/features/duplicates/model';
import { analyze, encode, importRows } from './snapshot';
import { encryptedChanges } from './workingCopy';
import { applyDetails } from './details';
import { access } from './access';
import { evidenceLookup } from './evidence';
import {
  additionalAccounts,
  members,
  reviewGroups,
  selectSources,
  today,
} from '../../src/features/duplicates/groups';
const pepper = 'a'.repeat(64);
const token = (digits: string) => encode(pepper, digits);
function sample(id: string, fields: Partial<Account>): Account {
  return {
    ...blank(),
    id,
    version: 1,
    stage: 'LEAD',
    name: 'Maple Grove',
    address: '10 Oak Avenue',
    city: 'Warwick',
    state: 'RI',
    zip: '02886',
    ...fields,
  };
}
const base = [
  sample('local-1', { stage: 'CLIENT', fein: token('012345678') }),
  sample('local-2', { name: 'Maple Groev HOA', address: '10 Oak Ave' }),
  sample('local-3', { name: 'West Bluff', address: '4 Pine Court', fein: token('222225678') }),
];
function options(accounts = base): PrivateCopy {
  return {
    baseline: new Map(accounts.map((a) => [a.id, a])),
    captured: '2026-04-15T10:00:00Z',
    encode: token,
    restore() {},
    persist() {},
  };
}
const info = (store: ReviewStore) => store.run('owner', { op: 'summary' }) as Summary;

test('one unordered pair per match, connected groups and repeated FEINs are counted separately', () => {
  const data = [
    ...base,
    sample('local-4', { name: 'East Bluff', address: '400 Ivy Dr', fein: base[0].fein }),
    sample('local-5', { name: 'Unknown insured', address: '8 Water St', fein: base[0].fein }),
  ];
  const stats = analyze(data);
  assert.equal(stats.comparisons, 10);
  assert.equal(stats.reasons.fein, 3);
  assert.equal(stats.reasons.both, 1);
  assert.equal(stats.potential, 4);
  assert.equal(stats.groups, 1);
  assert.equal(stats.records, 4);
  assert.equal(stats.sharedNumbers, 1);
  assert.equal(stats.sharedAccounts, 3);
  assert.equal(stats.missing, 1);
  assert.equal(new Set(stats.pairs.map((p) => p.group)).size, 1);
  const s = new ReviewStore(':memory:', options(data));
  assert.equal(info(s).accounts.length, 5);
  assert.equal(
    (s.run('owner', { op: 'check', draft: info(s).accounts[0] }) as Check).matches.filter(
      (m) => m.reason === 'fein',
    ).length,
    2,
  );
  s.close();
});
test('same last four digits do not trigger a FEIN match, a pasted full number does', () => {
  const store = new ReviewStore(':memory:', options());
  const before = info(store);
  assert.equal(before.accounts[0].fein, before.accounts[2].fein);
  assert.equal(analyze(base).reasons.fein, 0);
  assert.equal((store.run('owner', { op: 'check', draft: before.accounts[2] }) as Check).changed, false);
  const draft = { ...blank(), name: 'New insured', fein: '01-2345678' };
  const c = store.run('owner', { op: 'check', draft }) as Check;
  assert.equal(c.matches.length, 1);
  assert.equal(c.matches[0].record?.id, 'local-1');
  const result = store.run('owner', { op: 'save', draft, requestId: crypto.randomUUID() }) as Result;
  assert.ok(result.blocked);
  const after = info(store);
  assert.deepEqual(after.accounts, before.accounts);
  assert.equal(after.reviews.length, 1);
  assert.doesNotMatch(JSON.stringify([after, c]), /01-?2345678|[a-f0-9]{64}:5678/);
  assert.throws(() => store.run('producer', { op: 'directory' }));
  assert.throws(() => store.run('owner', { op: 'merge' } as never));
  store.close();
});
test('a shared building without a name match is informational', () => {
  const stats = analyze([...base, sample('p', { name: 'Other person', type: 'PERSONAL' })]);
  assert.equal(stats.potential, 1);
  assert.equal(stats.reasons.shared, 2);
  assert.equal(stats.records, 2);
});
test('encrypted local edits, decisions and audit survive restart without altering the baseline', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'private-crm-synthetic-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const key = randomBytes(32);
  const settings = { ...options(), ...encryptedChanges(dir, key, 'test') };
  const store = new ReviewStore(':memory:', settings);
  const draft = info(store).accounts[1];
  const match = (store.run('owner', { op: 'check', draft }) as Check).matches[0];
  const plan = defaultProposal({ a: draft, b: match.record! });
  const result = store.run('owner', {
    op: 'propose',
    draft,
    token: match.token,
    plan,
    note: 'Test submission',
  }) as Result;
  store.run('owner', {
    op: 'decide',
    status: 'Confirmed duplicate',
    version: 1,
    id: result.id!,
    note: 'Verified the insured',
    plan: {
      ...plan,
      checks: { verified: ['identity' as const], identityNote: 'Verified against the application' },
    },
  });
  store.run('owner', {
    op: 'save',
    draft: { ...info(store).accounts[2], notes: 'Local note only' },
    requestId: crypto.randomUUID(),
  });
  const after = info(store);
  assert.equal(base[2].notes, '');
  assert.equal(after.accounts.find((a) => a.id === 'local-3')?.notes, 'Local note only');
  store.close();
  const bytes = readFileSync(join(dir, 'local-changes.sealed'));
  assert.ok(!bytes.includes('Local note only') && !bytes.includes('Maple Grove'));
  const restored = new ReviewStore(':memory:', settings);
  assert.deepEqual(info(restored), after);
  restored.close();
  assert.throws(
    () => new ReviewStore(':memory:', { ...options(), ...encryptedChanges(dir, key, 'wrong-snapshot') }),
  );
});
test('failed persistence leaves the prior record and audit history intact', () => {
  let fail = false;
  const store = new ReviewStore(':memory:', {
    ...options(),
    persist: () => {
      if (fail) throw new Error('storage error');
    },
  });
  const before = info(store);
  fail = true;
  assert.throws(
    () =>
      store.run('owner', {
        op: 'save',
        draft: { ...before.accounts[2], notes: 'unsaved' },
        requestId: crypto.randomUUID(),
      }),
    /storage error/,
  );
  assert.deepEqual(info(store), before);
  store.close();
});
test('street aliases in names, legal suffixes and conflicting insureds determine priority', () => {
  const a = sample('a', { name: '10 Oak Ave Condo Association' });
  const b = sample('b', { name: '10 oak avenue HOA' });
  assert.equal(analyze([a, b]).pairs[0].reason, 'both');
  assert.equal(analyze([a, b]).priorities.likely, 1);
  assert.equal(analyze([a, { ...b, type: 'PERSONAL' }]).priorities.possible, 1);
  assert.equal(
    analyze([
      { ...a, fein: token('123456789') },
      { ...b, fein: token('987654321') },
    ]).priorities.possible,
    1,
  );
  assert.equal(analyze([a, { ...b, name: '11 Oak Avenue HOA' }]).pairs[0].reason, 'address');
  assert.equal(analyze([a, { ...b, name: '10 Oak Avenue Phase II' }]).pairs[0].reason, 'address');
});

test('different tenants share a building quietly, while FEIN still blocks and distinct suites stay separate', () => {
  const tenants = [
    'Sunflower LLC',
    'Pinecrest Offices',
    'Redstone Properties',
    'River Group',
    'Town Square',
  ].map((name, i) =>
    sample('tenant-' + i, {
      type: 'COMMERCIAL_OTHER',
      name,
      legalName: name,
      address: '10 Oak Ave' + (i < 3 ? '' : ' Suite ' + i),
      contactName: 'Office Manager',
      contactEmail: 'office@example.test',
      contactPhone: '401-555-0190',
    }),
  );
  const scan = analyze(tenants);
  assert.equal(scan.priorities.info, 9);
  assert.equal(scan.potential, 0);
  assert.equal(analyze(tenants.slice(0, 2)).priorities.possible, 1);
  const store = new ReviewStore(':memory:', { ...options(tenants), scan });
  const draft = {
    ...blank(),
    type: 'COMMERCIAL_OTHER' as const,
    name: 'Fresh Store',
    address: '10 Oak Avenue',
    zip: '02886',
  };
  assert.equal(info(store).reviews.length, 0);
  const check = store.run('owner', { op: 'check', draft }) as Check;
  assert.equal(check.matches.length, 5);
  assert.ok(check.matches.every((m) => m.priority === 'info'));
  assert.ok((store.run('owner', { op: 'save', draft, requestId: crypto.randomUUID() }) as Result).id);
  store.close();
  tenants[0].fein = tenants[1].fein = token('012345678');
  assert.equal(analyze(tenants).priorities.blocked, 1);
});

test('a website contact name needs independent verification, on both local and protected records', () => {
  const contact = {
    contactName: 'Casey Sample',
    contactEmail: 'casey@example.test',
    contactPhone: '(401) 555-0199',
    unitCount: '23',
  };
  const a = sample('a', { ...contact, source: 'Website', name: 'Casey Sample' });
  const b = sample('b', { ...contact, contactPhone: '+1 401 555 0199', contactEmail: 'CASEY@example.test' });
  assert.equal(analyze([a, b]).priorities.likely, 1);
  for (const change of [
    { source: 'Phone' },
    { contactEmail: '' },
    { contactPhone: '' },
    { unitCount: '15' },
    { type: 'PERSONAL' as const },
  ])
    assert.equal(analyze([{ ...a, ...change }, b]).priorities.likely, 0);
  const list = [sample('x', { name: 'Casey Sample' }), sample('y', {})];
  const lookup = evidenceLookup(list, [
    ['x', 'y', { contactName: true, email: true, phone: true, webContact: true, units: true }],
  ]);
  const scan = analyze(list, lookup);
  assert.equal(scan.checkedContacts, 1);
  assert.equal(scan.priorities.likely, 1);
  assert.equal(analyze(list).priorities.possible, 1);
  const store = new ReviewStore(':memory:', { ...options(list), lookup, scan });
  const check = (draft: Account) => (store.run('owner', { op: 'check', draft }) as Check).matches[0];
  assert.equal(check(list[0]).priority, 'likely');
  assert.equal(check(list[1]).priority, 'likely');
  assert.equal(check({ ...list[0], unitCount: '8' }).priority, 'possible');
  assert.equal(check({ ...list[0], notes: 'No identity change' }).priority, 'likely');
  assert.equal(info(store).reviews[0].priority, 'likely');
  store.close();
});

test('scan and decisions persist once, suppress only unchanged pairs and preserve the original proposal', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'review-decisions-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const status of ['False positive', 'Related but separate', 'Confirmed duplicate'] as const) {
    const folder = mkdtempSync(join(dir, 'entry-'));
    const settings = {
      ...options(),
      scan: analyze(base),
      ...encryptedChanges(folder, randomBytes(32), 'test'),
    };
    let store = new ReviewStore(':memory:', settings);
    const start = info(store);
    assert.equal(start.reviews.length, 1);
    const r = start.reviews[0];
    const plan = structuredClone(r.plan);
    plan.choices.name = 'a';
    plan.checks = { verified: ['identity' as const], identityNote: 'Verified against the application' };
    const decision = {
      op: 'decide' as const,
      version: r.version,
      id: r.id,
      status,
      plan,
      note: 'Verified property records',
    };
    assert.throws(() => store.run('owner', { ...decision, note: '  ' }), /short reason/);
    store.run('owner', decision);
    assert.throws(() => store.run('owner', decision), /already/);
    const after = info(store);
    assert.deepEqual(after.accounts, start.accounts);
    assert.equal(after.audit[0].action, status);
    assert.deepEqual(after.audit[0].detail.before, r);
    assert.equal(
      after.reviews[0].plan.choices.name,
      status === 'Confirmed duplicate' ? 'a' : r.plan.choices.name,
    );
    assert.equal(after.reviews[0].response, decision.note);
    assert.equal(after.flagged.length, 0);
    store.close();
    store = new ReviewStore(':memory:', settings);
    assert.deepEqual(info(store), after);
    const check = (draft: Account, compareId?: string) =>
      (store.run('owner', { op: 'check', draft, compareId }) as Check).matches;
    for (const record of [r.a, r.b]) {
      const matches = check({ ...record, notes: 'Notes do not change the insured' });
      if (status === 'Confirmed duplicate') assert.equal(matches[0].confirmed, true);
      else assert.equal(matches.length, 0);
    }
    assert.equal(check(r.a, r.b.id).length, 1);
    assert.equal(check({ ...r.a, name: 'A different association' }).length, 1);
    assert.equal(check({ ...r.a, fein: '01-2345678' })[0].priority, 'blocked');
    assert.throws(() => store.run('owner', { op: 'merge' } as never), /disabled/);
    store.close();
  }
});

test('an Owner can correct preview values without changing source records, FEINs or the proposal history', () => {
  const store = new ReviewStore(':memory:', { ...options(), scan: analyze(base) });
  const original = info(store),
    r = original.reviews[0];
  const confirm = (edits: Record<string, string>) =>
    store.run('owner', {
      op: 'decide',
      id: r.id,
      version: r.version,
      status: 'Confirmed duplicate',
      plan: {
        ...r.plan,
        edits,
        checks: { verified: ['identity' as const], identityNote: 'Verified against the application' },
      },
      note: 'Checked against the application',
    });
  const invalidEdits: Record<string, string>[] = [
    { fein: '01-2345678' },
    { producer: 'New producer' },
    { name: ' ' },
    { contactEmail: 'bad address' },
    { currentPolicyExpiration: '2027-02-30' },
    { zip: '007' },
    { unitCount: '1.5' },
    { totalInsuredValue: '-100' },
  ];
  for (const invalid of invalidEdits) {
    assert.throws(() => confirm(invalid));
  }
  assert.deepEqual(info(store), original);
  confirm({
    name: '  Maple Grove HOA ',
    county: 'Kent',
    unitCount: '16',
    currentPolicyExpiration: '2027-01-31',
  });
  const after = info(store),
    event = after.audit[0];
  assert.equal(event.action, 'Confirmed duplicate');
  assert.deepEqual(after.accounts, original.accounts);
  assert.deepEqual(event.detail.before, r);
  assert.equal((event.detail.proposedValues as Account).name, 'Maple Grove HOA');
  assert.equal(after.reviews[0].plan.edits?.county, 'Kent');
  assert.equal((event.detail.proposedValues as Account).fein, '••-•••5678');
  assert.throws(() => confirm({ name: 'Overwritten' }), /already/);
  store.close();
});

test('extending a review validates the entire versioned group and preserves every original source', () => {
  const records = [
    ...trio().slice(0, 2),
    sample('third', { name: 'Harbor', address: '4 Pine St' }),
    sample('fourth', { name: 'Green', address: '3 Elm St' }),
  ];
  const store = new ReviewStore(':memory:', { ...options(records), scan: analyze(records) });
  const initial = info(store);
  const request = {
    op: 'extend' as const,
    items: initial.reviews.map(({ id, version }) => ({ id, version })),
    accountId: 'third',
    accountVersion: 1,
    note: 'Same association mailing address',
  };
  assert.equal(request.items.length, 1);
  for (const change of [
    { note: ' ' },
    { accountId: 'first' },
    { accountVersion: 0 },
    { items: [] },
    { items: [...request.items, ...request.items] },
  ])
    assert.throws(() => store.run('owner', { ...request, ...change }));
  assert.deepEqual(info(store), initial);
  const expanded = (store.run('owner', request) as Result).group!;
  assert.equal(expanded.length, 3);
  assert.equal(expanded.filter((x) => x.manuallyGrouped).length, 2);
  assert.equal(info(store).audit[0].action, 'Account added to review');
  assert.throws(() => store.run('owner', { ...request, accountId: 'fourth' }), /changed/);
  const items = expanded.map(({ id, version }) => ({ id, version }));
  const more = (store.run('owner', { ...request, items, accountId: 'fourth' }) as Result).group!;
  assert.equal(more.length, 6);
  assert.equal(members(more).length, 4);
  const decision = groupRequest(store);
  assert.throws(
    () => store.run('owner', { ...decision, plan: { ...decision.plan, edits: { fein: '012345678' } } }),
    /FEIN/,
  );
  store.run('owner', { ...decision, plan: { ...decision.plan, edits: { address: '10 Oak Ave' } } });
  const saved = info(store);
  assert.equal(saved.reviews.length, 6);
  assert.ok(saved.reviews.every((x) => x.group?.plan.edits?.address === '10 Oak Ave'));
  assert.equal((saved.audit[0].detail.proposedValues as Account).address, '10 Oak Ave');
  assert.deepEqual(saved.accounts, initial.accounts);
  store.close();
});

test('an added account cannot bypass an Owner restriction or conflicting FEINs', () => {
  const fictional = new ReviewStore(':memory:');
  assert.throws(
    () =>
      fictional.run('admin', {
        op: 'extend',
        items: [],
        accountId: 'other',
        accountVersion: 1,
        note: 'Test',
      }),
    /Only the Owner/,
  );
  fictional.close();
  const store = new ReviewStore(':memory:', { ...options(), scan: analyze(base) });
  const rows = info(store).reviews;
  const action = {
    op: 'extend' as const,
    items: rows.map(({ id, version }) => ({ id, version })),
    accountId: 'local-3',
    accountVersion: 1,
    note: 'Check legal identity',
  };
  const group = (store.run('owner', action) as Result).group!;
  const accounts = members(group);
  assert.ok(group.some((r) => r.conflict));
  assert.throws(
    () =>
      store.run('owner', {
        op: 'group',
        status: 'Confirmed duplicate',
        items: group.map(({ id, version }) => ({ id, version })),
        note: 'No',
        plan: { master: accounts[0].id, choices: selectSources(accounts, accounts[0]) },
      }),
    /conflicting FEINs/,
  );
  assert.ok(info(store).reviews.every((x) => x.status === 'Pending'));
  store.close();
});

test('the add-account picker ranks insured names before tenants found only at the address', () => {
  const accounts = [
    sample('local-001', { name: 'Unrelated Office LLC' }),
    sample('local-002', { name: '10 Oak HOA' }),
    sample('local-003', { name: 'Trustees', legalName: '10 Oak Trust' }),
    sample('local-004', { name: '10 Oak Inquiry' }),
  ];
  const excluded = new Set(['local-004']);
  const search = (q: string) => additionalAccounts(accounts, excluded, q);
  assert.deepEqual(
    search('10 oak').map((r) => r.basis),
    ['Account name', 'Legal name', 'Address only'],
  );
  assert.deepEqual(
    search('#3').map((r) => r.account.id),
    ['local-003'],
  );
  assert.equal(search('#004').length, 0);
  assert.equal(search(' ').length, 0);
});

test('a shared FEIN cannot be cleared by a review outcome', () => {
  const store = new ReviewStore(':memory:', options());
  const draft = { ...blank(), name: 'Another property', fein: '012345678' };
  const save = () => store.run('owner', { op: 'save', requestId: crypto.randomUUID(), draft }) as Result;
  assert.ok(save().blocked);
  const r = info(store).reviews[0];
  const request = { op: 'decide' as const, id: r.id, version: 1, plan: r.plan, note: 'Single legal entity' };
  for (const status of ['False positive', 'Related but separate'] as const)
    assert.throws(() => store.run('owner', { ...request, status }), /cannot be dismissed/);
  store.run('owner', { ...request, status: 'Shared entity' });
  assert.ok(save().blocked);
  assert.equal(info(store).accounts.length, base.length);
  store.close();
});

function trio() {
  return [
    sample('first', {
      stage: 'CLIENT',
      name: 'Bay Hill HOA',
      legalName: 'Bay Hill Homeowners Association',
      fein: token('012345678'),
    }),
    sample('second', { name: 'Bay Hill HOA', unitCount: '17' }),
    sample('third', { name: 'Bay Hill HOA', notes: 'From a third account' }),
  ];
}
function groupRequest(store: ReviewStore) {
  const [group] = reviewGroups(info(store).reviews);
  const accounts = members(group);
  const master = accounts.find((a) => a.id === 'first')!;
  const plan = {
    master: master.id,
    choices: selectSources(accounts, master),
    checks: { verified: ['identity' as const], identityNote: 'Verified against the application' },
  };
  plan.choices.name = 'second';
  return {
    op: 'group' as const,
    items: group.map(({ id, version }) => ({ id, version })),
    status: 'Confirmed duplicate' as const,
    plan,
    note: 'Verified the association and its trustees',
  };
}
test('group decision validates membership, master, field provenance and stores one immutable preview', (t) => {
  const records = trio();
  const folder = mkdtempSync(join(tmpdir(), 'owner-group-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const settings = {
    ...options(records),
    scan: analyze(records),
    ...encryptedChanges(folder, randomBytes(32), 'group'),
  };
  const store = new ReviewStore(':memory:', settings);
  const before = info(store),
    request = groupRequest(store);
  assert.equal(request.items.length, 3);
  assert.throws(() => store.run('admin', request));
  assert.throws(() => store.run('owner', { ...request, items: request.items.slice(0, 2) }), /changed/);
  assert.throws(
    () => store.run('owner', { ...request, items: [request.items[0], request.items[0], request.items[1]] }),
    /changed/,
  );
  assert.throws(
    () => store.run('owner', { ...request, plan: { ...request.plan, master: 'outside' } }),
    /master/,
  );
  for (const source of ['outside', 'second'])
    assert.throws(
      () =>
        store.run('owner', {
          ...request,
          plan: { ...request.plan, choices: { ...request.plan.choices, notes: source } },
        }),
      /source/,
    );
  assert.throws(() => store.run('owner', { ...request, note: '' }), /reason/);
  assert.deepEqual(info(store), before);
  store.run('owner', request);
  const after = info(store);
  assert.ok(
    after.reviews.every((r) => r.status === 'Confirmed duplicate' && r.group?.plan.master === 'first'),
  );
  assert.equal(new Set(after.reviews.map((r) => r.group?.id)).size, 1);
  assert.equal(after.audit[0].action, 'Group confirmed');
  assert.deepEqual(after.accounts, before.accounts);
  assert.equal((after.audit[0].detail.proposedValues as Account).notes, 'From a third account');
  assert.equal((after.audit[0].detail.proposedValues as Account).unitCount, '17');
  assert.doesNotMatch(JSON.stringify(after), /012345678|[a-f0-9]{64}:5678/);
  assert.throws(() => store.run('owner', request), /changed/);
  assert.throws(() => store.run('owner', { op: 'merge' } as never), /disabled/);
  store.close();
  const restored = new ReviewStore(':memory:', settings);
  assert.deepEqual(info(restored), after);
  restored.close();
});
test('changed comparisons, mixed FEINs and partial chains cannot be confirmed in bulk', () => {
  const records = trio();
  const store = new ReviewStore(':memory:', { ...options(records), scan: analyze(records) });
  const request = groupRequest(store);
  const draft = { ...info(store).accounts[1], notes: 'Changed while reviewing' };
  store.run('owner', { op: 'save', draft, requestId: crypto.randomUUID() });
  assert.throws(() => store.run('owner', request), /changed/);
  assert.ok(info(store).reviews.every((r) => r.status === 'Pending'));
  store.close();
  const blocked = trio();
  blocked[2].fein = token('999995678');
  const partial = trio();
  partial[0].address = '1 Different Lane';
  partial[2].name = 'Third HOA';
  for (const list of [blocked, partial]) {
    const s = new ReviewStore(':memory:', { ...options(list), scan: analyze(list) });
    assert.throws(() => s.run('owner', groupRequest(s)), /fully compared/);
    assert.ok(info(s).reviews.every((r) => r.status === 'Pending'));
    s.close();
  }
});
test('investigations stay pending, can be rescheduled and close with an audited decision', () => {
  const records = trio();
  const store = new ReviewStore(':memory:', { ...options(records), scan: analyze(records) });
  const request = { ...groupRequest(store), status: 'Needs investigation' as const, followUp: today() };
  for (const date of ['2020-01-01', '2099-02-30', 'invalid', ''])
    assert.throws(() => store.run('owner', { ...request, followUp: date }), /follow-up/);
  store.run('owner', request);
  assert.throws(() => store.run('owner', request), /changed/);
  const open = info(store);
  assert.ok(open.reviews.every((r) => r.status === 'Pending' && r.investigation?.date === today()));
  const item = open.reviews[0];
  const change = {
    op: 'decide' as const,
    status: 'Needs investigation' as const,
    id: item.id,
    version: item.version,
    plan: item.plan,
    note: 'Request unit confirmation',
    followUp: '2099-12-31',
  };
  assert.throws(() => store.run('owner', { ...change, note: ' ' }), /reason/);
  store.run('owner', change);
  const updated = info(store);
  assert.equal(updated.audit[0].action, 'Investigation rescheduled');
  assert.equal(updated.reviews[0].investigation?.date, change.followUp);
  store.run('owner', {
    ...change,
    version: updated.reviews[0].version,
    status: 'Related but separate',
    note: 'Verified',
  });
  assert.equal(info(store).reviews[0].status, 'Related but separate');
  assert.equal(info(store).audit.filter((e) => e.action === 'Needs investigation').length, 3);
  store.close();
});
test('scan refreshes only untouched automated warnings and keeps previous evidence in the audit', (t) => {
  const records = trio();
  const dir = mkdtempSync(join(tmpdir(), 'rescan-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const settings = { ...options(records), ...encryptedChanges(dir, randomBytes(32), 'rescan') };
  const scan = analyze(records);
  let store = new ReviewStore(':memory:', { ...settings, scan });
  const initial = info(store);
  const protectedReview = initial.reviews[0];
  store.run('owner', {
    op: 'decide',
    id: protectedReview.id,
    version: protectedReview.version,
    status: 'Needs investigation',
    plan: protectedReview.plan,
    note: 'Await a reply',
    followUp: today(),
  });
  store.close();
  for (const p of scan.pairs) {
    p.reason = 'shared';
    p.priority = 'info';
    p.basis = 'Shared office';
  }
  store = new ReviewStore(':memory:', { ...settings, scan });
  const current = info(store);
  assert.equal(current.reviews.filter((r) => r.status === 'Pending').length, 1);
  assert.equal(current.reviews.filter((r) => r.status === 'Reclassified').length, 2);
  assert.equal(current.audit.filter((e) => e.action === 'Warning reclassified').length, 2);
  assert.equal(current.reviews[0].investigation?.note, 'Await a reply');
  assert.deepEqual(current.accounts, initial.accounts);
  store.close();
});
test('street-only names keep entity details and FEIN precedence', () => {
  const llc = sample('office', {
    type: 'COMMERCIAL_OTHER',
    name: '10 Oak Avenue LLC',
    legalName: '10 Oak Avenue LLC',
  });
  const draft = sample('draft', { name: '10 Oak Ave', address: '' });
  assert.equal(analyze([draft, llc]).priorities.info, 1);
  assert.equal(analyze([{ ...draft, name: '10 Oak Ave HOA' }, llc]).priorities.info, 1);
  assert.equal(analyze([draft, { ...draft, id: 'other' }]).priorities.possible, 1);
  assert.equal(
    analyze([
      { ...llc, fein: token('012345678') },
      { ...draft, fein: token('012345678') },
    ]).priorities.blocked,
    1,
  );
});
test('repeat website inquiries create separate local leads with a contact-aware internal warning', () => {
  const store = new ReviewStore(':memory:', options());
  const draft = {
    ...blank(),
    name: 'Hill Vista',
    legalName: 'Hill Vista',
    address: '8 Park Rd',
    city: 'Warwick',
    state: 'RI',
    zip: '02886',
    source: 'website-quote',
    contactName: 'Jordan Example',
    contactEmail: 'j@example.invalid',
    contactPhone: '4015550123',
    unitCount: '16',
  };
  const intake = (data: Account) =>
    store.run('owner', { op: 'website', draft: data, requestId: crypto.randomUUID() }) as Result;
  const first = intake(draft),
    second = intake(draft);
  assert.ok(first.id && second.id && first.id !== second.id);
  assert.equal(info(store).reviews[0].inquiry, 'Repeat inquiry');
  const contact = intake({ ...draft, name: 'Original', legalName: '', source: 'website-contact' });
  const result = info(store);
  const submitted = result.accounts.find((a) => a.id === contact.id)!;
  assert.equal(submitted.name, draft.contactName);
  assert.equal(submitted.producer, 'Jamie Chen');
  assert.equal(result.reviews[0].priority, 'likely');
  assert.equal(result.reviews[0].inquiry, 'Contact inquiry');
  assert.equal(
    analyze([
      draft,
      { ...draft, id: 'different', address: '7 Harbor St', name: 'Unrelated', legalName: 'Unrelated' },
    ]).potential,
    0,
  );
  assert.equal(analyze([draft, { ...draft, id: 'other', unitCount: '20' }]).priorities.possible, 1);
  store.close();
});
test('the ordinary submission path never accepts an Owner correction', () => {
  const store = new ReviewStore(':memory:', options());
  const draft = info(store).accounts[1];
  const hit = (store.run('owner', { op: 'check', draft }) as Check).matches[0];
  const plan = { ...defaultProposal({ a: draft, b: hit.record! }), edits: { name: 'Different' } };
  assert.throws(
    () => store.run('owner', { op: 'propose', draft, token: hit.token, plan, note: 'Submit' }),
    /Only the Owner/,
  );
  assert.equal(info(store).reviews.length, 0);
  store.close();
});

test('loading details refreshes untouched scan pairs once and preserves the original audit and decisions', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'cases-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const records = trio();
  const optionsV3 = {
    ...options(records),
    ...encryptedChanges(dir, randomBytes(32), 'sample'),
    scan: analyze(records),
  };
  const first = new ReviewStore(':memory:', optionsV3);
  const original = info(first).reviews;
  for (const [i, status] of ['Needs investigation', 'False positive'].entries()) {
    const { id, version, plan } = original[i];
    first.run('owner', {
      op: 'decide',
      id,
      version,
      status: status as 'Needs investigation' | 'False positive',
      plan,
      followUp: today(),
      note: 'Previous reviewer decision',
    });
  }
  const old = info(first);
  first.close();
  const asOf = '2026-04-15T20:45:00Z';
  const loaded = records.map((a) => ({ ...a, contactName: 'New information', detailDate: asOf }));
  const next = {
    ...optionsV3,
    baseline: new Map(loaded.map((a) => [a.id, a])),
    retention: {
      asOf,
      records: Object.fromEntries(
        loaded.map((a) => [
          a.id,
          {
            Contacts: [],
            Policies: [],
            Quotes: [],
            Activities: [],
            Documents: [],
            Invoices: [],
            Commissions: [],
          },
        ]),
      ),
      totals: {
        Contacts: 0,
        Policies: 0,
        Quotes: 0,
        Activities: 0,
        Documents: 0,
        Invoices: 0,
        Commissions: 0,
      },
    },
  };
  const second = new ReviewStore(':memory:', next);
  const refreshed = info(second);
  assert.deepEqual(refreshed.audit.slice(1), old.audit);
  assert.deepEqual(refreshed.audit[0].detail.refreshed, [original[2].id]);
  assert.equal(refreshed.reviews[2].a.detailDate, asOf);
  assert.equal(refreshed.reviews[2].version, original[2].version + 1);
  assert.equal(refreshed.reviews[0].investigation?.note, 'Previous reviewer decision');
  assert.equal(refreshed.reviews[1].status, 'False positive');
  second.close();
  const third = new ReviewStore(':memory:', next);
  assert.deepEqual(info(third), refreshed);
  third.close();
});

test('a partial or miscounted import fails closed', () => {
  const data = {
    source: 'main' as const,
    key: pepper,
    unique: 1,
    asOf: '2026-04-15T19:00:00Z',
    rows: [['LEAD', 'ASSOCIATION', 'A', '', '', '', '', '', '', '']],
    stats: {
      scanned: 1,
      fetched: 1,
      valid: 0,
      stage: { LEAD: 1 },
      more: false,
      active: 1,
      distinct: 0,
      missing: 1,
      reused: 0,
      shared_pairs: 0,
      affected: 0,
      invalid: 0,
    },
  };
  assert.equal(importRows(data).accounts.length, 1);
  assert.throws(() => importRows({ ...data, stats: { ...data.stats, more: true } }));
  assert.throws(() => importRows({ ...data, unique: 0 }));
  assert.throws(() => importRows({ ...data, stats: { ...data.stats, reused: 1 } }));
  const key = createHash('sha256').update(data.rows[0].slice(0, 8).join('|')).digest('hex');
  const extra = {
    capture: data.asOf,
    asOf: '2026-04-15T20:00:00Z',
    keys: { 'local-001': key },
    contacts: { 'local-001': [{ name: 'A Sample', type: 'President', isPrimary: true }] },
    profiles: { 'local-001': { notes: 'Protected', county: 'Kent', unitCount: '8' } },
    records: {
      'local-001': {
        Contacts: ['A Sample'],
        Policies: [],
        Quotes: [],
        Activities: ['Sample call'],
        Documents: [],
        Invoices: [],
        Commissions: [],
      },
    },
    totals: { Contacts: 1, Policies: 0, Quotes: 0, Activities: 1, Documents: 0, Invoices: 0, Commissions: 0 },
  };
  for (const broken of [
    { capture: 'other' },
    { keys: { 'local-001': 'changed' } },
    { contacts: {} },
    { totals: { ...extra.totals, Invoices: 1 } },
  ])
    assert.throws(() => applyDetails({ ...extra, ...broken }, data, importRows(data).accounts));
  const accounts = importRows(data).accounts;
  const link = applyDetails(extra, data, accounts);
  assert.equal(accounts[0].contactName, 'A Sample');
  assert.equal(accounts[0].attributes?.county, 'Kent');
  assert.equal(accounts[0].retained?.Invoices, 0);
  assert.equal(link.records['local-001'].Activities.length, 1);
});
test('the private launcher requires its own session', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'launcher-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const a = access(true, '127.0.0.1:8817', dir);
  a.publish();
  const grant = readFileSync(join(dir, 'Open CRM.html'), 'utf8').match(/#access=([0-9a-f]{64})/)![1];
  assert.equal(a.unlock(''), null);
  assert.equal(a.allowed('crmSnapshotQA=invalid'), false);
  const cookie = a.unlock(grant)!;
  assert.match(cookie, /HttpOnly; SameSite=Strict/);
  assert.ok(a.allowed(cookie));
  assert.equal(access(true, '127.0.0.1:8817', dir).allowed(cookie), false);
});
