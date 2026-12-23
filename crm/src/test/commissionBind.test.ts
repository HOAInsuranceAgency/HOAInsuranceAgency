import { beforeEach, expect, it, vi } from 'vitest';
import { packageTerms } from '../../../shared/quotePackages';
import { commissionPolicy, commissionAccount } from './commissionFixtures';
import { carrierReconciliationBalances, receiptOnlyCarrierTerms, type CarrierPaymentArrangement } from '../../../shared/commissions';
const h = vi.hoisted(() => ({
  get: vi.fn(),
  balance: vi.fn(),
  binding: vi.fn(),
  handoff:vi.fn(),
  commit: vi.fn(),
  send: vi.fn(),
  rows: new Map<string, Record<string, unknown>>(),
}));
vi.mock('../../amplify/functions/communications/store',async original=>({...await original<typeof import('../../amplify/functions/communications/store')>(),get:async(id:string)=>h.rows.get(`Communication:${id}`)}));
vi.mock('../../amplify/functions/communications/bindingWorkflow',()=>({confirmedBindingChecks:h.binding}));
vi.mock('../../amplify/functions/communications/policyHandoff',()=>({newPolicyHandoff:h.handoff}));
vi.mock('../../amplify/functions/commissions/store', () => ({
  get: h.get,
  commit: h.commit,
  db: { send: h.send },
  table: () => 'commissions',
}));
vi.mock('../../amplify/functions/broker-fees/store', async original => ({
  ...await original<typeof import('../../amplify/functions/broker-fees/store')>(),
  accountAgreements: async () => [],
  table: () => 'Fees',
  getRow: h.balance,
  accountModels: async () => [],
}));
vi.mock('../../amplify/functions/crm-access/user-status', () => ({
  activeTeamUserCheck: (id: string) => ({
    ConditionCheck: { TableName: 'users', Key: { userId: id } },
  }),
}));
vi.mock('../../amplify/functions/crm-access/access', () => ({
  tableName: (model: string) => model,
  AccountAccess: class {
    actor = 'owner';
    get(model: string, id: string) {
      return Promise.resolve(h.rows.get(`${model}:${id}`));
    }
    async requireRecordCapability(model: string, id: string, _capability: string) { return this.requireRecord(model, id); }
    async capabilityChecks(_accountId: string, _capability: string) { return []; }
    async requireRecord(model: string, id: string) {
      const r = h.rows.get(`${model}:${id}`);
      if (!r) throw new Error('Not authorized');
      return r;
    }
  },
}));
import { bindPolicy } from '../../amplify/functions/commissions/bind';
import { previewCarrierPaymentTerms } from '../../amplify/functions/commissions/payment-preview';
import { validateInvoiceSourceCharges } from '../../amplify/functions/send-invoice/passThroughInvoice';
const quote = {
  id: 'q',
  accountId: 'a',
  carrierId: 'c',
  status: 'QUOTED',
  premium: 100000,
  commissionPct: 12,
  effectiveDate: '2026-01-01',
  expirationDate: '2027-01-01',
  lines: ['Property'],
  updatedAt: '2026-01-01T00:00:00Z',
};
const input = () => ({
  quoteId: 'q',
  premium: '100000',
  agencyRate: '12',
  billType: 'DIRECT',
  policyNumber: 'POL-1',
  terms: packageTerms(quote),
});
const event = {
  identity: { sub: 'owner', groups: ['OWNER'] },
  request: { headers: { 'x-crm-role': 'OWNER' } },
};
beforeEach(() => {
  process.env.COMMUNICATION_TABLE='Communications';
  vi.resetAllMocks();
  h.binding.mockResolvedValue({checks:[],binding:{}});
  h.handoff.mockResolvedValue({writes:[]});
  vi.stubEnv('BROKER_FEE_TABLE','Fees');
  h.rows.clear();
  vi.stubEnv('COMMISSION_POLICY_ACCOUNT_INDEX', 'verified-account-index');
  vi.stubEnv('ACCESS_INDEXES', JSON.stringify({ 'Document.entityId': 'document-entity' }));
  vi.stubEnv('ACCESS_TABLES', JSON.stringify({ Document: 'Document' }));
  h.rows.set('Quote:q', quote);
  h.rows.set('Account:a', {
    id: 'a',
    name: 'Cedar HOA',
    stage: 'LEAD',
    updatedAt: '2026-01-01',
  });
  h.rows.set('Communication:workflow:a', {
    data: { salespersonId: 'producer' },
  });
  h.get.mockImplementation(async (kind) =>
    kind === 'PLAN'
      ? {
          id: 'producer',
          producerId: 'producer',
          name: 'Avery',
          version: 3,
          terms: [
            {
              from: '2020-01-01',
              newBps: 1600,
              renewalBps: 800,
              agreement: 'Signed',
            },
          ],
        }
      : kind === 'ACCOUNT'
        ? commissionAccount()
        : kind === 'CARRIER'
          ? commissionPolicy().carrierTerms
          : undefined,
  );
  h.send.mockResolvedValue({ Items: [] });
  h.commit.mockResolvedValue(undefined);
});

it.each(['Pending', '  tBd '])('blocks the certificate placeholder "%s" at binding before any writes', async (policyNumber) => {
  await expect(bindPolicy(event, { ...input(), policyNumber })).rejects.toThrow('leave it blank');
  expect(h.commit).not.toHaveBeenCalled();
});

it('allows binding without an issued number but rejects a pasted placeholder', async () => {
  await expect(bindPolicy(event, { ...input(), policyNumber: 'Policy number pending' })).rejects.toThrow('leave it blank');
  expect(h.commit).not.toHaveBeenCalled();
  await bindPolicy(event, { ...input(), policyNumber: '' });
  expect(h.commit).toHaveBeenCalledTimes(1);
});
it('atomically binds, converts the lead, and freezes the original producer rate without a receipt', async () => {
  const result = await bindPolicy(event, input());
  expect(result.policy.passThroughCharges).toEqual([]);
  expect(()=>validateInvoiceSourceCharges({invoice:{accountId:'a',policyId:String(result.policy.id),sourcePricingVersion:1},source:{id:String(result.policy.id),accountId:String(result.policy.accountId),premium:Number((result.policy as Record<string,unknown>).premium),billType:String(result.policy.billType),passThroughCharges:result.policy.passThroughCharges},lines:[{accountId:'a',kind:'TAX',retailAmount:100,costAmount:100}]})).toThrow('reviewed source quote');
  expect(result.account).toMatchObject({ stage: 'CLIENT' });
  const [changes, actor, extras] = h.commit.mock.calls[0];
  expect(actor).toBe('owner');
  expect(changes[0].value).toMatchObject({
    producerId: 'producer',
    producerBps: 1600,
    planVersion: 3,
    premiumCents: 10000000,
    agencyRateUnits: 120000,
    entries: [],
  });
  expect(changes[0].value.carrierTerms).not.toHaveProperty('arrangements');
  expect(extras).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        Put: expect.objectContaining({
          TableName: 'Policy',
          ConditionExpression: 'attribute_not_exists(id)',
        }),
      }),
      expect.objectContaining({
        Update: expect.objectContaining({ TableName: 'Quote' }),
      }),
      expect.objectContaining({
        Update: expect.objectContaining({ TableName: 'Account' }),
      }),
    ]),
  );
  expect(h.send.mock.calls[0][0].input.IndexName).toBe('verified-account-index');
});
it('copies reviewed supplier charges and client conditions without changing premium or producer earnings', async () => {
  const charges = [{ id: 'rt-fee', kind: 'WHOLESALER_FEE', description: 'RT brokerage fee', amountCents: 25000 }];
  const reviewed = { ...quote, passThroughCharges: JSON.stringify(charges), clientConditions: 'No flat cancellations.' };
  h.rows.set('Quote:q', reviewed);
  const result = await bindPolicy(event, { ...input(), terms: packageTerms(reviewed) });
  expect(result.policy).toMatchObject({ passThroughCharges: charges, clientConditions: 'No flat cancellations.', premium: 100000 });
  expect(h.commit.mock.calls[0][0][0].value).toMatchObject({ premiumCents: 10000000, agencyRateUnits: 120000, entries: [] });
});
it.each([
  { agencyRate: '' },
  { agencyRate: '11' },
  { premium: '100000.001' },
  { terms: 'stale' },
])('rejects invalid or unconfirmed bind values %#', async (patch) => {
  await expect(bindPolicy(event, { ...input(), ...patch })).rejects.toThrow();
  expect(h.commit).not.toHaveBeenCalled();
});
it.each([undefined, '', 'UNREVIEWED'])('rejects an omitted or invalid bill type %s before creating a policy', async billType => {
  await expect(bindPolicy(event, { ...input(), billType })).rejects.toThrow('Choose a bill type.');
  expect(h.commit).not.toHaveBeenCalled();
});
it.each(['AGENCY', 'DIRECT'])('writes the chosen %s bill type in the policy transaction', async billType => {
  const { policy } = await bindPolicy(event, { ...input(), billType });
  expect(policy.billType).toBe(billType);
  expect(h.commit.mock.calls[0][2]).toContainEqual({ Put: expect.objectContaining({
    TableName: 'Policy', Item: expect.objectContaining({ id: policy.id, billType }),
  }) });
});
it('uses the renewal rate and freezes it separately', async () => {
  const renewal = { ...quote, renewalPolicyId: 'prior' };
  h.rows.set('Quote:q', renewal);
  h.rows.set('Policy:prior', { id: 'prior', accountId: 'a' });
  await bindPolicy(event, { ...input(), terms: packageTerms(renewal) });
  expect(h.commit.mock.calls[0][0][0].value).toMatchObject({
    transaction: 'RENEWAL',
    producerBps: 800,
  });
});
it('returns the existing result on retry without a second write', async () => {
  const prior = commissionPolicy();
  h.get.mockImplementation(async (kind, id) => (kind === 'POLICY' ? { ...prior, id } : undefined));
  // Capture the deterministic ID from a successful first request shape.
  const { createHash } = await import('node:crypto');
  const id = `bound-${createHash('sha256').update('q').digest('hex').slice(0, 40)}`;
  h.rows.set(`Policy:${id}`, { id, accountId: 'a' });
  expect(await bindPolicy(event, input())).toMatchObject({
    replayed: true,
    policy: { id },
  });
  expect(h.commit).not.toHaveBeenCalled();
});
it('checks later legacy policy pages before a new bind', async () => {
  h.send
    .mockResolvedValueOnce({ Items: [], LastEvaluatedKey: { id: 'cursor' } })
    .mockResolvedValueOnce({ Items: [{ id: 'old', quoteId: 'q' }] });
  await expect(bindPolicy(event, input())).rejects.toThrow(/already has/);
  expect(h.commit).not.toHaveBeenCalled();
});
it('records signed optional membership once with conversion and rejects drifted base options',async()=>{
  const option={id:'opt',quoteIds:['q']};
  const plan={accountId:'a',options:[option],version:3};
  h.rows.set('Communication:commercial:a',{data:plan,version:3});
  const selection={selectedOptionId:'opt',selectedAt:'2026-01-02T10:00:00Z',selectedTerms:{q:packageTerms(quote),extra:'signed'},selectedOptionalQuoteIds:['extra']};
  h.binding.mockResolvedValue({checks:[],binding:{},selection});
  await bindPolicy(event,input());
  const writes=h.commit.mock.calls[0][2].filter((g:any)=>(g.ConditionCheck??g.Update)?.Key?.id==='commercial:a');
  expect(writes).toHaveLength(1);
  expect(writes[0].Update.ExpressionAttributeValues).toMatchObject({':previous':3,':old':plan,':next':{...selection,version:4}});
  h.commit.mockClear();
  option.quoteIds.push('not-signed');
  await expect(bindPolicy(event,input())).rejects.toThrow('current package');
  expect(h.commit).not.toHaveBeenCalled();
});
it('uses verified signed selections and keeps missing agreements out of payroll', async () => {
  h.rows.set('Communication:commercial:a', {
    data: {
      selectedOptionId: 'opt',
      options: [{ id: 'opt', quoteIds: ['q'] }],
      selectedTerms: { q: 'old' },
    },
  });
  await expect(bindPolicy(event, input())).resolves.toMatchObject({commissionSetupPending:false});
  h.commit.mockClear();
  h.rows.delete('Communication:commercial:a');
  h.get.mockResolvedValue(undefined);
  await expect(bindPolicy(event, {...input(),allowPendingSetup:true})).resolves.toMatchObject({commissionSetupPending:true});
  expect(h.commit.mock.calls[0][0][0]).toMatchObject({kind:'PENDING_SETUP',value:{status:'PENDING',entries:[]}});
  expect(h.commit.mock.calls[0][0].some((c:{kind:string})=>c.kind==='POLICY')).toBe(false);
});

it.each(['NEW', 'RENEWAL'] as const)(
  'freezes GIM %s terms and guards classification against concurrent edits',
  async (transaction) => {
    const fallback = h.get.getMockImplementation()!;
    h.get.mockImplementation(async (kind, id) => {
      const original = await fallback(kind, id);
      if (kind === 'ACCOUNT')
        return {
          ...commissionAccount(),
          periods: [
            {
              from: '2020-01-01',
              classification: 'GIM',
              evidence: 'GIM management source',
            },
          ],
        };
      if (kind === 'PLAN')
        return {
          ...original,
          terms: original.terms.map((t: object) => ({
            ...t,
            gim: { newBps: 500, renewalBps: 250, agreement: 'GIM addendum' },
          })),
        };
      return original;
    });
    if (transaction === 'RENEWAL') {
      h.rows.set('Quote:q', { ...quote, renewalPolicyId: 'prior' });
      h.rows.set('Policy:prior', { id: 'prior', accountId: 'a' });
    }
    await bindPolicy(event, {
      ...input(),
      terms: packageTerms(h.rows.get('Quote:q') as unknown as typeof quote),
    });
    const [changes, , guards] = h.commit.mock.calls[0];
    expect(changes[0].value).toMatchObject({
      transaction,
      producerBps: transaction === 'NEW' ? 500 : 250,
      agreement: 'GIM addendum',
      accountClassification: {
        classification: 'GIM',
        version: 2,
        evidence: 'GIM management source',
      },
    });
    expect(guards).toContainEqual({
      ConditionCheck: {
        TableName: 'commissions',
        Key: { kind: 'ACCOUNT', id: 'a' },
        ConditionExpression: '#v = :v',
        ExpressionAttributeNames: { '#v': 'version' },
        ExpressionAttributeValues: { ':v': 2 },
      },
    });
  },
);
it.each(['missing account', 'missing GIM terms'])(
  'records coverage with an internal hold for %s',
  async (scenario) => {
    const fallback = h.get.getMockImplementation()!;
    h.get.mockImplementation(async (kind, id) =>
      kind === 'ACCOUNT'
        ? scenario === 'missing account'
          ? undefined
          : {
              ...commissionAccount(),
              periods: [{ from: '2020-01-01', classification: 'GIM', evidence: 'GIM' }],
            }
        : fallback(kind, id),
    );
    const result=await bindPolicy(event,{...input(),allowPendingSetup:true});
    expect(result).toMatchObject({commissionSetupPending:true,account:{stage:'CLIENT'}});
    expect(result.policy).not.toHaveProperty('commissionSnapshotId');
    expect(h.commit.mock.calls[0][0][0]).toMatchObject({kind:'PENDING_SETUP',value:{entries:[]}});
  },
);

it('records the first bind atomically with the policy and replaces the duplicate account guard', async () => {
  const fallback = h.get.getMockImplementation()!;
  h.get.mockImplementation(async (kind, id) => {
    const value = await fallback(kind, id);
    if (kind === 'ACCOUNT')
      return { ...value, neverBound: true, bindingEvidence: 'Owner confirmed never bound' };
    if (kind === 'PLAN') return { ...value, accountBoundFrom: '2026-10-01' };
    return value;
  });
  await bindPolicy(event, input());
  const [changes, , guards] = h.commit.mock.calls[0];
  expect(changes[0].value.eligibility.eligible).toBe(true);
  expect(changes[1]).toMatchObject({
    kind: 'ACCOUNT',
    previous: { version: 2 },
    value: {
      firstBoundOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      firstBindPolicyId: changes[0].value.id,
    },
  });
  expect(changes[1].value.neverBound).toBeUndefined();
  expect(
    guards.some(
      (g: { ConditionCheck?: { Key?: { kind: string } } }) =>
        g.ConditionCheck?.Key?.kind === 'ACCOUNT',
    ),
  ).toBe(false);
});
it('preserves the account exclusion on a later renewal', async () => {
  const fallback = h.get.getMockImplementation()!;
  h.get.mockImplementation(async (kind, id) => {
    const value = await fallback(kind, id);
    if (kind === 'ACCOUNT')
      return { ...value, firstBoundOn: '2026-09-30', bindingEvidence: 'Original binder' };
    if (kind === 'PLAN') return { ...value, accountBoundFrom: '2026-10-01' };
    return value;
  });
  const renewal = {
    ...quote,
    effectiveDate: '2027-01-01',
    expirationDate: '2028-01-01',
    renewalPolicyId: 'prior',
  };
  h.rows.set('Quote:q', renewal);
  h.rows.set('Policy:prior', { id: 'prior', accountId: 'a' });
  await bindPolicy(event, { ...input(), terms: packageTerms(renewal) });
  expect(h.commit.mock.calls[0][0][0].value).toMatchObject({
    producerBps: 0,
    eligibility: { eligible: false, accountFirstBoundOn: '2026-09-30' },
  });
});

const scopedPayment = (): CarrierPaymentArrangement => ({
  id: 'property-direct', from: '2026-01-01', to: '2026-12-31',
  lines: ['Property'], billType: 'DIRECT', transaction: 'NEW',
  basis: 'EARNED', payor: 'Carrier payments', trigger: 'EARNED', cadence: 'MONTHLY',
  lagDays: 30, earningMethod: 'DAILY_PRORATA', evidence: 'Property commission agreement',
});
const configureStructuredCarrier = () => {
  const fallback = h.get.getMockImplementation()!;
  const payment = scopedPayment();
  h.get.mockImplementation(async (kind, id) => kind === 'CARRIER'
    ? { ...commissionPolicy().carrierTerms, version: 8, arrangements: [payment] }
    : fallback(kind, id));
  return payment;
};
it('freezes the confirmed applicable carrier arrangement and guards the parent version', async () => {
  const payment = configureStructuredCarrier();
  await bindPolicy(event, {
    ...input(), carrierTermsVersion: 8, carrierArrangementId: payment.id,
  });
  const [changes, , guards] = h.commit.mock.calls[0];
  expect(changes[0].value).toMatchObject({
    carrierTerms: { version: 8, basis: 'EARNED', evidence: payment.evidence, payment: { ...payment, lines: ['PROPERTY'] } },
    entries: [],
  });
  expect(changes[0].value.carrierTerms).not.toHaveProperty('arrangements');
  expect(guards).toContainEqual({
    ConditionCheck: {
      TableName: 'commissions', Key: { kind: 'CARRIER', id: 'c' },
      ConditionExpression: '#v = :v', ExpressionAttributeNames: { '#v': 'version' },
      ExpressionAttributeValues: { ':v': 8 },
    },
  });
});
it.each([
  {},
  { carrierTermsVersion: 7, carrierArrangementId: 'property-direct' },
  { carrierTermsVersion: 8, carrierArrangementId: 'other-scope' },
])('holds payroll setup for unconfirmed carrier payment terms %#', async (confirmation) => {
  configureStructuredCarrier();
  await expect(bindPolicy(event, { ...input(), allowPendingSetup:true, ...confirmation })).resolves.toMatchObject({commissionSetupPending:true});
  expect(h.commit.mock.calls[0][0][0].kind).toBe('PENDING_SETUP');
});
it('holds an expired arrangement for review on explicit deferral', async () => {
  configureStructuredCarrier();
  const future = { ...quote, effectiveDate: '2027-01-01', expirationDate: '2028-01-01' };
  h.rows.set('Quote:q', future);
  await expect(bindPolicy(event, {
    ...input(), allowPendingSetup:true, terms: packageTerms(future), carrierTermsVersion: 8, carrierArrangementId: 'property-direct',
  })).resolves.toMatchObject({commissionSetupPending:true});
  expect(h.commit.mock.calls[0][0][0].kind).toBe('PENDING_SETUP');
});

it.each([
  {},
  { carrierTermsVersion: 7, carrierArrangementId: 'property-direct' },
  { carrierTermsVersion: 8, carrierArrangementId: 'other-scope' },
])('blocks unconfirmed or changed structured carrier payment terms %#', async (confirmation) => {
  configureStructuredCarrier();
  await expect(bindPolicy(event, { ...input(), ...confirmation })).rejects.toThrow(/confirm/i);
  expect(h.commit).not.toHaveBeenCalled();
});
it('requires an applicable carrier arrangement for the policy term rather than using an expired default', async () => {
  configureStructuredCarrier();
  const future = { ...quote, effectiveDate: '2027-01-01', expirationDate: '2028-01-01' };
  h.rows.set('Quote:q', future);
  await expect(bindPolicy(event, {
    ...input(), terms: packageTerms(future), carrierTermsVersion: 8, carrierArrangementId: 'property-direct',
  })).rejects.toThrow(/carrier|arrangement|terms/i);
  expect(h.commit).not.toHaveBeenCalled();
});

function issuedRenewalInput(quoteBillType: 'DIRECT' | null = 'DIRECT') {
  const issued = { ...quote, billType: quoteBillType, lines: ['D&O'], effectiveDate: '2026-10-13', expirationDate: '2027-10-13' };
  h.rows.set('Quote:q', issued);
  const payment: CarrierPaymentArrangement = {
    id: 'direct-do-renewal', from: issued.effectiveDate, to: '2027-10-12', lines: issued.lines,
    billType: 'DIRECT', transaction: 'RENEWAL', basis: 'WRITTEN', payor: 'Carrier',
    trigger: 'EFFECTIVE', cadence: 'ONCE', lagDays: 0, evidence: 'Direct D&O renewal commission confirmation',
  };
  const fallback = h.get.getMockImplementation()!;
  h.get.mockImplementation(async (kind, id) => kind === 'CARRIER'
    ? { ...commissionPolicy().carrierTerms, version: 8, arrangements: [
      payment,
      { ...payment, id: 'agency-do-renewal', billType: 'AGENCY' },
      { ...payment, id: 'direct-do-new', transaction: 'NEW' },
    ] }
    : fallback(kind, id));
  return {
    ...input(), terms: packageTerms(issued), billType: 'AGENCY', carrierBillType: 'DIRECT',
    issuedRenewalEvidence: 'Issued renewal and premium evidence dated 2026-10-28',
    carrierTermsVersion: 8, carrierArrangementId: payment.id,
  };
}

it('records an issued renewal without a predecessor or bind date and freezes direct carrier terms', async () => {
  const registration = issuedRenewalInput();
  expect(await previewCarrierPaymentTerms({ ...event, arguments: { quoteId: 'q', billType: 'DIRECT', issuedRenewal: true } })).toMatchObject({
    carrierTermsVersion: 8, payment: { id: 'direct-do-renewal', trigger: 'EFFECTIVE' },
  });
  const { policy } = await bindPolicy(event, registration);
  expect(policy).toMatchObject({ billType: 'AGENCY', carrierBillType: 'DIRECT', policyNumber: 'POL-1' });
  expect(policy).not.toHaveProperty('datePolicyBound');
  const snapshot = h.commit.mock.calls[0][0][0].value;
  expect(snapshot).toMatchObject({
    transaction: 'RENEWAL', producerBps: 800, issuedRenewalEvidence: registration.issuedRenewalEvidence,
    carrierTerms: { payment: { id: 'direct-do-renewal', billType: 'DIRECT', transaction: 'RENEWAL' } },
    entries: [],
  });
  expect(snapshot).not.toHaveProperty('boundAt');
  expect(carrierReconciliationBalances(snapshot, '2026-10-13')).toMatchObject({ expectedToDate: 1_200_000, receivedToDate: 0 });
});

it('preserves a direct renewal without selecting HOA collection', async () => {
  const { policy } = await bindPolicy(event, { ...issuedRenewalInput(), billType: 'DIRECT' });
  expect(policy).toMatchObject({ billType: 'DIRECT' });
  expect(policy).not.toHaveProperty('carrierBillType');
});

it('saves the confirmed carrier bill type on a quote with missing billing metadata in the bind transaction', async () => {
  const registration = issuedRenewalInput(null);
  expect(await previewCarrierPaymentTerms({ ...event, arguments: { quoteId: 'q', billType: 'DIRECT', issuedRenewal: true } })).toMatchObject({
    payment: { id: 'direct-do-renewal' },
  });
  const { policy } = await bindPolicy(event, registration);
  expect(policy).toMatchObject({ billType: 'AGENCY', carrierBillType: 'DIRECT' });
  expect(h.commit.mock.calls[0][2]).toContainEqual({ Update: expect.objectContaining({
    TableName: 'Quote', UpdateExpression: expect.stringContaining('#bt = :carrierBillType'),
    ConditionExpression: expect.stringContaining('attribute_not_exists(#bt) OR attribute_type(#bt, :nullType)'),
    ExpressionAttributeNames: expect.objectContaining({ '#bt': 'billType' }),
    ExpressionAttributeValues: expect.objectContaining({ ':bound': 'BOUND', ':carrierBillType': 'DIRECT', ':nullType': 'NULL' }),
  }) });
});

it('requires the active Owner role to preview or record an already-issued renewal', async () => {
  const registration = issuedRenewalInput();
  const adminView = { identity: { sub: 'owner', groups: ['OWNER', 'ADMIN'] }, request: { headers: { 'x-crm-role': 'ADMIN' } } };
  await expect(previewCarrierPaymentTerms({ ...adminView, arguments: { quoteId: 'q', billType: 'DIRECT', issuedRenewal: true } })).rejects.toThrow(/active Owner/);
  await expect(bindPolicy(adminView, registration)).rejects.toThrow(/active Owner/);
  expect(h.commit).not.toHaveBeenCalled();
});

it.each([
  [{ issuedRenewalEvidence: ' ' }, /renewal evidence/],
  [{ policyNumber: ' ' }, /issued policy number/],
  [{ carrierBillType: 'AGENCY' }, /carrier’s billing type/],
  [{ carrierArrangementId: 'agency-do-renewal' }, /payment terms changed/],
] as const)('refuses an incomplete or mismatched issued renewal %#', async (change, error) => {
  await expect(bindPolicy(event, { ...issuedRenewalInput(), ...change })).rejects.toThrow(error);
  expect(h.commit).not.toHaveBeenCalled();
});

it('requires review of the existing carrier policy before registering a duplicate term', async () => {
  const registration = issuedRenewalInput();
  h.send.mockResolvedValue({ Items: [{ id: 'existing', carrierId: 'c', policyNumber: 'pol-1', effectiveDate: '2026-10-13' }] });
  await expect(bindPolicy(event, registration)).rejects.toThrow(/carrier policy and term already exist/);
  expect(h.commit).not.toHaveBeenCalled();
});
it('binds receipt-only tracking without guessing a payment arrangement and still freezes the plan', async () => {
  const original = h.get.getMockImplementation()!;
  h.get.mockImplementation(async (...args) => args[0] === 'CARRIER'
    ? receiptOnlyCarrierTerms({ id: 'c', name: 'Carrier', version: 6 }) : original(...args));
  await bindPolicy(event, { ...input(), carrierTermsVersion: 6 });
  const [changes, , guards] = h.commit.mock.calls[0];
  expect(changes[0].value).toMatchObject({ producerBps: 1600, planVersion: 3, entries: [],
    carrierTerms: { version: 6, receiptOnly: true, basis: 'UNSPECIFIED' } });
  expect(changes[0].value.carrierTerms).not.toHaveProperty('payment');
  expect(guards).toContainEqual({ ConditionCheck: { TableName: 'commissions', Key: { kind: 'CARRIER', id: 'c' },
    ConditionExpression: '#v = :v', ExpressionAttributeNames: { '#v': 'version' }, ExpressionAttributeValues: { ':v': 6 } } });
});

it('binds a fee-free IPFS term only with explicit proof and freezes that proof without a cash entry', async () => {
  const accepted = { ...quote, billType: 'AGENCY', ipfsAmountFinanced: 10000, carrierBillToAgency: true };
  h.rows.set('Quote:q', accepted);
  const request = { ...input(), terms: packageTerms(accepted), billType: 'AGENCY' };
  await expect(bindPolicy(event, request)).rejects.toThrow(/IPFS agreement reference/);
  await expect(bindPolicy(event, { ...request, ipfsAgreementRef: 'IPFS-123' })).rejects.toThrow(/Confirm the signed IPFS/);
  await expect(bindPolicy(event, { ...request, billType: 'DIRECT', ipfsAgreementRef: 'IPFS-123', ipfsConfirmed: true })).rejects.toThrow(/billing route/);
  expect(h.commit).not.toHaveBeenCalled();
  const proof = { ipfsAgreementRef: ' IPFS-123 ', ipfsConfirmed: true };
  const result = await bindPolicy(event, { ...request, ...proof });
  expect(result.policy).toMatchObject({ ipfsAgreementRef: 'IPFS-123', ipfsAmountFinanced: 10000, ipfsConfirmedBy: 'owner',
    carrierBillToAgency: true, carrierBillType: 'DIRECT', billType: 'AGENCY' });
  const snapshot = h.commit.mock.calls[0][0][0].value;
  expect(snapshot).toMatchObject({ ipfsCollectionRef: 'IPFS-123', ipfsConfirmedAt: result.policy.ipfsConfirmedAt, ipfsConfirmedBy: 'owner',
    ipfsAmountFinancedCents: 1000000, entries: [], brokerFeeCents: 0 });
  h.rows.set('Policy:' + result.policy.id, result.policy);
  h.get.mockImplementation(async kind => kind === 'POLICY' ? snapshot : undefined);
  await expect(bindPolicy(event, { ...request, ...proof })).resolves.toMatchObject({ replayed: true });
  await expect(bindPolicy(event, { ...request, ...proof, ipfsAgreementRef: 'IPFS-999' })).rejects.toThrow(/original IPFS/);
  expect(h.commit).toHaveBeenCalledTimes(1);
});

it('preserves the client collection route and lender reference on accepted terms', async () => {
  const chosen = { ...quote, clientBillingSelected: true, billType: 'AGENCY' };
  h.rows.set('Quote:q', chosen);
  await expect(bindPolicy(event, { ...input(), terms: packageTerms(chosen), billType:'DIRECT' })).rejects.toThrow(/billing route/);
  const financed = { ...chosen, ipfsAmountFinanced: 10000, ipfsQuoteRef: 'IPFS-456' };
  h.rows.set('Quote:q', financed);
  await expect(bindPolicy(event, { ...input(), terms: packageTerms(financed), billType:'AGENCY', ipfsAgreementRef:'IPFS-999', ipfsConfirmed:true })).rejects.toThrow(/reference from the accepted quote/);
  expect(h.commit).not.toHaveBeenCalled();
});

it('rejects IPFS evidence on an ordinary PIF policy', async () => {
  await expect(bindPolicy(event, { ...input(), ipfsConfirmed: true, ipfsAgreementRef: 'wrong-term' })).rejects.toThrow(/does not use IPFS/);
  expect(h.commit).not.toHaveBeenCalled();
});

it('shares one fee cap across terms with the same agreement and uses the observed version for concurrent bind protection', async () => {
  const { allocateIpfsAgreement } = await import('../../amplify/functions/commissions/ipfs-bind');
  const term = { billType: 'AGENCY', ipfsAmountFinanced: 10000, brokerFee: 2000 };
  const first = await allocateIpfsAgreement('a', 'ipfs 101', term);
  expect(first.write.Put).toMatchObject({ TableName: 'Fees', ConditionExpression: 'attribute_not_exists(id)',
    Item: { hasBoundTerms:true, amountFinancedCents: 1000000, brokerFeesCents: 200000, financedBrokerFeesCents: 200000, version: 1 } });
  const existing = first.write.Put!.Item!;
  h.balance.mockImplementation(async (id: string) => existing.id === id ? existing : undefined);
  await expect(allocateIpfsAgreement('a', ' IPFS101 ', term)).rejects.toThrow(/remaining cap/);
  const next = await allocateIpfsAgreement('a', 'IPFS101', { ...term, ipfsPriorBrokerFees: 2000 });
  expect(next.write.Put).toMatchObject({ ConditionExpression: '#v = :v', ExpressionAttributeValues: { ':v': 1 } });
  expect(next.write.Put!.Item).toMatchObject({ id: existing.id, brokerFeesCents: 400000, financedBrokerFeesCents: 300000 });
  expect(next.split).toEqual({ feeCents: 200000, financedFeeCents: 100000, downPaymentFeeCents: 100000 });
  await expect(allocateIpfsAgreement('a', 'IPFS101', { ...term, ipfsAmountFinanced: 10001 })).rejects.toThrow(/must match/);
  expect((await allocateIpfsAgreement('other', 'IPFS101', term)).write.Put!.Item!.id).not.toBe(existing.id);
  expect((await allocateIpfsAgreement('a', 'IPFS102', term)).write.Put!.Item!.id).not.toBe(existing.id);
});


it('keeps live or settled HOA billing out of a new IPFS bind and preserves verified void history', async () => {
  const { assertPriorIpfsBilling } = await import('../../amplify/functions/commissions/ipfs-bind');
  vi.stubEnv('ACCESS_TABLES', JSON.stringify({ Invoice:'Invoice', PfLoan:'PfLoan' }));
  const invoice = { id:'invoice', status:'DRAFT', updatedAt:'2026-01-01T00:00:00Z' };
  for (const status of ['DRAFT','SENT','PROCESSING','PAID'])
    expect(() => assertPriorIpfsBilling([{...invoice,status}],[])).toThrow(/existing HOA invoice/);
  expect(() => assertPriorIpfsBilling([{ ...invoice, status:'VOID', stripePaymentLinkId:'legacy-link' }],[])).toThrow(/resolve its payment/);
  expect(() => assertPriorIpfsBilling([], [{ id:'loan', status:'ACTIVE', downPaidAt:invoice.updatedAt }])).toThrow(/finance agreement/);
  const withdrawn = { ...invoice, status:'VOID', sourcePricingVersion:1 };
  expect(assertPriorIpfsBilling([withdrawn],[])).toEqual([expect.objectContaining({
    ConditionCheck:expect.objectContaining({ TableName:'Invoice', Key:{id:invoice.id} }),
  })]);
});

it('refuses binding a draft revision until retained terms have been reviewed',async()=>{
 h.rows.set('Quote:q',{...quote,status:'DRAFT',coverageReviewRequired:true});
 await expect(bindPolicy(event,input())).rejects.toThrow('retained terms');expect(h.commit).not.toHaveBeenCalled();
});

it('freezes a different original writer without moving the service handoff',async()=>{
  h.rows.set('Communication:eligibility:writer',{id:'eligibility:writer',version:2,data:{userId:'writer',name:'Other Writer',enabled:true}});
  const base=h.get.getMockImplementation()!;
  h.get.mockImplementation(async(k,id)=>k==='PLAN'?{...(await base(k,id)),producerId:id,id,name:'Other Writer'}:base(k,id));
  await bindPolicy(event,{...input(),originalWriterId:'writer',expectedSalespersonId:'producer'});
  expect(h.commit.mock.calls[0][0][0].value).toMatchObject({producerId:'writer',producerName:'Other Writer',producerBps:1600,
    originalWriter:{id:'writer',servicingId:'producer',recordedBy:'owner'}});
  const checks=h.commit.mock.calls[0][2].map((e:any)=>e.ConditionCheck?.Key?.userId).filter(Boolean);
  expect(checks).toContain('producer');
  expect(new Set(checks).size).toBe(checks.length);
});
it('supports a named owner without an employee agreement and checks authority, identity and stale servicing assignments',async()=>{
  const args={...input(),originalWriterId:'owner',ownerWritten:true};
  await expect(bindPolicy({...event, identity:{sub:'staff',groups:['STAFF']}, request:{headers:{'x-crm-role':'STAFF'}}},args)).rejects.toThrow(/Only an Owner/);
  await expect(bindPolicy(event,{...args,expectedSalespersonId:'old'})).rejects.toThrow(/salesperson changed/);
  await expect(bindPolicy(event,args)).rejects.toThrow(/active original writer/);
  expect(h.commit).not.toHaveBeenCalled();
  h.rows.set('Communication:eligibility:owner',{id:'eligibility:owner',version:2,data:{userId:'owner',name:'Agency Owner',enabled:true}});
  const base=h.get.getMockImplementation()!;
  h.get.mockImplementation((k,id)=>k==='PLAN'?undefined:base(k,id));
  await expect(bindPolicy(event,args)).resolves.toMatchObject({commissionSetupPending:false});
  expect(h.commit.mock.calls[0][0][0].value).toMatchObject({producerId:'owner',producerBps:0,planVersion:0,ownerWritten:{by:'owner'},entries:[]});
  const checks=h.commit.mock.calls[0][2].map((e:any)=>e.ConditionCheck?.Key?.userId).filter(Boolean);
  expect(checks).toContain('producer');
  expect(new Set(checks).size).toBe(checks.length);
});

it('records a non-earning pending setup once when a normal bind lacks a plan, rate and carrier terms', async () => {
  const incomplete = { ...quote, commissionPct: undefined };
  h.rows.set('Quote:q', incomplete);
  const original = h.get.getMockImplementation()!;
  h.get.mockImplementation((kind,id) => ['PLAN','CARRIER'].includes(kind) ? undefined : original(kind,id));
  expect(await previewCarrierPaymentTerms({ ...event, arguments: {quoteId:'q',billType:'DIRECT'} }))
    .toMatchObject({setupPending:true,carrierTermsVersion:0});
  const request = {...input(),terms:packageTerms(incomplete),agencyRate:'',allowPendingSetup:true};
  const result = await bindPolicy(event, request);
  expect(result.commissionSetupPending).toBe(true);
  expect(result.policy).toMatchObject({commissionSetupPending:true});
  expect(result.policy).not.toHaveProperty('commissionSnapshotId');
  const [changes,,guards] = h.commit.mock.calls[0];
  expect(changes).toEqual([{kind:'PENDING_SETUP',value:expect.objectContaining({
    id:result.policy.id,status:'PENDING',policyNumber:'POL-1',producerId:'producer',entries:[],premiumCents:10000000,
  })}]);
  expect(guards).toContainEqual({Put:expect.objectContaining({
    Item:expect.objectContaining({kind:'POLICY_NUMBER',policyId:result.policy.id}),
    ConditionExpression:'attribute_not_exists(id)',
  })});
  expect(changes[0].value.issues).toHaveLength(3);
  expect(guards).toContainEqual({ConditionCheck:expect.objectContaining({
    Key:{kind:'PLAN',id:'producer'},ConditionExpression:'attribute_not_exists(id)',
  })});
  h.rows.set('Policy:'+result.policy.id, result.policy);
  h.get.mockImplementation((kind,id)=>kind==='PENDING_SETUP'?changes[0].value:original(kind,id));
  await expect(bindPolicy(event,request)).resolves.toMatchObject({replayed:true,commissionSetupPending:true});
  expect(h.commit).toHaveBeenCalledOnce();
});
it('reserves the policy number in the bind transaction and blocks simultaneous claims for that term',async()=>{
  await bindPolicy(event,input());
  const guard=h.commit.mock.calls[0][2].find((g:any)=>g.Put?.Item?.kind==='POLICY_NUMBER');
  expect(guard.Put).toMatchObject({TableName:'commissions',ConditionExpression:'attribute_not_exists(id)'});
  const original=h.get.getMockImplementation()!;
  h.get.mockImplementation((kind,id)=>kind==='POLICY_NUMBER' && id===guard.Put.Item.id?{policyId:'other'}:original(kind,id));
  await expect(bindPolicy(event,{...input(),policyNumber:' pol-1 '})).rejects.toThrow(/already assigned/);
  expect(h.commit).toHaveBeenCalledOnce();
});

it('keeps a missing commission percentage unknown and atomically schedules HR follow-up',async()=>{
  const q={...quote,commissionPct:null};h.rows.set('Quote:q',q);
  await expect(bindPolicy(event,{...input(),agencyRate:'',allowPendingSetup:true,terms:packageTerms(q)})).resolves.toMatchObject({commissionSetupPending:true});
  const pending=h.commit.mock.calls[0][0][0];expect(pending.kind).toBe('PENDING_SETUP');expect(pending.value.agencyRateUnits).toBeUndefined();expect(pending.value.entries).toEqual([]);expect(h.handoff).toHaveBeenCalledWith('a',expect.any(String),'q','producer',expect.any(String),true);
});
it('cannot record a policy without current client proof and carrier confirmation',async()=>{
  h.binding.mockRejectedValue(new Error('Missing confirmed authorization'));
  await expect(bindPolicy(event,input())).rejects.toThrow('Missing confirmed authorization');expect(h.commit).not.toHaveBeenCalled();
});

it('requires current verified binding even when the quote has a stale legacy approval', async () => {
  h.rows.set('Quote:q', { ...quote, bindAuthorizedAt: '2025-01-01', bindAuthorizedTerms: 'old terms' });
  h.binding.mockRejectedValueOnce(new Error('Current signature required'));
  await expect(bindPolicy(event, input())).rejects.toThrow('Current signature required');
  expect(h.commit).not.toHaveBeenCalled();
  await bindPolicy(event, input());
  expect(h.binding).toHaveBeenCalledWith('a', 'q');
  expect(h.commit).toHaveBeenCalledOnce();
});

it('keeps the legacy terms check for issued renewals outside the proposal flow', async () => {
  const evidence = issuedRenewalInput();
  h.rows.set('Quote:q', { ...h.rows.get('Quote:q'), bindAuthorizedAt: '2025-01-01', bindAuthorizedTerms: 'old terms' });
  await expect(bindPolicy(event, evidence)).rejects.toThrow(/Renew client authorization/);
  expect(h.commit).not.toHaveBeenCalled();
});
