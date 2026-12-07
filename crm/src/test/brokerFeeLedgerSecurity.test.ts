import { receiptEarnings } from '../../../shared/commissionExceptions';
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// Hosting runs this suite with real monitoring configuration. Keep the real
// business handlers and isolate telemetry before their imports are evaluated.
vi.mock('../../amplify/functions/monitoring', () => ({
  captureHandledFailure: vi.fn(),
  monitorHandler: <T,>(handler: T) => handler,
  communicationHealthSentryTarget: vi.fn(() => undefined),
  markRepeatedCommunicationHealthError: vi.fn(),
}));
import { captureHandledFailure } from '../../amplify/functions/monitoring';
import { commissionPolicy, line, statement } from './commissionFixtures';
import { payrollPreview } from '../../../shared/commissionPayroll';
import { brokerFeeBalances } from '../lib/brokerFeeReporting';
import { appendEntry, ipfsFeeBalances, policyTotals, type CommissionPolicy } from '../../../shared/commissions';
import { authorizedQuoteTerms } from '../../../shared/quoteAuthorization';
import { BROKER_FEE_TERMS_VERSION, type BrokerFeeAgreement, type BrokerFeeRecord } from '../../../shared/brokerFees';

type Row = Record<string, any>;
const h = vi.hoisted(() => ({
  rows: new Map<string, Row>(), models: new Map<string, Row>(), ledger: new Map<string, CommissionPolicy>(), commissionRows: new Map<string, Row>(),
  listCommission: vi.fn(), getManyCommission: vi.fn(),
  transact: vi.fn(), commit: vi.fn(), session: vi.fn(), s3: vi.fn(), db: vi.fn(),
  deactivate: vi.fn(), sessions: vi.fn(), expire: vi.fn(),
}));
vi.mock('../../amplify/functions/broker-fees/store', async original => ({
  ...await original<typeof import('../../amplify/functions/broker-fees/store')>(),
  getRow: async (id: string) => structuredClone(h.rows.get(id)),
  getFee: async (id: string) => structuredClone(h.rows.get(`fee:${id}`)),
  getAgreement: async (id: string) => structuredClone(h.rows.get(id)),
  accountAgreements: async (accountId: string) => structuredClone([...h.rows.values()].filter(row => row.kind === 'AGREEMENT' && row.accountId === accountId)),
  getModel: async (model: string, id: string) => structuredClone(h.models.get(`${model}:${id}`)),
  accountModels: async (model: string, accountId: string) => structuredClone([...h.models.entries()].filter(([key, value]) => key.startsWith(`${model}:`) && value.accountId === accountId).map(([, value]) => value)),
  transact: h.transact, db: { send: h.db },
}));
vi.mock('../../amplify/functions/commissions/store', () => ({
  get: async (kind: string, id: string) => structuredClone(kind === 'POLICY' ? h.ledger.get(id) : h.commissionRows.get(kind + ':' + id)),
  list: h.listCommission, getMany: h.getManyCommission,
  approvedPayrollCycles: async (minimumCutoff?: string) => structuredClone([...h.commissionRows.entries()]
    .filter(([k, c]) => k.startsWith('PAYROLL_CYCLE:') && c.status === 'APPROVED' && (!minimumCutoff || c.cutoff >= minimumCutoff))
    .map(([, c]) => c)),
  commit: h.commit,
}));
vi.mock('../../amplify/functions/crm-access/user-status', async original => ({ ...await original<typeof import('../../amplify/functions/crm-access/user-status')>(), assertUserSession: h.session }));
vi.mock('@aws-sdk/client-s3', async original => ({
  ...await original<typeof import('@aws-sdk/client-s3')>(), S3Client: class { send = h.s3; },
}));
vi.mock('@aws-sdk/s3-request-presigner', () => ({ getSignedUrl: async () => 'https://documents.invalid/signed.pdf' }));
vi.mock('../../amplify/functions/broker-fees/disclosurePdf', () => ({ createBrokerFeeDisclosurePdf: async () => ({ bytes: new Uint8Array([37, 80, 68, 70]) }) }));
vi.mock('stripe', () => ({ default: class {
  paymentLinks = { update: h.deactivate };
  checkout = { sessions: { list: h.sessions, expire: h.expire } };
} }));

import { syncBrokerFeePayment, reconcileQuotePayments, reserveFeeInvoice, assertNoFeeLoanCheckout } from '../../amplify/functions/broker-fees/payments';
import { brokerFeeBindWrites } from '../../amplify/functions/broker-fees/bindValidation';
import { confirmInvoicePayment } from '../../amplify/functions/broker-fees/manualPayment';
import { saveJurisdiction } from '../../amplify/functions/broker-fees/settings';
import { handler } from '../../amplify/functions/broker-fees/handler';
import { handler as commissionAction } from '../../amplify/functions/commissions/handler';
import { AccountAccess } from '../../amplify/functions/crm-access/access';

it.each(['ServiceUnavailableException', 'Unauthorized'])('preserves the real handler error contract for %s behind the telemetry boundary', async name => {
  const error = Object.assign(new Error('Synthetic session failure'), { name });
  h.session.mockRejectedValueOnce(error);
  const result = await handler({ fieldName: 'brokerFeeAction', arguments: { input: { op: 'status', accountId: 'a' } }, ...owner });
  expect(result).toEqual(name === 'Unauthorized'
    ? { ok: false, error: 'Unauthorized: this broker fee request is no longer available to your account.', errorType: 'Unauthorized' }
    : { ok: false, error: 'This broker fee request could not be completed. Please retry.' });
  if (name === 'ServiceUnavailableException') expect(captureHandledFailure).toHaveBeenCalledExactlyOnceWith(error);
  else expect(captureHandledFailure).not.toHaveBeenCalled();
});

const clone = <T,>(value: T): T => structuredClone(value);
const owner = { identity: { sub: 'owner', groups: ['OWNER'] }, request: { headers: { 'x-crm-role': 'OWNER' } } };
const quote: Row = { id: 'q', accountId: 'a', carrierId: 'c', carrierName: 'Carrier', premium: 10000, commissionPct: 10,
  brokerFee: 500, billType: 'AGENCY', lines: ['Property'], status: 'QUOTED', effectiveDate: '2026-10-01', expirationDate: '2027-10-01', updatedAt: '2026-10-01T12:00:00Z' };
const rule = { approved: true, version: 'v1', reviewedAt: '2026-09-01T12:00:00Z', reviewedBy: 'reviewer', evidenceUrl: 'https://regulator.invalid/fee-rules',
  allowedLines: ['Property'], allowedBillTypes: ['AGENCY', 'DIRECT'], allowsCarrierCommission: true, maxFeeCents: null,
  forms: [{ title: 'Approved state disclosure', paragraphs: ['The approved state-specific fee terms.'] }] };
const token = 't'.repeat(43);
const terms = () => authorizedQuoteTerms(quote);
const fee = () => h.rows.get('fee:q') as BrokerFeeRecord;
const payment = () => [...h.rows.values()].find(row => row.kind === 'PAYMENT')!;
const entries = () => h.ledger.get('p')!.entries;

/** A generic staged transaction fake: errors apply no writes. Assertions below
 * inspect the real generated transaction items as well as resulting balances. */
function applyWrites(writes: readonly Row[]) {
  const rows = clone(h.rows), models = clone(h.models);
  for (const write of writes) {
    const action = write.Put || write.Update || write.ConditionCheck;
    const key = action?.Key?.id ?? action?.Key?.userId ?? action?.Item?.id;
    if (!action || !key) throw new Error('Unrecognized test transaction');
    const current = action.TableName === 'fee-table' ? rows.get(key) : models.get(`${action.TableName}:${key}`);
    const values = action.ExpressionAttributeValues ?? {};
    if ((action.ConditionExpression ?? '').includes('#v = :v')) {
      const field = action.ExpressionAttributeNames?.['#v'];
      if (current?.[field] !== values[':v']) throw Object.assign(new Error('Version changed'), { name: 'TransactionCanceledException' });
    }
    if (write.Put && action.ConditionExpression === 'attribute_not_exists(id)' && current) throw Object.assign(new Error('Duplicate'), { name: 'TransactionCanceledException' });
    if (write.Put) {
      if (action.TableName === 'fee-table') rows.set(key, clone(action.Item));
      else models.set(`${action.TableName}:${key}`, clone(action.Item));
    }
    if (write.Update && action.TableName === 'Policy') {
      if (values[':agreement'] && (current?.ipfsAgreementRef !== values[':agreement'] || current?.quoteId !== values[':quote'] || current?.accountId !== values[':account']))
        throw Object.assign(new Error('Stale collection agreement'), { name: 'TransactionCanceledException' });
      models.set(`Policy:${key}`, { ...current, brokerFeeCollected: values[':gross'], brokerFeeRefunded: values[':refund'],
        ...(values[':at'] ? { brokerFeeCollectedAt: values[':at'] } : {}) });
    }
    if (write.Update && action.TableName === 'Invoice') {
      if (current?.updatedAt !== values[':old'] || current?.status !== values[':status']) throw Object.assign(new Error('Invoice changed'), { name: 'TransactionCanceledException' });
      const invoice: Row = { ...current, status: values[':paid'], paidAt: values[':date'], updatedAt: values[':now'], lastWriteBy: values[':actor'] };
      delete invoice.paymentUrl; delete invoice.brokerFeeFinanceUrl;
      models.set(`Invoice:${key}`, invoice);
    }
    if (write.Update && action.TableName === 'AgencySettings') models.set(`AgencySettings:${key}`, { ...current, brokerFeeJurisdictions: values[':rules'], brokerFeeJurisdictionsVersion: values[':next'], updatedAt: values[':now'] });
  }
  h.rows.clear(); rows.forEach((value, key) => h.rows.set(key, value));
  h.models.clear(); models.forEach((value, key) => h.models.set(key, value));
}

function seedSigned(bound = true) {
  const frozen = { ...quote, terms: terms() };
  const agreement: BrokerFeeAgreement = { id: 'agreement', kind: 'AGREEMENT', accountId: 'a', accountName: 'Cedar HOA', createdAt: '2026-10-01T12:00:00Z', expiresAt: '2026-11-14T12:00:00Z',
    quotes: [frozen as any], totalCents: 50000, termsVersion: `${BROKER_FEE_TERMS_VERSION}:v1`, purpose: 'Placement', refundTerms: 'Earned at bind; legally required refunds preserved.',
    jurisdiction: 'MA', stateForms: clone(rule.forms), version: 1,
    signature: { name: 'Board Signer', email: 'board@example.test', role: 'Trustee', consent: true, signedAt: '2026-10-01T12:00:00Z' }, signedDocumentId: 'doc', signedDocumentKey: 'documents/ACCOUNT/a/doc/signed.pdf' };
  h.rows.set('agreement', agreement);
  h.rows.set(`token:${createHash('sha256').update(token).digest('hex')}`, { id: `token:${createHash('sha256').update(token).digest('hex')}`, agreementId: 'agreement', expiresAt: agreement.expiresAt, version: 1 });
  h.rows.set('fee:q', { id: 'fee:q', kind: 'FEE', accountId: 'a', quoteId: 'q', amountCents: 50000, terms: terms(), version: 1,
    agreementId: 'agreement', signedAt: agreement.signature!.signedAt, ...(bound ? { policyId: 'p' } : {}), submittedCents: 0, collectedCents: 0, refundedCents: 0 });
  h.models.set('Quote:q', clone(quote));
  h.models.set('Account:a', { id: 'a', name: 'Cedar HOA', state: 'MA', updatedAt: quote.updatedAt });
  h.models.set('AgencySettings:AGENCY', { id: 'AGENCY', brokerFeeJurisdictions: { MA: clone(rule) }, brokerFeeJurisdictionsVersion: 1, updatedAt: quote.updatedAt });
  h.models.set('Document:doc', { id: 'doc', entityId: 'a', entityType: 'ACCOUNT', category: 'BROKER_FEE_DISCLOSURE', policyIds: [], updatedAt: quote.updatedAt, s3Key: agreement.signedDocumentKey });
  h.models.set('Policy:p', { id: 'p', accountId: 'a', quoteId: 'q', brokerFee: 500, premium: 10000, commissionPct: 10, effectiveDate: quote.effectiveDate, expirationDate: quote.expirationDate });
  h.ledger.set('p', { ...commissionPolicy(), brokerFeeCents: 50000, producerBps: 4000 });
}

beforeEach(() => {
  vi.resetAllMocks(); vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-04T15:00:00Z'));
  h.rows.clear(); h.models.clear(); h.ledger.clear(); h.commissionRows.clear();
  process.env.BROKER_FEE_TABLE = 'fee-table'; process.env.SITE_URL = 'https://agency.example.test'; process.env.STRIPE_SECRET_KEY = 'fixture';
  process.env.ACCESS_TABLES = JSON.stringify(Object.fromEntries(['Account','Quote','Policy','Invoice','InvoiceLine','PfLoan','Document','AgencySettings','Communication'].map(name => [name, name])));
  process.env.COMMUNICATION_TABLE = 'Communication';
  process.env.USER_ACCESS_TABLE = 'TeamUser';
  process.env.ACCESS_INDEXES = JSON.stringify({ 'InvoiceLine.invoiceId': 'invoice-lines' });
  delete process.env.HOA_MIGRATION_PREVIEW; delete process.env.HOA_MIGRATION_BUSINESS_HELD;
  h.session.mockResolvedValue(undefined); h.s3.mockResolvedValue({}); h.db.mockResolvedValue({ Items: [] }); h.deactivate.mockResolvedValue({ active: false });
  h.sessions.mockImplementation(async function* () {});
  h.transact.mockImplementation(async writes => applyWrites(writes));
  h.listCommission.mockImplementation(async (kind: string) => clone([...h.commissionRows.entries()].filter(([key]) => key.startsWith(kind + ':')).map(([, value]) => value)));
  h.getManyCommission.mockImplementation(async (refs: {kind: string; id: string}[]) => clone(refs.map(r => h.commissionRows.get(r.kind + ':' + r.id)).filter(Boolean)));
  h.commit.mockImplementation(async (changes, _actor, extras) => {
    for (const change of changes) {
      const current = change.kind === 'POLICY' ? h.ledger.get(change.value.id) : h.commissionRows.get(change.kind + ':' + change.value.id);
      if ((current?.version ?? 0) !== (change.previous?.version ?? 0)) throw Object.assign(new Error('Ledger changed'), { name: 'TransactionCanceledException' });
    }
    applyWrites(extras ?? []);
    for (const change of changes) {
      const next = clone({ ...change.value, version: (change.previous?.version ?? 0) + 1 });
      if (change.kind === 'POLICY') h.ledger.set(change.value.id, next);
      else h.commissionRows.set(change.kind + ':' + change.value.id, next);
    }
  });
  seedSigned();
  h.models.set('InvoiceLine:fee-line', { id: 'fee-line', invoiceId: 'i', accountId: 'a', kind: 'BROKER_FEE', brokerFeeQuoteId: 'q', retailAmount: 500, costAmount: 0, updatedAt: quote.updatedAt });
  h.db.mockImplementation(async command => ({ Items: command.input?.TableName === 'InvoiceLine' ? [{ id: 'fee-line' }] : [] }));
});
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

const sync = (status: 'PROCESSING' | 'PAID' | 'FAILED' | 'REFUNDED', extra: Row = {}) => syncBrokerFeePayment({ sourceId: 'pi-one', accountId: 'a', allocations: [{ quoteId: 'q', amountCents: 50000 }], status, ...extra });

describe('broker fee receipt and compensation ledger', () => {
  function externalTerm() {
    h.rows.set('fee:q', { ...fee(), ipfsCollectionRef: 'PFA-1' });
    const policy = () => h.ledger.get('p')!;
    h.ledger.set('p', { ...policy(), ipfsCollectionRef: 'PFA-1', ipfsAmountFinancedCents: 100000 });
    h.models.set('Policy:p', { ...h.models.get('Policy:p'), ipfsAgreementRef: 'PFA-1' });
    const action = (operation: string, input: Record<string, unknown>) => commissionAction({
      ...owner, fieldName: 'commissionAction', arguments: { operation, input: { policyId: 'p', version: policy().version, ...input } },
    });
    const post = (input: Record<string, unknown> = {}) => action('postIpfsFee', {
      revenueKind: 'BROKER_FEE', kind: 'RECEIPT', receivedOn: '2026-10-08',
      amountCents: 20000, settlementRef: 'Deposit', settlementTotalCents: 22000, lineRef: 'Broker-1', ...input,
    });
    return { policy, action, post };
  }

  it('reconciles one placement fee across partial IPFS remittances, independently earned financing compensation, refunds and reinstatements', async () => {
    const { policy, action, post } = externalTerm();
    expect(policyTotals(policy())).toMatchObject({ expectedAgency: 1250000, receivedAgency: 0 });
    expect(await action('saveIpfsFee', { expectedCents: 50000, agreementRef: 'PFA-1' })).toMatchObject({ ok: false });
    expect(await post({ revenueKind: undefined })).toMatchObject({ ok: false });
    expect(await action('saveIpfsFee', { expectedCents: 2500, agreementRef: 'Lender schedule', revenueKind: 'IPFS_FEE' })).toEqual({ ok: true });
    expect(await post()).toEqual({ ok: true });
    expect(await post({ version: 1, lineRef: 'broker-1' })).toEqual({ ok: true });
    expect(await post({ revenueKind: 'IPFS_FEE' })).toMatchObject({ ok: false });
    expect(await post({ lineRef: 'Lender', revenueKind: 'IPFS_FEE', amountCents: 2001 })).toMatchObject({ ok: false });
    expect(await post({ lineRef: 'Lender', revenueKind: 'IPFS_FEE', amountCents: 2000 })).toEqual({ ok: true });
    expect(await post({ lineRef: 'Broker-2', settlementRef: 'Deposit-2', amountCents: 30000, settlementTotalCents: 30000 })).toEqual({ ok: true });
    const refund = { kind: 'REVERSAL', receivedOn: '2026-10-10', settlementRef: 'Debit', lineRef: 'Refund',
      amountCents: 5000, settlementTotalCents: 5000, originalId: entries()[0].id };
    expect(await post({ ...refund, originalId: entries()[1].id })).toMatchObject({ ok: false });
    expect(await post(refund)).toEqual({ ok: true });
    expect(await post(refund)).toEqual({ ok: true });
    expect(await post({ kind: 'RESTORATION', receivedOn: '2026-10-11', settlementRef: 'Credit', lineRef: 'Restore',
      amountCents: 1000, settlementTotalCents: 1000, originalId: entries()[3].id })).toEqual({ ok: true });
    expect(await post({ lineRef: 'Duplicate fee', settlementRef: 'Another deposit', amountCents: 1, settlementTotalCents: 1 })).toMatchObject({ ok: false });
    expect(entries().map(e => e.revenueKind)).toEqual(['BROKER_FEE', 'IPFS_FEE', 'BROKER_FEE', 'BROKER_FEE', 'BROKER_FEE']);
    expect(ipfsFeeBalances(policy(), 'BROKER_FEE')).toEqual({ expected: 50000, collected: 50000, refunded: 4000, net: 46000, outstanding: 0 });
    expect(ipfsFeeBalances(policy())).toEqual({ expected: 2500, collected: 2000, refunded: 0, net: 2000, outstanding: 500 });
    expect(policyTotals(policy())).toMatchObject({ expectedAgency: 1252500, receivedAgency: 48000, earned: 20800, proposedRecovery: 1600 });
    expect(payrollPreview([policy()], '2026-11-01').map(row => [row.revenueKind, row.amountCents])).toEqual([
      ['BROKER_FEE', 8000], ['BROKER_FEE', 12000], ['IPFS_FEE', 800],
    ]);
    expect(fee()).toMatchObject({ amountCents: 50000, collectedCents: 50000, submittedCents: 50000, refundedCents: 4000,
      ipfsRemittance: { collectedCents: 50000, refundedCents: 4000 } });
    const publicPolicy = h.models.get('Policy:p')!;
    expect(brokerFeeBalances([{ id: 'p', accountId: 'a', ...publicPolicy }])).toMatchObject({ booked: 500, grossCollected: 500, refunded: 40, netCollected: 460, uncollected: 0 });
    expect(publicPolicy.brokerFeeCollectedAt).toBe('2026-10-08T12:00:00Z');
    await expect(sync('PAID')).rejects.toThrow(/IPFS/);
    await sync('FAILED');
    expect(fee()).toMatchObject({ submittedCents: 50000, collectedCents: 50000, refundedCents: 4000 });
    await reconcileQuotePayments('q');
    expect(entries()).toHaveLength(5);
  });

  it('attributes a shared placement fee and partial reversal to the frozen participants only once', async () => {
    const { policy, post } = externalTerm();
    h.ledger.set('p', { ...policy(), allocations: [{ id: 'shared', from: '2026-01-01', agreement: 'Plan',
      approvedBy: 'owner', approvedAt: '2026-01-01', method: 'INDIVIDUAL_PLAN_RATE', houseBps: 0,
      participants: [
        { producerId: 'one', producerName: 'One', shareBps: 6000, producerBps: 2000, eligible: true, planVersion: 1, agreement: 'One' },
        { producerId: 'two', producerName: 'Two', shareBps: 4000, producerBps: 1000, eligible: true, planVersion: 1, agreement: 'Two' },
      ],
    }] });
    expect(await post()).toEqual({ ok: true });
    expect(await post()).toEqual({ ok: true });
    const refund = { kind: 'REVERSAL', originalId: entries()[0].id, amountCents: 5000,
      lineRef: 'Refund', settlementRef: 'Debit', settlementTotalCents: 5000, receivedOn: '2026-10-10' };
    expect(await post(refund)).toEqual({ ok: true });
    expect(await post(refund)).toEqual({ ok: true });
    const earnings = [...h.commissionRows].filter(([key]) => key.startsWith('EARNING:')).map(([, value]) => value);
    expect(earnings.map(e => [e.producerId, e.amountCents, e.status, e.revenueKind])).toEqual([
      ['one', 2400, 'PAYABLE', 'BROKER_FEE'], ['two', 800, 'PAYABLE', 'BROKER_FEE'],
      ['one', -600, 'REVIEW', 'BROKER_FEE'], ['two', -200, 'REVIEW', 'BROKER_FEE'],
    ]);
    expect(entries()).toHaveLength(2);
    expect(entries().every(entry => entry.producerCents === 0)).toBe(true);
    expect(fee()).toMatchObject({ collectedCents: 20000, refundedCents: 5000 });
    expect(h.commissionRows.get('PAYROLL_STATE:reconciliation')?.version).toBe(2);
  });

  it('posts no cash or earnings if the external agreement identity changes on either fee or public policy', async () => {
    const { policy, post } = externalTerm();
    h.rows.set('fee:q', { ...fee(), ipfsCollectionRef: 'Other' });
    expect(await post()).toMatchObject({ ok: false });
    h.rows.set('fee:q', { ...fee(), ipfsCollectionRef: 'PFA-1' });
    h.models.set('Policy:p', { ...h.models.get('Policy:p'), ipfsAgreementRef: 'Other' });
    expect(await post()).toMatchObject({ ok: false });
    expect(fee().collectedCents).toBe(0);
    expect(policy().version).toBe(1);
    expect(h.commissionRows.size).toBe(0);
    h.models.set('Policy:p', { ...h.models.get('Policy:p'), ipfsAgreementRef: 'PFA-1' });
    expect(await post()).toEqual({ ok: true });
    expect(policy().entries).toHaveLength(1);
    expect(fee().collectedCents).toBe(20000);
  });

  it('does not revive failed submission or permit binding when a delayed PROCESSING event arrives for the same payment', async () => {
    seedSigned(false);
    await sync('PROCESSING', { receivedOn: '2026-10-01' });
    await expect(brokerFeeBindWrites(quote, 'p', 'AGENCY')).resolves.toBeInstanceOf(Array);
    await sync('FAILED', { receivedOn: '2026-10-02' });
    await sync('PROCESSING', { receivedOn: '2026-10-01' });
    expect(fee()).toMatchObject({ submittedCents: 0, collectedCents: 0 });
    expect(payment()).toMatchObject({ status: 'FAILED' });
    expect(payment().pending).toBeUndefined();
    expect(entries()).toHaveLength(0);
    await expect(brokerFeeBindWrites(quote, 'p', 'AGENCY')).rejects.toThrow('submitted');
  });

  it('accepts a verified PAID recovery after failure and posts its earnings exactly once', async () => {
    await sync('PROCESSING', { receivedOn: '2026-10-01' });
    await sync('FAILED', { receivedOn: '2026-10-02' });
    await sync('PAID', { receivedOn: '2026-10-04' });
    await sync('PAID', { receivedOn: '2026-10-05' });
    await sync('PROCESSING', { receivedOn: '2026-10-01' });
    expect(fee()).toMatchObject({ submittedCents: 50000, collectedCents: 50000 });
    expect(payment()).toMatchObject({ status: 'PAID', receivedOn: '2026-10-04' });
    expect(entries()).toHaveLength(1);
    expect(entries()[0]).toMatchObject({ agencyCents: 50000, producerCents: 20000, receivedOn: '2026-10-04' });
  });

  it('ignores stale PROCESSING from a failed attempt after the fee term has been revised', async () => {
    seedSigned(false);
    await sync('PROCESSING', { receivedOn: '2026-10-01' });
    await sync('FAILED', { receivedOn: '2026-10-02' });
    const edited = { ...quote, brokerFee: 600, updatedAt: '2026-10-03T12:00:00Z' };
    h.models.set('Quote:q', edited);
    const revised = { ...fee(), amountCents: 60000, terms: authorizedQuoteTerms(edited), version: fee().version + 1, paymentSources: {}, signedAt: undefined };
    h.rows.set('fee:q', clone(revised));
    await expect(sync('PROCESSING', { receivedOn: '2026-10-01' })).resolves.toBeUndefined();
    expect(fee()).toEqual(revised);
    expect(payment()).toMatchObject({ status: 'FAILED' });
    expect(entries()).toHaveLength(0);
  });

  it('records submission without earnings, then uses actual settlement date and frozen producer rate once', async () => {
    await sync('PROCESSING', { receivedOn: '2026-10-01' });
    expect(fee()).toMatchObject({ submittedCents: 50000, collectedCents: 0 }); expect(entries()).toHaveLength(0);
    await sync('PAID', { receivedOn: '2026-10-04' });
    expect(entries()).toHaveLength(1);
    expect(entries()[0]).toMatchObject({ revenueKind: 'BROKER_FEE', receivedOn: '2026-10-04', agencyCents: 50000, producerCents: 20000 });
    await sync('PAID', { receivedOn: '2026-10-05' });
    await sync('PROCESSING', { receivedOn: '2026-10-01' });
    await sync('FAILED', { receivedOn: '2026-10-02' });
    expect(entries()).toHaveLength(1); expect(fee()).toMatchObject({ collectedCents: 50000, submittedCents: 50000 });
    expect(payment()).toMatchObject({ status: 'PAID', receivedOn: '2026-10-04' });
    expect(h.models.get('Policy:p')).toMatchObject({ brokerFeeCollected: 500, brokerFeeRefunded: 0 });
  });

  it('defers a settled prebind fee until a frozen producer policy exists, then recovers once', async () => {
    delete fee().policyId;
    await sync('PAID', { receivedOn: '2026-10-04' });
    expect(entries()).toHaveLength(0); expect(payment().pending).toBe('PENDING');
    h.rows.set('fee:q', { ...fee(), policyId: 'p', version: fee().version + 1 });
    await reconcileQuotePayments('q'); await reconcileQuotePayments('q');
    expect(entries()).toHaveLength(1); expect(entries()[0].producerCents).toBe(20000); expect(payment().pending).toBeUndefined();
  });

  it('rejects a second payment source without creating extra earnings or mutating the fee balance', async () => {
    await sync('PAID', { receivedOn: '2026-10-04' });
    await expect(syncBrokerFeePayment({ sourceId: 'pi-duplicate', accountId: 'a', allocations: [{ quoteId: 'q', amountCents: 50000 }], status: 'PAID', receivedOn: '2026-10-05' })).rejects.toThrow('Duplicate');
    expect(entries()).toHaveLength(1); expect(fee().collectedCents).toBe(50000); expect([...h.rows.values()].filter(row => row.kind === 'PAYMENT')).toHaveLength(1);
  });

  it('recovers a durable fee receipt once after payroll allocation storage fails', async () => {
    h.commit.mockRejectedValueOnce(new Error('Payroll storage unavailable'));
    await expect(sync('PAID', { receivedOn: '2026-10-04' })).rejects.toThrow('Payroll storage unavailable');
    expect(fee().collectedCents).toBe(50000); expect(entries()).toHaveLength(0); expect(payment().pending).toBe('PENDING');
    await sync('PAID', { receivedOn: '2026-10-04' });
    await reconcileQuotePayments('q');
    expect(entries()).toHaveLength(1); expect(payment().pending).toBeUndefined();
  });

  it('records the frozen amount actually collected during a concurrent quote edit and holds binding for current terms', async () => {
    delete fee().policyId;
    const edited = { ...quote, brokerFee: 600 };
    h.models.set('Quote:q', edited);
    await sync('PAID', { receivedOn: '2026-10-04' });
    expect(fee()).toMatchObject({ amountCents: 50000, collectedCents: 50000 });
    expect(entries()).toHaveLength(0);
    await expect(brokerFeeBindWrites(edited, 'p', 'AGENCY')).rejects.toThrow('current');
  });

  it('retains the actual refund date and original producer allocation despite delayed delivery or a later rate change', async () => {
    await sync('PAID', { receivedOn: '2026-10-01' });
    h.ledger.set('p', { ...h.ledger.get('p')!, producerBps: 9000 });
    await sync('REFUNDED', { receivedOn: '2026-10-10', refundedCents: 10000 });
    expect(entries()[1]).toMatchObject({ kind: 'REVERSAL', receivedOn: '2026-10-10', agencyCents: -10000, producerCents: -4000, originalId: entries()[0].id });
    await sync('REFUNDED', { receivedOn: '2026-10-09', refundedCents: 5000 });
    expect(entries()).toHaveLength(2); expect(fee().refundedCents).toBe(10000);
    expect(h.models.get('Policy:p')).toMatchObject({ brokerFeeCollected: 500, brokerFeeRefunded: 100 });
  });

  it('does not invent a settlement from a refund-first webhook and recovers the original receipt date later', async () => {
    await sync('REFUNDED', { receivedOn: '2026-10-10', refundedCents: 10000 });
    expect(entries()).toHaveLength(0);
    await sync('PAID', { receivedOn: '2026-10-01' });
    expect(entries()).toHaveLength(2);
    expect(entries()[0]).toMatchObject({ kind: 'RECEIPT', receivedOn: '2026-10-01', agencyCents: 50000 });
    expect(entries()[1]).toMatchObject({ kind: 'REVERSAL', receivedOn: '2026-10-10', agencyCents: -10000 });
  });

  it('rounds fee earnings independently from carrier commission and never multiplies the fee by the carrier rate', async () => {
    const policy = { ...commissionPolicy(), producerBps: 5000 };
    const carrier = appendEntry(policy, line({ agencyCents: 1 }), statement(), 'carrier-cent');
    const combined = appendEntry(carrier, line({ agencyCents: 1, revenueKind: 'BROKER_FEE' }), statement(), 'fee-cent');
    expect(combined.entries.map(entry => entry.producerCents)).toEqual([1, 1]);
    expect(combined.entries.map(entry => entry.agencyCents)).toEqual([1, 1]);
  });

  it('does not partially mark an outside-payment invoice paid when fee transaction storage fails', async () => {
    h.models.set('Invoice:i', { id: 'i', accountId: 'a', quoteId: 'q', status: 'SENT', updatedAt: '2026-10-01T12:00:00Z', brokerFeeAllocations: [{ quoteId: 'q', amountCents: 50000 }], paymentUrl: 'https://buy.stripe.com/fixture' });
    vi.spyOn(AccountAccess.prototype, 'requireRecord').mockImplementation(async (model, id) => clone(h.models.get(`${model}:${id}`)!));
    vi.spyOn(AccountAccess.prototype, 'get').mockImplementation(async (model, id) => clone(h.models.get(`${model}:${id}`)));
    h.transact.mockRejectedValueOnce(new Error('Storage unavailable'));
    await expect(confirmInvoicePayment(owner, { invoiceId: 'i' })).rejects.toThrow('Storage unavailable');
    expect(h.models.get('Invoice:i')?.status).toBe('SENT'); expect(entries()).toHaveLength(0); expect(fee().collectedCents).toBe(0);
    await confirmInvoicePayment(owner, { invoiceId: 'i' });
    expect(h.transact.mock.calls.at(-1)?.[0]).toEqual(expect.arrayContaining([expect.objectContaining({ Put: expect.objectContaining({ Item: expect.objectContaining({ kind: 'PAYMENT' }) }) })]));
    expect(h.models.get('Invoice:i')).toMatchObject({ status: 'PAID', lastWriteBy: 'broker-fee-manual-payment' });
    await confirmInvoicePayment(owner, { invoiceId: 'i' }); expect(entries()).toHaveLength(1);
  });

  it('does not mint a manual receipt for an invoice already paid online and refuses a submitted online checkout', async () => {
    h.models.set('Invoice:i', { id: 'i', accountId: 'a', quoteId: 'q', status: 'PAID', updatedAt: quote.updatedAt, lastWriteBy: 'stripe', brokerFeeAllocations: [{ quoteId: 'q', amountCents: 50000 }] });
    vi.spyOn(AccountAccess.prototype, 'requireRecord').mockImplementation(async (model, id) => clone(h.models.get(`${model}:${id}`)!));
    vi.spyOn(AccountAccess.prototype, 'get').mockImplementation(async (model, id) => clone(h.models.get(`${model}:${id}`)));
    await confirmInvoicePayment(owner, { invoiceId: 'i' }); expect(h.transact).not.toHaveBeenCalled();
    h.models.set('Invoice:i', { ...h.models.get('Invoice:i'), status: 'SENT', stripePaymentLinkId: 'plink' });
    h.sessions.mockImplementation(async function* () { yield { id: 'cs-paid', status: 'complete', payment_status: 'unpaid' }; });
    await expect(confirmInvoicePayment(owner, { invoiceId: 'i' })).rejects.toThrow('already been submitted');
    expect(h.transact).not.toHaveBeenCalled(); expect(entries()).toHaveLength(0);
  });

  it('dates an outside payment by the agency day rather than the following UTC day', async () => {
    vi.setSystemTime(new Date('2026-11-05T01:00:00Z'));
    h.models.set('Invoice:i', { id: 'i', accountId: 'a', quoteId: 'q', status: 'SENT', updatedAt: quote.updatedAt, brokerFeeAllocations: [{ quoteId: 'q', amountCents: 50000 }] });
    vi.spyOn(AccountAccess.prototype, 'requireRecord').mockImplementation(async (model, id) => clone(h.models.get(`${model}:${id}`)!));
    vi.spyOn(AccountAccess.prototype, 'get').mockImplementation(async (model, id) => clone(h.models.get(`${model}:${id}`)));
    await confirmInvoicePayment(owner, { invoiceId: 'i' });
    expect(h.models.get('Invoice:i')?.paidAt).toBe('2026-11-04');
    expect(entries()[0].receivedOn).toBe('2026-11-04');
  });
});

describe('bind, state configuration, and browser guards', () => {
  it('requires a current signed disclosure and submitted payment while preserving zero-fee legacy binds', async () => {
    expect(await brokerFeeBindWrites({ ...quote, brokerFee: 0 }, 'new-policy', 'DIRECT')).toEqual([]);
    await expect(brokerFeeBindWrites(quote, 'p', 'AGENCY')).rejects.toThrow('submitted');
    await sync('PROCESSING', { receivedOn: '2026-10-01' });
    const writes = await brokerFeeBindWrites(quote, 'p', 'AGENCY');
    expect(writes).toEqual(expect.arrayContaining([
      expect.objectContaining({ Put: expect.objectContaining({ Item: expect.objectContaining({ id: 'fee:q', policyId: 'p' }), ConditionExpression: '#v = :v' }) }),
      expect.objectContaining({ ConditionCheck: expect.objectContaining({ TableName: 'fee-table', Key: { id: 'agreement' } }) }),
      expect.objectContaining({ ConditionCheck: expect.objectContaining({ TableName: 'AgencySettings', Key: { id: 'AGENCY' } }) }),
    ]));
    await expect(brokerFeeBindWrites(quote, 'p', 'DIRECT')).rejects.toThrow('Broker fees require agency billing.');
    await expect(brokerFeeBindWrites({ ...quote, brokerFee: 501 }, 'p', 'AGENCY')).rejects.toThrow('current');
    h.rows.set('fee:q', { ...fee(), refundedCents: 100 });
    await expect(brokerFeeBindWrites(quote, 'p', 'AGENCY')).rejects.toThrow('submitted');
  });

  it('rejects an old signature after current state forms or the insured identity change', async () => {
    await sync('PROCESSING');
    const settings = h.models.get('AgencySettings:AGENCY')!;
    settings.brokerFeeJurisdictions.MA.forms = [{ title: 'Replacement form', paragraphs: ['Changed legal terms'] }];
    await expect(brokerFeeBindWrites(quote, 'p', 'AGENCY')).rejects.toThrow('requirements changed');
    settings.brokerFeeJurisdictions.MA = clone(rule);
    h.models.get('Account:a')!.legalName = 'Different legal entity';
    await expect(brokerFeeBindWrites(quote, 'p', 'AGENCY')).rejects.toThrow('insured or jurisdiction');
  });

  it('takes public signing amounts and state only from stored current agreement sources', async () => {
    delete h.rows.get('agreement')!.signature; delete h.rows.get('agreement')!.signedDocumentId;
    delete fee().policyId; delete fee().signedAt;
    const result = await handler({ fieldName: 'signBrokerFeeDisclosure', arguments: { token, signerName: 'Board Signer', signerEmail: 'board@example.test', signerRole: 'Trustee', consent: true,
      state: 'FL', accountId: 'attacker-account', totalCents: 1, brokerFee: 0, quotes: [{ id: 'attack', brokerFee: 0 }] } });
    expect(result).toMatchObject({ ok: true, state: 'signed', totalCents: 50000, quotes: [{ id: 'q', brokerFee: 500 }] });
    expect(h.rows.get('agreement')).toMatchObject({ jurisdiction: 'MA', accountId: 'a', totalCents: 50000 });
    expect(JSON.stringify(result)).not.toContain('commissionPct'); expect(JSON.stringify(result)).not.toContain('producerBps');
  });

  it('requires an active verified administrator and optimistic version when configuring jurisdictions', async () => {
    const staff = { identity: { sub: 'owner', groups: ['OWNER', 'STAFF'] }, request: { headers: { 'x-crm-role': 'STAFF' } } };
    await expect(saveJurisdiction(staff, { state: 'MA', version: 1, rule })).rejects.toThrow('administrator');
    await expect(saveJurisdiction(owner, { state: 'MA', version: 0, rule })).rejects.toThrow('changed');
    await expect(saveJurisdiction(owner, { state: 'ZZ', version: 1, rule })).rejects.toThrow('US state');
    const result = await saveJurisdiction(owner, { state: 'MA', version: 1, rule: { ...rule, version: 'v2', requiresBrokerSignature: true,
      agencySigner: { name: 'Agency Signer', title: 'Owner', licenseNumber: 'license', authorized: true, authorizedBy: 'spoofed-actor', authorizedAt: '2020-01-01' } } });
    expect(result).toMatchObject({ version: 2, rules: { MA: { agencySigner: { authorizedBy: 'owner', authorizedAt: '2026-11-04T15:00:00.000Z' } } } });
  });

  it('retains paid quote sources for receipt recovery and later refunds', async () => {
    await sync('PAID', { receivedOn: '2026-10-04' });
    const access = new AccountAccess(owner.identity, async (model, id) => clone(h.models.get(`${model}:${id}`)), owner.request);
    await expect(access.write('Quote', 'delete', { id: 'q' })).rejects.toThrow();
  });

  it('allows an internal agency-commission correction without changing the accepted client fee terms', async () => {
    await sync('PAID', { receivedOn: '2026-10-04' });
    const access = new AccountAccess(owner.identity, async (model, id) => clone(h.models.get(`${model}:${id}`)), owner.request);
    await expect(access.write('Quote', 'update', { id: 'q', commissionPct: 20 })).resolves.toBeUndefined();
    expect(await brokerFeeBindWrites({ ...quote, commissionPct: 20 }, 'p', 'AGENCY')).not.toHaveLength(0);
  });

  it('requires current client agreement when the state disclosure expressly includes insurer-paid agency commission', async () => {
    await sync('PROCESSING');
    h.models.get('AgencySettings:AGENCY')!.brokerFeeJurisdictions.MA.discloseCarrierCommission = true;
    const frozen = h.rows.get('agreement')!.quotes[0];
    frozen.agencyCommissionPct = 10; frozen.agencyCommissionCents = 100000;
    await expect(brokerFeeBindWrites({ ...quote, commissionPct: 20 }, 'p', 'AGENCY')).rejects.toThrow('disclosed insurer commission changed');
    const result = await handler({ fieldName: 'brokerFeeDisclosure', arguments: { token } });
    expect(result).toMatchObject({ ok: true, quotes: [{ agencyCommissionPct: 10, agencyCommissionCents: 100000 }] });
    expect((result as any).quotes[0]).not.toHaveProperty('producerBps');
  });

  it.each(['PAID', 'PROCESSING'])('does not let a browser reopen a %s invoice to alter fee allocations', async status => {
    h.models.set('Invoice:i', { id: 'i', accountId: 'a', quoteId: 'q', status, brokerFeeAllocations: [{ quoteId: 'q', amountCents: 50000 }] });
    const access = new AccountAccess(owner.identity, async (model, id) => clone(h.models.get(`${model}:${id}`)), owner.request);
    await expect(access.write('Invoice', 'update', { id: 'i', status: 'DRAFT' })).rejects.toThrow();
  });

  it.each(['OWNER', 'PRODUCER'])('denies %s browser writes to signed evidence, processor state and frozen policy money', async role => {
    h.models.set('Invoice:i', { id: 'i', accountId: 'a', quoteId: 'q', status: 'SENT' });
    const access = new AccountAccess({ sub: 'producer', groups: [role] }, async (model, id) => {
      if (model === 'Communication' && id === 'workflow:a') return { data: { salespersonId: 'producer' } };
      return clone(h.models.get(`${model}:${id}`));
    });
    for (const patch of [{ brokerFee: 1 }, { brokerFeeCollected: 500 }, { brokerFeeRefunded: 100 }, { premium: 9999 }]) await expect(access.write('Policy', 'update', { id: 'p', ...patch })).rejects.toThrow();
    for (const op of ['create', 'update', 'delete']) await expect(access.write('Document', op, { id: 'doc', ...(op === 'create' ? { category: 'BROKER_FEE_DISCLOSURE' } : {}) })).rejects.toThrow('preserved');
    await expect(access.path('documents/ACCOUNT/a/doc/signed.pdf', 'delete')).rejects.toThrow('cannot be replaced');
    await expect(access.write('Invoice', 'update', { id: 'i', status: 'PAID' })).rejects.toThrow('payment action');
    await expect(access.write('AgencySettings', 'update', { id: 'AGENCY', brokerFeeJurisdictions: {} })).rejects.toThrow('Agency settings');
  });

  it.each([
    ['Quote', 'q', { brokerFee: -1 }],
    ['Invoice', 'i', { status: 'PAID' }],
    ['Policy', 'p', { brokerFeeCollected: 500 }],
    ['Document', 'doc', { category: 'BROKER_FEE_DISCLOSURE' }],
  ] as const)('checks foreign %s access before revealing fee metadata or financial validation', async (model, id, patch) => {
    h.models.set('Invoice:i', { id: 'i', accountId: 'a', quoteId: 'q', status: 'SENT' });
    const access = new AccountAccess({ sub: 'unassigned-producer', groups: ['PRODUCER'] }, async (kind, key) => clone(h.models.get(`${kind}:${key}`)));
    await expect(access.write(model, 'update', { id, ...patch })).rejects.toThrow('This record is not available to your account');
  });
});

describe('invoice reservations versus known financing checkout URLs',()=>{
  const offer=()=>({id:'loan',accountId:'a',quoteId:'q',status:'QUOTED',brokerFeeAllocations:[{quoteId:'q',amountCents:50000}],updatedAt:'2026-10-03T12:00:00Z'});
  function seedOffer(extra:Row={}) {
    h.rows.set('fee:q',{...fee(),issuedLoanIds:['loan']});
    h.models.set('PfLoan:loan',{...offer(),...extra});
    h.models.set('Invoice:i',{id:'i',accountId:'a',quoteId:'q',status:'DRAFT',updatedAt:quote.updatedAt});
  }
  it('refuses a second invoice while an already-issued finance checkout is still payable',async()=>{
    seedOffer({electionCheckoutUrl:'https://checkout.stripe.test/existing',electionCheckoutExpiresAt:'2099-01-01T00:00:00Z'});
    await expect(reserveFeeInvoice(quote,'i')).rejects.toThrow('already open or submitted');
    expect(h.transact).not.toHaveBeenCalled();
  });
  it('includes the viable loan version in the invoice reservation transaction',async()=>{
    seedOffer();await reserveFeeInvoice(quote,'i');
    expect(h.transact.mock.calls[0][0]).toContainEqual(expect.objectContaining({ConditionCheck:expect.objectContaining({TableName:'PfLoan',Key:{id:'loan'},ExpressionAttributeNames:expect.objectContaining({'#v':'updatedAt'}),ExpressionAttributeValues:expect.objectContaining({':v':offer().updatedAt})})}));
    expect(fee().issuedInvoiceIds).toContain('i');
  });
  it('loses safely when a financing claim is created between its read and reservation write',async()=>{
    seedOffer();h.transact.mockImplementationOnce(async writes=>{
      h.models.set('PfLoan:loan',{...offer(),updatedAt:'2026-10-03T12:00:01Z',electionCheckoutUrl:'claim-racing',electionCheckoutExpiresAt:'2099-01-01T00:00:00Z'});
      applyWrites(writes);
    });
    await expect(reserveFeeInvoice(quote,'i')).rejects.toThrow('already open or submitted');
    expect(fee().issuedInvoiceIds).toBeUndefined();
  });
  it('fails closed when a retained financing reference cannot be read',async()=>{
    seedOffer();h.models.delete('PfLoan:loan');
    await expect(assertNoFeeLoanCheckout(fee())).rejects.toThrow('could not be verified');
  });
});

 it('posts shared broker-fee earnings once, fences payroll, and retains each original refund share', async () => {
  h.ledger.get('p')!.allocations = [{id:'split',from:'2026-10-01',agreement:'Confirmed policy split',approvedBy:'owner',approvedAt:'2026-10-01T12:00:00Z',method:'INDIVIDUAL_PLAN_RATE',houseBps:0,participants:[
    {producerId:'producer',producerName:'Avery',shareBps:6000,producerBps:2000,planVersion:1,agreement:'Plan A',eligible:true},
    {producerId:'jordan',producerName:'Jordan',shareBps:4000,producerBps:1600,planVersion:1,agreement:'Plan B',eligible:true},
  ]}];
  await sync('PAID', {receivedOn:'2026-10-04'});
  await sync('PAID', {receivedOn:'2026-10-04'});
  expect(entries()).toHaveLength(1);
  expect(entries()[0]).toMatchObject({agencyCents:50000,producerCents:0,allocationId:'split'});
  const earnings = [...h.commissionRows.entries()].filter(([key])=>key.startsWith('EARNING:')).map(([,value])=>value);
  expect(earnings.map(e=>e.amountCents)).toEqual([6000,3200]);
  expect(h.commissionRows.get('PAYROLL_STATE:reconciliation')).toMatchObject({version:1});
  await sync('REFUNDED', {receivedOn:'2026-10-10',refundedCents:10000});
  const reversals = [...h.commissionRows.values()].filter(e=>e.originalEarningId);
  expect(reversals.map(e=>e.amountCents)).toEqual([-1200,-640]);
  expect(reversals.every(e=>e.status==='REVIEW')).toBe(true);
  expect(h.commissionRows.get('PAYROLL_STATE:reconciliation')).toMatchObject({version:2});
});

it('rounds shared carrier and broker-fee revenue independently', () => {
  let policy = commissionPolicy();
  policy.allocations = [{id:'split',from:'2026-10-01',agreement:'Confirmed split',approvedBy:'owner',approvedAt:'2026-10-01T12:00:00Z',method:'INDIVIDUAL_PLAN_RATE',houseBps:4000,participants:[{producerId:'producer',producerName:'Avery',shareBps:6000,producerBps:2000,planVersion:1,agreement:'Plan',eligible:true}]}];
  policy = appendEntry(policy, line({agencyCents:5}), statement(), 'carrier');
  const carrier = receiptEarnings(policy, policy.entries.at(-1)!, []);
  policy = appendEntry(policy, line({agencyCents:5,revenueKind:'BROKER_FEE'}), statement(), 'fee');
  const feeEarnings = receiptEarnings(policy, policy.entries.at(-1)!, carrier);
  expect(carrier[0].amountCents).toBe(1);
  expect(feeEarnings[0].amountCents).toBe(1);
});

it('uses each shared employee’s own broker-fee eligibility when the primary producer is outside the receipt cutoff', async () => {
  const policy = h.ledger.get('p')!;
  policy.receiptsFrom = '2026-11-01';
  policy.allocations = [{ id: 'split', from: '2026-10-01', agreement: 'Signed split', approvedBy: 'owner', approvedAt: '2026-10-01',
    method: 'INDIVIDUAL_PLAN_RATE', houseBps: 0, participants: [
      { producerId: 'producer', producerName: 'Avery', shareBps: 6000, producerBps: 2000, planVersion: 1, agreement: 'A', eligible: true, receiptsFrom: '2026-11-01' },
      { producerId: 'jordan', producerName: 'Jordan', shareBps: 4000, producerBps: 1600, planVersion: 1, agreement: 'B', eligible: true, receiptsFrom: '2026-10-01' },
    ] }];
  const cycle = { id: 'pay', version: 1, status: 'APPROVED', cutoff: '2026-10-04', batchIds: [], producerIds: ['jordan'] };
  h.commissionRows.set('PAYROLL_CYCLE:pay', cycle);
  h.commissionRows.set('PAYROLL_CYCLE:excluded', { ...cycle, id: 'excluded', producerIds: ['producer'] });
  await sync('PAID', { receivedOn: cycle.cutoff });
  expect(entries()[0]).toMatchObject({ eligible: true, allocationId: 'split', producerCents: 0 });
  const earnings = [...h.commissionRows.entries()].filter(([k]) => k.startsWith('EARNING:')).map(([,e]) => e);
  expect(earnings.map(e => [e.producerId, e.status, e.amountCents])).toEqual([['producer','EXCLUDED',0], ['jordan','PAYABLE',3200]]);
  expect(h.commissionRows.get('PAYROLL_CYCLE:pay')).toMatchObject({ version: 2, reviewRequired: expect.stringMatching(/Broker fee/) });
  expect(h.commissionRows.get('PAYROLL_CYCLE:excluded')).not.toHaveProperty('reviewRequired');
  expect(h.getManyCommission).toHaveBeenCalledWith([{ kind: 'DEPARTURE', id: 'jordan' }]);
  expect(h.listCommission).not.toHaveBeenCalledWith('DEPARTURE');
});

it('holds each matching cycle once across two broker-fee allocations and applies the separate refund date and selection', async () => {
  const originalPolicy = h.ledger.get('p')!;
  h.ledger.set('p2', { ...originalPolicy, id: 'p2', quoteId: 'q2' });
  h.rows.set('fee:q2', { ...fee(), id: 'fee:q2', quoteId: 'q2', policyId: 'p2' });
  h.models.set('Quote:q2', { ...quote, id: 'q2' });
  h.models.set('Policy:p2', { id: 'p2', accountId: 'a', quoteId: 'q2' });
  const current = (id: string) => h.commissionRows.get('PAYROLL_CYCLE:' + id)!;
  const cycle = { id: 'all', version: 1, status: 'APPROVED', cutoff: '2026-10-10', batchIds: [] };
  h.commissionRows.set('PAYROLL_CYCLE:all', cycle);
  const allocations = [{ quoteId: 'q', amountCents: 50000 }, { quoteId: 'q2', amountCents: 50000 }];
  const extra = { receivedOn: '2026-10-04', allocations, confirmedBy: 'ignored-by-payroll' };
  await sync('PAID', extra);
  expect(current('all')).toMatchObject({ version: 2, reviewRequired: expect.stringMatching(/Broker fee/) });
  expect(h.commit.mock.calls[0][0].filter((c: Row) => c.kind === 'PAYROLL_CYCLE')).toHaveLength(1);
  expect(h.commit.mock.calls[0][1]).toBe('broker-fee-payment');
  expect(h.getManyCommission.mock.calls.filter(([refs]) => refs.some((r: Row) => r.kind === 'DEPARTURE'))).toEqual([[[{ kind: 'DEPARTURE', id: originalPolicy.producerId }]]]);
  const key = JSON.stringify(['receipt', 'p2', h.ledger.get('p2')!.entries[0].id]);
  h.commissionRows.set('PAYROLL_CYCLE:all', { ...cycle, version: 3, selectedEarningKeys: [key] });
  h.commissionRows.set('PAYROLL_CYCLE:earlier', { ...cycle, id: 'earlier', cutoff: '2026-10-09' });
  h.commissionRows.set('PAYROLL_CYCLE:other', { ...cycle, id: 'other', selectedEarningKeys: [JSON.stringify(['receipt','unrelated','id'])] });
  const refund = { ...extra, receivedOn: cycle.cutoff, refundedCents: 100000 };
  await sync('REFUNDED', refund);
  await sync('REFUNDED', refund);
  expect(h.commit).toHaveBeenCalledTimes(2);
  expect(current('all')).toMatchObject({ version: 4, reviewRequired: expect.stringMatching(/Broker fee/) });
  expect(current('earlier')).not.toHaveProperty('reviewRequired');
  expect(current('other')).not.toHaveProperty('reviewRequired');
  expect(h.ledger.get('p')!.entries).toHaveLength(2);
  expect(h.ledger.get('p2')!.entries).toHaveLength(2);
});

it('retries the broker-fee transaction after concurrent payroll approval and holds the fresh cycle once', async () => {
  const commit = h.commit.getMockImplementation()!;
  const stateKey = 'PAYROLL_STATE:reconciliation';
  h.commissionRows.set(stateKey, { id: 'reconciliation', version: 1 });
  h.commit.mockImplementationOnce(async (...args) => {
    h.commissionRows.set(stateKey, { id: 'reconciliation', version: 2 });
    h.commissionRows.set('PAYROLL_CYCLE:new', { id: 'new', version: 1, status: 'APPROVED', cutoff: '2026-10-04', batchIds: [] });
    await commit(...args);
  });
  await sync('PAID', { receivedOn: '2026-10-04' });
  expect(h.commit).toHaveBeenCalledTimes(2);
  expect(entries()).toHaveLength(1);
  expect(h.commissionRows.get(stateKey)).toMatchObject({ version: 3 });
  expect(h.commissionRows.get('PAYROLL_CYCLE:new')).toMatchObject({ version: 2, reviewRequired: expect.stringMatching(/Broker fee/) });
});

it('honors an explicit departure exclusion using only the affected employee’s receipt identity', async () => {
  const policy = h.ledger.get('p')!;
  const entryId = 'fee-receipt:' + createHash('sha256').update('pi-one:q').digest('hex');
  h.commissionRows.set('DEPARTURE:' + policy.producerId, { id: policy.producerId, producerId: policy.producerId, status: 'APPROVED',
    decisions: [{policyId: policy.id, entryId, outcome: 'EXCLUDE'}] });
  h.commissionRows.set('PAYROLL_CYCLE:pay', { id: 'pay', version: 1, status: 'APPROVED', cutoff: '2026-10-04', batchIds: [] });
  await sync('PAID', { receivedOn: '2026-10-04' });
  expect(entries()).toHaveLength(1);
  expect(h.commissionRows.get('PAYROLL_CYCLE:pay')).not.toHaveProperty('reviewRequired');
  expect(h.getManyCommission).toHaveBeenCalledWith([{kind: 'DEPARTURE', id: policy.producerId}]);
  expect(h.listCommission).not.toHaveBeenCalledWith('DEPARTURE');
});
