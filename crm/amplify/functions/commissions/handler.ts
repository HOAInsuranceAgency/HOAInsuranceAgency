import { sendCrmWrite } from '../live-write';
import { runOperations, commissionRunAction } from './run';
import { registerLegacyIpfsCollection } from './ipfs-registration';
import { ipfsBrokerReceiptWrites } from '../broker-fees/ipfsRemittances';
import { policyReceiptEarnings, workspaceEarnings } from "./earnings";
import { agencyDay } from '../../../../shared/agencyTime';
import { payrollRevenueKind } from '../../../../shared/commissionPayroll';
import { feeReceiptEligible, receiptEarnings, type CommissionEarning } from '../../../../shared/commissionExceptions';
import { exceptionAction, exceptionOperations } from './exceptions';
import { assertPreviewRead } from "../migration-readonly";
import { apiFailure } from '../../../../shared/apiResponse';
import { QueryCommand } from '@aws-sdk/lib-dynamodb';
import { collectCompletePages } from '../storage/pages';
import { bindDay, firstBindDate } from './account-history';
import { createHash, randomUUID } from 'node:crypto';
import { PutObjectCommand, GetObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { activeRole, type RoleRequest } from '../crm-access/active-role';
import { assertUserSession } from '../crm-access/user-status';
import { AccountAccess, tableName } from '../crm-access/access';
import { type Identity } from '../crm-access/policy';
import { object } from '../api-input';
import {
  appendEntry,
  ratio,
  batchPaidCents,
  COMMISSION_REVIEW_CATEGORIES,
  day,
  decimal,
  required,
  integer,
  sum,
  validatePlan,
  validateCommissionAccount,
  selectCommissionTerms, ownerTerms,
  selectCarrierPaymentTerms,
  validateCarrierPaymentTerms,
  receiptOnlyCarrierTerms,
  validateReceiptForecast,
  carrierReconciliationBalances,
  ipfsFeeBalances,
  isIpfsBrokerEntry,
  type CommissionReceiptForecast,
  type CommissionAccount,
  MONEY_MAX,
  validateAllocationSnapshot,
  type CommissionPlan,
  type CommissionPlanDefinition,
  type CarrierCommissionTerms,
  type CommissionPolicy,
  type CommissionStatement,
  type CommissionBatch,
  type StatementLine,
} from '../../../../shared/commissions';
import { policyNumberClaim } from './policy-number';
import { bindPolicy } from './bind';
import { previewCarrierPaymentTerms } from './payment-preview';
import {
  downloadContentDisposition,
  fileClient,
  fileSigningOptions,
} from '../crm-access/file-signing';
import * as store from './store';
import { holdApprovedPayroll, payrollAction, payrollOperations } from './payroll';
import { planAction, planOperations } from './plans';
import { statementPostingChanges } from './posting';
import { intakeAction, intakeOperations } from './intake';
import { depositAction, depositOperations, holdReceiptPayroll, noSavedDeposit } from './deposits';

const agencyToday = () =>
  agencyDay(new Date());
const hash = (text: string) => createHash('sha256').update(text).digest('hex');
const s3 = fileClient();
const data = (value: unknown) => value as store.Data & { id: string };
const change = (kind: string, value: unknown, previous?: unknown): store.Change => ({
  kind,
  value: data(value),
  ...(previous ? { previous: data(previous) } : {}),
});
const currentVersion = (input: store.Data, old: { version: number } | undefined) => {
  if (input.version !== (old?.version ?? 0))
    throw new Error('This record changed. Refresh before saving.');
};
export type Event = {
  fieldName?: string;
  info?: { fieldName?: string };
  identity?: Identity;
  request?: RoleRequest;
  arguments?: store.Data;
};
/** Check active role before any financial read or write. A Cognito Owner in an
 * Admin view cannot use owner commands; a forged header cannot grant membership. */
export function permitted(event: Event) {
  const actor = required(event.identity?.sub, 'a signed-in user', 128),
    role = activeRole(event.identity, event.request);
  if (!role) throw new Error('Sign in with an active CRM role.');
  const field = event.fieldName ?? event.info?.fieldName;
  if (field === 'reviewPolicyNumber' && !['OWNER','ADMIN'].includes(role)) throw new Error('An authorized administrator must review policy numbers.');
  if (field === 'commissionAction' && role !== 'OWNER')
    throw new Error(
      'Only the active Owner role can reconcile commissions or change commission records.',
    );
  if (!['commissionOverview', 'commissionAction', 'bindCommissionPolicy', 'carrierPaymentPreview', 'reviewPolicyNumber'].includes(field ?? ''))
    throw new Error('Unknown commission request.');
  return { actor, role, field };
}
export async function handler(event: Event) {
  const fieldName = event.fieldName ?? event.info?.fieldName;
  assertPreviewRead(fieldName === 'commissionOverview' || (fieldName === 'commissionAction' && event.arguments?.operation === 'payrollWorkspace'));
  try {
    const { actor, role, field } = permitted(event);
    await assertUserSession(event.identity);
    const args = event.arguments ?? {},
      input = object(args.input);
    if (field === 'reviewPolicyNumber') return {ok:true,...await (await import('./policy-number')).reviewPolicyNumber(event,input)};
    if (field === 'carrierPaymentPreview')
      return { ok: true, ...(await previewCarrierPaymentTerms(event)) };
    if (field === 'bindCommissionPolicy') return { ok: true, ...(await bindPolicy(event, input)) };
    if (field === 'commissionOverview') {
      const asOf = agencyToday();
      if (role !== 'OWNER') {
        // Query only this identity, then load authoritative records consistently:
        // GSI lag can delay discovery, but cannot expose old payment/ownership data.
        const refs = await store.list<{ kind: string; id: string }>(actor, true);
        const rows = await store.getMany<CommissionPolicy | CommissionBatch>(
          refs.filter((r) => ['POLICY', 'BATCH'].includes(r.kind)),
        );
        const ownPolicies = rows.filter(
          (r): r is CommissionPolicy => !!r && r.producerId === actor && 'entries' in r,
        );
        const ownBatches = rows.filter(
          (r): r is CommissionBatch => !!r && r.producerId === actor && 'payDate' in r,
        );
        const ownEarnings = (await store.getMany<CommissionEarning>(refs.filter(r=>r.kind==='EARNING'))).filter(e=>e.producerId===actor);
        validateAllocationSnapshot(ownPolicies, ownBatches, ownEarnings);
        // Check cancelled batches too, and never expose payroll-run references or
        // future internal fields through an employee response/export.
        const ownPolicyIds = new Set([...ownPolicies.map(p => p.id), ...ownEarnings.map(e => e.policyId)]);
        if (ownBatches.some(b => b.lines.some(l => !ownPolicyIds.has(l.policyId)))) throw new Error('Commission records require review. Contact the Owner.');
        const policies = rows
          .filter((r): r is CommissionPolicy => !!r && r.producerId === actor && 'entries' in r)
          .map((p) => ({
            id: p.id,
            accountName: p.accountName,
            policyNumber: p.policyNumber,
            carrierName: p.carrierName,
            producerId: p.producerId,
            producerName: p.producerName,
            effectiveDate: p.effectiveDate,
            expirationDate: p.expirationDate,
            transaction: p.transaction,
            premiumCents: p.premiumCents,
            agencyRateUnits: p.agencyRateUnits,
            brokerFeeCents: p.brokerFeeCents,
            ipfsFeeCents: p.ipfsFeeCents,
            producerBps: p.producerBps,
            eligibility: p.eligibility,
            receiptsFrom: p.receiptsFrom,
            reconciliationBalances: carrierReconciliationBalances(p, asOf),
            entries: p.entries.map((e) => ({
              id: e.id,
              lineRef: e.lineRef,
              receivedOn: e.receivedOn,
              kind: e.kind,
              revenueKind: e.revenueKind,
              agencyCents: e.agencyCents,
              producerCents: e.producerCents,
              originalId: e.originalId,
              supersededBy: e.supersededBy ? 'corrected' : undefined,
              allocationId: e.allocationId ? 'shared' : undefined,
              excludedByCase: e.excludedByCase ? 'reviewed' : undefined,
              batchId: e.batchId,
              eligible: e.eligible,
            })),
          }));
        return {
          ok: true,
          asOf,
          isTest: !!process.env.COMMISSION_PAYROLL_ENV && process.env.COMMISSION_PAYROLL_ENV !== 'main',
          policies,
          earnings: ownEarnings.map(e => ({id:e.id,version:e.version,producerId:e.producerId,producerName:e.producerName,policyId:e.policyId,policyNumber:e.policyNumber,accountName:e.accountName,transaction:e.transaction,entryId:e.entryId,revenueKind:payrollRevenueKind(e),receivedOn:e.receivedOn,agencyCents:e.shareBps===undefined?e.agencyCents:ratio(e.agencyCents,e.shareBps,10000),producerBps:e.producerBps,shareBps:e.shareBps,amountCents:e.amountCents,source:e.source,status:e.status,batchId:e.batchId})),
          batches: ownBatches.map(b => ({
            id: b.id, version: b.version, producerId: b.producerId, producerName: b.producerName,
            cutoff: b.cutoff, payDate: b.payDate, actualPaidOn: b.actualPaidOn, status: b.status, totalCents: b.totalCents, paidCents: batchPaidCents(b),
            payments: b.payments?.map((p,i) => ({ id: String(i+1), amountCents: p.amountCents, paidOn: p.paidOn })),
            lines: b.lines.map(l => ({ earningId: l.earningId, source: l.source, revenueKind: payrollRevenueKind(l), shareBps: l.shareBps, policyId: l.policyId, entryId: l.entryId, accountName: l.accountName,
              policyNumber: l.policyNumber, receivedOn: l.receivedOn, transaction: l.transaction,
              agencyCents: l.agencyCents, producerBps: l.producerBps, amountCents: l.amountCents })),
          })),
        };
      }
      const [plans, carriers, policies, statements, batches, planDefinitions, accounts, pending, carrierAliases] = await Promise.all([
        store.list<CommissionPlan>('PLAN'),
        store.list<CarrierCommissionTerms>('CARRIER'),
        store.list<CommissionPolicy>('POLICY'),
        store.list<CommissionStatement>('STATEMENT'),
        store.list<CommissionBatch>('BATCH'),
        store.list<CommissionPlanDefinition>('PLAN_DEFINITION'),
        store.list<CommissionAccount>('ACCOUNT'),
        store.list<store.Data>('PENDING_SETUP'),
        store.list<import('../../../../shared/commissions').CarrierAliases>('CARRIER_ALIASES'),
      ]);
      const earnings = await workspaceEarnings(policies);
      validateAllocationSnapshot(policies, batches, earnings);
      return {
        ok: true,
        asOf,
        isTest: !!process.env.COMMISSION_PAYROLL_ENV && process.env.COMMISSION_PAYROLL_ENV !== 'main',
        plans,
        planDefinitions,
        accounts,
        carrierAliases,
        pendingSetups:pending.filter(p=>p.status==='PENDING' && !policies.some(v=>v.id===p.id)).map(p=>({
          id:p.id, accountName:p.accountName, policyNumber:p.policyNumber, producerId:p.producerId,
          accountId:p.accountId,carrierId:p.carrierId,version:p.version,carrierBillType:p.carrierBillType,lines:p.lines,
          originalWriter:p.originalWriter, ownerWritten:p.ownerWritten,
          producerName:p.producerName, effectiveDate:p.effectiveDate, expirationDate:p.expirationDate,
          transaction:p.transaction, boundOn:p.boundAt ? agencyDay(String(p.boundAt)) : String(p.createdAt??'').slice(0,10),
          premiumCents:p.premiumCents, agencyRateUnits:p.agencyRateUnits, issues:p.issues??[],
        })),
        earnings,
        carriers,
        policies,
        statements,
        batches,
      };
    }
    const operation = required(args.operation, 'an operation');
    if (runOperations.has(operation)) return await commissionRunAction(event, actor, role === 'OWNER', operation, input);
    if (depositOperations.has(operation)) return await depositAction(actor, operation, input);
    if (intakeOperations.has(operation)) return await intakeAction(event, actor, operation, input);
    if (exceptionOperations.has(operation)) return await exceptionAction(actor, operation, input);
    if (planOperations.has(operation)) return await planAction(event, actor, operation, input);
    if (payrollOperations.has(operation)) return await payrollAction(event, actor, role === 'OWNER', operation, input);
    if (operation === 'addCommissionReview' || operation === 'resolveCommissionReview') {
      const policy = await store.get<CommissionPolicy>('POLICY', required(input.id, 'a policy'));
      if (!policy) throw new Error('Commission policy not found.');
      currentVersion(input, policy);
      const holds = [...(policy.reviewHolds ?? [])];
      if (operation === 'addCommissionReview') {
        const category = input.category as typeof COMMISSION_REVIEW_CATEGORIES[number];
        if (!COMMISSION_REVIEW_CATEGORIES.includes(category)) throw new Error('Choose a review category.');
        if (holds.length >= 100) throw new Error('This policy review history needs archival.');
        holds.push({ id: randomUUID(), category, note: required(input.note, 'the issue and supporting evidence', 2000), dueOn: day(input.dueOn), status: 'OPEN', openedAt: new Date().toISOString(), openedBy: actor });
      } else {
        const index = holds.findIndex(h => h.id === input.holdId && h.status === 'OPEN');
        if (index < 0) throw new Error('The open review item no longer exists. Refresh before resolving.');
        holds[index] = { ...holds[index], status: 'RESOLVED', resolution: required(input.resolution, 'the resolution and agreement evidence', 2000), resolvedAt: new Date().toISOString(), resolvedBy: actor };
      }
      const reconciliation = await store.get<{ id: string; version: number }>('PAYROLL_STATE', 'reconciliation');
      const payrollHolds = operation === 'addCommissionReview' ? await holdApprovedPayroll(policy, holds[holds.length - 1].dueOn) : [];
      await store.commit([change('POLICY', { ...policy, reviewHolds: holds }, policy), change('PAYROLL_STATE', { id: 'reconciliation' }, reconciliation), ...payrollHolds], actor);
      return { ok: true };
    }
    if (operation === 'getAccountClassification') {
      const accountId = required(input.id, 'an account');
      const account = await new AccountAccess(
        event.identity,
        undefined,
        event.request,
      ).requireRecord('Account', accountId);
      const classification = await store.get<CommissionAccount>('ACCOUNT', accountId);
      return {
        ok: true,
        classification: classification ?? null,
        accountName: String(account.name),
      };
    }
    if (operation === 'saveAccountClassification') {
      const accountId = required(input.id, 'an account');
      const account = await new AccountAccess(
        event.identity,
        undefined,
        event.request,
      ).requireRecord('Account', accountId);
      const old = await store.get<CommissionAccount>('ACCOUNT', accountId);
      currentVersion(input, old);
      const firstBoundOn = Object.hasOwn(input, 'firstBoundOn')
        ? input.firstBoundOn
        : old?.firstBoundOn;
      const neverBound = Object.hasOwn(input, 'neverBound')
        ? input.neverBound
        : firstBoundOn
          ? undefined
          : old?.neverBound;
      const bindingEvidence = Object.hasOwn(input, 'bindingEvidence')
        ? input.bindingEvidence
        : old?.bindingEvidence;
      if (old?.firstBoundOn && neverBound)
        throw new Error('An account with a recorded first bind cannot be reset to never bound.');
      if (old?.firstBoundOn && (!firstBoundOn || day(firstBoundOn) > old.firstBoundOn))
        throw new Error(
          'A recorded original first bind date cannot be cleared or moved forward. Earlier corrections require supporting evidence.',
        );
      const classification = validateCommissionAccount({
        id: accountId,
        version: Number(input.version),
        name: String(account.name),
        ...(firstBoundOn ? { firstBoundOn: day(firstBoundOn) } : {}),
        ...(neverBound !== undefined ? { neverBound: neverBound as true } : {}),
        ...(firstBoundOn || neverBound
          ? { bindingEvidence: required(bindingEvidence, 'the first-bind history reference') }
          : {}),
        ...(old?.firstBindPolicyId ? { firstBindPolicyId: old.firstBindPolicyId } : {}),
        periods: input.periods as CommissionAccount['periods'],
      });
      if (classification.firstBoundOn && classification.firstBoundOn > agencyToday())
        throw new Error('The original first bind date cannot be in the future.');
      await store.commit([change('ACCOUNT', classification, old)], actor);
      return { ok: true };
    }
    if (operation === 'savePlan') {
      const producerId = required(input.producerId, 'a producer', 128);
      const access = new AccountAccess(event.identity, undefined, event.request);
      const profile = await access.get('Communication', `eligibility:${producerId}`);
      if (!profile || object(profile.data).userId !== producerId)
        throw new Error('Choose a teammate from the team roster.');
      const old = await store.get<CommissionPlan>('PLAN', producerId);
      currentVersion(input, old);
      if (old?.terms.some(t => t.assignment) || (input.terms as CommissionPlan['terms'])?.some(t => t.assignment)) throw new Error("Use dated plan assignments to change this producer's configuration.");
      const plan = validatePlan({
        id: producerId,
        version: Number(input.version),
        producerId,
        ...(input.accountBoundFrom ? { accountBoundFrom: day(input.accountBoundFrom) } : {}),
        ...(input.receiptsFrom ? { receiptsFrom: day(input.receiptsFrom) } : {}),
        name: required(input.name, 'the producer name'),
        terms: input.terms as CommissionPlan['terms'],
      });
      await store.commit([change('PLAN', plan, old)], actor);
      return { ok: true };
    }
    if (operation === 'saveCarrier') {
      const carrierId = required(input.id, 'a carrier');
      const carrier = await new AccountAccess(
        event.identity,
        undefined,
        event.request,
      ).requireRecord('Carrier', carrierId);
      const old = await store.get<CarrierCommissionTerms>('CARRIER', carrierId);
      currentVersion(input, old);
      if (input.receiptOnly === true) {
        if (Array.isArray(input.arrangements) && input.arrangements.length) throw new Error('Choose actual receipts or a payment forecast.');
        const terms = receiptOnlyCarrierTerms({ id: carrierId, name: String(carrier.name), version: Number(input.version) });
        await store.commit([change('CARRIER', terms, old)], actor);
        return { ok: true };
      }
      const arrangements = input.arrangements as CarrierCommissionTerms['arrangements'];
      const terms = validateCarrierPaymentTerms({
        id: carrierId,
        name: String(carrier.name),
        version: Number(input.version),
        // Compatibility summaries are derived from the structured arrangements.
        basis: arrangements?.[0]?.basis as CarrierCommissionTerms['basis'],
        schedule: typeof input.schedule === 'string' ? input.schedule : '',
        evidence: arrangements?.[0]?.evidence as string,
        arrangements,
      });
      await store.commit([change('CARRIER', terms, old)], actor);
      return { ok: true };
    }
    if (operation === 'adoptPolicy') {
      const access = new AccountAccess(event.identity, undefined, event.request);
      const policy = await access.requireRecord(
        'Policy',
        required(input.policyId, 'an existing policy'),
      );
      const pendingSetup=await store.get<store.Data>('PENDING_SETUP',String(policy.id));
      if (policy.commissionSetupPending && (!pendingSetup || pendingSetup.quoteId !== policy.quoteId))
        throw new Error('The pending commission setup does not match this binding. Check the original quote.');
      if (input.policyUpdatedAt !== undefined && input.policyUpdatedAt !== policy.updatedAt) throw new Error('CRM policy details changed. Reopen the policy setup before saving.');
      if (policy.commissionSnapshotId || (await store.get('POLICY', String(policy.id))))
        throw new Error('This policy already has a commission snapshot.');
      const account = await access.requireRecord(
        'Account',
        required(policy.accountId, 'the policy account'),
      );
      const producerId = required(input.producerId, 'the original producer'),
        boundOn = day(input.boundOn),
        effectiveDate = day(input.effectiveDate ?? policy.effectiveDate),
        expirationDate = day(input.expirationDate ?? policy.expirationDate);
      if (!['NEW', 'RENEWAL'].includes(String(input.transaction)))
        throw new Error('Confirm the original transaction type.');
      const plan = await store.get<CommissionPlan>('PLAN', producerId),
        carrierTerms = await store.get<CarrierCommissionTerms>('CARRIER', String(policy.carrierId));
      const ownerWritten = pendingSetup?.ownerWritten as CommissionPolicy['ownerWritten'];
      if ((!plan && !ownerWritten) || !carrierTerms)
        throw new Error('Configure the original producer agreement and carrier terms first.');
      const rateDate = input.transaction === 'RENEWAL' ? effectiveDate : boundOn;
      const commissionAccount = await store.get<CommissionAccount>('ACCOUNT', String(account.id));
      if (pendingSetup?.carrierId && input.setupVersions === undefined)
        throw new Error('Open Commission setup due to review the current policy, carrier and agreement before saving.');
      if (input.setupVersions!==undefined) {
        const reviewed=data(input.setupVersions);
        if(!pendingSetup || !commissionAccount || !reviewed || pendingSetup.carrierId!==policy.carrierId ||
           reviewed.pending!==pendingSetup.version || reviewed.plan!==(ownerWritten ? 0 : plan?.version) ||
           reviewed.account!==commissionAccount.version || reviewed.carrier!==carrierTerms.version ||
           !input.policyUpdatedAt || policy.effectiveDate!==effectiveDate || policy.expirationDate!==expirationDate)
          throw new Error('Commission setup changed during review. Reopen it to confirm the latest terms.');
      }
      let earliestKnown: string | undefined;
      if (commissionAccount?.firstBoundOn) {
        await collectCompletePages<never>(async cursor => {
          const found = await store.db.send(
            new QueryCommand({
              TableName: tableName('Policy'),
              IndexName: process.env.COMMISSION_POLICY_ACCOUNT_INDEX,
              KeyConditionExpression: 'accountId = :account',
              ExpressionAttributeValues: { ':account': account.id },
              ExclusiveStartKey: cursor,
            }),
          );
          for (const priorPolicy of found.Items ?? []) {
            const bound = bindDay(priorPolicy.datePolicyBound);
            if (bound && (!earliestKnown || bound < earliestKnown)) earliestKnown = bound;
          }
          return { items: [], next: found.LastEvaluatedKey };
        }, { maxPages: 100, error: () => new Error('Could not finish checking account policy history.') });
      }
      const accountFirstBoundOn = firstBindDate(commissionAccount, boundOn, true, earliestKnown);
      const selectedTerms = ownerWritten ? ownerTerms(commissionAccount,rateDate) : selectCommissionTerms(
        plan!,
        commissionAccount,
        rateDate,
        input.transaction as 'NEW' | 'RENEWAL',
        accountFirstBoundOn,
      );
      required(input.evidence, 'evidence of original producer attribution and policy terms');
      if (boundOn > agencyToday())
        throw new Error('A historical bind date cannot be in the future.');
      if (expirationDate <= effectiveDate)
        throw new Error('The policy term dates must be valid before adding commission tracking.');
      const premiumCents = integer(
        decimal(required(input.premium, 'the confirmed policy premium')),
        1,
        MONEY_MAX,
        'premium',
      );
      const agencyRateUnits = integer(
        decimal(required(input.agencyRate, 'the confirmed agency commission rate'), 4),
        0,
        1_000_000,
        'agency rate',
      );
        if(input.setupVersions!==undefined && (Math.round(Number(policy.premium)*100)!==premiumCents ||
           (policy.commissionPct!=null && Math.round(Number(policy.commissionPct)*10000)!==agencyRateUnits)))
          throw new Error('The premium or agency rate changed. Review the linked policy.');
      if (pendingSetup) {
        if(pendingSetup.status!=='PENDING'||pendingSetup.accountId!==policy.accountId||pendingSetup.producerId!==producerId||pendingSetup.transaction!==input.transaction||pendingSetup.effectiveDate!==effectiveDate||pendingSetup.expirationDate!==expirationDate||pendingSetup.premiumCents!==premiumCents||pendingSetup.boundAt && agencyDay(String(pendingSetup.boundAt))!==boundOn||pendingSetup.agencyRateUnits!=null&&pendingSetup.agencyRateUnits!==agencyRateUnits)
          throw new Error('Complete commission setup using the original bound policy, producer, dates and premium. Servicing changes require a separate review.');
        if(pendingSetup.issuedRenewalEvidence && pendingSetup.rateDate!==effectiveDate)throw new Error('Review the original renewal date.');
      }
      if (input.actualReceiptsOnly === true && input.confirmed !== true)
        throw new Error('Confirm actual-receipt tracking for this historical policy before saving.');
      // Historical receipt reconciliation need not replace the carrier's forecast defaults.
      const selectedCarrierTerms = input.actualReceiptsOnly === true
        ? receiptOnlyCarrierTerms(carrierTerms)
        : selectCarrierPaymentTerms(carrierTerms, {
        effectiveDate,
        lines: Array.isArray(policy.lines) ? policy.lines.filter((line): line is string => typeof line === 'string') : undefined,
        billType: (pendingSetup?.carrierBillType ?? policy.carrierBillType ?? policy.billType) as 'AGENCY' | 'DIRECT' | undefined,
        transaction: input.transaction as 'NEW' | 'RENEWAL',
      });
      const { arrangements: _arrangements, ...carrierSnapshotTerms } = selectedCarrierTerms;
      const snapshot: CommissionPolicy = {
        id: String(policy.id),
        version: 0,
        accountId: String(policy.accountId),
        accountName: String(account.name),
        quoteId: String(policy.quoteId ?? ''),
        policyNumber: String(policy.policyNumber || policy.id),
        carrierId: String(policy.carrierId),
        carrierName: carrierTerms.name,
        producerId,
        producerName: ownerWritten ? String(pendingSetup!.producerName || producerId) : plan!.name,
        ...(pendingSetup?.originalWriter ? {originalWriter:pendingSetup.originalWriter as CommissionPolicy['originalWriter']} : {}),
        ...(ownerWritten ? {ownerWritten} : {}),
        ...(pendingSetup?.issuedRenewalEvidence ? {issuedRenewalEvidence:String(pendingSetup.issuedRenewalEvidence)} : {boundAt:pendingSetup?.boundAt ? String(pendingSetup.boundAt) : boundOn}),
        ...(pendingSetup ? Object.fromEntries(['brokerFeeCents','ipfsCollectionRef','ipfsAmountFinancedCents','ipfsFinancedBrokerFeeCents','ipfsDownPaymentBrokerFeeCents','ipfsConfirmedAt','ipfsConfirmedBy'].filter(k=>pendingSetup[k]!=null).map(k=>[k,pendingSetup[k]])) : {}),
        effectiveDate,
        expirationDate,
        transaction: input.transaction as 'NEW' | 'RENEWAL',
        premiumCents,
        agencyRateUnits,
        ...selectedTerms,
        planVersion: ownerWritten ? 0 : plan!.version,
        carrierTerms: carrierSnapshotTerms,
        entries: [],
      };
      // Confirm the private reservation in the same transaction that completes setup.
      // A pre-existing pending record may still hold the original number after a CRM edit.
      const numberClaims: store.Transaction = [];
      if (pendingSetup) {
        const previous = pendingSetup.policyNumber;
        const number = String(policy.policyNumber ?? '').trim();
        if (number && number !== policy.id) {
          numberClaims.push(...await policyNumberClaim(
            { ...policy, policyNumber: previous }, snapshot.accountId, snapshot.id, number,
          ));
        } else if (previous && previous !== policy.id) {
          throw new Error('Verify the original carrier policy number in Policies before completing setup.');
        }
      }
      await store.commit(
        [
          ...(pendingSetup ? [change('PENDING_SETUP',{...pendingSetup,policyNumber:snapshot.policyNumber,status:'COMPLETED',completedAt:new Date().toISOString(),completedBy:actor,completionEvidence:input.evidence},pendingSetup)] : []),
          change('POLICY', {
            ...snapshot,
            migrationEvidence: String(input.evidence) + (input.actualReceiptsOnly === true
              ? ' Owner confirmed actual-receipt tracking for this policy only; carrier defaults unchanged.' : ''),
            originalTermDates: {
              effectiveDate: policy.effectiveDate ?? null,
              expirationDate: policy.expirationDate ?? null,
            },
          }),
        ],
        actor,
        [
          {
            Update: {
              TableName: tableName('Policy'),
              Key: { id: policy.id },
              UpdateExpression:
                'SET commissionSnapshotId = :id, premium = :premium, commissionPct = :rate, effectiveDate = :effective, expirationDate = :expiration, updatedAt = :at, lastWriteBy = :actor' +
                (pendingSetup ? ' REMOVE commissionSetupPending' : ''),
              ConditionExpression:
                'updatedAt = :old AND attribute_not_exists(commissionSnapshotId)',
              ExpressionAttributeValues: {
                ':id': policy.id,
                ':old': policy.updatedAt,
                ':premium': premiumCents / 100,
                ':rate': agencyRateUnits / 10000,
                ':effective': effectiveDate,
                ':expiration': expirationDate,
                ':at': new Date().toISOString(),
                ':actor': actor,
              },
            },
          },
          ...numberClaims,
          ...(ownerWritten ? [] : [{
            ConditionCheck: {
              TableName: store.table(),
              Key: { kind: 'PLAN', id: producerId },
              ConditionExpression: '#v = :v',
              ExpressionAttributeNames: { '#v': 'version' },
              ExpressionAttributeValues: { ':v': plan!.version },
            },
          }]),
          {
            ConditionCheck: {
              TableName: store.table(),
              Key: { kind: 'CARRIER', id: carrierTerms.id },
              ConditionExpression: '#v = :v',
              ExpressionAttributeNames: { '#v': 'version' },
              ExpressionAttributeValues: { ':v': carrierTerms.version },
            },
          },
          {
            ConditionCheck: {
              TableName: store.table(),
              Key: { kind: 'ACCOUNT', id: account.id },
              ConditionExpression: '#v = :v',
              ExpressionAttributeNames: { '#v': 'version' },
              ExpressionAttributeValues: { ':v': commissionAccount!.version },
            },
          },
        ],
      );
      if(pendingSetup?.brokerFeeCents && !pendingSetup.ipfsCollectionRef) {try {await (await import('../broker-fees/payments')).reconcileQuotePayments(String(pendingSetup.quoteId));}catch(error){console.error('Broker fee allocation awaits durable recovery',error);}}
      return { ok: true };
    }
    if (operation === 'registerLegacyIpfsCollection') {
      await sendCrmWrite(registerLegacyIpfsCollection(input, actor));
      return { ok: true };
    }
    if (operation === 'saveIpfsFee' || operation === 'postIpfsFee') {
      const policyId = required(input.policyId, 'a bound policy');
      const policy = await store.get<CommissionPolicy>('POLICY', policyId);
      if (!policy) throw new Error('Commission policy not found.');
      if (operation === 'saveIpfsFee') {
        if (policy.ipfsCollectionRef && input.revenueKind !== 'IPFS_FEE')
          throw new Error('Confirm that this is separate lender compensation. The placement fee is already recorded.');
        const balances = ipfsFeeBalances(policy);
        currentVersion(input, policy);
        const expected = integer(input.expectedCents, 0, MONEY_MAX, 'expected IPFS fee');
        const agreement = expected ? required(input.agreementRef, 'the IPFS agreement reference', 200) : undefined;
        if (expected < balances.collected) throw new Error('The expected IPFS fee cannot be less than its gross receipts.');
        if (balances.collected && agreement !== policy.ipfsAgreementRef)
          throw new Error('Posted receipts belong to the recorded IPFS agreement.');
        await store.commit([change('POLICY', { ...policy, ipfsFeeCents: expected, ipfsAgreementRef: agreement }, policy)], actor);
        return { ok: true };
      }
      const revenueKind = input.revenueKind ?? (policy.ipfsCollectionRef ? undefined : 'IPFS_FEE');
      if (revenueKind !== 'IPFS_FEE' && revenueKind !== 'BROKER_FEE')
        throw new Error('Select the broker fee or separate lender compensation for this remittance.');
      const agreement = revenueKind === 'BROKER_FEE' ? policy.ipfsCollectionRef : policy.ipfsAgreementRef;
      const balances = ipfsFeeBalances(policy, revenueKind);
      const receivedOn = day(input.receivedOn);
      if (receivedOn > agencyToday()) throw new Error('A settlement cannot be future dated.');
      const lineRef = required(input.lineRef, 'a unique IPFS transaction or allocation reference', 200);
      const settlementRef = required(input.settlementRef, 'the verified IPFS remittance or deposit reference', 200);
      const amount = integer(input.amountCents, 1, MONEY_MAX, 'IPFS fee amount');
      const settlementTotalCents = integer(input.settlementTotalCents ?? amount, amount, MONEY_MAX, 'total IPFS fees on this remittance');
      const kind = input.kind;
      if (kind !== 'RECEIPT' && kind !== 'REVERSAL' && kind !== 'RESTORATION')
        throw new Error('Choose an IPFS transaction type.');
      const originalId = kind === 'RECEIPT' ? undefined : required(input.originalId, 'the original IPFS transaction');
      const id = hash(lineRef.toLowerCase());
      const allocation = { id, policyId, revenueKind, transactionKind: kind, lineRef, settlementRef, receivedOn, amount, originalId, settlementTotalCents };
      // A remittance can carry both fees and refunds. Match and cap each signed component
      // to its verified subtotal independently, even when its policies belong to separate accounts.
      const settlementId = hash(JSON.stringify([settlementRef.toLowerCase(), kind]));
      const [previous, settlement] = await Promise.all([
        store.get<typeof allocation>('IPFS_TRANSACTION', id),
        store.get<{ id: string; version: number; totalCents: number; allocatedCents: number; receivedOn: string }>('IPFS_SETTLEMENT', settlementId),
      ]);
      if (previous) {
        if (previous.policyId !== policyId || (previous.revenueKind ?? 'IPFS_FEE') !== revenueKind ||
            previous.transactionKind !== kind || previous.receivedOn !== receivedOn ||
            previous.amount !== amount || previous.originalId !== originalId || previous.settlementRef.toLowerCase() !== settlementRef.toLowerCase() ||
            previous.settlementTotalCents !== settlementTotalCents)
          throw new Error('This IPFS allocation reference was already posted with different details.');
        return { ok: true };
      }
      currentVersion(input, policy);
      if (settlement && (settlement.totalCents !== settlementTotalCents || settlement.receivedOn !== receivedOn))
        throw new Error('The IPFS remittance total and date must match its previous allocations.');
      const allocatedCents = (settlement?.allocatedCents ?? 0) + amount;
      if (allocatedCents > settlementTotalCents)
        throw new Error('Allocations exceed the verified IPFS fee total for this remittance.');
      if (!agreement || !balances.expected)
        throw new Error(revenueKind === 'BROKER_FEE' ? 'This term has no bound IPFS placement fee.' : 'Record the expected fee and IPFS agreement first.');
      if (kind === 'RECEIPT' && amount > balances.outstanding)
        throw new Error('The receipt exceeds the outstanding IPFS fee. Verify the agreement amount and allocation.');
      const original = originalId ? policy.entries.find(entry => entry.id === originalId) : undefined;
      if (originalId && revenueKind === 'BROKER_FEE' && !isIpfsBrokerEntry(originalId))
        throw new Error('Select the original broker fee transaction from an IPFS remittance.');
      const eligible = original?.eligible ?? feeReceiptEligible(policy, receivedOn);
      const entryId = revenueKind === 'BROKER_FEE' ? `ipfs-broker:${id}` : `ipfs:${id}`;
      const next = appendEntry(policy, {
        policyId, lineRef, kind, originalId, eligible, revenueKind,
        agencyCents: kind === 'REVERSAL' ? -amount : amount,
        eligibilityNote: `IPFS settlement ${settlementRef} · agreement ${agreement}`,
      }, { id: entryId, receivedOn }, entryId);
      const entry = next.entries[next.entries.length - 1];
      const feeWrites = revenueKind === 'BROKER_FEE' ? await ipfsBrokerReceiptWrites(policy, entry) : [];
      const shared = entry.allocationId ? receiptEarnings(next, entry, await policyReceiptEarnings([policy])) : [];
      const reconciliation = await store.get<{ id: string; version: number }>('PAYROLL_STATE', 'reconciliation');
      const holds = await holdReceiptPayroll([{ policy: next, entry, earnings: shared }]);
      const posting = store.commit([
        ...holds,
        ...shared.map(earning => change('EARNING', earning)),
        change('PAYROLL_STATE', { id: 'reconciliation' }, reconciliation),
        change('IPFS_TRANSACTION', allocation),
        change('IPFS_SETTLEMENT', { id: settlementId, receivedOn, totalCents: settlementTotalCents, allocatedCents }, settlement),
        change('POLICY', next, policy),
      ], actor, feeWrites);
      await (feeWrites.length ? sendCrmWrite(posting) : posting);
      return { ok: true };
    }
    if (operation === 'saveReceiptForecast') {
      const id = required(input.policyId, 'a policy'),
        snapshot = await store.get<CommissionPolicy>('POLICY', id);
      if (!snapshot) throw new Error('Commission policy not found.');
      currentVersion(input, snapshot);
      const receiptForecast = validateReceiptForecast({
        ...object(input.receiptForecast),
        reviewedEntryCount: snapshot.entries.length,
      } as CommissionReceiptForecast);
      await store.commit([change('POLICY', { ...snapshot, receiptForecast }, snapshot)], actor);
      return { ok: true };
    }
    if (operation === 'setTermOwnerWritten') {
      const snapshot = await store.get<CommissionPolicy>('POLICY', required(input.policyId,'a policy term'));
      if (!snapshot) throw new Error('Commission policy not found.');
      currentVersion(input, snapshot);
      if (input.confirmed !== true || typeof input.ownerWritten !== 'boolean')
        throw new Error('Confirm the owner-written designation for this term.');
      if (snapshot.allocations?.length || snapshot.reviewHolds?.some(h=>h.status==='OPEN'))
        throw new Error('Resolve shared production or open reviews before changing this term.');
      if (!!snapshot.ownerWritten === input.ownerWritten) throw new Error('This term already has that designation.');
      if (!input.ownerWritten && !snapshot.planVersion) throw new Error('Set up an employee agreement before changing this owner-only term.');
      const reason=required(input.reason,'the reason for changing this term',1000);
      const {ownerWritten:previous,...term}=snapshot;
      const decision={by:actor,at:new Date().toISOString(),reason};
      await store.commit([change('POLICY',{...term,
        ...(input.ownerWritten ? {ownerWritten:decision} : {ownerWrittenRemoved:decision})},snapshot)],actor);
      return {ok:true};
    }
    if (operation === 'updatePolicyNumber') {
      const id = required(input.id, 'a policy');
      const { get, absent } = await import('../communications/store');
      if (await get(`handoff:${id}`))
        throw new Error('Propose and review the final policy number in the policy handoff so the source reference is retained.');
      const fromPolicies = input.policyUpdatedAt !== undefined;
      const tracked = await store.get<CommissionPolicy>('POLICY', id);
      // A pending bind has no earnings snapshot. Only the Owner's versioned Policies
      // editor may correct its number, never the ledger or a statement suggestion.
      const pending = !tracked && fromPolicies && input.missingOnly !== true
        ? await store.get<Pick<CommissionPolicy, 'id' | 'version' | 'accountId' | 'quoteId' | 'carrierId' |
            'effectiveDate' | 'expirationDate' | 'policyNumber'> & { status: string }>('PENDING_SETUP', id)
        : undefined;
      const snapshot = tracked ?? pending;
      if (!snapshot || (pending && pending.status !== 'PENDING')) throw new Error('Commission policy not found.');
      if (!fromPolicies || input.version !== undefined) currentVersion(input, snapshot);
      const policy = await new AccountAccess(
        event.identity,
        undefined,
        event.request,
      ).requireRecord('Policy', id);
      const linked = pending
        ? policy.commissionSetupPending === true && !policy.commissionSnapshotId &&
          policy.quoteId === pending.quoteId && policy.expirationDate === pending.expirationDate
        : policy.commissionSnapshotId === id;
      if (!linked || policy.accountId !== snapshot.accountId ||
          policy.carrierId !== snapshot.carrierId || policy.effectiveDate !== snapshot.effectiveDate)
        throw new Error('The linked account, carrier or policy term differs. Check the policy and commission tracking before changing its number.');
      // The policy editor has the CRM revision. The ledger has the private revision.
      // The transaction below checks both records, including concurrent financial edits.
      if (fromPolicies && (input.accountId !== policy.accountId || !policy.updatedAt || input.policyUpdatedAt !== policy.updatedAt))
        throw new Error('This policy changed. Refresh the linked number and check the latest details.');
      const numberEvidence=input.missingOnly===true ? required(input.evidence,'the carrier verification reference',2000) : undefined;
      if (numberEvidence && (!fromPolicies || !input.version || [policy.policyNumber,snapshot.policyNumber].some(value=>
            value && value!==id && !/^bound-|^policy number pending$/i.test(String(value)))))
        throw new Error('A number is already recorded or the policy changed. Review the latest policy before continuing.');
      const policyNumber = required(input.policyNumber, 'the carrier policy number', 200);
      if (policyNumber === id || /^bound-/i.test(policyNumber) || /^policy number pending$/i.test(policyNumber))
        throw new Error('Enter the number issued by the carrier.');
      const claim = await policyNumberClaim(
        pending ? { ...policy, policyNumber: pending.policyNumber } : policy, snapshot.accountId, id, policyNumber,
      );
      const updatedAt = new Date().toISOString();
      const kind = pending ? 'PENDING_SETUP' : 'POLICY';
      await store.commit([change(kind, { ...snapshot, policyNumber, ...(numberEvidence ? {numberEvidence} : {}) }, snapshot)], actor, [
        {
          Update: {
            TableName: tableName('Policy'),
            Key: { id },
            UpdateExpression: 'SET policyNumber = :number, updatedAt = :at, lastWriteBy = :actor',
            ConditionExpression: pending
              ? 'updatedAt = :old AND attribute_not_exists(commissionSnapshotId) AND commissionSetupPending = :pending'
              : 'updatedAt = :old',
            ExpressionAttributeValues: {
              ...(pending ? { ':pending': true } : {}),
              ':number': policyNumber,
              ':at': updatedAt,
              ':actor': actor,
              ':old': policy.updatedAt,
            },
          },
        },
        ...claim, absent(`handoff:${id}`), absent(`deleted-account:${snapshot.accountId}`),
      ]);
      return fromPolicies ? { ok: true, policyUpdatedAt: updatedAt } : { ok: true };
    }
    if (operation === 'file') {
      const Bucket = process.env.COMMISSION_BUCKET;
      if (!Bucket) throw new Error('Private statement storage is not configured.');
      if (input.action === 'upload') {
        const bytes = integer(input.size, 1, 20 * 1024 * 1024, 'file size'),
          key = `statements/${randomUUID()}`;
        const type = required(input.contentType, 'a file type');
        if (
          ![
            'application/pdf',
            'text/csv',
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'image/png',
            'image/jpeg',
          ].includes(type)
        )
          throw new Error('Upload a PDF, CSV, XLSX, PNG, or JPEG statement.');
        const url = await getSignedUrl(
          s3,
          new PutObjectCommand({
            Bucket,
            Key: key,
            ContentType: type,
            ContentLength: bytes,
            Metadata: {
              filename: encodeURIComponent(required(input.filename, 'the original filename', 200)),
            },
            IfNoneMatch: '*',
          }),
          fileSigningOptions,
        );
        return { ok: true, key, url };
      }
      if (input.policyId) {
        const policy = await store.get<CommissionPolicy>('POLICY', required(input.policyId, 'the policy holding the signed agreement'));
        const archive = policy?.ipfsLegacyEvidence;
        if (!archive || archive.key !== input.key) throw new Error('The policy has no matching retained IPFS agreement.');
        return { ok: true, url: await getSignedUrl(s3, new GetObjectCommand({
          Bucket, Key: archive.key, VersionId: archive.versionId, ResponseContentDisposition: downloadContentDisposition(archive.filename),
        }), fileSigningOptions) };
      }
      const key = required(input.key, 'a statement file');
      if (!/^statements\/[a-f0-9-]{36}$/.test(key)) throw new Error('Invalid statement file.');
      const source = await s3.send(new HeadObjectCommand({ Bucket, Key: key }));
      const filename = source.Metadata?.filename
        ? decodeURIComponent(source.Metadata.filename)
        : 'carrier-statement';
      const previewable = input.preview === true && ['application/pdf', 'image/png', 'image/jpeg'].includes(source.ContentType ?? '');
      return {
        ok: true,
        previewable,
        url: await getSignedUrl(
          s3,
          new GetObjectCommand({
            Bucket,
            Key: key,
            ResponseContentDisposition: downloadContentDisposition(filename, previewable ? 'inline' : 'attachment'),
            ...(previewable ? { ResponseContentType: source.ContentType } : {}),
          }),
          fileSigningOptions,
        ),
      };
    }
    if (operation === 'saveStatement') {
      const carrierId = required(input.carrierId, 'a carrier'),
        reference = required(input.reference, 'the carrier statement reference');
      const id = hash(`${carrierId}|${reference.toLowerCase()}`),
        old = await store.get<CommissionStatement>('STATEMENT', id);
      currentVersion(input, old);
      if (old && old.status !== 'DRAFT')
        throw new Error('Posted and voided statements are immutable. Use a new reference for a new reconciliation.');
      if (!(await store.get('CARRIER', carrierId)))
        throw new Error('Configure carrier terms first.');
      const source = required(input.source, 'the source statement file');
      if (!/^statements\/[a-f0-9-]{36}$/.test(source))
        throw new Error('Attach the original statement.');
      await s3.send(
        new HeadObjectCommand({
          Bucket: process.env.COMMISSION_BUCKET,
          Key: source,
        }),
      );
      const lines = input.lines as StatementLine[];
      if (!Array.isArray(lines) || !lines.length || lines.length > 20)
        throw new Error('Enter 1–20 statement lines per reconciliation batch.');
      if (!['DEPOSIT', 'RETAINED', 'NET_SETTLEMENT'].includes(String(input.settlementType)))
        throw new Error('Choose the settlement type.');
      const statement: CommissionStatement = {
        id,
        version: Number(input.version),
        carrierId,
        reference,
        source,
        receivedOn: day(input.receivedOn),
        settlementRef: required(
          input.settlementRef,
          'a unique deposit or settlement allocation reference',
        ),
        settlementType: input.settlementType as CommissionStatement['settlementType'],
        totalCents: integer(input.totalCents, -MONEY_MAX, MONEY_MAX, 'settlement total'),
        lines: lines.map((l) => ({
          ...(l.sourceRow !== undefined ? { sourceRow: integer(l.sourceRow, 2, 1001, 'source row') } : {}),
          ...(l.reportedPremiumCents != null
            ? {
                reportedPremiumCents: integer(
                  l.reportedPremiumCents,
                  -MONEY_MAX,
                  MONEY_MAX,
                  'carrier premium basis',
                ),
              }
            : {}),
          ...(l.reportedRateUnits != null
            ? {
                reportedRateUnits: integer(
                  l.reportedRateUnits,
                  0,
                  1_000_000,
                  'carrier commission rate',
                ),
              }
            : {}),
          policyId: required(l.policyId, 'a matched policy'),
          lineRef: required(l.lineRef, 'a unique carrier transaction reference'),
          kind: l.kind,
          agencyCents: integer(l.agencyCents, -MONEY_MAX, MONEY_MAX, 'agency commission'),
          eligible: l.eligible,
          ...(l.reviewStatus ? { reviewStatus: l.reviewStatus } : {}),
          eligibilityNote: required(l.eligibilityNote, 'eligibility and variance review notes', 2000),
          ...(l.originalId ? { originalId: required(l.originalId, 'an original entry') } : {}),
        })),
        status: 'DRAFT',
      };
      if (statement.receivedOn > agencyToday())
        throw new Error('A receipt cannot be future dated.');
      if (new Set(statement.lines.map((l) => l.lineRef.toLowerCase())).size !== lines.length)
        throw new Error('Carrier transaction references must be unique.');
      if (sum(statement.lines.map((l) => l.agencyCents)) !== statement.totalCents)
        throw new Error('Statement lines must equal the verified settlement allocation total.');
      // Validate matching/adjustments now and again against fresh records at posting.
      const policies = new Map(
        (
          await store.getMany<CommissionPolicy>(
            [...new Set(statement.lines.map((line) => line.policyId))].map((id) => ({
              kind: 'POLICY',
              id,
            })),
          )
        ).map((policy) => [policy.id, policy]),
      );
      for (const line of statement.lines) {
        const policy = policies.get(line.policyId);
        if (!policy || policy.carrierId !== carrierId)
          throw new Error('Each line must match a policy for this carrier.');
        // Pending is allowed in a draft, but never posted as zero compensation.
        policies.set(policy.id, appendEntry(policy, line.reviewStatus === 'PENDING' ? { ...line, reviewStatus: undefined, eligible: false } : line, statement, `${id}:${line.lineRef}`));
      }
      const reconciliation = await store.get<{ id: string; version: number }>('PAYROLL_STATE', 'reconciliation');
      // Pending statement rows block payroll at this cutoff until their earnings are reviewed.
      const holds = await holdReceiptPayroll(statement.receivedOn);
      await store.commit([
        change('STATEMENT', statement, old), ...holds,
        change('PAYROLL_STATE', { id: 'reconciliation' }, reconciliation),
      ], actor, [noSavedDeposit(statement.settlementRef)]);
      return { ok: true };
    }
    if (operation === 'voidStatement') {
      const statement = await store.get<CommissionStatement>('STATEMENT', required(input.id, 'a statement'));
      if (!statement) throw new Error('Statement not found.');
      const reason = required(input.reason, 'a reason for voiding this draft', 1000);
      if (input.confirmed !== true) throw new Error('Confirm that this draft must not be posted.');
      // Only an identical retry may succeed after a lost response.
      if (statement.status === 'VOID' && statement.voidReason === reason && statement.voidedBy === actor) return { ok: true };
      currentVersion(input, statement);
      if (statement.status !== 'DRAFT') throw new Error('Only a draft statement can be voided. Posted receipts require linked adjustments.');
      const reconciliation = await store.get<{ id: string; version: number }>('PAYROLL_STATE', 'reconciliation');
      await store.commit([
        change('STATEMENT', { ...statement, status: 'VOID', voidReason: reason, voidedAt: new Date().toISOString(), voidedBy: actor }, statement),
        change('PAYROLL_STATE', { id: 'reconciliation' }, reconciliation),
      ], actor);
      return { ok: true };
    }
    if (operation === 'postStatement') {
      const statement = await store.get<CommissionStatement>(
        'STATEMENT',
        required(input.id, 'a statement'),
      );
      if (!statement) throw new Error('Statement not found.');
      if (statement.status === 'POSTED') return { ok: true }; // Durable retry after lost response.
      currentVersion(input, statement);
      if (statement.status !== 'DRAFT') throw new Error('Only a draft statement can be posted. Voided statements remain in history.');
      if (sum(statement.lines.map((l) => l.agencyCents)) !== statement.totalCents)
        throw new Error('Statement control totals do not balance.');
      if (input.confirmed !== true)
        throw new Error('Confirm settlement evidence and line eligibility before posting.');
      const changes = await statementPostingChanges(statement, actor, statement);
      await store.commit(changes, actor, statement.lines.map(line => ({ ConditionCheck: { TableName: store.table(), Key: { kind: 'INTAKE_TRANSACTION', id: hash(statement.carrierId + '|' + line.lineRef.toLowerCase()) }, ConditionExpression: 'attribute_not_exists(id)' } })));
      return { ok: true };
    }
    if (operation === 'preparePayroll') throw new Error('Use the payroll workspace to create an off-cycle run, review its preview, and approve its HR report.');
    if (operation === 'payPayroll' || operation === 'cancelPayroll') {
      const batch = await store.get<CommissionBatch>('BATCH', required(input.id, 'a batch'));
      if (!batch) throw new Error('Payroll batch not found.');
      if (batch.cycleId) throw new Error('Use the monthly payroll workspace to confirm or cancel this cycle.');
      const target = operation === 'payPayroll' ? 'PAID' : 'CANCELLED';
      if (batch.status === target) return { ok: true };
      if (operation === 'payPayroll') throw new Error('Cancel this unpaid legacy batch, then use an approved off-cycle payroll report to record payment.');
      if (batchPaidCents(batch) > 0) throw new Error('A batch with recorded payments cannot be cancelled.');
      currentVersion(input, batch);
      if (batch.status !== 'APPROVED')
        throw new Error('Only an approved, unpaid batch can change status.');
      const changes: store.Change[] = [];
      if (target === 'CANCELLED')
        for (const policyId of new Set(batch.lines.map((l) => l.policyId))) {
          const policy = await store.get<CommissionPolicy>('POLICY', policyId);
          if (!policy) throw new Error('Policy history is missing.');
          const entries = policy.entries.map((e) => {
            if (e.batchId !== batch.id) return e;
            const { batchId: _batch, ...rest } = e;
            return rest;
          });
          changes.push(change('POLICY', { ...policy, entries }, policy));
        }
      const reference = required(
        input.reference,
        target === 'PAID' ? 'the confirmed payroll payment reference' : 'the cancellation reason',
      );
      const payDate = target === 'PAID' ? day(input.payDate) : batch.payDate;
      if (target === 'PAID' && payDate > agencyToday())
        throw new Error('Confirm payment only after it occurs.');
      await store.commit(
        [...changes, change('BATCH', { ...batch, status: target, reference, payDate }, batch)],
        actor,
      );
      return { ok: true };
    }
    throw new Error('Unknown commission action.');
  } catch (error) {
    if (error instanceof Error && error.name === 'Unauthorized') return apiFailure({
      message: 'Unauthorized: these commission records are no longer available to your account.', errorType: 'Unauthorized',
    }, 'Commission operation failed.');
    const conflict = ['TransactionCanceledException', 'ConditionalCheckFailedException'].includes(
      (error as Error).name,
    );
    return apiFailure({
      message: conflict
        ? 'The record changed or this statement, settlement, or carrier transaction was already posted. Refresh and check the ledger before retrying.'
        : error instanceof Error
          ? error.message
          : 'Commission operation failed.',
    }, 'Commission operation failed.');
  }
}
