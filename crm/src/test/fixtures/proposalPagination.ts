import {addComparisonExamples} from '../../../scripts/integrated-preview/comparisonExamples';
import {emptyCommercialPlan} from '../../../../shared/quotePackages';
import {defaultProposalPreparation,assembleProposalInformation,proposalRequestOptions} from '../../../../shared/proposalPreparation';
import {draftProposalRecommendation,recommendationReviewInput,recommendationReviewKey} from '../../../../shared/proposalRecommendation';
import {DEFAULT_PROPOSAL_TEMPLATE} from '../../../../shared/proposalDesign';
import {acceptanceWording,ACCEPTANCE_WORDING_VERSION,type ProposalSignedRecord} from '../../../../shared/proposalAcceptance';
import type {PublicProposalQuote} from '../../../../shared/frontBusinessDelivery';
import type {BusinessProposalInput} from '../../../amplify/functions/communications/businessProposalPdf';
import type {SignedRecordProposal} from '../../../amplify/functions/proposal-client/renderRecordPdf';

/** Reproduces the three-option, nine-review-question local workflow with no browser state. */
export async function proposalPaginationFixture(){
  const imported:PublicProposalQuote={id:'imported',carrierName:'Harbor Mutual (fictional)',lines:['Commercial Property','General Liability'],premium:45000,billType:'DIRECT',effectiveDate:'2027-02-01',expirationDate:'2028-02-01',offerExpiresAt:'2027-01-15',blanketLimit:24000000,perOccurrenceDeductible:15000,coinsurancePct:80,glClaimsMade:false,glAggregateAppliesTo:'POLICY',coverageDetails:{quoteReference:'FICTIONAL-PROP-2027',program:'',revisionDate:'',terms:{property:{windHail:'2% of TIV, minimum $25000'}},endorsements:[],requirements:[]}};
  const rows:Record<string,any>[]=[];const plan=emptyCommercialPlan('demo');addComparisonExamples(rows,plan);
  const carriers:Record<string,string>={'market-one':'Harbor Mutual (fictional)','market-two':'Northfield Specialty (fictional)','market-three':'Coastal Markets (fictional)'};
  const mapped=rows.map(q=>({...q,carrierName:carriers[q.carrierId]})) as PublicProposalQuote[];
  const quotes=[...mapped.filter(q=>q.lines.includes('Property')),imported],optionalQuotes=mapped.filter(q=>!q.lines.includes('Property'));
  const alternatives=[...plan.options.map(({id,name,quoteIds})=>({id,name,quoteIds})),{id:'package',name:'Property and liability package',quoteIds:['imported']}];
  const account={name:'Maple Grove Condominium Association (fictional)',address:'125 Maple Drive',city:'Worcester',state:'MA',zip:'01608'};
  const preparation=defaultProposalPreparation();preparation.mailing={mode:'PROPERTY'};preparation.optionalQuoteIds=optionalQuotes.map(q=>q.id);preparation.recommendation={optionId:'package',optionalQuoteIds:['compare-crime'],rationale:''};
  preparation.recommendation.rationale=draftProposalRecommendation(preparation.recommendation,alternatives,quotes,optionalQuotes);
  preparation.recommendation.reviewKey=await recommendationReviewKey(recommendationReviewInput(preparation.recommendation,alternatives,quotes,optionalQuotes));
  const prior={source:'PRIOR_CARRIER' as const,id:'prior',updatedAt:'2026-12-14T12:00:00Z',carrierName:'Prior Mutual (fictional)',lineOfBusiness:'Property, General Liability',premium:40000,effectiveDate:'2026-02-01',expirationDate:'2027-02-01'};
  preparation.expiring=[{...prior,annualPremium:40000,scope:'Annual property and general liability premium, excluding fees; compare limits and deductibles separately.',optionIds:alternatives.map(a=>a.id)}];
  const information=assembleProposalInformation(account,imported,preparation,[prior],alternatives.map(a=>a.id));
  const reference='HOA-LOCAL-PAGINATION',at='2026-12-14T15:00:00Z';
  const input:BusinessProposalInput={account,packageName:'Coverage options for your association',requiredLines:['Property','General Liability'],quotes,optionalQuotes,alternatives,information,reference,preparedAt:at,design:{template:DEFAULT_PROPOSAL_TEMPLATE,templateVersion:0,version:1,customization:{personalMessage:'',sections:['aboutAgency','nextSteps'],preparation},contact:{name:'Alex Sales (fictional)',email:'alex@example.invalid',phone:'508-233-2261',source:'ASSIGNED_REP'}}};
  const proposal:SignedRecordProposal={accountName:account.name,packageName:input.packageName,quotes,optionalQuotes,alternatives,information,wording:acceptanceWording({association:account.name,reference,version:1,date:'December 14, 2026',agency:'HOA Insurance Agency'}),snapshot:{reference,version:1,requestedEffectiveAt:'2027-02-01T05:01:00Z',requestedTimezone:'America/New_York',signers:[{id:'signer',email:'board-demo@example.invalid',authorityBasis:'Board president - fictional test'}],options:[...optionalQuotes.map(q=>({id:q.id,quoteId:q.id,label:q.lines.join(', '),quoted:true})),...proposalRequestOptions(preparation)]}};
  const record:ProposalSignedRecord={proposalId:'local-pagination',proposalVersion:1,sourceFingerprint:'FICTIONAL-LOCAL-TEST',signerId:'signer',intent:'ACKNOWLEDGMENT',decision:{packageId:'package',elections:proposal.snapshot.options.map(o=>({optionId:o.id,choice:o.id==='compare-crime'?'SELECT':'DECLINE'})),questions:''},signedAt:at,name:'Jordan Ellis (fictional)',title:'Board president - fictional test',authorityConfirmed:true,method:'EMAIL_CODE',verifiedAt:at,electronicConsentAt:at,wordingVersion:ACCEPTANCE_WORDING_VERSION,signature:{kind:'TYPED',text:'Jordan Ellis (fictional)'},audit:{schemaVersion:'1',recordId:'LOCAL-PAGINATION-TEST',documentSha256:'',recordSha256:'',documentAccessedAt:at,signatureAdoptedAt:at}};
  return {input,proposal,record};
}
