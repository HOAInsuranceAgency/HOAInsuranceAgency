import { expect, it } from 'vitest';
import { proposalMappingReview } from '../../../shared/proposalMappingReview';
import { defaultProposalPreparation } from '../../../shared/proposalPreparation';
import type { ProposalFormData } from '../../../shared/proposalFormData';
import { clientChargeBreakdown } from '../../../shared/clientCharges';

function fixture(){
  const quote={id:'q',carrierName:'Carrier',lines:['Property','General Liability'],premium:1000,billType:'DIRECT' as const,effectiveDate:'2027-01-01',expirationDate:'2028-01-01',blanketLimit:1000000,perOccurrenceDeductible:0,glEachOccurrence:1000000,glGeneralAggregate:2000000,offerExpiresAt:'2026-12-30'};
  const charges=clientChargeBreakdown(quote);
  const data:ProposalFormData={accountId:'a',information:{firstNamedInsured:'Association',propertyAddress:{address:'1 Main',city:'Boston',state:'MA',zip:'02101'},mailingAddress:null,effectiveDate:quote.effectiveDate,expirationDate:quote.expirationDate},representative:{name:'Rep',email:'rep@example.invalid',phone:'555',source:'ASSIGNED_REP'},alternatives:[{id:'o',name:'Option',policies:[{quote,charges,paymentInstructions:''}],charges}],expiringCandidates:[],optionalCandidates:[],expiringTotal:null,gaps:[{field:'information.mailingAddress',message:'stale saved gap'}]};
  return {data,draft:defaultProposalPreparation(),quote};
}
it('uses current mailing choices rather than stale saved gaps and treats zero deductibles as recorded',()=>{
  const {data,draft}=fixture();
  expect(proposalMappingReview(data,draft).map(i=>i.id)).toEqual(['mailing','prior','recommendation']);
  draft.mailing={mode:'PROPERTY'};
  expect(proposalMappingReview(data,draft).map(i=>i.id)).toEqual(['prior','recommendation']);
  draft.mailing={mode:'OTHER',address:{address:'',city:'Boston',state:'MA',zip:'02101'}};
  expect(proposalMappingReview(data,draft).find(i=>i.id==='mailing')?.message).toContain('Complete');
});
it('deduplicates shared quote gaps without declaring missing terms excluded',()=>{
  const {data,draft,quote}=fixture();delete (quote as Partial<typeof quote>).offerExpiresAt;delete (quote as Partial<typeof quote>).glGeneralAggregate;
  data.alternatives.push({...data.alternatives[0],id:'o2'});
  const issues=proposalMappingReview(data,draft).filter(i=>i.id.startsWith('quote:'));
  expect(issues).toHaveLength(1);expect(issues[0].message).toContain('offer expiration');expect(issues[0].message).toContain('GL occurrence / aggregate');
});
it('flags stale comparison sources and missing or incompatible selected optional quotes',()=>{
  const {data,draft}=fixture();draft.expiring=[{source:'POLICY',id:'p',updatedAt:'v1',annualPremium:900,scope:'Annual property',optionIds:['o']}];draft.optionalQuoteIds=['missing','different'];
  data.optionalCandidates=[{id:'different',carrierName:'Other',lines:['Crime'],premium:500,effectiveDate:'2027-01-01',expirationDate:'2030-01-01'}];
  expect(proposalMappingReview(data,draft).map(i=>i.id)).toEqual(['mailing','prior:POLICY:p','recommendation','optional:missing','optional:different']);
  data.expiringCandidates=[{source:'POLICY',id:'p',updatedAt:'v1',carrierName:'Old',lineOfBusiness:'Property',premium:900,effectiveDate:'2026-01-01',expirationDate:'2027-01-01'}];
  expect(proposalMappingReview(data,draft).some(i=>i.id.startsWith('prior:'))).toBe(false);
});

it('recognizes explicit scheduled limits and deductibles and flags a changed building source',async()=>{
 const {projectProposalBuildings}=await import('../../../shared/proposalBuildings');
 const {publicCoverageDetails}=await import('../../../shared/coverageDetails');
 const {data,draft,quote}=fixture();delete (quote as Partial<typeof quote>).blanketLimit;delete (quote as Partial<typeof quote>).perOccurrenceDeductible;
 data.buildingCandidates=projectProposalBuildings([{id:'b',accountId:'a',updatedAt:'v1',label:'Building A',streetAddress:'1 Main'}],'a');
 data.alternatives[0].policies[0].quote.coverageDetails=publicCoverageDetails({propertySchedule:{reviewed:true,source:'',page:null,blankets:[],buildings:[{buildingId:'b',buildingVersion:'v1',label:'Building A',address:'1 Main',blanketId:'',limit:'$1,000,000',deductible:'$0 per occurrence',windHail:''}]}});
 expect(proposalMappingReview(data,draft).filter(i=>i.id.startsWith('quote:')||i.id.startsWith('schedule'))).toEqual([]);
 data.buildingCandidates[0].updatedAt='v2';
 expect(proposalMappingReview(data,draft).some(i=>i.id==='schedule-building:q:b')).toBe(true);
});
