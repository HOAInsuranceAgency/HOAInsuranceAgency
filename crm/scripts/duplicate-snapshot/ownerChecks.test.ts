import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { masterRecommendation, policyHistory } from '../../src/features/duplicates/master';
import {
  reviewEvidence,
  reviewSources,
  normalizeDocumentName,
  type ReviewChoices,
} from '../../src/features/duplicates/reviewEvidence';
import {
  blank,
  defaultProposal,
  preview,
  type Account,
  type Retention,
  type Summary,
  type Review,
  type Result,
} from '../../src/features/duplicates/model';
import { groupPreview, members, selectSources } from '../../src/features/duplicates/groups';
import { ReviewStore } from '../duplicate-preview/store';
import { workingCopy, encryptedChanges } from './workingCopy';
const row = (id: string, extra: Partial<Account> = {}): Account => ({
  ...blank(),
  version: 1,
  id,
  name: 'Pine Grove',
  ...extra,
});
const records = (items: Partial<Retention> = {}): Retention => ({
  Contacts: [],
  Quotes: [],
  Policies: [],
  Documents: [],
  Activities: [],
  Invoices: [],
  Commissions: [],
  ...items,
});
const info = (s: ReviewStore) => s.run('owner', { op: 'summary' }) as Summary;
function build() {
  const { copy } = workingCopy(true);
  const s = new ReviewStore(':memory:', copy);
  const before = info(s),
    r = before.reviews.find((x) => [x.a, x.b].some((a) => a.id === 'local-001'))!;
  const confirm = (checks: ReviewChoices, edits = {}) =>
    s.run('owner', {
      op: 'decide',
      status: 'Confirmed duplicate',
      id: r.id,
      version: r.version,
      plan: {
        ...r.plan,
        edits,
        checks: {
          ...{ verified: ['identity' as const], identityNote: 'Verified against the application' },
          ...checks,
        },
      },
      note: 'Testing a proposed decision',
    });
  return { s, before, r, confirm };
}

test('another contact cannot silently fill missing primary details in a pair or expanded group', () => {
  const a = row('master', { stage: 'CLIENT', contactName: 'Avery', contactEmail: 'avery@example.test' });
  const b = row('second', { contactName: 'Taylor', contactPhone: '401-555-0123' });
  const pair = { a, b },
    plan = defaultProposal(pair);
  assert.equal(preview(pair, plan).contactPhone, '');
  const accounts = [a, b, row('third')],
    group = { master: a.id, choices: selectSources(accounts, a) };
  assert.equal(groupPreview(accounts, group).contactPhone, '');
  const evidence = reviewEvidence({
    accounts,
    sources: group.choices,
    values: groupPreview(accounts, group),
  });
  assert.equal(evidence.people.rows[1].handling, 'separate');
  assert.deepEqual(evidence.people.sourceOnly, ['Contact phone']);
  assert.equal(
    groupPreview(accounts, { ...group, checks: { people: { second: 'same' } } }).contactPhone,
    b.contactPhone,
  );
  assert.equal(
    preview(pair, { ...plan, checks: { people: { second: 'same' } } }).contactPhone,
    b.contactPhone,
  );
});
test('master suggestions are stable across input order, never choose drafts and prefer supported records', () => {
  const light = row('basic'),
    rich = row('rich', { legalName: 'Pine Grove Trust', notes: 'Details '.repeat(60) });
  const client = row('client', { stage: 'CLIENT' }),
    bound = row('bound', { stage: 'CLIENT', history: { active: 0, through: [], bound: 1 } });
  const active = row('active', {
    stage: 'CLIENT',
    history: { active: 1, bound: 0, through: ['2027-06-01'] },
  });
  const verified = row('verified', {
    legalName: 'Pine Grove',
    history: { active: 0, bound: 0, through: [], verifiedLegalName: 'Pine Grove' },
  });
  for (const [better, worse] of [
    [rich, light],
    [client, rich],
    [active, bound],
    [bound, client],
    [verified, rich],
  ]) {
    assert.equal(defaultProposal({ a: worse, b: better }).master, 'b');
    assert.equal(defaultProposal({ a: better, b: worse }).master, 'a');
  }
  assert.equal(masterRecommendation([light, active, verified, bound, client])?.id, 'active');
  assert.equal(defaultProposal({ a: { ...active, id: '' }, b: light }).master, 'b');
  assert.equal(masterRecommendation([row('z'), row('y')])?.id, 'y');
  assert.ok(masterRecommendation([row('z'), row('y')])?.tied);
  assert.ok(!masterRecommendation([rich])?.reasons.includes('Verified legal name'));
});
test('policy discrepancies distinguish active terms, cancelled history and binder limits from account TIV', () => {
  const links = records({
    Policies: [
      'A · CANCELLED · 2025-01-01 · 2026-01-01 · GL',
      'B · ACTIVE · 2026-10-08 · 2027-10-08 · Property',
    ],
  });
  const a = row('left', {
    currentPolicyExpiration: '2027-05-14',
    totalInsuredValue: '500000',
    notes: 'Binder confirms property limit $530,000. Other figures are historical.',
    history: policyHistory(links),
  });
  const b = row('right', { notes: 'Date conflict: one source says January 6, 2027. Verify.' });
  const plan = defaultProposal({ a, b }),
    values = preview({ a, b }, plan);
  const evidence = () =>
    reviewEvidence({ accounts: [a, b], values, sources: reviewSources([a, b], plan.choices) });
  const issue = (id: string) => evidence().flags.find((f) => f.id === id);
  assert.equal(issue('active-expiry')?.suggestedDate, '2027-10-08');
  assert.ok(issue('limit-530000'));
  assert.match(issue('date-note-right')!.message, /January 6, 2027/);
  assert.equal(values.totalInsuredValue, '500000');
  assert.equal(values.currentPolicyExpiration, '2027-05-14');
  links.Policies.push('C · ACTIVE · 2026-04-01 · 2027-04-01 · D&O');
  a.history = policyHistory(links);
  assert.equal(issue('active-expiry')?.suggestedDate, undefined);
  a.history = policyHistory(records({ Policies: [links.Policies[0]] }));
  assert.equal(issue('active-expiry'), undefined);
  assert.equal(issue('limit-530000'), undefined);
});
test('a filename match retains original references, labels and dates even when the categories differ', () => {
  assert.equal(normalizeDocumentName('Board — Quote (1).PDF'), normalizeDocumentName('board_quote.pdf'));
  assert.notEqual(normalizeDocumentName('Coverage 2025.pdf'), normalizeDocumentName('Coverage 2026.pdf'));
  assert.notEqual(normalizeDocumentName('Quote.pdf'), normalizeDocumentName('Quote.doc'));
  const { s, before, confirm } = build();
  confirm(
    { documents: { 'files-0': 'possible' }, reviewed: ['active-expiry'] },
    { currentPolicyExpiration: '2027-03-01' },
  );
  const after = info(s),
    saved = after.reviews.find((x) => x.decidedBy)!;
  assert.equal(saved.evidence!.files.length, 1);
  const file = saved.evidence!.files[0];
  assert.equal(file.handling, 'possible');
  assert.equal(file.contentVerified, false);
  assert.equal(new Set(file.items.map((i) => i.category)).size, 2);
  for (const item of file.items)
    assert.ok(before.retention!.records[item.account].Documents.includes(item.original));
  assert.ok(saved.evidence!.flags.find((f) => f.id === 'active-expiry')?.reviewed);
  assert.deepEqual(before.accounts, after.accounts);
  assert.deepEqual(before.retention, after.retention);
  assert.equal((after.audit[0].detail.after as Review).evidence!.files[0].handling, 'possible');
  s.close();
});
test('Owner can retain alternate contact names, emails and phones or keep a different person separate', () => {
  const { s, confirm, r, before } = build();
  const other = r[r.plan.master === 'a' ? 'b' : 'a'];
  confirm(
    { people: { [other.id]: 'same' }, alternateEmail: 'backup@example.test' },
    { contactName: 'Corrected Contact' },
  );
  const result = info(s).reviews.find((x) => x.decidedBy)!.evidence!.people;
  assert.deepEqual(result.otherNames, ['Jordan Park']);
  assert.ok(result.otherEmails.includes(other.contactEmail));
  assert.ok(result.otherEmails.includes('backup@example.test'));
  assert.equal(result.rows.length, 2);
  assert.deepEqual(info(s).accounts, before.accounts);
  s.close();
  const separate = build();
  separate.confirm({ people: { [other.id]: 'separate' } });
  const stored = info(separate.s).reviews.find((x) => x.decidedBy)!;
  assert.equal(stored.evidence!.people.rows.find((c) => c.key === other.id)?.handling, 'separate');
  assert.equal(stored.evidence!.people.otherEmails.length, 0);
  assert.equal(preview(stored, stored.plan).contactPhone, '');
  assert.ok(stored.evidence!.people.rows.some((c) => c.contactPhone === other.contactPhone));
  separate.s.close();
});
test('the API rejects forged source references, removals, verification claims or bad addresses atomically', () => {
  const { s, before, confirm, r } = build();
  for (const raw of [
    { people: { missing: 'same' } },
    { people: { [r[r.plan.master].id]: 'same' } },
    { documents: { 'files-0': 'remove' } },
    { documents: { 'files-8': 'possible' } },
    { reviewed: ['invented'] },
    { alternateEmail: 'invalid' },
    { contentVerified: true },
    { documents: { 'files-0': 'identical' } },
  ])
    assert.throws(() => confirm(raw as unknown as ReviewChoices));
  assert.throws(() => s.run('owner', { op: 'merge' } as never), /disabled/);
  assert.deepEqual(info(s), before);
  s.close();
});
test('group reconciliation and original metadata survive protected restart without a new scan or duplicate audit', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'review-history-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { copy } = workingCopy(true);
  const options = { ...copy, ...encryptedChanges(dir, randomBytes(32), copy.captured) };
  const s = new ReviewStore(':memory:', options),
    start = info(s);
  const pair = start.reviews.find((r) => [r.a, r.b].some((a) => a.id === 'local-001'))!;
  const group = (
    s.run('owner', {
      op: 'extend',
      accountId: 'local-006',
      accountVersion: 1,
      items: [{ id: pair.id, version: pair.version }],
      note: 'Third candidate',
    }) as Result
  ).group!;
  const list = members(group),
    master = list.find((a) => a.id === 'local-001')!;
  const plan = {
    master: master.id,
    choices: selectSources(list, master),
    checks: {
      ...{ verified: ['identity' as const], identityNote: 'Verified against the application' },
      people: { 'local-002': 'same' as const },
      documents: { 'files-0': 'distinct' as const },
    },
  };
  s.run('owner', {
    op: 'group',
    items: group.map(({ id, version }) => ({ id, version })),
    status: 'Confirmed duplicate',
    plan,
    note: 'Checked the available records',
  });
  const end = info(s);
  s.close();
  const reopened = new ReviewStore(':memory:', options);
  const after = info(reopened);
  assert.deepEqual(after, end);
  const evidence = after.reviews.find((x) => x.group)!.group!.evidence!;
  assert.equal(evidence.recommendation?.id, master.id);
  assert.equal(evidence.files[0].handling, 'distinct');
  assert.equal(evidence.loaded, 2);
  assert.ok(evidence.people.otherEmails.includes('old-jordan@example.test'));
  assert.equal(after.audit[0].action, 'Group confirmed');
  assert.deepEqual(start.accounts, after.accounts);
  reopened.close();
});
