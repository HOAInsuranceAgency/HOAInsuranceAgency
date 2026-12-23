// @vitest-environment node
import {expect,it} from 'vitest';
import type {PublicProposalQuote} from '../../../shared/frontBusinessDelivery';
import {assertRecommendationReviewed,clientRecommendation,draftProposalRecommendation,recommendationDeductibles,recommendationReviewInput,recommendationReviewKey} from '../../../shared/proposalRecommendation';
import type {ProposalRecommendation} from '../../../shared/proposalPreparation';
import {publicCoverageDetails} from '../../../shared/coverageDetails';
const base:PublicProposalQuote={id:'base',carrierName:'Harbor',lines:['Property'],premium:1000,brokerFee:50,passThroughCharges:[{id:'tax',kind:'TAX',description:'Tax',amountCents:1234}],effectiveDate:'2027-01-01',expirationDate:'2028-01-01',perOccurrenceDeductible:0,perUnitDeductible:5000,blanketLimit:1000000,coverageDetails:publicCoverageDetails({terms:{property:{windHail:'2% of TIV; $25,000 minimum'}}})};
const crime:PublicProposalQuote={...base,id:'crime',lines:['Crime'],premium:100,brokerFee:0,passThroughCharges:[],perOccurrenceDeductible:undefined,perUnitDeductible:undefined,blanketLimit:undefined,coverageDetails:publicCoverageDetails({terms:{crime:{deductible:'$1,000 each loss'}}})};
const alternatives=[{id:'one',name:'Balanced',quoteIds:['base']},{id:'other',name:'Other',quoteIds:['other']}];
it('drafts only selected policy facts with fees and precise deductible bases',()=>{
 const r={optionId:'one',optionalQuoteIds:['crime'],rationale:''};
 const text=draftProposalRecommendation(r,alternatives,[base,{...base,id:'other',premium:999999}],[crime]);
 expect(text).toContain('$1,162.34');expect(text).toContain('$0.00 per occurrence');expect(text).toContain('$5,000.00 per unit');expect(text).toContain('2% of TIV; $25,000 minimum');expect(text).toContain('Crime');expect(text.length).toBeLessThanOrEqual(800);expect(text).not.toMatch(/999,999|savings|best|comprehensive/);
 expect(recommendationDeductibles(crime)).toEqual(['Crime / fidelity deductible: $1,000 each loss']);
 expect(recommendationDeductibles({...crime,coverageDetails:undefined})).toEqual(['Not recorded — confirm with the carrier.']);
 expect(()=>draftProposalRecommendation(r,alternatives,[base],[])).toThrow('Refresh');
 expect(()=>draftProposalRecommendation({...r,optionalQuoteIds:[]},alternatives,[{...base,premium:null as any}],[])).toThrow('premiums');
});
it('binds review to text and selected quote terms while keeping client choice separate',async()=>{
 const r:ProposalRecommendation={optionId:'one',optionalQuoteIds:['crime'],rationale:'Reviewed advice',draftText:'Internal initial draft'};
 await expect(assertRecommendationReviewed(r,alternatives,[base],[crime])).rejects.toThrow('Review');
 r.reviewKey=await recommendationReviewKey(recommendationReviewInput(r,alternatives,[base],[crime]));
 await expect(assertRecommendationReviewed(r,alternatives,[base],[crime])).resolves.toBeUndefined();
 for(const patch of [{premium:1001},{perOccurrenceDeductible:10000},{offerExpiresAt:'2026-12-31'}])await expect(assertRecommendationReviewed(r,alternatives,[{...base,...patch}],[crime])).rejects.toThrow('Review');
 await expect(assertRecommendationReviewed({...r,rationale:'Edited'},alternatives,[base],[crime])).rejects.toThrow('Review');
 await expect(assertRecommendationReviewed({...r,optionalQuoteIds:[]},alternatives,[base],[crime])).rejects.toThrow('Review');
 expect(clientRecommendation(r)).toEqual({optionId:'one',optionalQuoteIds:['crime'],rationale:'Reviewed advice'});
 await expect(assertRecommendationReviewed(undefined,alternatives,[base],[crime])).resolves.toBeUndefined();
});
