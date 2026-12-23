import { accountRelations } from './accountRelations';
import {currentMarket} from '../../../../shared/proposalProgram';
import {agencyDay} from '../../../../shared/agencyTime';
import {proposalSources} from './proposalSources';
import { assembleProposalInformation, expiringPremiumCents } from '../../../../shared/proposalPreparation';
import { expiringCandidates, buildingCandidates, proposalCarriers, proposalQuoteReady } from './proposalPreparation';
import type { ProposalFormData } from '../../../../shared/proposalFormData';
import { clientChargeBreakdown, clientChargeTotals } from '../../../../shared/clientCharges';
import { quotePaymentInstructions } from '../../../../shared/quotePaymentInstructions';
import { deliveryId, projectProposalQuote } from './businessDeliverySources';
import { loadProposalComparison } from './proposalComparison';
import { readProposalDesign } from './proposalDesign';
import { readCompleteModels } from './completeReads';

/** Called only through the account-authorized communicationRead boundary. */
export async function proposalFormData(input: Record<string, unknown>): Promise<{ formData: ProposalFormData }> {
  const accountId = deliveryId(input.accountId, 'account'), optionId = deliveryId(input.optionId, 'package');
  const { source, alternatives } = await loadProposalComparison(accountId, optionId, input.alternativeOptionIds);
  const { design } = await readProposalDesign(accountId, optionId);
  const related = await accountRelations(accountId);
  const [priors, buildings,sources] = await Promise.all([expiringCandidates(accountId, related),buildingCandidates(accountId, related),proposalSources(accountId)]);
  const quotes = await readCompleteModels(nextToken => related.quotes({ nextToken, limit: 100 }),'relations','Could not load optional quotes.');
  if(source.account.id!==accountId || quotes.some(q=>q.accountId!==accountId))throw new Error('Proposal information must belong to this account.');
  const additions = quotes.filter(q => !source.quotes.some(base=>base.id===q.id) &&
    ['QUOTED','PRESENTED'].includes(q.status) && !q.ipfsRegisteredPolicyId);
  const carriers = await proposalCarriers(additions.map(q=>q.carrierId));
  const today = agencyDay(new Date());
  const optionalCandidates = additions.map(q => {
    const carrierName = carriers.get(q.carrierId ?? '')?.name ?? 'Carrier not recorded';
    const ready = currentMarket(q,today) && proposalQuoteReady(q,accountId,today);
    return {
      id:q.id, carrierName, currentMarket:ready,
      ...(ready ? {quote:projectProposalQuote(q,carrierName)} : {}),
      lines:(q.lines??[]).filter((line):line is string=>!!line?.trim()), premium:q.premium??null,
      effectiveDate:q.effectiveDate??null, expirationDate:q.expirationDate??null,
    };
  });
  const preparation=design.customization?.preparation;
  const account = source.account;
  let expiringTotal:number|null=null;
  const comparisonGaps:{field:string;message:string}[]=[];
  if(preparation?.expiring.length){try{const info=assembleProposalInformation(account,source.quotes[0],preparation,priors,alternatives.map(a=>a.id),buildings);expiringTotal=expiringPremiumCents(info,optionId);}catch(error){comparisonGaps.push({field:'expiringTotal',message:error instanceof Error?error.message:'Review the expiring-policy comparison.'});}}

  return { formData: {
    accountId,sources,
    information: {
      firstNamedInsured: account.legalName?.trim() || account.name,
      propertyAddress: { address: account.address ?? null, city: account.city ?? null, state: account.state ?? null, zip: account.zip ?? null },
      mailingAddress: preparation?.mailing.mode==='OTHER'||preparation?.mailing.mode==='MANAGER'?preparation.mailing.address!:preparation?.mailing.mode==='PROPERTY'?{address:account.address??'',city:account.city??'',state:account.state??'',zip:account.zip??''}:null,
      effectiveDate: source.quotes[0].effectiveDate,
      expirationDate: source.quotes[0].expirationDate,
    },
    representative: design.contact,
    alternatives: alternatives.map(option => {
      const quotes = option.quoteIds.map(id => {
        const quote = source.quotes.find(q => q.id === id);
        if (!quote) throw new Error('A proposal alternative is missing a reviewed quote.');
        return quote;
      });
      return { id: option.id, name: option.name,
        policies: quotes.map(quote => ({ quote, charges: clientChargeBreakdown(quote), paymentInstructions: quotePaymentInstructions(quote) })),
        charges: clientChargeTotals(quotes),
      };
    }),
    buildingCandidates: buildings,
    expiringCandidates: priors,
    optionalCandidates,
    expiringTotal,
    gaps: [...comparisonGaps,
      ...(!preparation || preparation.mailing.mode==='UNCONFIRMED'?[{field:'information.mailingAddress',message:'Confirm the mailing address before sharing the proposal.'}]:[]),
      ...(!preparation?.expiring.length?[{field:'expiringTotal',message:'No reviewed expiring-policy comparison. Missing values remain unknown.'}]:[]),
    ],
  } };
}
