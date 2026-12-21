import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { ReviewStore } from '../duplicate-preview/store';
import {
  defaultProposal,
  type Account,
  type AuditPage,
  type Check,
  type Result,
  type Summary,
} from '../../src/features/duplicates/model';
import {
  attachGate,
  buildDraft,
  call,
  directory,
  findAccount,
  persist,
  prepare,
  toAccount,
  updateAccount,
  type Pending,
} from './service';
import { communicationRequest, client } from './fixtures';

function local(t: TestContext, answer = true) {
  const store = new ReviewStore(':memory:');
  const seen: Pending[] = [];
  const release = attachGate((request) => {
    seen.push(request);
    request.resolve(answer);
  });
  t.mock.method(globalThis, 'fetch', async (path: string, { body, headers }: RequestInit) => {
    assert.equal(path, '/api/review');
    assert.equal(new Headers(headers).get('X-Preview-User'), 'owner');
    return Response.json(store.run('owner', JSON.parse(String(body))));
  });
  t.after(() => {
    release();
    store.close();
  });
  const summary = async () => ({
    ...(await call<Summary>({ op: 'summary' })),
    audit: (await call<AuditPage>({ op: 'audit' })).events,
  });
  return { seen, store, summary };
}

async function propose(draft: Account, session: string) {
  const check = await call<Check>({ op: 'check', draft, session });
  const hit = check.matches.find((m) => m.record?.id === 'client-101')!;
  const plan = defaultProposal({ a: draft, b: hit.record! });
  plan.choices.name = 'a';
  const result = await call<Result>({
    op: 'propose',
    draft,
    token: hit.token,
    session,
    plan,
    note: 'Verify name',
  });
  return { check, id: result.id };
}

test('New Lead, a comparison and a separate save share one request, proposal and audit trail', async (t) => {
  const { seen, summary } = local(t);
  const draft = buildDraft(
    undefined,
    {
      name: 'Quills Reach HOA',
      leadSource: 'PHONE',
      propertyType: 'CONDO',
      contactName: 'Fictional Agent',
      unitCount: '12',
      totalInsuredValue: '3200000',
      contactEmail: 'agent@example.invalid',
    },
    'producer',
  );
  const requestId = crypto.randomUUID();
  const proposal = await propose(draft, requestId);
  const duplicateCheck = await prepare(draft, requestId);
  assert.ok(duplicateCheck);
  assert.ok(seen[0].check.matches.find((m) => m.record?.id === 'client-101')?.alreadyPending);
  const created = (await communicationRequest('createLead', { requestId, duplicateCheck })) as { id: string };
  const lead = await findAccount(created.id);
  assert.equal(lead.producer, 'Jamie Chen');
  assert.equal(toAccount(lead).unitCount, 12);
  assert.equal(toAccount(lead).propertyType, 'CONDO');
  assert.equal(toAccount(lead).leadSource, 'PHONE');
  const contacts = await client.models.Contact.list({ accountId: created.id });
  assert.equal(contacts.data[0].name, 'Fictional Agent');
  const after = await summary();
  const linked = after.reviews.find((r) => r.id === proposal.id)!;
  assert.equal(linked.a.id, created.id);
  assert.equal(linked.plan.choices.name, 'a');
  assert.equal(linked.stale, false);
  assert.ok(after.flagged.includes(created.id));
  assert.equal(after.audit.filter((x) => x.action === 'Warning displayed').length, 1);
  assert.ok(after.audit.some((x) => x.action === 'Proposal linked to saved lead'));
  assert.equal(await persist(duplicateCheck, requestId, 'New lead'), created.id);
  assert.deepEqual(await summary(), after);
  await call({
    op: 'decide',
    id: linked.id,
    version: linked.version,
    status: 'Confirmed duplicate',
    note: 'Checked insured details',
    plan: {
      ...linked.plan,
      checks: { verified: ['identity' as const], identityNote: 'Verified against the application' },
    },
  });
  assert.deepEqual(await directory(), after.accounts);
});

test('Lost create response recovers the original lead before checking its own FEIN', async (t) => {
  const { seen, summary, store } = local(t);
  const requestId = crypto.randomUUID();
  const draft = buildDraft(undefined, {
    name: 'Fictional Snowbell Court',
    leadSource: 'PHONE',
    fein: '00-0009326',
  });
  const first = await prepare(draft, requestId);
  assert.ok(first);
  const dropResponse = async () => {
    await communicationRequest('createLead', { requestId, duplicateCheck: first });
    throw new Error('Response lost');
  };
  await assert.rejects(dropResponse(), /Response lost/);
  const saved = await summary();
  const id = saved.accounts.find((a) => a.name === draft.name)!.id;
  assert.equal((await prepare(draft, requestId))?.recoveredId, id);
  // A restored draft can lack its FEIN and have unsaved edits. Only the original ID is recovered.
  assert.equal((await prepare({ ...draft, fein: '', notes: 'Still a draft' }, requestId))?.recoveredId, id);
  assert.equal(seen.length, 0);
  assert.deepEqual(await summary(), saved);
  const other = store.run('admin', { op: 'check', session: requestId, draft }) as Check;
  assert.equal(other.recoveredId, undefined);
  assert.equal(other.matches[0].reason, 'fein');
  assert.equal(await prepare(draft, crypto.randomUUID()), null);
  assert.equal(seen.length, 1);
  assert.equal((await summary()).reviews.filter((r) => r.reason === 'fein').length, 1);
  assert.equal((await directory()).filter((a) => a.name === draft.name).length, 1);
});

test('An identical form in a second tab cannot inherit or relink a pending proposal', async (t) => {
  const { summary } = local(t);
  const draft = buildDraft(undefined, { name: 'Quills Reach HOA', leadSource: 'EMAIL' });
  const session = crypto.randomUUID();
  const proposal = await propose(draft, session);
  await persist({ draft, proof: proposal.check.proof }, crypto.randomUUID(), 'New lead');
  assert.equal((await summary()).reviews.find((r) => r.id === proposal.id)?.a.id, '');
});

test('A new lead changed after submission stays linked and requires a fresh proposal', async (t) => {
  const { summary } = local(t);
  const draft = buildDraft(undefined, { name: 'Quills Reach HOA', leadSource: 'EMAIL' });
  const session = crypto.randomUUID(),
    proposal = await propose(draft, session);
  const edited = { ...draft, unitCount: '18' };
  // New evidence changed the warning. A stale acknowledgement cannot authorize this save.
  await assert.rejects(
    persist({ draft: edited, proof: proposal.check.proof }, session, 'New lead'),
    /confirm/,
  );
  const checked = await prepare(edited, session);
  assert.ok(checked);
  const id = await persist(checked, session, 'New lead');
  const linked = (await summary()).reviews.find((r) => r.id === proposal.id)!;
  assert.equal(linked.a.id, id);
  assert.equal(linked.stale, true);
  await assert.rejects(
    call({
      op: 'decide',
      id: linked.id,
      version: linked.version,
      status: 'Confirmed duplicate',
      note: 'Checked insured details',
      plan: linked.plan,
    }),
    /changed/,
  );
});

test('Client FEIN edits are refused even when the prompt callback tries to allow them', async (t) => {
  const { summary, seen } = local(t);
  const initial = await findAccount('client-105');
  for (const fein of ['012345678', '01-2345678', '123'])
    await assert.rejects(client.models.Account.update({ id: initial.id, fein }), /not saved/);
  assert.equal(seen.length, 3);
  assert.ok(seen.every((gate) => gate.message));
  assert.deepEqual(await findAccount(initial.id), initial);
  const after = await summary();
  assert.equal(after.reviews.filter((r) => r.reason === 'fein').length, 1);
  assert.equal(after.audit.filter((e) => e.action === 'Duplicate FEIN blocked').length, 2);
  assert.equal(JSON.stringify(after).includes('012345678'), false);
});

test('Property and Overview updates keep masked identifiers, refuse stale writes and preserve attributes', async (t) => {
  const { seen } = local(t);
  const a = await findAccount('client-101');
  const first = await updateAccount({
    id: a.id,
    fein: a.fein,
    county: 'Kent',
    rentalPct: 20,
    coastal: true,
    duplicateVersion: a.version,
  });
  assert.equal(seen.length, 0);
  assert.equal(first.fein, '••-•••5678');
  assert.equal(first.rentalPct, 20);
  await assert.rejects(updateAccount({ id: a.id, county: 'Stale', duplicateVersion: a.version }), /changed/);
  const next = await updateAccount({ id: a.id, currentAgent: 'New agent', fein: first.fein });
  assert.equal(next.county, 'Kent');
  assert.equal(next.coastal, true);
  assert.equal(next.fein, first.fein);
  const confirmation = await updateAccount({ id: 'client-105', address: '125 Mapple St' });
  assert.ok(seen[0].check.matches.some((hit) => hit.reason === 'address'));
  assert.equal(confirmation.address, '125 Mapple St');
});

test('Canceling a fuzzy match in a list editor leaves both records untouched', async (t) => {
  const { seen, store } = local(t, false);
  const before = await directory();
  await assert.rejects(
    client.models.Account.update({ id: 'client-105', name: 'Riverwalk HOA' }),
    /not saved/,
  );
  assert.equal(seen[0].check.matches[0].reason, 'name');
  assert.deepEqual(await directory(), before);
  const allowed = store.run('producer', { op: 'directory' }) as Account[];
  assert.ok(allowed.length > 0 && allowed.length < before.length);
  assert.ok(allowed.every((a) => a.producer === 'Jamie Chen' && !/^\d/.test(a.fein)));
  await assert.rejects(client.models.Account.delete({ id: 'client-105' }), /disconnected/);
});
