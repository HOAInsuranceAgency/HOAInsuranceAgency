import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { ReviewStore, type PrivateCopy } from '../duplicate-preview/store';
import { analyze, encode } from './snapshot';
import { workingCopy, encryptedChanges } from './workingCopy';
import { gates, readiness, reviewLabel } from '../../src/features/duplicates/safeguards';
import { members, groupPreview, selectSources, today } from '../../src/features/duplicates/groups';
import {
  blank,
  chooseAll,
  preview,
  type Account,
  type Review,
  type Summary,
  type Check,
  type Result,
  type Proposal,
  type Request,
} from '../../src/features/duplicates/model';
import { reviewEvidence, reviewSources } from '../../src/features/duplicates/reviewEvidence';

const token = (v: string) => encode('a'.repeat(64), v);
const record = (id: string, values: Partial<Account> = {}): Account => ({
  ...blank(),
  version: 1,
  id,
  name: 'Beach Walk HOA',
  address: '12 Bay St',
  city: 'Newport',
  state: 'RI',
  zip: '02840',
  ...values,
});
const setup = (rows = [record('one'), record('two'), record('three')]) => {
  const options: PrivateCopy = {
    baseline: new Map(rows.map((a) => [a.id, a])),
    scan: analyze(rows),
    encode: token,
    captured: '2026-10-01',
    persist() {},
    restore() {},
  };
  return new ReviewStore(':memory:', options);
};
const state = (s: ReviewStore) => s.run('owner', { op: 'summary' }) as Summary;
const pair = (s: ReviewStore, a: string, b: string) =>
  state(s).reviews.find((r) => [r.a.id, r.b.id].sort().join('/') === [a, b].sort().join('/'))!;
const decision = (
  r: Review,
  master: string,
  status: Extract<Request, { op: 'decide' }>['status'] = 'Confirmed duplicate',
) => {
  const side = r.a.id === master ? 'a' : 'b';
  const plan: Proposal = { master: side, choices: chooseAll(r, side) };
  return {
    op: 'decide' as const,
    id: r.id,
    version: r.version,
    status,
    note: 'Reviewed the application',
    plan,
  };
};
const groupRequest = (items: Review[], id: string) => {
  const records = members(items);
  const preferred = records.find((a) => a.id === id)!;
  return {
    op: 'group' as const,
    items: items.map(({ id, version }) => ({ id, version })),
    plan: { master: id, choices: selectSources(records, preferred) },
    note: 'Same insured per application',
    status: 'Confirmed duplicate' as const,
  };
};
const verify = {
  verified: ['identity' as const],
  identityNote: 'Compared legal names on application and policy.',
};
test('a blocked edit uses both original saved tokens even when their last four digits match', () => {
  const s = setup([
    record('one', { fein: token('012345678') }),
    record('two', { name: 'Other association', address: '1 New St', fein: token('222225678') }),
  ]);
  const previous = state(s);
  const draft = { ...previous.accounts[1], fein: '012345678' };
  const result = s.run('owner', { op: 'save', draft, requestId: randomUUID() }) as Result;
  assert.ok(result.blocked);
  const r = state(s).reviews[0];
  assert.ok(r.unsaved && r.changedFein && r.conflict);
  assert.throws(() => s.run('owner', decision(r, 'one')), /different FEIN/);
  assert.deepEqual(previous.accounts, state(s).accounts);
  assert.doesNotMatch(JSON.stringify(state(s)), /012345678|222225678/);
  s.close();
});

test('reopening when a later proposal exists keeps one pending pair, its new draft and both histories', () => {
  const s = setup([record('one'), record('two')]);
  const original = state(s).reviews[0];
  s.run('owner', decision(original, 'one', 'Related but separate'));
  const old = state(s).reviews[0];
  const check = s.run('owner', { op: 'check', draft: old.a, compareId: old.b.id }) as Check;
  s.run('owner', {
    op: 'propose',
    draft: old.a,
    compareId: old.b.id,
    token: check.matches[0].token,
    plan: old.plan,
    note: 'Check again',
  });
  const current = state(s).reviews[0];
  s.run('owner', { ...decision(current, 'one', 'Save draft'), note: 'Preserve this note' });
  const next = state(s).reviews[0];
  assert.throws(() => s.run('owner', decision(next, 'one')), /separate/);
  s.run('owner', { op: 'reopen', id: old.id, version: old.version, note: 'More evidence' });
  const active = state(s).reviews.filter((r) => r.status === 'Pending');
  assert.equal(active.length, 1);
  assert.equal(active[0].draft?.note, 'Preserve this note');
  assert.throws(() => s.run('owner', decision(next, 'one')), /Refresh/);
  s.run('owner', decision(active[0], 'one'));
  assert.equal(state(s).reviews[0].status, 'Confirmed duplicate');
  s.close();
});
test('draft revisions are Owner-only, never apply source edits and keep FEINs out of free-text audit notes', () => {
  const s = new ReviewStore(':memory:');
  const before = state(s),
    r = before.reviews[0];
  const cmd = { ...decision(r, r[r.plan.master].id, 'Save draft'), note: 'Call back re 01-2345678' };
  for (const role of ['staff', 'producer', 'admin'] as const) assert.throws(() => s.run(role, cmd), /Owner/);
  s.run('owner', cmd);
  const after = state(s);
  assert.equal(after.reviews[0].draft?.note, 'Call back re [masked]');
  assert.deepEqual(after.accounts, before.accounts);
  assert.equal(after.audit[0].role, 'Owner');
  s.close();
});
test('a previously blank FEIN stays blank after a rejected edit, including its master preview', () => {
  const s = setup([
    record('one', { fein: token('012345678') }),
    record('two', { name: 'Separate insured', address: '1 New St' }),
  ]);
  const draft = { ...state(s).accounts[1], fein: '012345678' };
  s.run('owner', { op: 'save', draft, requestId: randomUUID() });
  const r = state(s).reviews[0];
  assert.ok(r.changedFein);
  assert.equal(r.a.fein, '');
  assert.equal(preview(r, decision(r, 'two').plan).fein, '');
  assert.throws(() => s.run('owner', decision(r, 'one')), /saved FEIN/);
  s.close();
});
test('FEIN cannot follow Use all, a forged field choice, a proposal or an incompatible master', () => {
  const s = setup([record('one', { fein: token('012345678') }), record('two')]);
  const r = pair(s, 'one', 'two'),
    request = decision(r, 'two');
  const other = request.plan.master === 'a' ? 'b' : 'a';
  const choices = chooseAll(r, other, request.plan.master);
  assert.equal(choices.fein, request.plan.master);
  const forged: Proposal = { ...request.plan, choices: { ...choices, fein: other } };
  assert.equal(preview(r, forged).fein, '');
  assert.throws(() => s.run('owner', { ...request, plan: forged }), /FEIN/);
  assert.throws(() => s.run('owner', request), /FEIN/);
  const check = s.run('owner', { op: 'check', draft: r.a, compareId: r.b.id }) as Check;
  assert.throws(
    () =>
      s.run('owner', {
        op: 'propose',
        draft: r.a,
        compareId: r.b.id,
        token: check.matches[0].token,
        plan: forged,
        note: 'test',
      }),
    /FEIN/,
  );
  s.close();
});
test('a Trust and LLC group keeps the FEIN on its holder and requires legal evidence for confirmation', () => {
  const s = setup([
    record('one', { legalEntityType: 'TRUST', fein: token('012345678') }),
    record('two', { legalEntityType: 'LLC', stage: 'CLIENT' }),
    record('three'),
  ]);
  const reviews = state(s).reviews,
    accounts = members(reviews);
  const bad = groupRequest(reviews, 'two'),
    good = groupRequest(reviews, 'one');
  assert.equal(groupPreview(accounts, bad.plan).fein, '');
  assert.throws(() => s.run('owner', bad), /FEIN/);
  assert.throws(
    () => s.run('owner', { ...bad, plan: { ...bad.plan, choices: { ...bad.plan.choices, fein: 'one' } } }),
    /FEIN/,
  );
  assert.throws(() => s.run('owner', good), /legal identity/);
  assert.throws(
    () => s.run('owner', { ...good, plan: { ...good.plan, checks: { verified: ['identity'] } } }),
    /evidence/,
  );
  assert.equal(
    state(s).reviews.every((r) => r.status === 'Pending'),
    true,
  );
  s.close();
});
test('conflicting account types or insured names require explicit Owner verification and a reason', () => {
  for (const values of [{ legalName: 'Other legal name' }, { type: 'PERSONAL' as const }]) {
    const s = setup([record('one'), record('two', values)]);
    const r = state(s).reviews[0],
      cmd = decision(r, 'one');
    assert.throws(() => s.run('owner', cmd), /legal identity/);
    cmd.plan.checks = verify;
    s.run('owner', cmd);
    assert.deepEqual(state(s).reviews[0].plan.checks, verify);
    assert.equal(reviewLabel(state(s).reviews[0]), 'Confirmed — corrections required');
    s.close();
  }
});
test('one master applies transitively and confirmed accounts cannot be separated indirectly', () => {
  const s = setup();
  s.run('owner', decision(pair(s, 'one', 'two'), 'one'));
  const bc = pair(s, 'two', 'three');
  assert.deepEqual(bc.links?.masters, ['one']);
  assert.throws(() => s.run('owner', decision(bc, 'two')), /master one/);
  s.run('owner', decision(pair(s, 'one', 'three'), 'one'));
  for (const status of ['Related but separate', 'False positive'] as const)
    assert.throws(() => s.run('owner', decision(bc, 'two', status)), /already connected/);
  s.close();
});
test('a persistent separate relationship blocks a later bridge until an audited Owner reopening', () => {
  const s = setup();
  s.run('owner', decision(pair(s, 'two', 'three'), 'two', 'Related but separate'));
  s.run('owner', decision(pair(s, 'one', 'two'), 'one'));
  const link = pair(s, 'one', 'three');
  assert.ok(link.links?.related.length);
  assert.throws(() => s.run('owner', decision(link, 'one')), /separate/);
  const old = pair(s, 'two', 'three');
  const cmd = { op: 'reopen' as const, id: old.id, version: old.version, note: 'New policy evidence' };
  assert.throws(() => s.run('admin', cmd));
  assert.throws(() => s.run('owner', { ...cmd, note: '  ' }), /reason/);
  s.run('owner', cmd);
  assert.throws(() => s.run('owner', cmd), /changed/);
  assert.equal(state(s).audit[0].action, 'Owner decision reopened');
  assert.equal(state(s).audit[0].detail.note, cmd.note);
  s.run('owner', decision(link, 'one'));
  s.close();
});
test('reopening a confirmed group restores one draft atomically and keeps the prior decision in audit', () => {
  const s = setup();
  const req = groupRequest(state(s).reviews, 'one');
  req.plan.choices.name = 'three';
  s.run('owner', req);
  const r = state(s).reviews[0];
  s.run('owner', { op: 'reopen', id: r.id, version: r.version, note: 'Correct a field' });
  const reopened = state(s);
  assert.ok(
    reopened.reviews.every(
      (r) => r.status === 'Pending' && r.groupDraft?.plan.choices.name === 'three' && !r.group,
    ),
  );
  assert.equal(reopened.audit.filter((e) => e.action === 'Owner decision reopened').length, 3);
  assert.equal(reopened.audit.filter((e) => e.action === 'Group confirmed').length, 1);
  s.close();
});
test('contact, document, field, master, note and follow-up drafts survive encrypted restarts and stale saves', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'owner-draft-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { copy } = workingCopy(true);
  const options = { ...copy, ...encryptedChanges(dir, randomBytes(32), copy.captured) };
  let s = new ReviewStore(':memory:', options);
  const initial = state(s),
    r = pair(s, 'local-001', 'local-002');
  const req = decision(r, 'local-001', 'Save draft');
  const other = req.plan.master === 'a' ? 'b' : 'a';
  req.plan.choices.name = other;
  req.plan.edits = { unitCount: '32' };
  const values = preview(r, req.plan);
  const evidence = reviewEvidence({
    accounts: [r.a, r.b],
    values,
    retention: initial.retention,
    sources: reviewSources([r.a, r.b], req.plan.choices, req.plan.edits),
  });
  req.plan.checks = {
    ...verify,
    alternateEmail: 'office@example.test',
    people: { 'local-002': 'same' },
    documents: { 'files-0': 'possible' },
    reviewed: evidence.flags.slice(0, 1).map((f) => f.id),
  };
  const save = { ...req, followUp: today() };
  s.run('owner', save);
  assert.throws(() => s.run('owner', save), /Refresh/);
  assert.equal(state(s).audit[0].action, 'Review draft saved');
  s.close();
  s = new ReviewStore(':memory:', options);
  const restored = pair(s, 'local-001', 'local-002');
  assert.deepEqual(restored.draft?.plan, req.plan);
  assert.equal(restored.draft?.followUp, today());
  assert.equal(restored.draft?.note, req.note);
  assert.equal(restored.status, 'Pending');
  assert.deepEqual(state(s).accounts, initial.accounts);
  s.run('owner', {
    ...save,
    version: restored.version,
    status: 'Needs investigation',
    note: 'Check legal name',
  });
  const inv = pair(s, 'local-001', 'local-002');
  assert.deepEqual(inv.draft?.plan, req.plan);
  assert.equal(inv.investigation?.note, 'Check legal name');
  s.run('owner', { op: 'save', draft: { ...inv.a, notes: 'Changed' }, requestId: randomUUID() });
  const stale = pair(s, 'local-001', 'local-002');
  assert.ok(stale.stale && stale.draft);
  assert.throws(() => s.run('owner', { ...save, version: stale.version }), /changed/);
  s.close();
});
test('group investigation and draft revisions preserve cross-account choices, date and original audit', () => {
  const s = setup();
  const req = groupRequest(state(s).reviews, 'three');
  req.plan.choices.name = 'one';
  const plan = { ...req.plan, edits: { unitCount: '26' }, checks: verify };
  s.run('owner', { ...req, status: 'Save draft', note: '', plan });
  const saved = state(s);
  assert.ok(
    saved.reviews.every(
      (r) => r.groupDraft?.plan.choices.name === 'one' && r.groupDraft.plan.master === 'three',
    ),
  );
  assert.throws(() => s.run('owner', req), /changed/);
  const next = groupRequest(saved.reviews, 'three');
  s.run('owner', { ...next, status: 'Needs investigation', followUp: today(), plan });
  const revisited = state(s);
  assert.ok(
    revisited.reviews.every(
      (r) => r.groupDraft?.followUp === today() && r.groupDraft.plan.edits?.unitCount === '26',
    ),
  );
  assert.equal(revisited.audit.filter((e) => e.action === 'Review draft saved').length, 3);
  assert.deepEqual(saved.accounts, revisited.accounts);
  s.close();
});
test('readiness is derived server side and unresolved metadata, contacts or field warnings cannot be waived', () => {
  const s = new ReviewStore(':memory:', workingCopy(true).copy);
  const req = decision(pair(s, 'local-001', 'local-002'), 'local-001');
  req.plan.checks = { ...verify, verified: [...gates], documents: { 'files-0': 'distinct' } };
  s.run('owner', req);
  const result = pair(s, 'local-001', 'local-002');
  assert.equal(reviewLabel(result), 'Confirmed — corrections required');
  const open = readiness(result.evidence, result.plan.checks).open;
  assert.ok(open.includes('documents') && open.includes('fields') && open.includes('contacts'));
  assert.deepEqual(state(s).audit[0].detail.readiness, readiness(result.evidence, result.plan.checks));
  s.close();
});
test('only completed checks can be ready and readiness never permits a merge', () => {
  const s = setup([record('one'), record('two')]);
  const req = decision(pair(s, 'one', 'two'), 'one');
  req.plan.checks = { verified: [...gates] };
  assert.throws(
    () =>
      s.run('owner', {
        ...req,
        plan: { ...req.plan, checks: { verified: ['bogus'] } },
      } as unknown as Request),
    /readiness/,
  );
  s.run('owner', req);
  const r = state(s).reviews[0];
  assert.equal(reviewLabel(r), 'Ready for merger');
  assert.throws(() => s.run('owner', { op: 'merge' } as never), /disabled/);
  s.run('owner', { op: 'save', draft: { ...r.a, notes: 'Account changed' }, requestId: randomUUID() });
  assert.equal(reviewLabel(state(s).reviews[0]), 'Confirmed — corrections required');
  s.close();
});
