import {get as getCommunication,check as checkCommunication,put as putCommunication,row as communicationRow} from '../communications/store';
import { newPolicyHandoff } from '../communications/policyHandoff';
import { confirmedBindingChecks } from '../communications/bindingWorkflow';
import { carrierPolicyNumber } from '../../../../shared/policyNumber';
import { agencyDay } from '../../../../shared/agencyTime';
import { ipfsFinancedCents, usesIpfs, validateCollectionRoute } from '../../../../shared/ipfsCollection';
import { allocateIpfsAgreement, bindBillingConditions, normalizedIpfsRef, assertPriorIpfsBilling } from './ipfs-bind';
import { quoteSourceBillingHistory } from '../quote-source-billing';
import { getFee } from '../broker-fees/store';
import { brokerFeeCents } from '../../../../shared/brokerFees';
import { normalizeCoverageDetails } from '../../../../shared/coverageDetails';
import { normalizeClientConditions, normalizePassThroughCharges } from '../../../../shared/passThroughCharges';
import { brokerFeeBindWrites } from '../broker-fees/bindValidation';
import { reconcileQuotePayments } from '../broker-fees/payments';
import { bindDay, firstBindDate } from './account-history';
import { createHash } from 'node:crypto';
import { QueryCommand } from '@aws-sdk/lib-dynamodb';
import { AccountAccess, tableName } from '../crm-access/access';
import { activeTeamUserCheck } from '../crm-access/user-status';
import { object } from '../crm-access/policy';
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

/** Financial snapshot, policy, quote status and client conversion share one
 * transaction. Retrying the same quote returns its original policy. */
export async function bindPolicy(event: Event, input: Data, isOwner = false) {
  const access = new AccountAccess(event.identity, undefined, event.request),
    quoteId = required(input.quoteId, 'a quote');
  const quote = await access.requireRecord('Quote', quoteId),
    accountId = required(quote.accountId, 'an account');
  const account = await access.requireRecord('Account', accountId);
  const policyId = `bound-${createHash('sha256').update(quoteId).digest('hex').slice(0, 40)}`;
  if (quote.ipfsRegisteredPolicyId != null)
    throw new Error('This quote belongs to a previously bound IPFS policy.');
  const previous = await get<CommissionPolicy>('POLICY', policyId);
  const pending = await get<Data>('PENDING_SETUP', policyId);
  if (previous || pending) {
    const policy = await access.requireRecord('Policy', policyId);
    const original = previous ?? pending!;
    if (original.accountId !== accountId || policy.accountId !== original.accountId)
      throw new Error(
        'The quote account changed after binding. Review the original policy before continuing.',
      );
    if (original.ipfsCollectionRef && (input.ipfsConfirmed !== true || typeof input.ipfsAgreementRef !== 'string' || normalizedIpfsRef(input.ipfsAgreementRef) !== normalizedIpfsRef(String(original.ipfsCollectionRef))))
      throw new Error('This term is already bound. Review the original IPFS agreement reference.');
    if (!original.ipfsCollectionRef && (input.ipfsAgreementRef != null || input.ipfsConfirmed != null))
      throw new Error('This policy was already bound without IPFS collection.');
    if (original.brokerFeeCents && !original.ipfsCollectionRef) await reconcileQuotePayments(quoteId);
    return { policy, account, replayed: true };
  }
  if (quote.coverageReviewRequired === true) throw new Error('Review the retained terms before binding this revised quote.');
  if (!['DRAFT', 'SUBMITTED', 'QUOTED', 'PRESENTED'].includes(String(quote.status)))
    throw new Error('This quote is no longer open. Refresh before binding.');
  if (input.terms !== packageTerms(quote as unknown as PackageQuote))
    throw new Error('The quote changed. Refresh and confirm its exact terms.');
  if (quote.bindAuthorizedAt && quote.bindAuthorizedTerms !== authorizedQuoteTerms(quote))
    throw new Error('Renew client authorization for the changed policy terms before binding.');
  const verifiedBinding = await confirmedBindingChecks(accountId, quoteId);
  const billType = input.billType;
  if (billType !== 'AGENCY' && billType !== 'DIRECT')
    throw new Error('Choose a bill type.');
  validateCollectionRoute(quote);
  if (quote.clientBillingSelected === true && input.billType !== quote.billType)
    throw new Error('The client billing route must match the accepted quote.');
  const external = usesIpfs(quote);
  const redirected = quote.carrierBillToAgency === true;
  if ((external || redirected) && input.billType !== 'AGENCY')
    throw new Error('The client billing route must match the accepted quote.');
  const ipfsAgreementRef = external ? required(input.ipfsAgreementRef, 'the IPFS agreement reference', 200) : undefined;
  if (ipfsAgreementRef && typeof quote.ipfsQuoteRef === 'string' && normalizedIpfsRef(ipfsAgreementRef) !== normalizedIpfsRef(quote.ipfsQuoteRef))
    throw new Error('Use the IPFS reference from the accepted quote.');
  if (external && input.ipfsConfirmed !== true)
    throw new Error('Confirm the signed IPFS agreement and down payment before binding.');
  if (!external && (input.ipfsAgreementRef != null || input.ipfsConfirmed != null))
    throw new Error('The accepted quote does not use IPFS collection.');
  const carrierBillType = redirected ? 'DIRECT' : input.billType as 'AGENCY' | 'DIRECT';
  const premiumCents = integer(
    decimal(required(input.premium, 'the exact premium')),
    1,
    MONEY_MAX,
    'premium',
  );
  const setupIssues: string[] = [];
  const agencyRateUnits = quote.commissionPct == null ? undefined : integer(decimal(required(input.agencyRate, 'the agency commission percentage'),4),0,1_000_000,'agency commission rate');
  if (quote.commissionPct == null) setupIssues.push('Confirm the agency commission percentage.');
  if (quote.premium == null || premiumCents !== decimal(String(quote.premium)) || (agencyRateUnits != null && agencyRateUnits !== decimal(String(quote.commissionPct),4)))
    throw new Error('The confirmed premium and any known agency rate must match the quote. Edit and review the quote first.');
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
  if ((producerId !== servicingId || ownerWritten) && !isOwner)
    throw new Error('Only an Owner can override the original writer or designate owner-written business.');
  if (ownerWritten && !input.originalWriterId) throw new Error('Choose the owner who wrote this term.');
  const writer = producerId !== servicingId || ownerWritten
    ? await getCommunication<{userId:string; name:string; enabled:boolean}>('eligibility:'+producerId) : undefined;
  if ((producerId !== servicingId || ownerWritten) && (!writer?.data.enabled || writer.data.userId !== producerId))
    throw new Error('Choose an active original writer.');
  const commercialPlan = commercial?.data as CommercialPlan | undefined;
  const transaction = quote.renewalPolicyId ? 'RENEWAL' : 'NEW';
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
  if (!plan && !ownerWritten) setupIssues.push('Assign the original producer commission agreement.');
  if (!carrierTerms) setupIssues.push('Configure the carrier commission payment terms.');
  const at = new Date().toISOString(), today = agencyDay(at);
  let selectedCarrierTerms: CarrierCommissionTerms | undefined;
  if (carrierTerms) { try {
    selectedCarrierTerms = selectCarrierPaymentTerms(carrierTerms,{effectiveDate,lines:quote.lines.filter((v):v is string=>typeof v==='string'),billType:carrierBillType,transaction});
  } catch(error) {setupIssues.push((error as Error).message);} }
  if (selectedCarrierTerms?.arrangements?.length && (input.carrierTermsVersion !== carrierTerms!.version || input.carrierArrangementId !== selectedCarrierTerms.payment?.id))
    setupIssues.push('Review the current carrier commission payment arrangement.');
  const { arrangements: _arrangements, ...carrierSnapshotTerms } = selectedCarrierTerms ?? {};
  if (quote.renewalPolicyId) {
    const prior = await access.requireRecord('Policy', String(quote.renewalPolicyId));
    if (prior.accountId !== accountId)
      throw new Error('The renewal must refer to a policy on this account.');
  }
  const rateDate = transaction === 'RENEWAL' ? effectiveDate : today;
  const commissionAccount = await get<CommissionAccount>('ACCOUNT', accountId);

  // Catch pre-feature policies whose quote status was never updated. Follow all
  // pages; do not turn a filtered empty first page into permission to rebind.
  let cursor: Data | undefined;
  let hasPolicies = false,
    earliestKnown: string | undefined;
  for (let page = 0; ; page++) {
    if (page === 100) throw new Error('Could not finish checking existing policies.');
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
      hasPolicies = true;
      const bound = bindDay(priorPolicy.datePolicyBound);
      if (bound && (!earliestKnown || bound < earliestKnown)) earliestKnown = bound;
    }
    cursor = found.LastEvaluatedKey;
    if (!cursor) break;
  }
  let accountFirstBoundOn: string | undefined, selectedTerms: ReturnType<typeof selectCommissionTerms> | undefined;
  let historyValid = true;
  try { accountFirstBoundOn = firstBindDate(commissionAccount,today,hasPolicies,earliestKnown); }
  catch(error){ historyValid=false;setupIssues.push((error as Error).message); }
  try {
    if (ownerWritten) selectedTerms=ownerTerms(commissionAccount,rateDate);
    else if (plan) selectedTerms=selectCommissionTerms(plan,commissionAccount,rateDate,transaction,accountFirstBoundOn);
  } catch(error) { setupIssues.push((error as Error).message); }
  const firstBinding = commissionAccount?.neverBound === true && historyValid;
  const setupPending = setupIssues.length > 0;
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
  const history = external ? await quoteSourceBillingHistory(quote, initialFee) : undefined;
  const issuedNumber = typeof input.policyNumber === 'string' ? input.policyNumber.trim() : '';
  if (issuedNumber && !carrierPolicyNumber(issuedNumber, policyId))
    throw new Error('Enter the carrier policy number or leave it blank until issued.');
  const policy = {
    ...(quote.clientBillingSelected === true ? {clientBillingSelected:true} : {}),
    ...(!setupPending ? {commissionSnapshotId:policyId} : {}),
    ...(redirected ? { carrierBillToAgency: true, carrierBillType:"DIRECT" } : {}),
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
    policyNumber: issuedNumber,
    status: 'ACTIVE',
    datePolicyBound: at,
    billType: input.billType,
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
    producerName: writer?.data.name || plan?.name,
    originalWriter: {id:producerId, name:writer?.data.name || plan?.name || producerId,
      servicingId, recordedBy:access.actor, recordedAt:at},
    ...(ownerWritten ? {ownerWritten:{by:access.actor,at,reason:'Confirmed owner-written at binding.'}} : {}),
    boundAt: at,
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
  const billingGuard = bindBillingConditions(quote);
  const handoff=await newPolicyHandoff(accountId,policyId,quoteId,servicingId,at,setupPending);
  const guards: Transaction = [
    ...handoff.writes,
    ...(verifiedBinding?.checks.filter(g => !(g.ConditionCheck?.TableName === tableName('Quote') && g.ConditionCheck.Key?.id === quoteId)) ?? []),
    ...(agreement ? [agreement.write] : []),
    ...await brokerFeeBindWrites(quote,policyId,String(input.billType),initialFee?.version,ipfsAgreementRef),
    ...(history ? assertPriorIpfsBilling(history.invoices,history.loans) : []),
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
        UpdateExpression: 'SET #s = :bound, updatedAt = :at, lastWriteBy = :actor',
        ConditionExpression: 'updatedAt = :old AND #s = :status AND ' + billingGuard.expression,
        ExpressionAttributeNames: { ...billingGuard.names, '#s': 'status' },
        ExpressionAttributeValues: {
          ...billingGuard.values,
          ':bound': 'BOUND',
          ':at': at,
          ':actor': access.actor,
          ':old': quote.updatedAt,
          ':status': quote.status,
        },
      },
    },
    {
      ConditionCheck: {
        TableName: table(),
        Key: { kind: 'PLAN', id: producerId },
        ConditionExpression: plan ? '#v = :v' : 'attribute_not_exists(id)',
        ...(plan ? {ExpressionAttributeNames:{'#v':'version'},ExpressionAttributeValues:{':v':plan.version}}:{}),
      },
    },
    {
      ConditionCheck: {
        TableName: table(),
        Key: { kind: 'CARRIER', id: carrierId },
        ConditionExpression: carrierTerms ? '#v = :v' : 'attribute_not_exists(id)',
        ...(carrierTerms ? {ExpressionAttributeNames:{'#v':'version'},ExpressionAttributeValues:{':v':carrierTerms.version}}:{}),
      },
    },
    activeTeamUserCheck(producerId),
    ...(producerId !== servicingId ? [activeTeamUserCheck(servicingId)] : []),
    ...(writer ? [checkCommunication(writer)] : []),
  ];
  if (!firstBinding)
    guards.push({
      ConditionCheck: {
        TableName: table(),
        Key: { kind: 'ACCOUNT', id: accountId },
        ConditionExpression: commissionAccount ? '#v = :v' : 'attribute_not_exists(id)',
        ...(commissionAccount ? {ExpressionAttributeNames:{'#v':'version'},ExpressionAttributeValues:{':v':commissionAccount.version}}:{}),
      },
    });
  for (const [id, row] of [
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
        TableName: tableName('Account'),
        Key: { id: accountId },
        UpdateExpression:
          'SET #s = :client, convertedAt = :at, updatedAt = :at, lastWriteBy = :actor',
        ConditionExpression: 'updatedAt = :old',
        ExpressionAttributeNames: { '#s': 'stage' },
        ExpressionAttributeValues: {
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
        TableName: tableName('Account'),
        Key: { id: accountId },
        ConditionExpression: 'updatedAt = :old',
        ExpressionAttributeValues: { ':old': account.updatedAt },
      },
    });
  const policyNumber=policy.policyNumber;
  if(policyNumber){
    const claimId=`policy-number:${createHash('sha256').update(JSON.stringify([accountId,carrierId,effectiveDate,policyNumber.toUpperCase()])).digest('hex')}`;
    const claim=await getCommunication<{policyId:string}>(claimId);
    if(claim&&claim.data.policyId!==policyId)throw new Error('This carrier policy number is already assigned for the term.');
    guards.push(claim?checkCommunication(claim):putCommunication(communicationRow('POLICY_NUMBER',claimId,{accountId,policyId},{accountId})));
  }
  await commit(
    [
      { kind: setupPending ? 'PENDING_SETUP' : 'POLICY', value: {...snapshot,...(setupPending ? {status:'PENDING',issues:setupIssues,carrierBillType,lines:quote.lines,rateDate,createdAt:at} : {})} as unknown as Data & { id: string } },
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
  return { policy, account: updatedAccount, replayed: false, commissionSetupPending:setupPending };
}
