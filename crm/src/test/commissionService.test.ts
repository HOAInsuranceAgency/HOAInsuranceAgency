import { departureWorklist, type CommissionDeparture, type CommissionEarning } from '../../../shared/commissionExceptions';
import { buildPayrollApproval, defaultPayrollSettings, payrollPreview, payrollRowKey, validatePayrollCycle, type PayrollCycle } from '../../../shared/commissionPayroll';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { commissionPolicy, commissionAccount, line, statement } from './commissionFixtures';
import {
  appendEntry,
  ipfsFeeBalances, carrierReconciliationBalances, policyTotals,
  receiptOnlyCarrierTerms,
  type CarrierPaymentArrangement,
  type CommissionPolicy,
} from '../../../shared/commissions';
const h = vi.hoisted(() => ({
  get: vi.fn(),
  getMany: vi.fn(),
  approvedCycles: vi.fn(),
  list: vi.fn(),
  commit: vi.fn(),
  session: vi.fn(),
  bind: vi.fn(),
  s3: vi.fn(),
  sign: vi.fn(),
  db: vi.fn(),
  sources: new Map<string, Record<string, unknown>>(),
}));
vi.mock('../../amplify/functions/commissions/store', () => ({
  get: h.get,
  getMany: h.getMany,
  approvedPayrollCycles: h.approvedCycles,
  list: h.list,
  commit: h.commit,
  table: () => 'private-ledger',
  db: { send: h.db },
}));
vi.mock('../../amplify/functions/commissions/bind', () => ({
  bindPolicy: h.bind,
}));
vi.mock('../../amplify/functions/crm-access/user-status', () => ({
  assertUserSession: h.session,
}));
vi.mock('../../amplify/functions/crm-access/access', () => ({
  tableName: (model: string) => model,
  AccountAccess: class {
    async get(model: string, id: string) {
      return h.sources.get(`${model}:${id}`);
    }
    async requireRecord(model: string, id: string) {
      const record = h.sources.get(`${model}:${id}`);
      if (!record) throw new Error('Not authorized');
      return record;
    }
  },
}));
vi.mock('@aws-sdk/s3-request-presigner', () => ({getSignedUrl:h.sign}));
vi.mock('@aws-sdk/client-s3', async (original) => ({
  ...(await original<typeof import('@aws-sdk/client-s3')>()),
  S3Client: class {
    send = h.s3;
  },
}));
vi.mock('../../amplify/functions/communications/store',async original=>({...await original<typeof import('../../amplify/functions/communications/store')>(),get:async(id:string)=>h.sources.get(`Communication:${id}`)}));
import { handler, type Event } from '../../amplify/functions/commissions/handler';
const request = (
  operation: string,
  input: unknown = {},
  role = 'OWNER',
  groups = [role],
): Event => ({
  fieldName: 'commissionAction',
  identity: { sub: 'producer', groups },
  request: { headers: { 'x-crm-role': role } },
  arguments: { operation, input },
});
const paymentArrangement = (patch: Partial<CarrierPaymentArrangement> = {}): CarrierPaymentArrangement => ({
  id: 'standard',
  from: '2025-01-01',
  basis: 'WRITTEN',
  payor: 'Carrier payments',
  trigger: 'EFFECTIVE',
  cadence: 'MONTHLY',
  lagDays: 15,
  evidence: 'Carrier appointment schedule',
  ...patch,
});
let records: Map<string, unknown>;
afterEach(() => { vi.unstubAllEnvs(); });
beforeEach(() => {
  vi.resetAllMocks();
  records = new Map();
  h.sources.clear();
  h.s3.mockResolvedValue({});
  h.db.mockResolvedValue({ Items: [] });
  h.session.mockResolvedValue(undefined);
  h.get.mockImplementation(async (k, id) => structuredClone(records.get(`${k}:${id}`)));
  h.getMany.mockImplementation(async (refs: { kind: string; id: string }[]) =>
    structuredClone(refs.map((r) => records.get(`${r.kind}:${r.id}`)).filter(Boolean)),
  );
  h.approvedCycles.mockImplementation(async (minimumCutoff?: string) => structuredClone([...records.entries()]
    .filter(([key]) => key.startsWith('PAYROLL_CYCLE:')).map(([, v]) => v as PayrollCycle)
    .filter(c => c.status === 'APPROVED' && (!minimumCutoff || c.cutoff >= minimumCutoff))));
  h.list.mockImplementation(async (k, producer, recordKind) =>
    structuredClone(
      [...records.entries()]
        .filter(([key, v]) =>
          producer
            ? (v as { producerId?: string }).producerId === k &&
              (!recordKind || key.startsWith(`${recordKind}:`))
            : key.startsWith(`${k}:`),
        )
        .map(([key, v]) => ({ ...(v as object), kind: key.split(':')[0] })),
    ),
  );
  h.commit.mockImplementation(
    async (
      changes: {
        kind: string;
        value: { id: string; version?: number };
        previous?: { version: number };
      }[],
    ) => {
      for (const c of changes) {
        const old = records.get(`${c.kind}:${c.value.id}`) as { version: number } | undefined;
        if ((old?.version ?? 0) !== (c.previous?.version ?? 0) || (old && !c.previous)) {
          const e = new Error('conflict');
          e.name = 'TransactionCanceledException';
          throw e;
        }
      }
      for (const c of changes)
        records.set(
          `${c.kind}:${c.value.id}`,
          structuredClone({
            ...c.value,
            version: (c.previous?.version ?? 0) + 1,
          }),
        );
    },
  );
});
it.each([
  ['ADMIN', ['ADMIN']],
  ['STAFF', ['STAFF']],
  ['PRODUCER', ['PRODUCER']],
  ['ADMIN', ['OWNER', 'ADMIN']],
  ['OWNER', ['ADMIN']],
])('denies reconciliation in %s before reading any financial storage', async (role, groups) => {
  for (const op of [
    'savePlan',
    'saveAccountClassification',
    'getAccountClassification',
    'saveCarrier',
    'saveReceiptForecast',
    'setTermOwnerWritten',
    'registerLegacyIpfsCollection',
    'saveIpfsFee',
    'postIpfsFee',
    'file',
    'saveStatement',
    'postStatement',
    'voidStatement',
    'preparePayroll',
    'payPayroll',
    'adoptPolicy',
  ])
    expect(await handler(request(op, {}, role as string, groups as string[]))).toMatchObject({
      ok: false,
    });
  expect(h.get).not.toHaveBeenCalled();
  expect(h.list).not.toHaveBeenCalled();
  expect(h.commit).not.toHaveBeenCalled();
});
it('rejects disabled and revoked sessions even for an Owner', async () => {
  h.session.mockRejectedValue(new Error('Inactive session'));
  expect(await handler(request('postStatement', { id: 's' }))).toMatchObject({
    ok: false,
    error: 'Inactive session',
  });
  expect(h.get).not.toHaveBeenCalled();
});
it('preserves the access-denial type for live commission refreshes after revocation', async () => {
  h.session.mockRejectedValue(Object.assign(new Error('Your access is inactive.'), { name: 'Unauthorized' }));
  expect(await handler(request('postStatement', { id: 's' }))).toMatchObject({
    ok: false, errorType: 'Unauthorized', error: expect.stringContaining('Unauthorized:'),
  });
  expect(h.get).not.toHaveBeenCalled(); expect(h.commit).not.toHaveBeenCalled();
});
it('keeps monthly payroll operations within existing Owner access', async () => {
  for (const operation of ['payrollWorkspace', 'downloadPayrollCycle', 'confirmPayrollCycle', 'approvePayrollCycle', 'savePayrollSettings']) {
    const event = request(operation, {}, 'STAFF');
    expect(await handler(event)).toMatchObject({ ok: false });
  }
  expect(h.get).not.toHaveBeenCalled();
  expect(h.commit).not.toHaveBeenCalled();
});
it('does not expose a separate HR payroll endpoint', async () => {
  const event = request('payrollWorkspace', {}, 'STAFF');
  event.fieldName = 'commissionPayroll';
  expect(await handler(event)).toMatchObject({ ok: false, error: expect.stringMatching(/Unknown commission request/) });
  expect(h.list).not.toHaveBeenCalled();
});
it('posts a statement atomically with source deduplication and safely retries', async () => {
  const s = { ...statement(), lines: [line()] };
  records.set('STATEMENT:s', s);
  records.set('POLICY:p', commissionPolicy());
  expect(await handler(request('postStatement', { id: 's', version: 1, confirmed: true }))).toEqual(
    { ok: true },
  );
  expect((records.get('POLICY:p') as CommissionPolicy).entries[0].producerCents).toBe(16000);
  const changes = h.commit.mock.calls[0][0];
  expect(changes.map((c: { kind: string }) => c.kind)).toEqual(
    expect.arrayContaining(['CARRIER_TRANSACTION', 'SETTLEMENT', 'STATEMENT', 'POLICY']),
  );
  expect(await handler(request('postStatement', { id: 's', version: 1, confirmed: true }))).toEqual(
    { ok: true },
  );
  expect(h.commit).toHaveBeenCalledTimes(1);
});
it('prevents the same carrier transaction from earning again on another statement', async () => {
  records.set('POLICY:p', commissionPolicy());
  records.set('STATEMENT:s', { ...statement(), lines: [line()] });
  await handler(request('postStatement', { id: 's', version: 1, confirmed: true }));
  records.set('STATEMENT:s2', {
    ...statement(),
    id: 's2',
    settlementRef: 'different',
    lines: [line()],
  });
  expect(
    await handler(request('postStatement', { id: 's2', version: 1, confirmed: true })),
  ).toMatchObject({
    ok: false,
    error: expect.stringMatching(/already posted/),
  });
  expect((records.get('POLICY:p') as CommissionPolicy).entries).toHaveLength(1);
});
it('rechecks aggregate reversal limits at posting and makes no partial write', async () => {
  const p = appendEntry(commissionPolicy(), line(), statement(), 'original');
  records.set('POLICY:p', p);
  records.set('STATEMENT:s', {
    ...statement(),
    totalCents: -150000,
    lines: [
      line({
        lineRef: 'r1',
        kind: 'REVERSAL',
        originalId: 'original',
        agencyCents: -75000,
      }),
      line({
        lineRef: 'r2',
        kind: 'REVERSAL',
        originalId: 'original',
        agencyCents: -75000,
      }),
    ],
  });
  expect(
    await handler(request('postStatement', { id: 's', version: 1, confirmed: true })),
  ).toMatchObject({ ok: false, error: expect.stringMatching(/exceed/) });
  expect(h.commit).not.toHaveBeenCalled();
});
it('releases unpaid legacy allocations but cannot bypass approved payroll reports', async () => {
  const p = appendEntry(commissionPolicy(), line(), statement(), 'original');
  p.entries[0].batchId = 'legacy';
  records.set('POLICY:p', p);
  records.set('BATCH:legacy', { id: 'legacy', version: 1, producerId: 'producer', producerName: 'Avery', cutoff: '2026-10-01', payDate: '2026-10-15', status: 'APPROVED', totalCents: 16000, lines: [{ policyId: 'p', entryId: 'original', amountCents: 16000 }] });
  expect(await handler(request('preparePayroll', { producerId: 'producer', cutoff: '2026-10-01', payDate: '2026-10-15', requestId: 'new' }))).toMatchObject({ ok: false, error: expect.stringMatching(/off-cycle/) });
  expect(await handler(request('payPayroll', { id: 'legacy', version: 1, reference: 'PAY', payDate: '2026-10-15' }))).toMatchObject({ ok: false, error: expect.stringMatching(/off-cycle/) });
  expect(await handler(request('cancelPayroll', { id: 'legacy', version: 1, reference: 'Move to reviewed off-cycle report' }))).toEqual({ ok: true });
  expect((records.get('POLICY:p') as CommissionPolicy).entries[0].batchId).toBeUndefined();
  expect(records.get('BATCH:legacy')).toMatchObject({ status: 'CANCELLED' });
});
it('returns only the authenticated producer’s records and excludes reconciliation data', async () => {
  const own = commissionPolicy();
  records.set('POLICY:p', own);
  records.set('POLICY:other', {
    ...own,
    id: 'other',
    producerId: 'someone-else',
  });
  records.set('STATEMENT:s', statement());
  const event = request('', {}, 'PRODUCER');
  event.fieldName = 'commissionOverview';
  event.arguments = { producerId: 'someone-else' };
  const result = await handler(event);
  expect(result).toMatchObject({
    ok: true,
    policies: [{ id: 'p', producerId: 'producer' }],
  });
  expect(result).not.toHaveProperty('statements');
  expect(result).not.toHaveProperty('plans');
  expect(h.list).toHaveBeenCalledWith('producer', true);
});
it('does not post when the owner has not confirmed the reconciliation', async () => {
  records.set('STATEMENT:s', { ...statement(), lines: [line()] });
  expect(
    await handler(request('postStatement', { id: 's', version: 1, confirmed: false })),
  ).toMatchObject({ ok: false });
  expect(h.commit).not.toHaveBeenCalled();
});

it.each([
  [undefined, 'NEW'],
  [null, 'NEW'],
  ['2025-06-01', 'RENEWAL'],
])(
  'repairs historical dates (%s, %s) during audited atomic adoption',
  async (oldDate, transaction) => {
    h.sources.set('Policy:legacy', {
      id: 'legacy',
      accountId: 'a',
      carrierId: 'c',
      effectiveDate: oldDate,
      expirationDate: oldDate,
      updatedAt: 'original',
    });
    h.sources.set('Account:a', { id: 'a', name: 'Cedar HOA' });
    records.set('ACCOUNT:a', commissionAccount());
    records.set('PLAN:original-producer', {
      id: 'original-producer',
      name: 'Original Producer',
      version: 2,
      terms: [
        {
          from: '2025-01-01',
          newBps: 1600,
          renewalBps: 800,
          agreement: 'Original signed plan',
        },
      ],
    });
    records.set('CARRIER:c', commissionPolicy().carrierTerms);
    expect(
      await handler(
        request('adoptPolicy', {
          policyId: 'legacy',
          producerId: 'original-producer',
          boundOn: '2026-01-01',
          transaction,
          premium: '100000.01',
          agencyRate: '12.3456',
          evidence: 'Historical binder and signed producer allocation',
          effectiveDate: '2026-01-01',
          expirationDate: '2027-01-01',
        }),
      ),
    ).toEqual({ ok: true });
    expect(records.get('POLICY:legacy')).toMatchObject({
      producerId: 'original-producer',
      effectiveDate: '2026-01-01',
      expirationDate: '2027-01-01',
      originalTermDates: {
        effectiveDate: oldDate ?? null,
        expirationDate: oldDate ?? null,
      },
      premiumCents: 10000001,
      agencyRateUnits: 123456,
      producerBps: transaction === 'NEW' ? 1600 : 800,
      entries: [],
    });
    expect(h.commit.mock.calls[0][2][0].Update).toMatchObject({
      TableName: 'Policy',
      ConditionExpression: 'updatedAt = :old AND attribute_not_exists(commissionSnapshotId)',
      ExpressionAttributeValues: {
        ':premium': 100000.01,
        ':rate': 12.3456,
        ':old': 'original',
        ':effective': '2026-01-01',
        ':expiration': '2027-01-01',
      },
    });
  },
);
it('retains carrier-reported comparison values and refuses an unbalanced settlement', async () => {
  records.set('CARRIER:c', commissionPolicy().carrierTerms);
  records.set('POLICY:p', commissionPolicy());
  const input = {
    version: 0,
    carrierId: 'c',
    reference: 'STATEMENT-7',
    source: 'statements/00000000-0000-0000-0000-000000000000',
    receivedOn: '2026-10-01',
    settlementRef: 'DEPOSIT-7',
    settlementType: 'DEPOSIT',
    totalCents: 100000,
    lines: [line({ reportedPremiumCents: 1000000, reportedRateUnits: 100000 })],
  };
  expect(await handler(request('saveStatement', input))).toEqual({ ok: true });
  const saved = [...records.values()].find(
    (v) => (v as { reference?: string }).reference === 'STATEMENT-7',
  );
  expect(saved).toMatchObject({
    status: 'DRAFT',
    lines: [{ reportedPremiumCents: 1000000, reportedRateUnits: 100000 }],
  });
  h.commit.mockClear();
  expect(
    await handler(
      request('saveStatement', {
        ...input,
        reference: 'STATEMENT-8',
        totalCents: 99999,
      }),
    ),
  ).toMatchObject({ ok: false, error: expect.stringMatching(/must equal/) });
  expect(h.commit).not.toHaveBeenCalled();
});

it('refuses the retired manual approval endpoint without reserving any earnings', async () => {
  const own = appendEntry(commissionPolicy(), line(), statement(), 'e');
  records.set('POLICY:p', own);
  expect(await handler(request('preparePayroll', { producerId: 'producer', cutoff: '2026-10-01', payDate: '2026-10-15', requestId: 'batch' }))).toMatchObject({ ok: false });
  expect(h.commit).not.toHaveBeenCalled();
  expect(records.get('POLICY:p')).toEqual(own);
});
it('updates shared and private policy numbers in the same version-guarded transaction', async () => {
  const snapshot = commissionPolicy();
  records.set('POLICY:p', snapshot);
  vi.stubEnv('COMMUNICATION_TABLE', 'communications');
  vi.stubEnv('COMMISSION_POLICY_ACCOUNT_INDEX','byAccount');
  h.sources.set('Policy:p', {
    id: 'p', updatedAt: 'old', commissionSnapshotId: 'p',
    accountId:snapshot.accountId, carrierId:snapshot.carrierId, effectiveDate:snapshot.effectiveDate,
  });
  expect(
    await handler(
      request('updatePolicyNumber', {
        id: 'p',
        version: 1,
        policyNumber: 'CORRECT-1',
      }),
    ),
  ).toEqual({ ok: true });
  expect(records.get('POLICY:p')).toMatchObject({ policyNumber: 'CORRECT-1' });
  expect(h.commit.mock.calls[0][2][0].Update).toMatchObject({
    TableName: 'Policy',
    Key: { id: 'p' },
    ConditionExpression: 'updatedAt = :old',
    ExpressionAttributeValues: { ':number': 'CORRECT-1', ':old': 'old' },
  });
});

it('moves a corrected number reservation atomically and checks duplicate terms on later pages', async () => {
  const snapshot = { ...commissionPolicy(), policyNumber: 'OLD-123' };
  records.set('POLICY:p',snapshot);
  vi.stubEnv('COMMUNICATION_TABLE','communications');
  vi.stubEnv('COMMISSION_POLICY_ACCOUNT_INDEX','byAccount');
  h.sources.set('Policy:p',{...snapshot,updatedAt:'rev',commissionSnapshotId:'p'});
  const input = { id:'p', version:1, policyNumber:'NEW-123' };
  h.db.mockResolvedValueOnce({ Items:[],LastEvaluatedKey:{id:'cursor'} })
    .mockResolvedValueOnce({ Items:[{...snapshot,id:'other',policyNumber:' new-123 '}] });
  expect(await handler(request('updatePolicyNumber',input))).toMatchObject({ok:false});
  expect(h.commit).not.toHaveBeenCalled();
  expect(await handler(request('updatePolicyNumber',input))).toMatchObject({ok:true});
  const writes = h.commit.mock.calls[0][2];
  expect(writes[1].Put).toMatchObject({TableName:'private-ledger',Item:{kind:'POLICY_NUMBER',policyId:'p'},
    ConditionExpression:'attribute_not_exists(id)'});
  expect(writes[2].Delete).toMatchObject({TableName:'private-ledger',Key:{kind:'POLICY_NUMBER'},
    ConditionExpression:'attribute_not_exists(id) OR policyId = :policy',ExpressionAttributeValues:{':policy':'p'}});
  expect(writes[2].Delete.Key.id).not.toBe(writes[1].Put.Item.id);
});

it('validates cumulative draft reversals from one batch without modifying the ledger', async () => {
  const policy = appendEntry(commissionPolicy(), line(), statement(), 'receipt');
  records.set('POLICY:p', policy);
  records.set('CARRIER:c', policy.carrierTerms);
  const input = {
    version: 0,
    carrierId: 'c',
    reference: 'REV-1',
    source: 'statements/00000000-0000-0000-0000-000000000000',
    receivedOn: '2026-10-02',
    settlementRef: 'OFFSET-1',
    settlementType: 'NET_SETTLEMENT',
    totalCents: -120000,
    lines: [
      line({
        lineRef: 'R1',
        kind: 'REVERSAL',
        originalId: 'receipt',
        agencyCents: -60000,
      }),
      line({
        lineRef: 'R2',
        kind: 'REVERSAL',
        originalId: 'receipt',
        agencyCents: -60000,
      }),
    ],
  };
  expect(await handler(request('saveStatement', input))).toMatchObject({
    ok: false,
    error: expect.stringMatching(/exceed the original/),
  });
  expect(h.commit).not.toHaveBeenCalled();
  expect(h.getMany).toHaveBeenCalledExactlyOnceWith([{ kind: 'POLICY', id: 'p' }]);
  expect(h.get.mock.calls.filter(([kind]) => kind === 'POLICY')).toEqual([]);
  expect(records.get('POLICY:p')).toEqual(policy);
  input.lines[1].agencyCents = -40000;
  input.totalCents = -100000;
  expect(await handler(request('saveStatement', input))).toEqual({ ok: true });
  expect(records.get('POLICY:p')).toEqual(policy);
});

it('saves Owner account classification with an audit version and rejects stale edits', async () => {
  h.sources.set('Account:a', { id: 'a', name: 'Authoritative account name' });
  const input = { ...commissionAccount(), version: 0 };
  expect(await handler(request('saveAccountClassification', input))).toEqual({
    ok: true,
  });
  expect(records.get('ACCOUNT:a')).toMatchObject({
    name: 'Authoritative account name',
    version: 1,
  });
  expect(await handler(request('saveAccountClassification', input))).toMatchObject({
    ok: false,
    error: expect.stringMatching(/changed/),
  });
  expect(h.commit).toHaveBeenCalledTimes(1);
  expect(
    await handler(request('saveAccountClassification', { ...input, id: 'nonexistent' })),
  ).toMatchObject({ ok: false });
});
it('shows saved account classifications in the Owner overview and keeps them private to Owners', async () => {
  records.set('ACCOUNT:a', commissionAccount());
  h.sources.set('Account:a', { id: 'a', name: 'Cedar HOA' });
  expect(await handler(request('getAccountClassification', { id: 'a' }))).toMatchObject({
    classification: { id: 'a', version: 2 }, accountName: 'Cedar HOA',
  });
  const owner = request('');
  owner.fieldName = 'commissionOverview';
  expect(await handler(owner)).toMatchObject({ accounts: [{ id: 'a', version: 2, periods: commissionAccount().periods }] });
  expect(h.list).toHaveBeenCalledWith('ACCOUNT');
  h.list.mockClear();
  const producer = request('', {}, 'PRODUCER');
  producer.fieldName = 'commissionOverview';
  const result = await handler(producer);
  expect(result).not.toHaveProperty('accounts');
  expect(h.list.mock.calls.some(([kind]) => kind === 'ACCOUNT')).toBe(false);
  expect(JSON.stringify(result)).not.toContain('Owner reviewed account source');
  expect(await handler(request('getAccountClassification', { id: 'a' }, 'PRODUCER'))).toMatchObject({ ok: false });
});

it.each(['NEW', 'RENEWAL'] as const)(
  'adopts historical GIM %s with original dated classification and concurrency guard',
  async (transaction) => {
    h.sources.set('Account:a', { id: 'a', name: 'Account' });
    h.sources.set('Policy:old', {
      id: 'old',
      accountId: 'a',
      carrierId: 'c',
      updatedAt: 'before',
    });
    records.set('ACCOUNT:a', {
      ...commissionAccount(),
      periods: [
        {
          from: '2025-01-01',
          to: '2026-01-31',
          classification: 'GIM',
          evidence: 'Historical GIM source',
        },
        {
          from: '2026-02-01',
          classification: 'STANDARD',
          evidence: 'Left GIM',
        },
      ],
    });
    records.set('CARRIER:c', commissionPolicy().carrierTerms);
    records.set('PLAN:producer', {
      id: 'producer',
      name: 'Producer',
      version: 3,
      terms: [
        {
          from: '2025-01-01',
          newBps: 2000,
          renewalBps: 1000,
          agreement: 'Standard',
          gim: { newBps: 500, renewalBps: 250, agreement: 'GIM' },
        },
      ],
    });
    const input = {
      policyId: 'old',
      producerId: 'producer',
      transaction,
      boundOn: '2026-01-01',
      effectiveDate: '2026-02-01',
      expirationDate: '2027-02-01',
      premium: '100000',
      agencyRate: '12',
      evidence: 'Original agreement and binder',
    };
    expect(await handler(request('adoptPolicy', input))).toEqual({ ok: true });
    expect(records.get('POLICY:old')).toMatchObject({
      producerBps: transaction === 'NEW' ? 500 : 1000,
      accountClassification: {
        classification: transaction === 'NEW' ? 'GIM' : 'STANDARD',
        version: 2,
      },
    });
    expect(h.commit.mock.calls[0][2]).toContainEqual({
      ConditionCheck: {
        TableName: 'private-ledger',
        Key: { kind: 'ACCOUNT', id: 'a' },
        ConditionExpression: '#v = :v',
        ExpressionAttributeNames: { '#v': 'version' },
        ExpressionAttributeValues: { ':v': 2 },
      },
    });
  },
);

it('adopts an old pre-cutoff policy at zero and rejects eligible receipts without changing the agency amount', async () => {
  h.sources.set('Account:a', { id: 'a', name: 'Legacy account' });
  h.sources.set('Policy:old', { id: 'old', accountId: 'a', carrierId: 'c', updatedAt: 'before' });
  records.set('ACCOUNT:a', {
    ...commissionAccount(),
    firstBoundOn: '2026-09-15',
    bindingEvidence: 'Original binder',
  });
  records.set('PLAN:producer', {
    id: 'producer',
    name: 'Brian',
    version: 1,
    accountBoundFrom: '2026-10-01',
    receiptsFrom: '2026-10-01',
    terms: [{ from: '2026-10-01', newBps: 2000, renewalBps: 1000, agreement: 'Signed plan' }],
  });
  records.set('CARRIER:c', commissionPolicy().carrierTerms);
  const input = {
    policyId: 'old',
    producerId: 'producer',
    transaction: 'NEW',
    boundOn: '2026-09-15',
    effectiveDate: '2026-09-15',
    expirationDate: '2027-09-15',
    premium: '10000',
    agencyRate: '10',
    evidence: 'Original binder',
  };
  expect(await handler(request('adoptPolicy', input))).toEqual({ ok: true });
  const policy = records.get('POLICY:old') as CommissionPolicy;
  expect(policy).toMatchObject({
    producerBps: 0,
    eligibility: { eligible: false, accountFirstBoundOn: '2026-09-15' },
  });
  expect(() => appendEntry(policy, line(), statement(), 'receipt')).toThrow(/noncommissionable/);
  expect(
    appendEntry(policy, line({ eligible: false }), statement(), 'receipt').entries[0],
  ).toMatchObject({ agencyCents: 100000, producerCents: 0 });
  expect(h.db).toHaveBeenCalledTimes(1);
});
it('will not reset recorded account history to never bound', async () => {
  h.sources.set('Account:a', { id: 'a', name: 'Old account' });
  records.set('ACCOUNT:a', {
    ...commissionAccount(),
    firstBoundOn: '2026-09-01',
    bindingEvidence: 'Original binder',
  });
  expect(
    await handler(
      request('saveAccountClassification', {
        ...commissionAccount(),
        neverBound: true,
        bindingEvidence: 'Reset',
      }),
    ),
  ).toMatchObject({ ok: false, error: expect.stringMatching(/cannot be reset/) });
  expect(h.commit).not.toHaveBeenCalled();
});

it.each([undefined, '2026-10-01'])(
  'does not clear or move a confirmed pre-cutoff date forward (%s)',
  async (firstBoundOn) => {
    h.sources.set('Account:a', { id: 'a', name: 'Old account' });
    records.set('ACCOUNT:a', {
      ...commissionAccount(),
      firstBoundOn: '2026-09-01',
      bindingEvidence: 'Original binder',
    });
    expect(
      await handler(
        request('saveAccountClassification', {
          ...commissionAccount(),
          firstBoundOn,
          bindingEvidence: 'Attempted update',
        }),
      ),
    ).toMatchObject({ ok: false, error: expect.stringMatching(/cleared or moved forward/) });
    expect(h.commit).not.toHaveBeenCalled();
  },
);

it('preserves original history and the server policy link when only classification fields are saved', async () => {
  h.sources.set('Account:a', { id: 'a', name: 'Old account' });
  records.set('ACCOUNT:a', {
    ...commissionAccount(),
    firstBoundOn: '2026-09-01',
    bindingEvidence: 'Original binder',
    firstBindPolicyId: 'original-policy',
  });
  expect(
    await handler(
      request('saveAccountClassification', {
        ...commissionAccount(),
        periods: [{ from: '2026-01-01', classification: 'GIM', evidence: 'GIM management source' }],
        firstBindPolicyId: 'forged',
      }),
    ),
  ).toEqual({ ok: true });
  expect(records.get('ACCOUNT:a')).toMatchObject({
    firstBoundOn: '2026-09-01',
    bindingEvidence: 'Original binder',
    firstBindPolicyId: 'original-policy',
    periods: [{ classification: 'GIM' }],
  });
});

it('saves structured carrier payment arrangements with authoritative identity and rejects a stale edit', async () => {
  h.sources.set('Carrier:c', { id: 'c', name: 'Current carrier name' });
  const input = {
    id: 'c',
    version: 0,
    arrangements: [paymentArrangement(), paymentArrangement({
      id: 'property',
      lines: ['Property'],
      basis: 'EARNED',
      trigger: 'EARNED',
      earningMethod: 'DAILY_PRORATA',
    })],
  };
  expect(await handler(request('saveCarrier', input))).toEqual({ ok: true });
  expect(records.get('CARRIER:c')).toMatchObject({
    name: 'Current carrier name',
    version: 1,
    basis: 'WRITTEN',
    evidence: 'Carrier appointment schedule',
    schedule: '',
    arrangements: [{ basis: 'WRITTEN' }, { id: 'property', basis: 'EARNED' }],
  });
  expect(h.commit.mock.calls[0][1]).toBe('producer');
  expect(await handler(request('saveCarrier', input))).toMatchObject({
    ok: false,
    error: expect.stringMatching(/changed/),
  });
  expect(h.commit).toHaveBeenCalledTimes(1);
});

it.each([
  undefined,
  [],
  [paymentArrangement({ lagDays: -1 })],
  [paymentArrangement({ from: '2026-02-30' })],
  [paymentArrangement({ from: '2026-01-01', to: '2025-12-31' })],
  [paymentArrangement({ basis: 'EARNED', trigger: 'COLLECTION' })],
  [paymentArrangement(), paymentArrangement({ id: 'overlapping' })],
])('rejects unconfirmed or invalid carrier arrangements without writing %#', async (arrangements) => {
  h.sources.set('Carrier:c', { id: 'c', name: 'Carrier' });
  expect(await handler(request('saveCarrier', {
    ...commissionPolicy().carrierTerms,
    version: 0,
    arrangements,
  }))).toMatchObject({ ok: false });
  expect(h.commit).not.toHaveBeenCalled();
});

it('revises only the receipt forecast and records which receipt history the Owner reviewed', async () => {
  const original = appendEntry(commissionPolicy(), line(), statement(), 'received');
  records.set('POLICY:p', original);
  const receiptForecast = {
    items: [],
    evidence: 'Cancelled term; carrier confirms no future installments',
    confirmed: true,
    complete: true,
    reviewedEntryCount: 900,
  };
  expect(await handler(request('saveReceiptForecast', {
    policyId: 'p', version: 1, receiptForecast,
  }))).toEqual({ ok: true });
  expect(records.get('POLICY:p')).toEqual({
    ...original,
    version: 2,
    receiptForecast: { ...receiptForecast, reviewedEntryCount: 1 },
  });
  expect(h.commit.mock.calls[0][0]).toHaveLength(1);
  expect(h.commit.mock.calls[0][0][0].previous).toEqual(original);
  expect(await handler(request('saveReceiptForecast', {
    policyId: 'p', version: 1, receiptForecast,
  }))).toMatchObject({ ok: false, error: expect.stringMatching(/changed/) });
  expect(h.commit).toHaveBeenCalledTimes(1);
  expect(payrollPreview([records.get('POLICY:p') as CommissionPolicy], '2026-10-01')).toMatchObject([{ amountCents: 16000 }]);
});

it.each([
  undefined,
  { items: [{ dueOn: '2026-02-30', agencyCents: 1 }], evidence: 'Source', confirmed: true, complete: true },
  { items: [{ dueOn: '2026-10-01', agencyCents: -1 }], evidence: 'Source', confirmed: true, complete: true },
  { items: [], evidence: '', confirmed: true, complete: true },
])('rejects invalid receipt forecasts without modifying the policy %#', async (receiptForecast) => {
  const policy = commissionPolicy();
  records.set('POLICY:p', policy);
  expect(await handler(request('saveReceiptForecast', { policyId: 'p', version: 1, receiptForecast })))
    .toMatchObject({ ok: false });
  expect(h.commit).not.toHaveBeenCalled();
  expect(records.get('POLICY:p')).toEqual(policy);
});

it('returns safe receipt balances to producers while retaining legacy policy readability', async () => {
  const policy = {
    ...commissionPolicy(),
    receiptForecast: {
      items: [{ dueOn: '2026-10-01', agencyCents: 100000 }],
      evidence: 'Private cancellation correspondence',
      confirmed: true,
      complete: true,
    },
  };
  records.set('POLICY:p', policy);
  records.set('POLICY:legacy', { ...commissionPolicy(), id: 'legacy' });
  const producer = request('', {}, 'PRODUCER');
  producer.fieldName = 'commissionOverview';
  const response = await handler(producer);
  expect(response).toMatchObject({
    ok: true,
    asOf: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    policies: [
      { id: 'p', reconciliationBalances: { asOf: expect.any(String) } },
      { id: 'legacy', reconciliationBalances: { asOf: expect.any(String) } },
    ],
  });
  const serialized = JSON.stringify(response);
  expect(serialized).not.toContain('carrierTerms');
  expect(serialized).not.toContain('receiptForecast');
  expect(serialized).not.toContain('Private cancellation correspondence');
  expect(serialized).not.toContain('Carrier contract');
});

it('adopts the carrier arrangement applicable to historical term facts, not current defaults', async () => {
  h.sources.set('Account:a', { id: 'a', name: 'Account' });
  h.sources.set('Policy:old', {
    id: 'old', accountId: 'a', carrierId: 'c', updatedAt: 'before',
    lines: ['Property'], billType: 'DIRECT',
  });
  records.set('ACCOUNT:a', commissionAccount());
  records.set('PLAN:producer', {
    id: 'producer', name: 'Producer', version: 3,
    terms: [{ from: '2020-01-01', newBps: 1600, renewalBps: 800, agreement: 'Original agreement' }],
  });
  const historical = paymentArrangement({
    id: 'old-earned', to: '2026-12-31', lines: ['Property'], billType: 'DIRECT',
    transaction: 'RENEWAL', basis: 'EARNED', trigger: 'EARNED', earningMethod: 'DAILY_PRORATA',
  });
  records.set('CARRIER:c', {
    ...commissionPolicy().carrierTerms,
    version: 7,
    arrangements: [historical, paymentArrangement({ id: 'current', from: '2027-01-01' })],
  });
  expect(await handler(request('adoptPolicy', {
    policyId: 'old', producerId: 'producer', transaction: 'RENEWAL',
    boundOn: '2025-12-15', effectiveDate: '2026-01-01', expirationDate: '2027-01-01',
    premium: '100000', agencyRate: '12', evidence: 'Original binder and carrier schedule',
  }))).toEqual({ ok: true });
  expect(records.get('POLICY:old')).toMatchObject({
    carrierTerms: { version: 7, basis: 'EARNED', payment: { ...historical, lines: ['PROPERTY'] } }, entries: [],
  });
  expect((records.get('POLICY:old') as CommissionPolicy).carrierTerms).not.toHaveProperty('arrangements');
  expect(h.commit.mock.calls[0][2]).toContainEqual({
    ConditionCheck: {
      TableName: 'private-ledger', Key: { kind: 'CARRIER', id: 'c' },
      ConditionExpression: '#v = :v', ExpressionAttributeNames: { '#v': 'version' },
      ExpressionAttributeValues: { ':v': 7 },
    },
  });
});

it('saves receipt-only tracking with authoritative identity and a versioned audit, without inventing timing', async () => {
  h.sources.set('Carrier:c', { id: 'c', name: 'Authoritative carrier' });
  const input = { id: 'c', version: 0, receiptOnly: true, name: 'Untrusted name' };
  expect(await handler(request('saveCarrier', input))).toEqual({ ok: true });
  expect(records.get('CARRIER:c')).toEqual({
    ...receiptOnlyCarrierTerms({ id: 'c', name: 'Authoritative carrier', version: 1 }),
  });
  expect(h.commit.mock.calls[0][1]).toBe('producer');
  expect(await handler(request('saveCarrier', input))).toMatchObject({ ok: false, error: expect.stringMatching(/changed/) });
  expect(h.commit).toHaveBeenCalledTimes(1);
});
it('changes tracking mode only for future snapshots and allows a later confirmed forecast', async () => {
  h.sources.set('Carrier:c', { id: 'c', name: 'Carrier' });
  const prior = { ...commissionPolicy().carrierTerms, arrangements: [paymentArrangement()] };
  records.set('CARRIER:c', prior);
  const policy = commissionPolicy();
  records.set('POLICY:p', policy);
  expect(await handler(request('saveCarrier', { id: 'c', version: 1, receiptOnly: true }))).toEqual({ ok: true });
  expect(records.get('CARRIER:c')).toMatchObject({ version: 2, receiptOnly: true, basis: 'UNSPECIFIED' });
  expect(records.get('CARRIER:c')).not.toHaveProperty('arrangements');
  expect(h.commit.mock.calls[0][0][0].previous).toEqual(prior);
  expect(records.get('POLICY:p')).toEqual(policy);
  expect(await handler(request('saveCarrier', { id: 'c', version: 2, arrangements: [paymentArrangement()] }))).toEqual({ ok: true });
  expect(records.get('CARRIER:c')).toMatchObject({ version: 3, basis: 'WRITTEN', arrangements: [paymentArrangement()] });
  expect(records.get('CARRIER:c')).not.toHaveProperty('receiptOnly');
  expect(records.get('POLICY:p')).toEqual(policy);
});
it('rejects contradictory receipt-only and forecast setup without writing', async () => {
  h.sources.set('Carrier:c', { id: 'c', name: 'Carrier' });
  expect(await handler(request('saveCarrier', { id: 'c', version: 0, receiptOnly: true, arrangements: [paymentArrangement()] }))).toMatchObject({ ok: false });
  expect(h.commit).not.toHaveBeenCalled();
});
it('adopts a historical policy with receipt-only tracking and preserves its eligibility checks', async () => {
  h.sources.set('Account:a', { id: 'a', name: 'Cedar HOA' });
  h.sources.set('Policy:old', { id: 'old', accountId: 'a', carrierId: 'c', updatedAt: 'before' });
  records.set('ACCOUNT:a', commissionAccount());
  records.set('PLAN:producer', { id: 'producer', producerId: 'producer', name: 'Producer', version: 1,
    terms: [{ from: '2020-01-01', newBps: 2000, renewalBps: 1000, agreement: 'Signed agreement' }] });
  records.set('CARRIER:c', receiptOnlyCarrierTerms({ id: 'c', name: 'Carrier', version: 4 }));
  expect(await handler(request('adoptPolicy', {
    policyId: 'old', producerId: 'producer', transaction: 'NEW', boundOn: '2026-01-01',
    effectiveDate: '2026-01-01', expirationDate: '2027-01-01', premium: '10000', agencyRate: '10',
    evidence: 'Original binder and agency agreement',
  }))).toEqual({ ok: true });
  expect(records.get('POLICY:old')).toMatchObject({ producerBps: 2000, planVersion: 1,
    carrierTerms: { version: 4, receiptOnly: true, basis: 'UNSPECIFIED' }, entries: [] });
});

function historicalReceiptSetup() {
  h.sources.set('Account:a', {id:'a',name:'Cedar HOA'});
  h.sources.set('Policy:old', {id:'old',accountId:'a',carrierId:'c',updatedAt:'before',lines:['Property'],billType:'DIRECT'});
  records.set('ACCOUNT:a', {...commissionAccount(),firstBoundOn:'2026-01-01'});
  records.set('PLAN:producer', {id:'producer',producerId:'producer',name:'Producer',version:3,
    terms:[{from:'2020-01-01',newBps:2000,renewalBps:1000,agreement:'Signed agreement'}]});
  const carrier = {...commissionPolicy().carrierTerms,version:7,
    arrangements:[paymentArrangement({from:'2027-01-01'})]};
  records.set('CARRIER:c', carrier);
  records.set('POLICY:p', commissionPolicy());
  const input = {policyId:'old',producerId:'producer',transaction:'NEW',boundOn:'2026-01-01',
    effectiveDate:'2026-01-01',expirationDate:'2027-01-01',premium:'10000',agencyRate:'10',
    evidence:'Original binder and agency agreement',policyUpdatedAt:'before'};
  return {input,carrier};
}
it('requires explicit confirmation to adopt actual receipts without replacing carrier forecasts', async () => {
  const {input,carrier} = historicalReceiptSetup();
  expect(await handler(request('adoptPolicy', input))).toMatchObject({ok:false,error:expect.stringMatching(/Configure carrier payment terms/)});
  expect(await handler(request('adoptPolicy', {...input,actualReceiptsOnly:'true',confirmed:true}))).toMatchObject({ok:false});
  expect(await handler(request('adoptPolicy', {...input,actualReceiptsOnly:true}))).toMatchObject({ok:false,error:expect.stringMatching(/Confirm actual-receipt/)});
  expect(h.commit).not.toHaveBeenCalled();
  expect(await handler(request('adoptPolicy', {...input,actualReceiptsOnly:true,confirmed:true}))).toEqual({ok:true});
  expect(records.get('POLICY:old')).toMatchObject({producerBps:2000,planVersion:3,entries:[],
    carrierTerms:receiptOnlyCarrierTerms(carrier),migrationEvidence:expect.stringContaining('for this policy only')});
  expect(records.get('CARRIER:c')).toEqual(carrier);
  expect(records.get('POLICY:p')).toEqual(commissionPolicy());
  expect(h.commit.mock.calls[0][0].map((c:{kind:string})=>c.kind)).toEqual(['POLICY']);
  for (const [kind,id,version] of [['CARRIER','c',7],['ACCOUNT','a',2],['PLAN','producer',3]]) {
    expect(h.commit.mock.calls[0][2]).toContainEqual({ConditionCheck:{
      TableName:'private-ledger',Key:{kind,id},ConditionExpression:'#v = :v',
      ExpressionAttributeNames:{'#v':'version'},ExpressionAttributeValues:{':v':version},
    }});
  }
});
it.each(['account history','employee plan','stale policy','owner access'])('preserves %s checks for per-policy receipt tracking', async check => {
  const {input} = historicalReceiptSetup();
  if (check === 'account history') records.set('ACCOUNT:a', {...commissionAccount(),neverBound:true});
  if (check === 'employee plan') records.delete('PLAN:producer');
  const result = await handler(request('adoptPolicy', {...input,actualReceiptsOnly:true,confirmed:true,
    ...(check === 'stale policy' ? {policyUpdatedAt:'stale'} : {})},check === 'owner access' ? 'PRODUCER' : 'OWNER'));
  expect(result).toMatchObject({ok:false});
  expect(h.commit).not.toHaveBeenCalled();
  expect(records.has('POLICY:old')).toBe(false);
});

it('voids only a reviewed draft and retains its evidence without creating earnings', async () => {
  const original = { ...statement(), lines: [line()] };
  records.set('STATEMENT:s', original);
  records.set('POLICY:p', commissionPolicy());
  const input = { id: 's', version: 1, reason: 'TEST duplicate; do not post', confirmed: true };
  expect(await handler(request('voidStatement', input))).toEqual({ ok: true });
  expect(records.get('STATEMENT:s')).toMatchObject({ ...original, status: 'VOID', version: 2, voidReason: input.reason, voidedBy: 'producer', voidedAt: expect.any(String) });
  expect((records.get('POLICY:p') as CommissionPolicy).entries).toEqual([]);
  expect(h.commit.mock.calls[0][0].map((c: {kind: string})=>c.kind)).toEqual(['STATEMENT','PAYROLL_STATE']);
  expect(await handler(request('voidStatement', input))).toEqual({ ok: true });
  expect(h.commit).toHaveBeenCalledTimes(1);
  expect(await handler(request('postStatement', {id:'s',version:2,confirmed:true}))).toMatchObject({ok:false,error:expect.stringMatching(/Only a draft/)});
});
it.each([
  [{ confirmed: false }, /Confirm/],
  [{ reason: ' ' }, /reason/],
  [{ version: 0 }, /changed/i],
])('rejects invalid void requests without changing history: %j', async (patch, error) => {
  records.set('STATEMENT:s', {...statement(),lines:[line()]});
  expect(await handler(request('voidStatement', {id:'s',version:1,reason:'Duplicate',confirmed:true,...patch}))).toMatchObject({ok:false,error:expect.stringMatching(error)});
  expect(h.commit).not.toHaveBeenCalled();
});
it('cannot void a posted receipt or overwrite a different void decision', async () => {
  records.set('STATEMENT:s', {...statement(),status:'POSTED'});
  expect(await handler(request('voidStatement',{id:'s',version:1,reason:'Wrong draft',confirmed:true}))).toMatchObject({ok:false});
  records.set('STATEMENT:s', {...statement(),status:'VOID',voidReason:'Original reason',voidedBy:'producer'});
  expect(await handler(request('voidStatement',{id:'s',version:1,reason:'New reason',confirmed:true}))).toMatchObject({ok:false});
  expect(h.commit).not.toHaveBeenCalled();
});

it('matches partial IPFS receipts once, preserves carrier balances and uses the bound producer rate in payroll', async () => {
  const policy = commissionPolicy();
  records.set('POLICY:p', policy);
  const current = () => records.get('POLICY:p') as CommissionPolicy;
  const expected = { policyId: 'p', version: 1, expectedCents: 30000, agreementRef: 'IPFS-123' };
  expect(await handler(request('saveIpfsFee', expected))).toEqual({ ok: true });
  expect(policyTotals(current())).toMatchObject({ expectedAgency: 1230000, receivedAgency: 0, earned: 0 });
  const receipt = { policyId: 'p', version: 2, kind: 'RECEIPT', amountCents: 12345, receivedOn: '2026-10-01',
    lineRef: 'Alloc-1', settlementRef: 'Deposit-1', settlementTotalCents: 30000 };
  const post = (patch = {}) => handler(request('postIpfsFee', { ...receipt, ...patch }));
  expect(await post()).toEqual({ ok: true });
  expect(await post({ lineRef: 'alloc-1' })).toEqual({ ok: true });
  expect(await post({ amountCents: 12346 })).toMatchObject({ ok: false });
  records.set('POLICY:other', { ...policy, id: 'other', accountId: 'another-account', ipfsAgreementRef: 'IPFS-123', ipfsFeeCents: 30000 });
  expect(await post({ policyId: 'other', version: 1 })).toMatchObject({ ok: false });
  expect(await post({ policyId: 'other', version: 1, lineRef: 'Alloc-X', amountCents: 17656 })).toMatchObject({ ok: false, error: expect.stringMatching(/exceed the verified/) });
  expect(await post({ policyId: 'other', version: 1, lineRef: 'Alloc-X', settlementTotalCents: 50000 })).toMatchObject({ ok: false });
  const originalId = current().entries[0].id;
  expect(await post({ kind: 'REVERSAL', lineRef: 'Refund-1', receivedOn: '2026-10-02',
    amountCents: 1000, settlementTotalCents: 1000, originalId, version: 3 })).toEqual({ ok: true });
  expect(ipfsFeeBalances(current())).toEqual({ expected: 30000, collected: 12345, refunded: 1000, net: 11345, outstanding: 17655 });
  expect(await post({ lineRef: 'Alloc-2', version: 4, amountCents: 17656 })).toMatchObject({ ok: false });
  expect(await post({ lineRef: 'Alloc-2', version: 4, amountCents: 17655 })).toEqual({ ok: true });
  expect(carrierReconciliationBalances(current(), '2026-10-30')).toMatchObject({ receivedToDate: 0, adjustmentReview: false });
  expect(policyTotals(current())).toMatchObject({ receivedAgency: 29000, earned: 4800, proposedRecovery: 160 });
  const payable = payrollPreview([current()], '2026-10-12');
  expect(payable.reduce((total, row) => total + row.amountCents, 0)).toBe(4800);
  expect(payable.map(row => row.revenueKind)).toEqual(['IPFS_FEE', 'IPFS_FEE']);
  const refundId = current().entries[1].id;
  expect(await post({ kind: 'RESTORATION', lineRef: 'Restored-1', receivedOn: '2026-10-03',
    amountCents: 1000, settlementTotalCents: 1000, originalId: refundId, version: current().version })).toEqual({ ok: true });
  expect(ipfsFeeBalances(current())).toEqual({ expected: 30000, collected: 30000, refunded: 0, net: 30000, outstanding: 0 });
  expect(policyTotals(current())).toMatchObject({ earned: 4800, proposedRecovery: 0 });
  expect(await handler(request('saveIpfsFee', { ...expected, version: current().version, agreementRef: 'Other' }))).toMatchObject({ ok: false });
});

it('isolates IPFS adjustments and enforces frozen receipt eligibility and valid settlement dates', async () => {
  const policy = appendEntry(commissionPolicy(), line(), statement(), 'carrier-receipt');
  records.set('POLICY:p', { ...policy, ipfsAgreementRef: 'Test', ipfsFeeCents: 20000, receiptsFrom: '2026-10-01' });
  const receipt = { policyId: 'p', version: 1, kind: 'RECEIPT', amountCents: 10000, receivedOn: '2026-09-30',
    lineRef: 'Fee-1', settlementRef: 'Deposit-1' };
  const post = (patch = {}) => handler(request('postIpfsFee', { ...receipt, ...patch }));
  expect(await post({ receivedOn: '2099-01-01' })).toMatchObject({ ok: false });
  expect(await post({ kind: 'REVERSAL', originalId: 'carrier-receipt' })).toMatchObject({ ok: false });
  expect(await post()).toEqual({ ok: true });
  const updated = records.get('POLICY:p') as CommissionPolicy;
  expect(updated.entries[1]).toMatchObject({ producerCents: 0, eligible: false, revenueKind: 'IPFS_FEE' });
  const carrierReversal = line({ kind: 'REVERSAL', agencyCents: -100, originalId: updated.entries[1].id });
  expect(() => appendEntry(updated, carrierReversal, statement(), 'carrier-reversal')).toThrow(/original/);
  records.set('CARRIER:c', policy.carrierTerms);
  const rejectedStatement = {
    ...statement(), version: 0, source: 'statements/00000000-0000-0000-0000-000000000000',
    totalCents: -100, lines: [carrierReversal],
  };
  expect(await handler(request('saveStatement', rejectedStatement))).toMatchObject({ ok: false, error: expect.stringMatching(/original/) });
  records.set('STATEMENT:s', { ...rejectedStatement, version: 1 });
  expect(await handler(request('postStatement', { id: 's', version: 1, confirmed: true }))).toMatchObject({ ok: false, error: expect.stringMatching(/original/) });
  expect(records.get('POLICY:p')).toEqual(updated);
});

it('serializes concurrent allocations of one IPFS remittance across different policy terms and accounts', async () => {
  for (const id of ['p1', 'p2'])
    records.set(`POLICY:${id}`, { ...commissionPolicy(), id, accountId: `account-${id}`, ipfsFeeCents: 7500, ipfsAgreementRef: 'Package' });
  const post = (policyId: string, amountCents: number) => handler(request('postIpfsFee', {
    policyId, version: 1, kind: 'RECEIPT', receivedOn: '2026-10-01', amountCents,
    settlementTotalCents: 10000, settlementRef: 'Deposit', lineRef: `Deposit/${policyId}`,
  }));
  const result = await Promise.all([post('p1', 7500), post('p2', 7500)]);
  const posted = result.map(outcome => typeof outcome === 'object' && outcome !== null && 'ok' in outcome && outcome.ok === true);
  expect(posted.filter(Boolean)).toHaveLength(1);
  const loser = posted[0] ? 'p2' : 'p1';
  expect(await post(loser, 7500)).toMatchObject({ ok: false, error: expect.stringMatching(/exceed the verified/) });
  expect(await post(loser, 2500)).toEqual({ ok: true });
  const entries = ['p1', 'p2'].flatMap(id => (records.get(`POLICY:${id}`) as CommissionPolicy).entries);
  expect(entries).toHaveLength(2);
  expect(entries.reduce((total, entry) => total + entry.agencyCents, 0)).toBe(10000);
  expect(entries.reduce((total, entry) => total + entry.producerCents, 0)).toBe(1600);
});

it('posts IPFS fee cash once and applies each participant’s frozen share through retained payroll', async () => {
  const policy: CommissionPolicy = {
    ...commissionPolicy(), receiptsFrom: '2026-11-01', ipfsFeeCents: 10000, ipfsAgreementRef: 'IPFS-A',
    allocations: [{ id: 'split', from: '2026-01-01', agreement: 'A', approvedBy: 'Owner', approvedAt: '2026-01-01',
      method: 'INDIVIDUAL_PLAN_RATE', houseBps: 0, participants: [
        { producerId: 'one', producerName: 'One', shareBps: 6000, producerBps: 2000, eligible: true, planVersion: 1, agreement: 'B' },
        { producerId: 'two', producerName: 'Two', shareBps: 4000, producerBps: 1000, eligible: true, planVersion: 1, agreement: 'C' },
      ] }],
  };
  records.set('POLICY:p', policy);
  const fee = { policyId: 'p', version: 1, kind: 'RECEIPT', amountCents: 10000, receivedOn: '2026-10-01', lineRef: 'A-1', settlementRef: 'D-1' };
  expect(await handler(request('postIpfsFee', fee))).toEqual({ ok: true });
  const current = () => records.get('POLICY:p') as CommissionPolicy;
  expect(current().entries).toMatchObject([{ revenueKind: 'IPFS_FEE', agencyCents: 10000, producerCents: 0, allocationId: 'split' }]);
  const earnings = () => [...records].filter(([key]) => key.startsWith('EARNING:')).map(([,value]) => value as CommissionEarning);
  expect(earnings().map(row => row.revenueKind)).toEqual(['IPFS_FEE', 'IPFS_FEE']);
  const cycle = validatePayrollCycle({
    id: '2026-10', version: 0, revision: 1, cutoff: '2026-10-23', reviewOn: '2026-10-24',
    hrDueOn: '2026-10-26', processingOn: '2026-10-26', payDate: '2026-10-30', status: 'OPEN', batchIds: [], totalCents: 0,
  });
  // Older shared earnings can be identified from the original IPFS receipt ID.
  const restoredEarnings = earnings().map(e => e.producerId === 'one' ? { ...e, revenueKind: undefined } : e);
  const approved = buildPayrollApproval(cycle, [current()], [], defaultPayrollSettings(), 'owner', '2026-10-24T12:00:00Z', restoredEarnings);
  expect(approved.batches.map(b => [b.producerId, b.lines[0].revenueKind, b.totalCents])).toEqual([
    ['one', 'IPFS_FEE', 1200], ['two', 'IPFS_FEE', 400],
  ]);
  for (const e of approved.earnings) records.set('EARNING:' + e.id, e);
  for (const b of approved.batches) records.set('BATCH:' + b.id, { ...b, status: 'PAID' });
  const member = request('', {}, 'PRODUCER');
  member.identity = { sub: 'one', groups: ['PRODUCER'] };
  member.fieldName = 'commissionOverview';
  expect(await handler(member)).toMatchObject({
    ok: true, policies: [], earnings: [{ producerId: 'one', revenueKind: 'IPFS_FEE', amountCents: 1200 }],
    batches: [{ status: 'PAID', paidCents: 1200, lines: [{ source: 'SHARED_RECEIPT', revenueKind: 'IPFS_FEE' }] }],
  });
  const refund = { ...fee, version: 2, kind: 'REVERSAL', amountCents: 5000, originalId: current().entries[0].id, receivedOn: '2026-10-03', lineRef: 'Refund', settlementRef: 'D-2' };
  expect(await handler(request('postIpfsFee', refund))).toEqual({ ok: true });
  expect(await handler(request('postIpfsFee', refund))).toEqual({ ok: true });
  expect(earnings().filter(e => e.status === 'REVIEW').map(e => e.amountCents)).toEqual([-600, -200]);
  expect(earnings()).toHaveLength(4);
  expect(records.get('PAYROLL_STATE:reconciliation')).toMatchObject({ version: 2 });
  const restore = { ...refund, version: 3, kind: 'RESTORATION', originalId: current().entries.at(-1)!.id, lineRef: 'Restore', settlementRef: 'D-3' };
  expect(await handler(request('postIpfsFee', restore))).toEqual({ ok: true });
  expect(await handler(request('postIpfsFee', restore))).toEqual({ ok: true });
  expect(earnings().filter(e => e.entryId === current().entries.at(-1)!.id).map(e => [e.status, e.amountCents, e.revenueKind]))
    .toEqual([['REVIEW', 600, 'IPFS_FEE'], ['REVIEW', 200, 'IPFS_FEE']]);
  expect(payrollPreview([current()], '2026-10-23', undefined, earnings())).toEqual([]);
});

const feeCutoff = '2026-10-23';
const feeReceipt = { policyId: 'p', version: 1, kind: 'RECEIPT', amountCents: 10000,
  receivedOn: feeCutoff, settlementRef: 'IPFS-D1', lineRef: 'IPFS-L1' };

function seedFeePayroll() {
  const policy = appendEntry({ ...commissionPolicy(), ipfsFeeCents: 10000, ipfsAgreementRef: 'Fee agreement' }, line(), statement(), 'carrier');
  const cycle = validatePayrollCycle({
    id: '2026-10', version: 0, revision: 1, cutoff: feeCutoff, reviewOn: '2026-10-24',
    hrDueOn: '2026-10-26', processingOn: '2026-10-26', payDate: '2026-10-30', status: 'OPEN', batchIds: [], totalCents: 0,
  });
  const approval = buildPayrollApproval(cycle, [policy], [], defaultPayrollSettings(), 'owner', '2026-10-24T12:00:00Z');
  const approved = { ...approval.cycle, version: 1 }, batch = { ...approval.batches[0], version: 1 };
  records.set('POLICY:p', approval.policies[0]);
  records.set('PAYROLL_CYCLE:' + cycle.id, approved);
  records.set('BATCH:' + batch.id, batch);
  records.set('PAYROLL_STATE:reconciliation', { id: 'reconciliation', version: 1 });
  return { approved, batch };
}

it('holds an approved unpaid payroll for a newly posted fee at its exact cutoff, and rejects new payment confirmations', async () => {
  const { approved, batch } = seedFeePayroll();
  const otherCycles: Record<string, Partial<PayrollCycle>> = {
    earlier: { cutoff: '2026-10-22' }, paid: { status: 'PAID' }, cancelled: { status: 'CANCELLED' },
    open: { status: 'OPEN' }, other: { producerIds: ['other'] }, chosen: { selectedEarningKeys: [payrollRowKey({ policyId: 'p', entryId: 'carrier' })] },
    held: { reviewRequired: 'Existing payroll review' },
  };
  for (const [id, patch] of Object.entries(otherCycles)) records.set('PAYROLL_CYCLE:' + id, { ...approved, id, ...patch });
  expect(await handler(request('postIpfsFee', feeReceipt))).toEqual({ ok: true });
  const cycle = records.get('PAYROLL_CYCLE:' + approved.id) as PayrollCycle;
  expect(cycle).toMatchObject({ version: 2, status: 'APPROVED', totalCents: batch.totalCents, reviewRequired: expect.stringMatching(/IPFS/) });
  for (const [id, patch] of Object.entries(otherCycles)) expect(records.get('PAYROLL_CYCLE:' + id)).toMatchObject({ version: 1, ...patch });
  const payment = { id: approved.id, version: cycle.version, paidOn: '2026-10-30', paymentReference: 'pay', confirmed: true };
  expect(await handler(request('confirmPayrollCycle', payment))).toMatchObject({ ok: false, error: cycle.reviewRequired });
  expect(await handler(request('confirmPayrollEmployee', { ...payment, batchId: batch.id }))).toMatchObject({ ok: false, error: cycle.reviewRequired });
  expect(await handler(request('postIpfsFee', feeReceipt))).toEqual({ ok: true });
  expect(h.commit).toHaveBeenCalledTimes(1);
  expect(records.get('BATCH:' + batch.id)).toEqual(batch);
});

it('preserves a partial payment and leaves a late fee available for supplemental payroll', async () => {
  const { approved, batch } = seedFeePayroll();
  const payment = { id: approved.id, version: approved.version, batchId: batch.id, paymentId: 'part-1',
    amountCents: 1000, paidOn: '2026-10-30', paymentReference: 'pay', confirmed: true };
  expect(await handler(request('confirmPayrollEmployee', payment))).toEqual({ ok: true });
  expect(await handler(request('postIpfsFee', feeReceipt))).toEqual({ ok: true });
  const cycle = records.get('PAYROLL_CYCLE:' + approved.id) as PayrollCycle;
  expect(cycle.reviewRequired).toBeUndefined();
  expect(await handler(request('confirmPayrollEmployee', payment))).toEqual({ ok: true });
  expect(await handler(request('confirmPayrollCycle', { ...payment, version: cycle.version,
    paymentReference: 'pay-remaining-balance' }))).toEqual({ ok: true });
  expect(records.get('BATCH:' + batch.id)).toMatchObject({ status: 'PAID', totalCents: 16000, payments: [{ amountCents: 1000 }, { amountCents: 15000 }] });
  expect(payrollPreview([records.get('POLICY:p') as CommissionPolicy], feeCutoff)).toMatchObject([{ revenueKind: 'IPFS_FEE', amountCents: 1600 }]);
});

it('retries without any fee postings when approval wins the race after the cycle lookup', async () => {
  const { approved } = seedFeePayroll();
  records.delete('PAYROLL_CYCLE:' + approved.id);
  const list = h.approvedCycles.getMockImplementation()!;
  h.approvedCycles.mockImplementation(async (...args) => {
    const result = await list(...args);
    if (!records.has('PAYROLL_CYCLE:' + approved.id)) {
      records.set('PAYROLL_CYCLE:' + approved.id, approved);
      records.set('PAYROLL_STATE:reconciliation', { id: 'reconciliation', version: 2 });
    }
    return result;
  });
  expect(await handler(request('postIpfsFee', feeReceipt))).toMatchObject({ ok: false });
  expect((records.get('POLICY:p') as CommissionPolicy).entries).toHaveLength(1);
  expect([...records.keys()].some(k => k.startsWith('IPFS_'))).toBe(false);
  expect(await handler(request('postIpfsFee', feeReceipt))).toEqual({ ok: true });
  expect(records.get('PAYROLL_CYCLE:' + approved.id)).toMatchObject({ version: 2, reviewRequired: expect.stringMatching(/IPFS/) });
});

it('holds a selected original fee for linked reversals and restorations, without creating new payable earnings', async () => {
  const { approved } = seedFeePayroll();
  records.delete('PAYROLL_CYCLE:' + approved.id);
  const current = () => records.get('POLICY:p') as CommissionPolicy;
  expect(await handler(request('postIpfsFee', { ...feeReceipt, receivedOn: '2026-10-01' }))).toEqual({ ok: true });
  const receipt = current().entries.at(-1)!;
  const cycle = { ...approved, selectedEarningKeys: [payrollRowKey({ policyId: 'p', entryId: receipt.id })] };
  records.set('PAYROLL_CYCLE:' + approved.id, cycle);
  const refund = { ...feeReceipt, version: current().version, amountCents: 5000, kind: 'REVERSAL', originalId: receipt.id, lineRef: 'refund' };
  expect(await handler(request('postIpfsFee', refund))).toEqual({ ok: true });
  expect(records.get('PAYROLL_CYCLE:' + approved.id)).toMatchObject({ reviewRequired: expect.stringMatching(/IPFS/) });
  records.set('PAYROLL_CYCLE:' + approved.id, { ...cycle, version: 3, revision: 2 });
  const restore = { ...refund, version: current().version, kind: 'RESTORATION', originalId: current().entries.at(-1)!.id, lineRef: 'restored' };
  expect(await handler(request('postIpfsFee', restore))).toEqual({ ok: true });
  expect(records.get('PAYROLL_CYCLE:' + approved.id)).toMatchObject({ version: 4, reviewRequired: expect.stringMatching(/IPFS/) });
  expect(await handler(request('postIpfsFee', restore))).toEqual({ ok: true });
  expect(policyTotals(current())).toMatchObject({ earned: 17600, proposedRecovery: 0 });
});

it('keeps fee cash separate from a departing employee’s pending carrier balance and its resolution', () => {
  const departure: CommissionDeparture = {
    id: 'producer', producerId: 'producer', producerName: 'Avery', version: 1, employmentEndOn: '2026-10-31',
    reviewOn: '2026-10-31', paymentDueOn: '2026-11-01', laterReceipts: 'REVIEW', renewals: 'REVIEW', status: 'APPROVED',
    agreement: 'Signed plan', evidence: 'Departure notice', decisions: [],
  };
  const policy = { ...commissionPolicy(), premiumCents: 100000, agencyRateUnits: 100000 };
  const fee = appendEntry(policy, line({ revenueKind: 'IPFS_FEE', agencyCents: 10000 }), statement(), 'fee');
  const pending = (p: CommissionPolicy) => departureWorklist(departure, [p], [], []).pending;
  expect(pending(fee)).toMatchObject([{ expectedAgencyCents: 10000, receivedAgencyCents: 0 }]);
  departure.pendingResolutions = [{ policyId: policy.id, receiptCount: 0, reason: 'Carrier confirmed', at: '2026-09-30', by: 'Owner' }];
  expect(pending(fee)).toEqual([]);
  const carrier = appendEntry(fee, line({ agencyCents: 1000 }), statement(), 'carrier');
  expect(pending(carrier)).toMatchObject([{ expectedAgencyCents: 10000, receivedAgencyCents: 1000 }]);
});

it.each([
  [true,'application/pdf',true], [true,'image/png',true], [true,'text/html',false],
  [false,'application/pdf',false], ['true','application/pdf',false],
])('uses inline statement links only for an explicit supported preview (%s, %s)',async(preview,contentType,expected)=>{
  const originalBucket = process.env.COMMISSION_BUCKET;
  process.env.COMMISSION_BUCKET = 'fictional-private-statements';
  try {
    h.s3.mockResolvedValue({ContentType:contentType,Metadata:{filename:'statement.pdf'}});
    h.sign.mockResolvedValue('https://example.test/signed');
    expect(await handler(request('file',{key:'statements/00000000-0000-0000-0000-000000000001',preview}))).toMatchObject({ok:true,previewable:expected});
    expect(h.sign.mock.calls[0][1].input.ResponseContentDisposition).toBe((expected?'inline':'attachment')+'; filename="statement.pdf"');
    expect(h.sign.mock.calls[0][1].input.ResponseContentType).toBe(expected?contentType:undefined);
    expect(h.commit).not.toHaveBeenCalled();
  } finally {
    if (originalBucket === undefined) delete process.env.COMMISSION_BUCKET;
    else process.env.COMMISSION_BUCKET = originalBucket;
  }
});

function pendingCommissionSetup(){
  vi.stubEnv('COMMISSION_POLICY_ACCOUNT_INDEX','byAccount');
  h.sources.set('Account:a',{id:'a',name:'Maple Grove'});
  h.sources.set('Policy:pending',{id:'pending',accountId:'a',carrierId:'c',updatedAt:'bound',quoteId:'q',policyNumber:'P-1',effectiveDate:'2026-02-01',expirationDate:'2027-02-01'});
  records.set('ACCOUNT:a',commissionAccount());records.set('CARRIER:c',commissionPolicy().carrierTerms);
  records.set('PLAN:producer',{id:'producer',name:'Rep',version:1,terms:[{from:'2025-01-01',newBps:2000,renewalBps:1000,agreement:'Signed plan'}]});
  records.set('PENDING_SETUP:pending',{id:'pending',version:1,status:'PENDING',accountId:'a',producerId:'producer',transaction:'NEW',boundAt:'2026-01-01T16:00:00.000Z',effectiveDate:'2026-02-01',expirationDate:'2027-02-01',premiumCents:1000000,entries:[],brokerFeeCents:25000,ipfsCollectionRef:'original-collection'});
  return {policyId:'pending',producerId:'producer',transaction:'NEW',boundOn:'2026-01-01',effectiveDate:'2026-02-01',expirationDate:'2027-02-01',premium:'10000',agencyRate:'12',evidence:'Reviewed original binder and commission agreement'};
}
it('completes pending setup with original bind provenance and no earnings or payroll release',async()=>{
  const input=pendingCommissionSetup();expect(await handler(request('adoptPolicy',input))).toEqual({ok:true});
  // Older pending records may have the carrier number only on the CRM policy.
  expect(h.commit.mock.calls[0][2]).toContainEqual({Put:expect.objectContaining({
    Item:expect.objectContaining({kind:'POLICY_NUMBER',policyId:'pending'}),
    ConditionExpression:'attribute_not_exists(id)',
  })});
  expect(records.get('PENDING_SETUP:pending')).toMatchObject({status:'COMPLETED',completionEvidence:input.evidence});
  expect(records.get('POLICY:pending')).toMatchObject({boundAt:'2026-01-01T16:00:00.000Z',premiumCents:1000000,agencyRateUnits:120000,entries:[],brokerFeeCents:25000,ipfsCollectionRef:'original-collection'});
  expect([...records.keys()].some(key=>/^(EARNING|PAYROLL)/.test(key))).toBe(false);
});
it.each([{premium:'9999'},{boundOn:'2026-01-02'},{effectiveDate:'2026-02-02'},{expirationDate:'2027-02-02'},{transaction:'RENEWAL'}])('rejects changing bound facts during pending commission completion: %j',async(change)=>{
  const input=pendingCommissionSetup();expect(await handler(request('adoptPolicy',{...input,...change}))).toMatchObject({ok:false});expect(h.commit).not.toHaveBeenCalled();expect(records.has('POLICY:pending')).toBe(false);
});
it('cannot replace a known bound agency rate while completing commission setup',async()=>{
  const input=pendingCommissionSetup();(records.get('PENDING_SETUP:pending') as any).agencyRateUnits=100000;
  expect(await handler(request('adoptPolicy',input))).toMatchObject({ok:false});expect(h.commit).not.toHaveBeenCalled();
});

it('synchronizes from an active Owner policy edit without changing posted entries or approved reports',async()=>{
  const snapshot=appendEntry(commissionPolicy(),line(),statement(),'paid');
  records.set('POLICY:p',snapshot);
  const policy={id:'p',commissionSnapshotId:'p',updatedAt:'rev',accountId:snapshot.accountId,carrierId:snapshot.carrierId,effectiveDate:snapshot.effectiveDate};
  h.sources.set('Policy:p',policy);
  vi.stubEnv('COMMUNICATION_TABLE','communications');
  vi.stubEnv('COMMISSION_POLICY_ACCOUNT_INDEX','byAccount');
  const input={id:'p',accountId:policy.accountId,policyUpdatedAt:'rev',policyNumber:'BP99000001'};
  expect(await handler(request('updatePolicyNumber',input,'ADMIN'))).toMatchObject({ok:false});
  for(const bad of [{policyUpdatedAt:'stale'},{policyNumber:'bound-12'},{accountId:'different'},{policyUpdatedAt:undefined}]){
    expect(await handler(request('updatePolicyNumber',{...input,...bad}))).toMatchObject({ok:false});
  }
  h.sources.set('Communication:handoff:p',{id:'handoff:p'});
  expect(await handler(request('updatePolicyNumber',input))).toMatchObject({ok:false});
  h.sources.delete('Communication:handoff:p');
  h.sources.set('Policy:p',{...policy,commissionSnapshotId:'another'});
  expect(await handler(request('updatePolicyNumber',input))).toMatchObject({ok:false});
  h.sources.set('Policy:p',policy);
  h.db.mockResolvedValueOnce({Items:[{...policy,id:'duplicate',policyNumber:'bp99000001'}]});
  expect(await handler(request('updatePolicyNumber',input))).toMatchObject({ok:false});
  expect(h.commit).not.toHaveBeenCalled();
  const result=await handler(request('updatePolicyNumber',input));
  expect(result).toMatchObject({ok:true,policyUpdatedAt:expect.any(String)});
  const [changes,,extras]=h.commit.mock.calls[0];
  expect(changes).toHaveLength(1);
  expect(changes[0]).toMatchObject({kind:'POLICY',previous:snapshot,value:{...snapshot,policyNumber:input.policyNumber}});
  expect(extras[0].Update.ExpressionAttributeValues).toMatchObject({':old':'rev',':number':input.policyNumber});
  expect(extras[1].Put.ConditionExpression).toBe('attribute_not_exists(id)');
  expect(extras[2].ConditionCheck.Key).toEqual({id:'handoff:p'});
});

function pendingNumber() {
  const adopt = pendingCommissionSetup();
  const pending = records.get('PENDING_SETUP:pending') as Record<string,unknown>;
  const policy = h.sources.get('Policy:pending')!;
  Object.assign(pending,{carrierId:'c',quoteId:'q',policyNumber:'P-1'});
  Object.assign(policy,{commissionSetupPending:true,premium:10000,commissionPct:12});
  vi.stubEnv('COMMUNICATION_TABLE','communications');
  return {policy,pending,adopt,edit:{id:'pending',accountId:'a',policyUpdatedAt:'bound',policyNumber:'NEW-2'}};
}

it('moves the pending number reservation with the CRM and setup revisions, then completes with the corrected number', async () => {
  const {policy, pending, adopt, edit} = pendingNumber();
  const result = await handler(request('updatePolicyNumber',edit));
  expect(result).toMatchObject({ok:true,policyUpdatedAt:expect.any(String)});
  const [changes,,writes] = h.commit.mock.calls[0];
  expect(changes).toEqual([{kind:'PENDING_SETUP',previous:pending,value:{...pending,policyNumber:'NEW-2'}}]);
  expect(records.has('POLICY:pending')).toBe(false);
  const crmUpdate = writes[0].Update;
  expect(crmUpdate.ExpressionAttributeValues).toMatchObject({':old':'bound',':number':'NEW-2'});
  const reserved = writes[1].Put;
  expect(reserved).toMatchObject({TableName:'private-ledger',Item:{kind:'POLICY_NUMBER',policyId:'pending'},
    ConditionExpression:'attribute_not_exists(id)'});
  expect(writes[2].Delete).toMatchObject({TableName:'private-ledger',Key:{kind:'POLICY_NUMBER'},
    ConditionExpression:'attribute_not_exists(id) OR policyId = :policy',ExpressionAttributeValues:{':policy':'pending'}});
  expect(writes[2].Delete.Key.id).not.toBe(reserved.Item.id);
  Object.assign(policy,{policyNumber:'NEW-2',updatedAt:crmUpdate.ExpressionAttributeValues[':at']});
  records.set('POLICY_NUMBER:'+reserved.Item.id,reserved.Item);
  const setup = {...adopt,policyUpdatedAt:policy.updatedAt,setupVersions:{pending:2,carrier:1,account:2,plan:1}};
  expect(await handler(request('adoptPolicy',{...setup,setupVersions:{...setup.setupVersions,pending:1}}))).toMatchObject({ok:false});
  expect(await handler(request('adoptPolicy',setup))).toMatchObject({ok:true});
  const completed = h.commit.mock.calls[1][2];
  expect(completed[0].Update.UpdateExpression).toContain('REMOVE commissionSetupPending');
  expect(completed).toContainEqual({ConditionCheck:expect.objectContaining({
    Key:{kind:'POLICY_NUMBER',id:reserved.Item.id},ExpressionAttributeValues:{':policy':'pending'},
  })});
  expect(records.get('POLICY:pending')).toMatchObject({policyNumber:'NEW-2',entries:[]});
  expect(records.get('PENDING_SETUP:pending')).toMatchObject({status:'COMPLETED',policyNumber:'NEW-2'});
});

it('adds a first pending number without releasing a placeholder as a real reservation', async () => {
  const {policy,pending,edit} = pendingNumber();
  policy.policyNumber = '';
  pending.policyNumber = policy.id;
  expect(await handler(request('updatePolicyNumber',edit))).toMatchObject({ok:true});
  const writes = h.commit.mock.calls[0][2];
  expect(writes[1].Put.Item).toMatchObject({kind:'POLICY_NUMBER',policyId:'pending'});
  expect(writes).not.toContainEqual(expect.objectContaining({Delete:expect.anything()}));
});

it('leaves a missing number unreserved and refuses to silently drop an existing claim during setup', async () => {
  const {policy,pending,adopt} = pendingNumber();
  policy.policyNumber = '';
  const setup = {...adopt,policyUpdatedAt:'bound',setupVersions:{pending:1,carrier:1,account:2,plan:1}};
  expect(await handler(request('adoptPolicy',setup))).toMatchObject({ok:false,error:expect.stringMatching(/original carrier policy number/)});
  expect(h.commit).not.toHaveBeenCalled();
  pending.policyNumber = policy.id;
  expect(await handler(request('adoptPolicy',setup))).toMatchObject({ok:true});
  expect(h.commit.mock.calls[0][2]).not.toContainEqual(expect.objectContaining({Put:expect.anything()}));
  expect(records.get('POLICY:pending')).toMatchObject({policyNumber:'pending',entries:[]});
});

it('checks a changed number on setup completion and cannot claim another policy’s reservation',async()=>{
  const {policy,adopt,edit} = pendingNumber();
  policy.policyNumber = edit.policyNumber;
  const {createHash} = await import('node:crypto');
  const key = (number:string) => createHash('sha256')
    .update(JSON.stringify([policy.accountId,policy.carrierId,policy.effectiveDate,number])).digest('hex');
  const reserved = 'POLICY_NUMBER:' + key(edit.policyNumber);
  records.set(reserved,{policyId:'other'});
  const setup = {...adopt,policyUpdatedAt:policy.updatedAt,setupVersions:{pending:1,carrier:1,account:2,plan:1}};
  expect(await handler(request('adoptPolicy',setup))).toMatchObject({ok:false});
  expect(h.commit).not.toHaveBeenCalled();
  records.delete(reserved);
  expect(await handler(request('adoptPolicy',setup))).toMatchObject({ok:true});
  const writes = h.commit.mock.calls[0][2];
  expect(writes[1].Put.Item).toMatchObject({kind:'POLICY_NUMBER',id:key('NEW-2'),policyId:'pending'});
  expect(writes[2].Delete.Key).toEqual({kind:'POLICY_NUMBER',id:key('P-1')});
});

it('rejects stale, unauthorized, duplicate or mismatched number changes on a pending policy',async()=>{
  const {policy,pending,edit} = pendingNumber();
  for (const role of ['ADMIN','STAFF','PRODUCER'])
    expect(await handler(request('updatePolicyNumber',edit,role))).toMatchObject({ok:false});
  for (const patch of [{accountId:'different'},{policyUpdatedAt:'stale'},{policyUpdatedAt:undefined,version:1},
    {missingOnly:true,version:1,evidence:'Statement'}, {version:0}])
    expect(await handler(request('updatePolicyNumber',{...edit,...patch}))).toMatchObject({ok:false});
  for (const patch of [{commissionSetupPending:false},{commissionSnapshotId:'other'},{carrierId:'other'},{quoteId:'other'},
    {expirationDate:'2028-01-01'}, {effectiveDate:'2026-03-01'}]) {
    h.sources.set('Policy:pending',{...policy,...patch});
    expect(await handler(request('updatePolicyNumber',edit))).toMatchObject({ok:false});
  }
  h.sources.set('Policy:pending',policy);
  h.db.mockResolvedValueOnce({Items:[{...policy,id:'other',policyNumber:' New-2 '}]});
  expect(await handler(request('updatePolicyNumber',edit))).toMatchObject({ok:false});
  records.set('PENDING_SETUP:pending',{...pending,status:'COMPLETED'});
  expect(await handler(request('updatePolicyNumber',edit))).toMatchObject({ok:false});
  expect(h.commit).not.toHaveBeenCalled();
});

it('rechecks pending setup revisions and rejects a changed agreement, CRM rate or stale policy before adoption',async()=>{
  const setupVersions={pending:1,plan:1,account:2,carrier:1};
  const input={...pendingCommissionSetup(),setupVersions,policyUpdatedAt:'bound'};
  Object.assign(records.get('PENDING_SETUP:pending')!,{carrierId:'c'});
  Object.assign(h.sources.get('Policy:pending')!,{premium:10000,commissionPct:12});
  expect(await handler(request('adoptPolicy',{...input,setupVersions:undefined}))).toMatchObject({ok:false});
  for (const change of [{setupVersions:{...setupVersions,plan:0}},{setupVersions:{...setupVersions,account:3}},
    {setupVersions:{...setupVersions,carrier:2}},{setupVersions:{...setupVersions,pending:2}},{agencyRate:'11'},{policyUpdatedAt:'old'}])
    expect(await handler(request('adoptPolicy',{...input,...change}))).toMatchObject({ok:false});
  expect(h.commit).not.toHaveBeenCalled();
  expect(await handler(request('adoptPolicy',input))).toMatchObject({ok:true});
});
it('prevents a statement suggestion from replacing an existing policy number on either side',async()=>{
  const snapshot={...commissionPolicy(),policyNumber:'bound-1'};
  const crm={...snapshot,commissionSnapshotId:'p',updatedAt:'rev',policyNumber:'already set'};
  records.set('POLICY:p',snapshot);h.sources.set('Policy:p',crm);
  vi.stubEnv('COMMUNICATION_TABLE','communications');vi.stubEnv('COMMISSION_POLICY_ACCOUNT_INDEX','byAccount');
  const input={id:'p',accountId:'a',policyUpdatedAt:'rev',version:1,missingOnly:true,policyNumber:'AC-23456',evidence:'Verified policy on binder'};
  expect(await handler(request('updatePolicyNumber',input))).toMatchObject({ok:false});
  h.sources.set('Policy:p',{...crm,policyNumber:''});
  records.set('POLICY:p',{...snapshot,policyNumber:'existing'});
  expect(await handler(request('updatePolicyNumber',input))).toMatchObject({ok:false});
  expect(h.commit).not.toHaveBeenCalled();
  records.set('POLICY:p',snapshot);
  expect(await handler(request('updatePolicyNumber',input))).toMatchObject({ok:true});
  expect(records.get('POLICY:p')).toMatchObject({policyNumber:input.policyNumber,numberEvidence:input.evidence});
});

it('records an explicit, versioned owner designation on one term and leaves the ledger intact',async()=>{
  const p=commissionPolicy();
  records.set('POLICY:p',p);
  const input={policyId:'p',version:1,ownerWritten:true,confirmed:true,reason:'Written by agency owner'};
  for(const patch of [{confirmed:false},{reason:''},{version:0}])
    expect(await handler(request('setTermOwnerWritten',{...input,...patch}))).toMatchObject({ok:false});
  expect(h.commit).not.toHaveBeenCalled();
  expect(await handler(request('setTermOwnerWritten',input))).toMatchObject({ok:true});
  expect(records.get('POLICY:p')).toMatchObject({...p,version:2,ownerWritten:{by:'producer',reason:input.reason}});
  expect(await handler(request('setTermOwnerWritten',{...input,version:2,ownerWritten:false}))).toMatchObject({ok:true});
  expect(records.get('POLICY:p')).not.toHaveProperty('ownerWritten');
  expect(records.get('POLICY:p')).toMatchObject({...p,version:3});
});
