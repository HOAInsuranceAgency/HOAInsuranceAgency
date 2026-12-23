import { expect, it } from 'vitest';
import { ACCEPTANCE_WORDING_VERSION, acceptanceExpiry, acceptanceReadiness, acceptanceWording, assertAcceptanceCurrent, parseProposalDecision, type ProposalAcceptanceSnapshot, type ProposalSignedRecord } from '../../../shared/proposalAcceptance';
const snapshot: ProposalAcceptanceSnapshot = { id: 'p', reference: 'HOA-TEST', version: 1, accountId: 'a', sourceFingerprint: 'terms1', createdAt: '2026-12-01T15:00:00Z', expiresAt: '2026-12-08T15:00:00Z', offerExpiresAt: '2026-12-20T05:00:00Z', wordingVersion: ACCEPTANCE_WORDING_VERSION, packageIds: ['package'], options: [{ id: 'umbrella', label: 'Umbrella', quoted: true }, { id: 'flood', label: 'Flood', quoted: false }], signers: [{ id: 's1', name: 'Signer One', email: 'one@example.invalid', authorityBasis: 'Board officer', required: true }], requestedEffectiveAt: '2027-01-01T00:01:00-05:00' };
const decision = { packageId: 'package', elections: [{ optionId: 'flood', choice: 'DECLINE' as const }, { optionId: 'umbrella', choice: 'SELECT' as const }], questions: '' };
function signed(intent: ProposalSignedRecord['intent'], signerId = 's1'): ProposalSignedRecord { return { proposalId: 'p', proposalVersion: 1, sourceFingerprint: 'terms1', signerId, intent, decision, signedAt: intent === 'ACKNOWLEDGMENT' ? '2026-12-02T15:00:00Z' : '2026-12-02T15:01:00Z', name: 'Signer', title: 'Board president', authorityConfirmed: true, method: 'EMAIL_CODE', verifiedAt: '2026-12-02T14:50:00Z', electronicConsentAt: '2026-12-02T14:59:00Z', wordingVersion: ACCEPTANCE_WORDING_VERSION }; }
const now = '2026-12-03T15:00:00Z';
it('caps link validity at seven days and the carrier offer end-of-day in Eastern time', () => {
  expect(acceptanceExpiry(snapshot.createdAt, ['2026-12-20'])).toBe(new Date(snapshot.expiresAt).toISOString());
  expect(acceptanceExpiry(snapshot.createdAt, ['2026-12-03', '2026-12-05'])).toBe('2026-12-04T05:00:00.000Z');
  expect(acceptanceExpiry('2027-07-01T12:00:00Z', ['2027-07-02'])).toBe('2027-07-03T04:00:00.000Z');
  expect(() => acceptanceExpiry(snapshot.createdAt, ['2026-11-30'])).toThrow();
});
it('rejects expired or withdrawn links and changed versions before new signing', () => {
  expect(() => assertAcceptanceCurrent(snapshot, 'terms2', now)).toThrow('changed');
  expect(() => assertAcceptanceCurrent(snapshot, 'terms1', snapshot.expiresAt)).toThrow('expired');
  expect(() => assertAcceptanceCurrent({ ...snapshot, revokedAt: now }, 'terms1', now)).toThrow('withdrawn');
});
it('never treats acknowledgment or email verification as binding authorization', () => {
  expect(acceptanceReadiness(snapshot, [], 'terms1', now).authorizedToRequestBinding).toBe(false);
  expect(acceptanceReadiness(snapshot, [signed('ACKNOWLEDGMENT')], 'terms1', now)).toMatchObject({ acknowledged: true, authorizedToRequestBinding: false, coverageBound: false });
  expect(acceptanceReadiness(snapshot, [signed('ACKNOWLEDGMENT'), signed('BINDING_AUTHORIZATION')], 'terms1', now)).toMatchObject({ authorizedToRequestBinding: true, coverageBound: false });
});
it('requires electronic consent, authority and matching current-version signatures from every required signer', () => {
  const records = [signed('ACKNOWLEDGMENT'), signed('BINDING_AUTHORIZATION')];
  for (const patch of [{ electronicConsentAt: undefined }, { authorityConfirmed: false }, { proposalVersion: 2 }, { sourceFingerprint: 'old' }, { title: '' }]) expect(acceptanceReadiness(snapshot, records.map(r => ({ ...r, ...patch })), 'terms1', now).authorizedToRequestBinding).toBe(false);
  const multi = { ...snapshot, signers: [...snapshot.signers, { ...snapshot.signers[0], id: 's2', email: 'two@example.invalid' }] };
  expect(acceptanceReadiness(multi, records, 'terms1', now).authorizedToRequestBinding).toBe(false);
  expect(acceptanceReadiness(multi, [...records, signed('ACKNOWLEDGMENT', 's2'), signed('BINDING_AUTHORIZATION', 's2')], 'terms1', now).authorizedToRequestBinding).toBe(true);
});
it('keeps undecided options, questions and unquoted coverage requests out of the binding request', () => {
  for (const choice of ['UNDECIDED', 'REQUEST_QUOTE'] as const) {
    const pending = { ...decision, elections: decision.elections.map(e => e.optionId === 'flood' ? { ...e, choice } : e) };
    expect(acceptanceReadiness(snapshot, [signed('ACKNOWLEDGMENT'), signed('BINDING_AUTHORIZATION')].map(r => ({ ...r, decision: pending })), 'terms1', now).authorizedToRequestBinding).toBe(false);
  }
  expect(() => parseProposalDecision({ ...decision, elections: decision.elections.map(e => ({ ...e, choice: 'SELECT' })) }, snapshot)).toThrow('Unquoted');
  expect(() => parseProposalDecision({ ...decision, elections: [] }, snapshot)).toThrow('every');
});
it('does not erase signed authorizations when the link expires, but rejects expired carrier terms', () => {
  const records = [signed('ACKNOWLEDGMENT'), signed('BINDING_AUTHORIZATION')];
  expect(acceptanceReadiness(snapshot, records, 'terms1', '2026-12-10T15:00:00Z').authorizedToRequestBinding).toBe(true);
  expect(acceptanceReadiness(snapshot, records, 'terms1', snapshot.offerExpiresAt).authorizedToRequestBinding).toBe(false);
});
it('preserves the approved separate intents and free paper alternative', () => {
  const wording = acceptanceWording({ association: 'Test Association', reference: 'HOA-TEST', version: 1, date: 'December 1, 2026', agency: 'HOA Insurance Agency' });
  expect(wording.acknowledgment).toContain('It does not authorize a binding request');
  expect(wording.electronicConsent).toContain('Paper copies are free');
  expect(wording.bindingAuthorization).toContain('does not itself establish coverage');
});
