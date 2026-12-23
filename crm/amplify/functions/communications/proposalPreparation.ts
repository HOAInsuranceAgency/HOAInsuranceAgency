import { proposalTable } from './proposalTables';
import {proposalSourceChecks} from './proposalSources';
import { projectProposalBuildings, PROPOSAL_BUILDING_FIELDS } from '../../../../shared/proposalBuildings';
import { requireProposalDecisions, assembleProposalInformation, type ExpiringCandidate, type ProposalPreparation } from '../../../../shared/proposalPreparation';
import { emptyCommercialPlan, packageAssessment } from '../../../../shared/quotePackages';
import { agencyDay } from '../../../../shared/agencyTime';
import { dataClient } from './data';
import { readCompleteModels } from './completeReads';
import { currentMarket } from '../../../../shared/proposalProgram';
import { quoteSourceFields, deliveryId, projectProposalQuote, type DeliverySource } from './businessDeliverySources';
import { materialQuote } from '../proposal-client/store';
import type { Write } from './store';

export async function buildingCandidates(accountId: string) {
  const client = await dataClient();
  const records = await readCompleteModels(nextToken => client.models.Building.list({filter:{accountId:{eq:accountId}},nextToken,limit:100,selectionSet:[...PROPOSAL_BUILDING_FIELDS]}),'relations','Could not load the complete building schedule. Refresh before reviewing the proposal.');
  return projectProposalBuildings(records,accountId);
}
export async function expiringCandidates(accountId: string): Promise<ExpiringCandidate[]> {
  const client = await dataClient();
  const [priors, policies] = await Promise.all([
    readCompleteModels(nextToken => client.models.PriorCarrier.list({ filter: { accountId: { eq: accountId } }, nextToken, limit: 100,
      selectionSet: ['id','accountId','updatedAt','carrierName','lineOfBusiness','premium','effectiveDate','expirationDate'] }), 'relations', 'Could not load all expiring coverage. Refresh before reviewing the premium comparison.'),
    readCompleteModels(nextToken => client.models.Policy.list({ filter: { accountId: { eq: accountId } }, nextToken, limit: 100,
      selectionSet: ['id','accountId','updatedAt','carrierId','lines','premium','effectiveDate','expirationDate'] }), 'relations', 'Could not load all expiring policies.'),
  ]);
  if ([...priors,...policies].some(p => p.accountId !== accountId)) throw new Error('Proposal information must belong to this account.');
  const carrierNames = new Map<string,string>();
  for (const id of new Set(policies.map(p => p.carrierId).filter((id): id is string => !!id))) {
    const result = await client.models.Carrier.get({id});
    if (result.errors?.length || !result.data) throw new Error('Could not verify an expiring policy carrier.');
    carrierNames.set(id,result.data.name);
  }
  return [...priors.map(p => ({ source: 'PRIOR_CARRIER' as const, id:p.id, updatedAt:p.updatedAt, carrierName:p.carrierName ?? null, lineOfBusiness:p.lineOfBusiness ?? null, premium:p.premium ?? null, effectiveDate:p.effectiveDate ?? null, expirationDate:p.expirationDate ?? null })),
    ...policies.map(p => ({ source:'POLICY' as const, id:p.id, updatedAt:p.updatedAt, carrierName:carrierNames.get(p.carrierId ?? '') ?? null, lineOfBusiness:p.lines?.filter(Boolean).join(', ') || null, premium:p.premium ?? null, effectiveDate:p.effectiveDate ?? null, expirationDate:p.expirationDate ?? null }))];
}
export async function resolveProposalInformation(source: DeliverySource, preparation: ProposalPreparation | undefined, optionIds: string[]) {
  if (!preparation) return { information: undefined, checks: [] as Write[] };
  const client = await dataClient();
  const accountId=source.account.id;
  const available=await readCompleteModels(nextToken=>client.models.Quote.list({
    filter:{accountId:{eq:accountId}},nextToken,limit:100,
    selectionSet:quoteSourceFields,
  }),'relations','Could not verify available proposal additions.');
  if(available.some(q=>q.accountId!==accountId)) throw new Error('Proposal information must belong to this account.');
  const candidatesForProgram=available.filter(q=>!source.quotes.some(b=>b.id===q.id)&&['QUOTED','PRESENTED'].includes(q.status)&&!q.ipfsRegisteredPolicyId);
  requireProposalDecisions(preparation,candidatesForProgram,optionIds);
  const marketChecks: Write[]=[];
  const markets=[];
  if(preparation.program){
    const seen=new Set(source.versions.filter(v=>v.model==='CARRIER').map(v=>v.id));
    const excluded=new Set([...preparation.optionalQuoteIds,...preparation.omittedQuoteIds??[]]);
    const today=agencyDay(new Date());
    for(const q of candidatesForProgram){
      if(excluded.has(q.id)||!currentMarket(q,today))continue;
      const result=q.carrierId?await client.models.Carrier.get({id:q.carrierId}):undefined;
      const carrier=result?.data;
      if(!carrier||result?.errors?.length)throw new Error('Refresh Alternative Marketing and verify the carrier.');
      markets.push(projectProposalQuote(q,carrier.name));
      marketChecks.push({ConditionCheck:{TableName:process.env.QUOTE_TABLE!,Key:{id:q.id},ConditionExpression:'updatedAt = :at',ExpressionAttributeValues:{':at':q.updatedAt}}});
      // The program loader owns all carrier checks for included policies.
      if(!seen.has(carrier.id)&&!candidatesForProgram.some(c=>preparation.optionalQuoteIds.includes(c.id)&&c.carrierId===carrier.id)){
        seen.add(carrier.id);
        marketChecks.push({ConditionCheck:{TableName:process.env.CARRIER_TABLE!,Key:{id:carrier.id},ConditionExpression:'updatedAt = :at',ExpressionAttributeValues:{':at':carrier.updatedAt}}});
      }
    }
  }
  const candidates = preparation.expiring.length ? await expiringCandidates(source.account.id) : [];
  const buildings = preparation.buildingSchedule?.length ? await buildingCandidates(source.account.id) : [];
  const information = assembleProposalInformation(source.account, source.quotes[0], preparation, candidates, optionIds, buildings, markets);
  const checks: Write[] = information.expiring.map(p => ({ ConditionCheck: { TableName: p.source === 'POLICY' ? proposalTable('Policy') : proposalTable('PriorCarrier'), Key:{id:p.id}, ConditionExpression:'updatedAt = :at', ExpressionAttributeValues:{':at':p.updatedAt} } }));
  checks.push(...marketChecks);
  checks.push(...(information.buildings ?? []).map(b => ({ConditionCheck:{TableName:proposalTable('Building'),Key:{id:b.id},ConditionExpression:'updatedAt = :at AND accountId = :account',ExpressionAttributeValues:{':at':b.updatedAt,':account':source.account.id}}})));
  checks.push(...await proposalSourceChecks(accountId,preparation,source.quotes.map(q=>q.id)));
  return { information, checks };
}
/** Identical validation/projection for staff preview and published client documents. */
export async function loadOptionalProposalQuotes(source: DeliverySource, value: unknown) {
  const ids = value ?? [];
  if (!Array.isArray(ids) || ids.length > 12 || new Set(ids).size !== ids.length) throw new Error('Choose up to 12 distinct optional quotes.');
  const client = await dataClient(), optionalQuotes = [], checks: Write[] = [], materialTerms: Record<string,string> = {};
  const checkedCarriers = new Set(source.versions.filter(v => v.model === 'CARRIER').map(v => v.id));
  for (const value of ids) {
    const id = deliveryId(value,'optional quote');
    if (source.quotes.some(q => q.id === id)) throw new Error('A base quote cannot also be optional.');
    const result = await client.models.Quote.get({id}), q = result.data;
    if (result.errors?.length || !q || q.accountId !== source.account.id || !['QUOTED','PRESENTED'].includes(q.status) || q.ipfsRegisteredPolicyId) throw new Error('Choose an open optional quote on this account.');
    const assessment = packageAssessment({...emptyCommercialPlan(source.account.id),requiredLines:(q.lines ?? []).filter((v):v is string=>!!v)}, {id:'optional',name:'Optional',quoteIds:[id]}, [q], agencyDay(new Date()), false);
    if (!assessment.complete || q.effectiveDate !== source.quotes[0].effectiveDate || q.expirationDate !== source.quotes[0].expirationDate) throw new Error('Review the optional quote’s costs, coverages and matching policy term.');
    const resultCarrier = q.carrierId ? await client.models.Carrier.get({id:q.carrierId}) : undefined, carrier = resultCarrier?.data;
    if (!carrier || resultCarrier?.errors?.length) throw new Error('The optional carrier could not be verified.');
    optionalQuotes.push(projectProposalQuote(q,carrier.name)); materialTerms[id] = materialQuote(q);
    if (!checkedCarriers.has(carrier.id)) { checkedCarriers.add(carrier.id); checks.push({ConditionCheck:{TableName:process.env.CARRIER_TABLE!,Key:{id:carrier.id},ConditionExpression:'updatedAt = :at',ExpressionAttributeValues:{':at':carrier.updatedAt}}}); }
    checks.push({ConditionCheck:{TableName:process.env.QUOTE_TABLE!,Key:{id},ConditionExpression:'updatedAt = :at',ExpressionAttributeValues:{':at':q.updatedAt}}});
  }
  return { optionalQuotes, checks, materialTerms };
}
