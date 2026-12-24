import { newPolicyHandoff } from '../communications/policyHandoff';
import { confirmedBindingChecks } from '../communications/bindingWorkflow';
import { carrierPolicyNumber } from '../../../../shared/policyNumber';
import { agencyDay } from '../../../../shared/agencyTime';
import { getFee } from '../broker-fees/store';
import { packageFeeBindingWrites } from '../broker-fees/packageFeeBinding';
import { ipfsFinancedCents, usesIpfs, validateCollectionRoute } from '../../../../shared/ipfsCollection';
import { brokerFeeCents } from '../../../../shared/brokerFees';
import { normalizeCoverageDetails } from '../../../../shared/coverageDetails';
import { normalizeClientConditions, normalizePassThroughCharges } from '../../../../shared/passThroughCharges';
import { brokerFeeBindWrites } from '../broker-fees/bindValidation';
import { reconcileQuotePayments } from '../broker-fees/payments';
import { bindDay, firstBindDate } from './account-history';
import { createHash } from 'node:crypto';
import { QueryCommand } from '@aws-sdk/lib-dynamodb';
import { collectCompletePages } from '../storage/pages';
import { AccountAccess, tableName } from '../crm-access/access';
import { isActiveOwner } from '../crm-access/active-role';
import { activeTeamUserCheck } from '../crm-access/user-status';
import { object } from '../api-input';
import {
  packageTerms,
  type PackageQuote,
  type CommercialPlan,
} from '../../../../shared/quotePackages';
import { authorizedQuoteTerms } from '../../../../shared/quoteAuthorization';
import {
  selectCommissionTerms, ownerTerms,
  selectCarrierPaymentTerms,
  type CommissionAccount,
  day,
  decimal,
  integer,
  required,
  MONEY_MAX,
  type CommissionPlan,
  type CarrierCommissionTerms,
  type CommissionPolicy,
} from '../../../../shared/commissions';
import { db, get, commit, table, type Data, type Transaction } from './store';
import type { Event } from './handler';
import { allocateIpfsAgreement, bindBillingConditions, normalizedIpfsRef } from './ipfs-bind';
import { reservePolicyNumber } from './policy-number';
import { bindLinkWrites } from './bind-links';

/** Financial snapshot, policy, quote status and client conversion share one
 * transaction. Retrying the same quote returns its original policy. */
export async function bindPolicy(event: Event, input: Data) {
  const issuedRenewal = Object.hasOwn(input, 'issuedRenewalEvidence') || Object.hasOwn(input, 'carrierBillType');
  if (issuedRenewal && !isActiveOwner(event.identity, event.request))
    throw new Error('Only the active Owner can record an already-issued renewal.');
  const issuedRenewalEvidence = issuedRenewal
    ? required(input.issuedRenewalEvidence, 'the issued renewal evidence', 2000)
    : undefined;
  const access = new AccountAccess(event.identity, undefined, event.request),
    quoteId = required(input.quoteId, 'a quote');
  const quote = await access.requireRecordCapability('Quote', quoteId, 'bind'),
    accountId = required(quote.accountId, 'an account');
  const account = await access.requireRecord('Account', accountId);
  const policyId = `bound-${createHash('sha256').update(quoteId).digest('hex').slice(0, 40)}`;
  if (quote.ipfsRegisteredPolicyId != null)
    throw new Error('This quote belongs to a previously bound IPFS policy.');
  const completed = await get<CommissionPolicy>('POLICY', policyId);
  const previous = completed ?? await get<CommissionPolicy & { status: string }>('PENDING_SETUP', policyId);
  if (previous) {
    const policy = await access.requireRecord('Policy', policyId);
    if (previous.accountId !== accountId || policy.accountId !== previous.accountId)
      throw new Error(
        'The quote account changed after binding. Review the original policy before continuing.',
      );
    if (previous.ipfsCollectionRef && (input.ipfsConfirmed !== true || typeof input.ipfsAgreementRef !== 'string' || normalizedIpfsRef(input.ipfsAgreementRef) !== normalizedIpfsRef(String(previous.ipfsCollectionRef))))
      throw new Error('This term is already bound. Review the original IPFS agreement reference.');
    if (!previous.ipfsCollectionRef && (input.ipfsAgreementRef != null || input.ipfsConfirmed != null))
      throw new Error('This policy was already bound without IPFS collection.');
    if (previous.brokerFeeCents && !previous.ipfsCollectionRef) await reconcileQuotePayments(quoteId);
    return { policy, account, replayed: true, commissionSetupPending: !completed };
  }
  if (quote.coverageReviewRequired === true) throw new Error('Review the retained terms before binding this revised quote.');
  if (!['DRAFT', 'SUBMITTED', 'QUOTED', 'PRESENTED'].includes(String(quote.status)))
    throw new Error('This quote is no longer open. Refresh before binding.');
  if (input.terms !== packageTerms(quote as unknown as PackageQuote))
    throw new Error('The quote changed. Refresh and confirm its exact terms.');
  // Issued renewals skip the proposal flow. For new binds the signed, current
  // proposal and carrier confirmation below supersede any legacy approval.
  if (issuedRenewal && quote.bindAuthorizedAt && quote.bindAuthorizedTerms !== authorizedQuoteTerms(quote))
    throw new Error('Renew client authorization for the changed policy terms before binding.');
  const verifiedBinding = issuedRenewal ? undefined : await confirmedBindingChecks(accountId, quoteId);
  const billType = input.billType;
  if (billType !== 'AGENCY' && billType !== 'DIRECT')
    throw new Error('Choose a bill type.');
  validateCollectionRoute(quote);
  if (quote.clientBillingSelected === true && input.billType !== quote.billType)
    throw new Error('The client billing route must match the accepted quote.');
  const external = usesIpfs(quote);
  const redirected = quote.carrierBillToAgency === true;
  if ((external || redirected) && billType !== 'AGENCY')
    throw new Error('The client billing route must match the accepted quote.');
  const ipfsAgreementRef = external ? required(input.ipfsAgreementRef, 'the IPFS agreement reference', 200) : undefined;
  if (ipfsAgreementRef && typeof quote.ipfsQuoteRef === 'string' && normalizedIpfsRef(ipfsAgreementRef) !== normalizedIpfsRef(quote.ipfsQuoteRef))
    throw new Error('Use the IPFS reference from the accepted quote.');
  if (external && input.ipfsConfirmed !== true)
    throw new Error('Confirm the signed IPFS agreement and down payment before binding.');
  if (!external && (input.ipfsAgreementRef != null || input.ipfsConfirmed != null))
    throw new Error('The accepted quote does not use IPFS collection.');
  const carrierBillType = redirected ? 'DIRECT' : issuedRenewal ? input.carrierBillType : billType;
  if (carrierBillType !== 'AGENCY' && carrierBillType !== 'DIRECT')
    throw new Error('Choose the carrier bill type.');
  if (issuedRenewal && (redirected ? input.carrierBillType !== 'DIRECT' : quote.billType != null && quote.billType !== carrierBillType))
    throw new Error('The carrier’s billing type must match the recorded quote.');
  const fillQuoteBillType = issuedRenewal && quote.billType == null;
  if (carrierBillType !== billType && !(carrierBillType === 'DIRECT' && billType === 'AGENCY'))
    throw new Error('HOA collection can only be selected for a carrier direct-bill renewal.');
  const policyNumber = issuedRenewal
    ? required(input.policyNumber, 'the issued policy number', 128)
    : typeof input.policyNumber === 'string' ? input.policyNumber.trim() : '';
  if (policyNumber && !carrierPolicyNumber(policyNumber, policyId))
    throw new Error('Enter the carrier policy number or leave it blank until issued.');
  const premiumCents = integer(
    decimal(required(input.premium, 'the exact premium')),
    1,
    MONEY_MAX,
    'premium',
  );
  // Older clients, issued renewals and financial allocations still need complete
  // terms. A regular bind may explicitly defer missing setup without creating earnings.
  const allowPending = input.allowPendingSetup === true && !issuedRenewal && !external &&
    brokerFeeCents(quote.brokerFee as number | undefined) === 0;
  const setupIssues: string[] = [];
  const agencyRateUnits = allowPending && quote.commissionPct == null ? undefined : integer(
    decimal(required(input.agencyRate, 'the agency commission percentage'), 4),
    0,
    1_000_000,
    'agency commission rate',
  );
  if (agencyRateUnits == null) setupIssues.push('Confirm the agency commission percentage.');
  if (
    quote.premium == null ||
    premiumCents !== decimal(String(quote.premium)) ||
    (agencyRateUnits != null && (quote.commissionPct == null || agencyRateUnits !== decimal(String(quote.commissionPct), 4)))
  )
    throw new Error(
      'The confirmed premium and agency rate must match the quote. Edit and review the quote first.',
    );
  const carrierId = required(quote.carrierId, 'a carrier'),
    effectiveDate = day(quote.effectiveDate),
    expirationDate = day(quote.expirationDate);
  if (
    expirationDate <= effectiveDate ||
    !Array.isArray(quote.lines) ||
    !quote.lines.filter(Boolean).length
  )
    throw new Error('Record valid policy dates and coverage lines.');
  const workflow = await access.get('Communication', `workflow:${accountId}`),
    commercial = await access.get('Communication', `commercial:${accountId}`);
  const servicingId = required(object(workflow?.data).salespersonId, 'an assigned producer');
  if (input.expectedSalespersonId !== undefined && input.expectedSalespersonId !== servicingId)
    throw new Error('The account salesperson changed. Reopen binding to verify the original writer.');
  const producerId = input.originalWriterId === undefined ? servicingId : required(input.originalWriterId, 'the original writer', 128);
  const ownerWritten = input.ownerWritten === true;
  if ((producerId !== servicingId || ownerWritten) && !isActiveOwner(event.identity, event.request))
    throw new Error('Only an Owner can override the original writer or designate owner-written business.');
  if (ownerWritten && !input.originalWriterId) throw new Error('Choose the owner who wrote this term.');
  const needsWriter = producerId !== servicingId || ownerWritten;
  const writer = needsWriter ? await access.get('Communication', 'eligibility:' + producerId) : undefined;
  const writerData = writer?.data as { userId: string; name: string; enabled: boolean } | undefined;
  if (needsWriter && (!writerData?.enabled || writerData.userId !== producerId))
    throw new Error('Choose an active original writer.');
  const commercialPlan = commercial?.data as CommercialPlan | undefined;
  const transaction = issuedRenewal || quote.renewalPolicyId ? 'RENEWAL' : 'NEW';
  if (!verifiedBinding && commercialPlan?.selectedOptionId && transaction === 'NEW') {
    const selected = commercialPlan.options.find((o) => o.id === commercialPlan.selectedOptionId);
    if (
      !selected?.quoteIds.includes(quoteId) ||
      commercialPlan.selectedTerms?.[quoteId] !== packageTerms(quote as unknown as PackageQuote)
    )
      throw new Error('Review the client-selected package before binding.');
  }
  const plan = await get<CommissionPlan>('PLAN', producerId),
    carrierTerms = await get<CarrierCommissionTerms>('CARRIER', carrierId);
  if (!plan && !ownerWritten) {
    if (!allowPending) throw new Error('An Owner must assign a commission plan to this producer before binding.');
    setupIssues.push('Assign the original producer commission agreement.');
  }
  if (!carrierTerms) {
    if (!allowPending) throw new Error('An Owner must configure this carrier’s commission payment terms before binding.');
    setupIssues.push('Configure the carrier commission payment terms.');
  }
  const at = new Date().toISOString(), today = agencyDay(at);
  let selectedCarrierTerms: ReturnType<typeof selectCarrierPaymentTerms> | undefined;
  if (carrierTerms) {
    try {
      selectedCarrierTerms = selectCarrierPaymentTerms(carrierTerms, {
        effectiveDate,
        lines: quote.lines.filter((line): line is string => typeof line === 'string'),
        billType: carrierBillType, transaction,
      });
    } catch (error) {
      if (!allowPending || !(error instanceof Error)) throw error;
      setupIssues.push(error.message);
    }
    if (selectedCarrierTerms && carrierTerms.arrangements?.length &&
        (input.carrierTermsVersion !== carrierTerms.version || input.carrierArrangementId !== selectedCarrierTerms.payment?.id)) {
      if (!allowPending) throw new Error('Carrier payment terms changed or were not confirmed. Review and confirm the current payment terms before binding.');
      setupIssues.push('Review the current carrier payment arrangement.');
      selectedCarrierTerms = undefined;
    }
  }
  const { arrangements: _arrangements, ...carrierSnapshotTerms } = selectedCarrierTerms ?? {};
  if (quote.renewalPolicyId) {
    const prior = await access.requireRecord('Policy', String(quote.renewalPolicyId));
    if (prior.accountId !== accountId)
      throw new Error('The renewal must refer to a policy on this account.');
  }
  const rateDate = transaction === 'RENEWAL' ? effectiveDate : today;
  const commissionAccount = await get<CommissionAccount>('ACCOUNT', accountId);
  if (issuedRenewal && commissionAccount?.neverBound)
    throw new Error('Correct the account’s original first-bind history before recording an issued renewal.');

  // Catch pre-feature policies whose quote status was never updated. Follow all
  // pages; do not turn a filtered empty first page into permission to rebind.
  let hasPolicies = false,
    earliestKnown: string | undefined;
  await collectCompletePages<never>(async cursor => {
    const found = await db.send(
      new QueryCommand({
        TableName: tableName('Policy'),
        IndexName: process.env.COMMISSION_POLICY_ACCOUNT_INDEX,
        KeyConditionExpression: 'accountId = :account',
        ExpressionAttributeValues: { ':account': accountId },
        ExclusiveStartKey: cursor,
      }),
    );
    if (found.Items?.some((p) => p.quoteId === quoteId))
      throw new Error(
        'This quote already has a policy. Review the existing policy instead of binding again.',
      );
    for (const priorPolicy of found.Items ?? []) {
      if (policyNumber && priorPolicy.carrierId === carrierId && priorPolicy.effectiveDate === effectiveDate &&
          String(priorPolicy.policyNumber ?? '').trim().toUpperCase() === policyNumber.toUpperCase())
        throw new Error('This carrier policy and term already exist. Review the existing policy.');
      hasPolicies = true;
      const bound = bindDay(priorPolicy.datePolicyBound);
      if (bound && (!earliestKnown || bound < earliestKnown)) earliestKnown = bound;
    }
    return { items: [], next: found.LastEvaluatedKey };
  }, { maxPages: 100, error: () => new Error('Could not finish checking existing policies.') });
  const accountFirstBoundOn = firstBindDate(commissionAccount, today, hasPolicies, earliestKnown);
  let selectedTerms: ReturnType<typeof selectCommissionTerms> | undefined;
  try {
    if (ownerWritten) selectedTerms = ownerTerms(commissionAccount, rateDate);
    else if (plan) selectedTerms = selectCommissionTerms(plan, commissionAccount, rateDate, transaction, accountFirstBoundOn);
  } catch (error) {
    if (!allowPending || !(error instanceof Error)) throw error;
    setupIssues.push(error.message);
  }
  const setupPending = setupIssues.length > 0;
  const firstBinding = commissionAccount?.neverBound === true;
  const fields = [
    'brokerFee',
    'ipfsPriorBrokerFees',
    'carrierId',
    'lines',
    'premium',
    'commissionPct',
    'effectiveDate',
    'expirationDate',
    'glEachOccurrence',
    'glDamageToRentedPremises',
    'glMedicalExpense',
    'glPersonalAdvInjury',
    'glGeneralAggregate',
    'glProductsCompletedOps',
    'glClaimsMade',
    'glAggregateAppliesTo',
    'coverageDetails',
    'perOccurrenceDeductible',
    'perUnitDeductible',
    'blanketLimit',
    'coinsurancePct',
    'replacementCostType',
    'minimumEarnedPremiumPct',
  ];
  const agreement = ipfsAgreementRef ? await allocateIpfsAgreement(accountId, ipfsAgreementRef, quote) : undefined;
  const initialFee=brokerFeeCents(quote.brokerFee as number|undefined)>0?await getFee(quoteId):undefined;
  const policy = {
    ...(quote.clientBillingSelected === true ? {clientBillingSelected:true} : {}),
    ...(setupPending ? { commissionSetupPending: true } : { commissionSnapshotId: policyId }),
    ...(redirected ? { carrierBillToAgency: true } : {}),
    ...(ipfsAgreementRef ? { ipfsAmountFinanced: quote.ipfsAmountFinanced, ipfsAgreementRef, ipfsConfirmedAt: at, ipfsConfirmedBy: access.actor } : {}),
    ...(initialFee ?{brokerFeeReportingKey:"BROKER_FEE",brokerFeeCollected:initialFee.collectedCents/100,brokerFeeRefunded:initialFee.refundedCents/100}:{}),
    ...Object.fromEntries(fields.filter((f) => quote[f] != null).map((f) => [f, quote[f]])),
    passThroughCharges: normalizePassThroughCharges(quote.passThroughCharges),
    ...(quote.coverageDetails != null ? { coverageDetails: normalizeCoverageDetails(quote.coverageDetails) } : {}),
    ...(quote.clientConditions != null ? { clientConditions: normalizeClientConditions(quote.clientConditions) } : {}),
    id: policyId,
    __typename: 'Policy',
    accountId,
    quoteId,
    policyNumber,
    status: 'ACTIVE',
    ...(!issuedRenewal ? { datePolicyBound: at } : {}),
    billType,
    ...(carrierBillType !== billType ? { carrierBillType } : {}),
    createdAt: at,
    updatedAt: at,
    lastWriteBy: access.actor,
  };
  const snapshot = {
    id: policyId,
    version: 0,
    accountId,
    accountName: String(account.name ?? accountId),
    quoteId,
    policyNumber: policy.policyNumber || policyId,
    carrierId,
    carrierName: carrierTerms?.name,
    producerId,
    producerName: writerData?.name || plan?.name,
    originalWriter: { id: producerId, name: writerData?.name || plan?.name || producerId,
      servicingId, recordedBy: access.actor, recordedAt: at },
    ...(ownerWritten ? { ownerWritten: { by: access.actor, at, reason: 'Confirmed owner-written at binding.' } } : {}),
    ...(issuedRenewal ? { issuedRenewalEvidence } : { boundAt: at }),
    effectiveDate,
    expirationDate,
    transaction,
    premiumCents,
    agencyRateUnits,
    ...(ipfsAgreementRef && agreement ? {
      ipfsCollectionRef: ipfsAgreementRef, ipfsAmountFinancedCents: ipfsFinancedCents(quote.ipfsAmountFinanced),
      ipfsFinancedBrokerFeeCents: agreement.split.financedFeeCents, ipfsDownPaymentBrokerFeeCents: agreement.split.downPaymentFeeCents,
      ipfsConfirmedAt: at, ipfsConfirmedBy: access.actor,
    } : {}),
    brokerFeeCents: brokerFeeCents(quote.brokerFee as number|undefined),
    ...selectedTerms,
    planVersion: ownerWritten ? 0 : plan?.version,
    carrierTerms: carrierSnapshotTerms,
    entries: [],
  };
  const accountTable = tableName('Account');
  const capabilityGuards = await access.capabilityChecks(accountId, 'bind');
  const isAccountGuard = (guard: Transaction[number]) =>
    guard.ConditionCheck?.TableName === accountTable && guard.ConditionCheck.Key?.id === accountId;
  const accountAccessCheck = capabilityGuards.find(isAccountGuard)?.ConditionCheck;
  const accountCondition = 'updatedAt = :old' +
    (accountAccessCheck?.ConditionExpression ? ` AND (${accountAccessCheck.ConditionExpression})` : '');
  const billingGuard = bindBillingConditions(quote);
  const handoff=await newPolicyHandoff(accountId,policyId,quoteId,servicingId,at,setupPending);
  const guards: Transaction = [
    ...(account.brokerFeeHistory ? await packageFeeBindingWrites(accountId,quoteId,at) : []),
    ...handoff.writes,
    ...(verifiedBinding?.checks.filter(g => !(g.ConditionCheck?.TableName === tableName('Quote') && g.ConditionCheck.Key?.id === quoteId)) ?? []),
    ...(agreement ? [agreement.write] : []),
    // Binding also updates/checks this Account. Fold the visibility-stage fence
    // into that operation below instead of targeting the same item twice.
    ...capabilityGuards.filter(guard => !isAccountGuard(guard)),
    ...await brokerFeeBindWrites(quote,policyId,billType,initialFee?.version,ipfsAgreementRef),
    ...await bindLinkWrites(quote, policyId, at, { id: access.actor,
      name: typeof event.identity?.claims?.email === 'string' ? event.identity.claims.email : access.actor }, initialFee),
    {
      Put: {
        TableName: tableName('Policy'),
        Item: policy,
        ConditionExpression: 'attribute_not_exists(id)',
      },
    },
    {
      Update: {
        TableName: tableName('Quote'),
        Key: { id: quoteId },
        UpdateExpression: 'SET #s = :bound, updatedAt = :at, lastWriteBy = :actor' +
          (fillQuoteBillType ? ', #bt = :carrierBillType' : ''),
        ConditionExpression: 'updatedAt = :old AND #s = :status AND ' + billingGuard.expression +
          (fillQuoteBillType ? ' AND (attribute_not_exists(#bt) OR attribute_type(#bt, :nullType))' : ''),
        ExpressionAttributeNames: { ...billingGuard.names, '#s': 'status', ...(fillQuoteBillType ? { '#bt': 'billType' } : {}) },
        ExpressionAttributeValues: {
          ...billingGuard.values,
          ':bound': 'BOUND',
          ':at': at,
          ':actor': access.actor,
          ':old': quote.updatedAt,
          ':status': quote.status,
          ...(fillQuoteBillType ? { ':carrierBillType': carrierBillType, ':nullType': 'NULL' } : {}),
        },
      },
    },
    ...Array.from(new Set([producerId, servicingId, access.actor])).map(id => activeTeamUserCheck(id)),
    ...(policyNumber ? await reservePolicyNumber(policy, accountId, policyId, policyNumber) : []),
  ];
  // Fence missing setup records too, so a concurrent settings edit requires a fresh preview.
  for (const [kind, id, record] of [
    ['PLAN', producerId, plan],
    ['CARRIER', carrierId, carrierTerms],
    ['ACCOUNT', accountId, commissionAccount],
  ] as const) {
    if ((kind === 'ACCOUNT' && firstBinding) || (kind === 'PLAN' && ownerWritten)) continue;
    guards.push({
      ConditionCheck: {
        TableName: table(), Key: { kind, id },
        ConditionExpression: record ? '#v = :v' : 'attribute_not_exists(id)',
        ...(record ? {
          ExpressionAttributeNames: { '#v': 'version' },
          ExpressionAttributeValues: { ':v': record.version },
        } : {}),
      },
    });
  }
  for (const [id, row] of [
    ...(writer ? [['eligibility:' + producerId, writer] as const] : []),
    [`workflow:${accountId}`, workflow],
    [`commercial:${accountId}`, commercial],
  ] as const) {
    // Persist the signed membership with the policy so conversion cannot hide remaining additions.
    const selection = verifiedBinding?.selection;
    if (id === 'commercial:' + accountId && selection && transaction === 'NEW') {
      const option = commercialPlan?.options.find(o => o.id === selection.selectedOptionId);
      const signedIds = Object.keys(selection.selectedTerms);
      const expected = new Set([...(option?.quoteIds ?? []), ...selection.selectedOptionalQuoteIds]);
      if (!row || !commercialPlan || commercialPlan.accountId !== accountId || !option ||
          expected.size !== signedIds.length || signedIds.some(q => !expected.has(q)) ||
          option.quoteIds.some(q => selection.selectedOptionalQuoteIds.includes(q))) {
        throw new Error('Review the current package against the signed proposal before recording the policy.');
      }
      const version = Number(row.version) + 1;
      const next = {...commercialPlan,...selection,version};
      if (Buffer.byteLength(JSON.stringify(next),'utf8') > 300_000)
        throw new Error('This account has too many package details. Remove unused options before saving.');
      guards.push({Update:{
        TableName: tableName('Communication'), Key:{id},
        ConditionExpression:'#d = :old AND #v = :previous',
        UpdateExpression:'SET #d = :next, #v = :version, updatedAt = :at',
        ExpressionAttributeNames:{'#d':'data','#v':'version'},
        ExpressionAttributeValues:{':old':row.data,':previous':row.version,':version':version,':next':next,':at':at},
      }});
      continue;
    }
    guards.push({
      ConditionCheck: {
        TableName: tableName('Communication'),
        Key: { id },
        ConditionExpression: row ? '#d = :d' : 'attribute_not_exists(id)',
        ...(row
          ? {
              ExpressionAttributeNames: { '#d': 'data' },
              ExpressionAttributeValues: { ':d': row.data },
            }
          : {}),
      },
    });
  }
  const updatedAccount =
    account.stage === 'LEAD'
      ? {
          ...account,
          stage: 'CLIENT',
          convertedAt: at,
          updatedAt: at,
          lastWriteBy: access.actor,
        }
      : account;
  if (account.stage === 'LEAD')
    guards.push({
      Update: {
        TableName: accountTable,
        Key: { id: accountId },
        UpdateExpression:
          'SET #s = :client, convertedAt = :at, updatedAt = :at, lastWriteBy = :actor',
        ConditionExpression: accountCondition,
        ExpressionAttributeNames: { ...accountAccessCheck?.ExpressionAttributeNames, '#s': 'stage' },
        ExpressionAttributeValues: {
          ...accountAccessCheck?.ExpressionAttributeValues,
          ':client': 'CLIENT',
          ':at': at,
          ':old': account.updatedAt,
          ':actor': access.actor,
        },
      },
    });
  else
    guards.push({
      ConditionCheck: {
        TableName: accountTable,
        Key: { id: accountId },
        ConditionExpression: accountCondition,
        ...(accountAccessCheck?.ExpressionAttributeNames ? { ExpressionAttributeNames: accountAccessCheck.ExpressionAttributeNames } : {}),
        ExpressionAttributeValues: { ...accountAccessCheck?.ExpressionAttributeValues, ':old': account.updatedAt },
      },
    });
  await commit(
    [
      setupPending
        ? { kind: 'PENDING_SETUP', value: { ...snapshot, status: 'PENDING', issues: setupIssues,
            carrierBillType, lines: quote.lines, rateDate, createdAt: at } }
        : { kind: 'POLICY', value: snapshot },
      ...(firstBinding
        ? [
            {
              kind: 'ACCOUNT',
              previous: commissionAccount as unknown as Data,
              value: {
                ...commissionAccount!,
                neverBound: undefined,
                firstBoundOn: today,
                firstBindPolicyId: policyId,
              } as unknown as Data & { id: string },
            },
          ]
        : []),
    ],
    access.actor,
    guards,
  );
  if (!setupPending && snapshot.brokerFeeCents && !external) {
    try { await reconcileQuotePayments(quoteId); }
    catch(error) { console.error("Broker fee allocation queued for durable recovery",error); }
  }
  return { policy, account: updatedAccount, replayed: false, commissionSetupPending: setupPending };
}
