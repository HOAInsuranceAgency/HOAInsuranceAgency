// @vitest-environment node
import {extractQuoteOffers,quotePrefill,quoteExtractionStorageValues,quoteExtractionPreviousValues} from '../../../shared/quoteExtraction';
import {it,expect} from 'vitest';
import {coverageName,programOrder,programSections,programBreakdown} from '../../../shared/proposalProgramLayout';
import {specialtyFields} from '../../../shared/coverageDetails';
import {checkReplacement,currentMarket,includedDecision,programCoverage,programSummary} from '../../../shared/proposalProgram';
import {parseProposalDecision} from '../../../shared/proposalAcceptance';
import {assembleProposalInformation,parseProposalPreparation,proposalDecisionGaps,type ProposalPreparation} from '../../../shared/proposalPreparation';
import {draftProposalRecommendation,recommendationReviewInput} from '../../../shared/proposalRecommendation';
import type {PublicProposalQuote} from '../../../shared/frontBusinessDelivery';
import type {PublishedProposal} from '../../../shared/proposalClient';

const quote=(id:string,line:string,premium:number):PublicProposalQuote=>({
  id,lines:[line],premium,carrierName:'Carrier '+id,effectiveDate:'2027-02-01',expirationDate:'2028-02-01',
});
const base=quote('base','Property',42000), crime=quote('crime','Crime',1250),directors=quote('directors','D&O',2400);
const market={...quote('market','Property',39500),perOccurrenceDeductible:25000};
const others=[crime,directors,market,quote('hidden','Umbrella',1000)];
const included=['crime','directors'];
const option={id:'pkg',name:'Property',quoteIds:['base']};
const recommendation={optionId:'pkg',optionalQuoteIds:included,rationale:'Recorded terms'};
const draft:ProposalPreparation={mailing:{mode:'PROPERTY'},expiring:[],coverageRequests:[],optionalQuoteIds:included,omittedQuoteIds:['hidden'],recommendation,program:{removableQuoteIds:['crime']}};

it('prices required and removable policies once and excludes marketing from signing and pricing',()=>{
  const info=assembleProposalInformation({name:'Test'},base,draft,[],['pkg'],[],others);
  expect(info.program?.choiceMode).toBe('POLICY_ELECTIONS');
  expect(info.coverageRequests).toEqual([]);
  expect(info.program?.marketing).toEqual([{carrier:'Carrier market',coverage:'Property',price:'$39,500.00',highlights:'$25,000.00 deductible'}]);
  expect(draftProposalRecommendation(recommendation,[option],[base],others,true)).toContain('$45,650.00');
  expect(proposalDecisionGaps(draft,others,['pkg'])).toEqual([]);
  expect(programSummary(draft,[...others].reverse())).toEqual(info.program);
  const key=(p:ProposalPreparation,q=others)=>recommendationReviewInput(recommendation,[option],[base],q,programSummary(p,q));
  expect(key(draft)).not.toEqual(key({...draft,program:{removableQuoteIds:[]}}));
  expect(key(draft)).not.toEqual(key(draft,[crime,directors,{...market,premium:39999}]));
});
it('rejects competing packages, hidden charges, mixed legacy questions and unauthorized removals',()=>{
  expect(()=>assembleProposalInformation({name:'Test'},base,draft,[],['pkg','two'])).toThrow('one program');
  expect(()=>parseProposalPreparation({...draft,program:{removableQuoteIds:['base']}})).toThrow('only included');
  expect(()=>parseProposalPreparation({...draft,recommendation:{...recommendation,optionalQuoteIds:['crime']}})).toThrow('every proposed policy');
  expect(()=>parseProposalPreparation({...draft,comparisonOnly:true})).toThrow();
  expect(()=>parseProposalPreparation({...draft,omittedQuoteIds:['crime']})).toThrow();
  expect(()=>checkReplacement({snapshot:{removalRequest:{quoteIds:['crime']}}} as PublishedProposal,included)).toThrow('requested policies');
  expect(()=>checkReplacement({snapshot:{removalRequest:{quoteIds:['crime']}}} as PublishedProposal,['directors'])).not.toThrow();
});
it('fixes all included policies for signing while leaving previously issued choices intact',()=>{
  const snapshot={singleProgram:true,packageIds:['pkg'],options:included.map(id=>({id,quoteId:id,label:id,quoted:true}))};
  const full=includedDecision('pkg',snapshot.options);
  expect(parseProposalDecision(full,snapshot)).toEqual(full);
  const changed={...full,elections:[{optionId:'crime',choice:'DECLINE'},full.elections[1]]};
  expect(()=>parseProposalDecision(changed,snapshot)).toThrow('full program');
  expect(()=>parseProposalDecision({...full,questions:'Change terms'},snapshot)).toThrow('full program');
  expect(parseProposalDecision(changed,{...snapshot,singleProgram:undefined})).toEqual(changed);
});
it('avoids displaying unavailable quotes as alternatives or implying missing coverage is included',()=>{
  const day='2026-12-21';
  expect(currentMarket({...market,offerExpiresAt:day},day)).toBe(true);
  expect(currentMarket({...market,offerExpiresAt:'2026-12-19'},day)).toBe(false);
  expect(currentMarket({...market,coverageReviewRequired:true},day)).toBe(false);
  const rows=Object.fromEntries(programCoverage([base,directors,crime]));
  expect(rows['Directors & Officers']).toContain('$2,400.00');
  expect(rows['Crime / Fidelity']).toContain('Terms not recorded');
  for(const key of ['Ordinance & Law','Sewer or Drain','Cyber'])expect(rows[key]).toBe('Not quoted in this program');
});

it('carries labeled source terms through quote review to the coverage summary without inventing a separate price',()=>{
  const extracted=extractQuoteOffers(['Total policy premium: $42000','--- page 2 ---',
    'Ordinance & Law limit: $500,000','Sewer or drain backup: $25,000','Cyber liability limit: $100,000'].join('\n'));
  const offer=extracted.offers[0];
  const values=quotePrefill(offer);
  expect(values).toMatchObject({ordinanceLaw:'$500,000',sewerDrain:'$25,000',cyber:'$100,000'});
  expect(offer.evidence.filter(e=>['cyber','ordinanceLaw','sewerDrain'].includes(e.field)).map(e=>e.page)).toEqual([2,2,2]);
  const stored=quoteExtractionStorageValues({cyber:values.cyber,ordinanceLaw:values.ordinanceLaw,sewerDrain:values.sewerDrain});
  expect(quoteExtractionPreviousValues(stored)).toMatchObject({cyber:'$100,000',ordinanceLaw:'$500,000',sewerDrain:'$25,000'});
  const rows=Object.fromEntries(programCoverage([{...base,coverageDetails:JSON.parse(String(stored.coverageDetails))}]));
  expect(rows['Ordinance & Law']).toContain('$500,000');
  expect(rows['Sewer or Drain']).toContain('$25,000');
  expect(rows.Cyber).toContain('No separate price recorded');
  expect(rows.Cyber).toContain('$100,000');
});

it('leads with property, groups optional terms and accounts for a bundled premium once',()=>{
  const bundle={...base,lines:['General Liability','Property'],glGeneralAggregate:2000000,blanketLimit:24000000,
    coverageDetails:JSON.parse(String(quoteExtractionStorageValues({flood:'Excluded',cyberExtortion:'$25,000',equipmentBreakdown:'Included'}).coverageDetails))};
  const quotes=[quote('wc','Workers Comp',950),directors,bundle,crime];
  const sections=programSections(quotes);
  expect(coverageName(bundle)).toBe('Property, General Liability');
  expect(programOrder(quotes)[0]).toEqual(bundle);
  expect(quotes[0].id).toBe('wc');
  expect(programBreakdown(quotes).reduce((sum,[,amount])=>sum+amount,0)).toBe(4660000);
  expect(sections.map(s=>s.heading)).toEqual(['Property coverage and deductibles','Optional coverages',
    'Liability and workers’ compensation','Crime and board liability']);
  expect(sections[0].tables[0].rows).toContainEqual(['Equipment breakdown','Included']);
  expect(JSON.stringify(sections[0].tables[0].rows)).not.toMatch(/earthquake|flood|cyber/i);
  expect(sections[1].tables[0].rows).toContainEqual(['Flood','Carrier base · Excluded']);
  expect(JSON.stringify(sections[1])).toContain('$25,000');
  expect(sections[2].tables[0].rows).toContainEqual(['General aggregate','$2,000,000.00']);
  expect(sections[2].tables[1].rows).toContainEqual(['Workers’ compensation','Terms not recorded']);
});
it('keeps a separate flood deductible and premium with the flood terms',()=>{
  const flood={...quote('flood','Flood',700),perOccurrenceDeductible:5000};
  expect(specialtyFields(flood.lines)).toEqual(['flood']);
  const [property,optional]=programSections([flood,base]);
  expect(JSON.stringify(property)).not.toContain('Carrier flood');
  const terms=optional.tables[0].rows.find(([name])=>name==='Flood')![1];
  expect(terms).toContain('Carrier flood · $700.00');
  expect(terms).toContain('Per-occurrence deductible: $5,000.00');
});
it('keeps the page and value of additional labeled carrier terms through quote review',()=>{
  const terms=[
    ['inflationGuard','Inflation guard','4%'],['equipmentBreakdown','Equipment breakdown','Included'],
    ['businessIncome','Business income','12 months'],['ordinanceA','Ordinance or law A','Included'],
    ['ordinanceBC','Ordinance or law B and C','$150,000'],['earthquake','Earthquake limit','$400,000'],
    ['flood','Flood coverage','Excluded'],['cyberExtortion','Cyber extortion limit','$25,000'],
    ['hiredAuto','Hired and non-owned auto liability','$1,000,000'],['productsBasis','Products and completed operations basis','Included'],
    ['workersBenefits','Workers compensation benefits','Statutory'],['employerAccident','Employers liability each accident','$500,000'],
    ['diseasePolicy','Disease policy limit','$500,000'],['diseaseEmployee','Disease each employee','$100,000'],
    ['volunteerBoard','Volunteer and board member coverage','By endorsement']
  ];
  const text=['Total policy premium: $42000','--- page 2 ---',...terms.map(([,k,v])=>k+': '+v)].join('\n');
  const offer=extractQuoteOffers(text).offers[0], values=quotePrefill(offer);
  const saved=quoteExtractionPreviousValues(quoteExtractionStorageValues(values));
  for(const [field,,value] of terms){
    expect(offer.evidence,field).toContainEqual(expect.objectContaining({field,value,page:2}));
    expect(saved[field],field).toEqual(value);
  }
});

it('permits a decline only on a rep-marked additional quote and keeps the package intact',()=>{
  const snapshot={singleProgram:true,packageIds:['pkg'],declinableQuoteIds:['crime'],
    options:included.map(id=>({id:'policy-'+id,quoteId:id,label:id,quoted:true}))};
  const decision=includedDecision('pkg',snapshot.options);
  decision.elections[0].choice='DECLINE';
  expect(parseProposalDecision(decision,snapshot)).toEqual(decision);
  decision.elections[1].choice='DECLINE';
  expect(()=>parseProposalDecision(decision,snapshot)).toThrow(/Only marked/);
  expect(()=>parseProposalDecision({...decision,packageId:'market'},snapshot)).toThrow();
  decision.elections[1].choice='UNDECIDED';
  expect(()=>parseProposalDecision(decision,snapshot)).toThrow(/Only marked/);
});
