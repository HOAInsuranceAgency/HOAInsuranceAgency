// @vitest-environment node
import {expect,it} from 'vitest';
import {extractQuoteOffers,quotePrefill,reviewedQuoteOffer,validateQuoteExtractionValues,quoteExtractionStorageValues} from '../../../shared/quoteExtraction';
import {applyQuoteExtraCandidates,quoteIdentityPrefill} from '../../../shared/quoteExtractionExtras';
const base={carrierId:'c',lines:['Commercial Property'],premium:'12000',effectiveDate:'2027-01-01',expirationDate:'2028-01-01'};
const source=`Option 1 - Combined
Carrier: Harbor Mutual
Coverage lines: Commercial Property; General Liability
Revision date: December 14, 2026
Premium: $12000
Policy period: 01/01/2027 to 01/01/2028
Minimum earned premium: 25%
Valuation: Extended replacement cost
GL coverage form: Claims-made
GL aggregate applies to: Per location
Carrier conditions:
No flat cancellation.
Inspection required before binding.
--- page 2 ---
Carrier fee: $250
Surplus lines tax: $360
Commission: 15%
Broker fee: $500
Binding requirement: Signed application due before binding
Included endorsement: CG 20 26 | 04/13 | Additional insured
Exclusion: Asbestos
Building 1: 125 Maple Drive; limit $10,000,000; deductible $5,000
Building 2: 127 Maple Drive; shared blanket B1; wind/hail 2% of TIV
Option 2 - Other
Premium: $14000`;
it('prefills supported quote fields, exact carrier identity and coverage lines with evidence',()=>{
 const offer=extractQuoteOffers(source).offers[0],values=quotePrefill(offer);
 expect(values).toMatchObject({revisionDate:'2026-12-14',minimumEarnedPremiumPct:'25',replacementCostType:'ERC',glClaimsMade:'true',glAggregateAppliesTo:'LOCATION',clientConditions:'No flat cancellation.\nInspection required before binding.'});
 expect(quoteIdentityPrefill(offer,[{id:'c',name:'Harbor Mutual'}],['Commercial Property','General Liability'])).toEqual({carrierId:'c',lines:['Commercial Property','General Liability']});
 const fields=quoteExtractionStorageValues(validateQuoteExtractionValues({...values,carrierId:'c',lines:base.lines}));
 expect(fields).toMatchObject({glClaimsMade:true,glAggregateAppliesTo:'LOCATION',replacementCostType:'ERC',minimumEarnedPremiumPct:25});
 const details=JSON.parse(String(fields.coverageDetails));expect(details.revisionDate).toBe('2026-12-14');expect(details.terms.property.schedule).toContain('shared blanket B1');expect(details).not.toHaveProperty('propertySchedule');
 expect(offer.evidence.find(e=>e.field==='propertySchedule')).toMatchObject({page:2});
});
it('does not choose similar or ambiguous carrier names or leak identity into another offer',()=>{
 const offers=extractQuoteOffers(source).offers;
 expect(quoteIdentityPrefill(offers[0],[{id:'c',name:'Harbor Mutual Insurance'}],[]).carrierId).toBe('');
 expect(quoteIdentityPrefill(offers[0],[{id:'a',name:'Harbor Mutual'},{id:'b',name:'HARBOR MUTUAL'}],[]).carrierId).toBe('');
 expect(quoteIdentityPrefill(offers[1],[{id:'c',name:'Harbor Mutual'}],[])).toEqual({carrierId:'',lines:[]});
});
it('only adds explicitly selected source fees, forms and open requirements; never internal financial setup',()=>{
 const offer=extractQuoteOffers(source).offers[0],c=offer.extraCandidates!;
 expect(c).toHaveLength(5);expect(c.every(c=>c.page===2)).toBe(true);
 const fields=quoteExtractionStorageValues(validateQuoteExtractionValues(base));
 expect(applyQuoteExtraCandidates(fields,c,[])).not.toHaveProperty('passThroughCharges');
 const saved=applyQuoteExtraCandidates(fields,c,c.map(c=>c.id));
 expect(JSON.parse(String(saved.passThroughCharges))).toMatchObject([{amountCents:25000,kind:'CARRIER_FEE'},{amountCents:36000,kind:'SURPLUS_LINES'}]);
 expect(saved.premium).toBe(12000);expect(saved).not.toHaveProperty('commissionPct');expect(saved).not.toHaveProperty('brokerFee');
 expect(JSON.parse(String(saved.coverageDetails))).toMatchObject({endorsements:[{form:'CG 20 26',edition:'04/13',status:'INCLUDED',page:2},{title:'Asbestos',status:'EXCLUDED'}],requirements:[{description:'Signed application due before binding',status:'OPEN',dueDate:'',responsibleParty:''}]});
 expect(()=>applyQuoteExtraCandidates(fields,c,['invented'])).toThrow('belonging');
 expect(()=>applyQuoteExtraCandidates(fields,c,[c[0].id,c[0].id])).toThrow('Review');
});
it('preserves existing extras and rejects contradictory replacement terms without duplicate charges',()=>{
 const c=extractQuoteOffers(source).offers[0].extraCandidates!,fields=quoteExtractionStorageValues(validateQuoteExtractionValues(base));
 const saved=applyQuoteExtraCandidates(fields,c,c.map(c=>c.id));
 const again=applyQuoteExtraCandidates(saved,c,c.map(c=>c.id),saved);expect(JSON.parse(String(again.passThroughCharges))).toHaveLength(2);
 expect(()=>applyQuoteExtraCandidates(saved,[{...c[0],amountCents:26000}],[c[0].id],saved)).toThrow('charge changed');
 expect(()=>applyQuoteExtraCandidates(saved,[{...c[3],status:'EXCLUDED'}],[c[3].id],saved)).toThrow('endorsement changed');
});
it('isolates extras to selected components and the correct offer',()=>{
 const {offers}=extractQuoteOffers('Option 1\nPremium: $100\nCoverage part: Liability\nCarrier fee: $10\nOption 2\nCarrier fee: $20');
 expect(reviewedQuoteOffer(offers,'offer-1').extraCandidates).toEqual([]);
 const selected=reviewedQuoteOffer(offers,'offer-1',['offer-2']);expect(selected.extraCandidates).toHaveLength(1);
 expect(()=>applyQuoteExtraCandidates({},selected.extraCandidates!,[offers[2].extraCandidates![0].id])).toThrow('belonging');
});
it('reads sections without losing exclusion or requirement text and keeps unknown form status unconfirmed',()=>{
 const {offers}=extractQuoteOffers('Subjectivities\nSigned statement of values\nNo losses before inception\n\nForms and endorsements\nCG 00 01 | 04/13 | Commercial general liability coverage form\n\nExclusions\nLead paint\n\nPremium: $1000');
 expect(offers[0].extraCandidates).toMatchObject([{kind:'REQUIREMENT',label:'Signed statement of values'},{kind:'REQUIREMENT',label:'No losses before inception'},{kind:'ENDORSEMENT',form:'CG 00 01',status:'CONFIRM'},{kind:'ENDORSEMENT',status:'EXCLUDED'}]);
 expect(quotePrefill(offers[0]).premium).toBe('1000');
});
it('never promotes TIV or building value to a blanket or another coverage aggregate to GL',()=>{
 const offer=extractQuoteOffers('TIV: $24000000\nBuilding limit: $10000000\nUmbrella\nGeneral aggregate: $5000000\nDirectors & Officers\nAggregate: $2000000').offers[0];
 expect(quotePrefill(offer)).toMatchObject({blanketLimit:'',glGeneralAggregate:''});
 expect(quotePrefill(offer).propertySchedule).toContain('TIV: $24000000');
});
it('validates new field choices, percentages and lengths and never overwrites omitted prior values',()=>{
 expect(()=>validateQuoteExtractionValues({...base,minimumEarnedPremiumPct:'101'})).toThrow('Minimum');
 expect(()=>validateQuoteExtractionValues({...base,replacementCostType:'ACV'})).toThrow('valuation');
 expect(()=>validateQuoteExtractionValues({...base,glClaimsMade:'yes'})).toThrow('form');
 expect(quoteExtractionStorageValues(validateQuoteExtractionValues({...base,glClaimsMade:'false'})).glClaimsMade).toBe(false);
 expect(quoteExtractionStorageValues({}, {coverageDetails:{revisionDate:'2026-12-01'}}).coverageDetails).toContain('2026-12-01');
});
it('does not borrow section headings as stacked values or guess multi-option table amounts',()=>{
 const {offers}=extractQuoteOffers('Quote reference\nGeneral Liability\nPremium | $1000 | $2000\nValuation: Actual cash value');
 expect(quotePrefill(offers[0])).toMatchObject({quoteReference:'',premium:'',replacementCostType:''});expect(offers[0].warnings.length).toBeGreaterThan(0);
});

it('maps explicit requirement dates and responsible parties, preserving ambiguous wording for review',()=>{
 const offer=extractQuoteOffers('Binding requirement: Signed application | Due: 01/15/2027 | Responsible: Insured\nBinding requirement: Loss runs | Due: before binding').offers[0];
 expect(offer.extraCandidates).toMatchObject([{label:'Signed application',dueDate:'2027-01-15',responsibleParty:'Insured'},{label:'Loss runs | Due: before binding'}]);
 const saved=applyQuoteExtraCandidates({},offer.extraCandidates!,offer.extraCandidates!.map(c=>c.id));expect(JSON.parse(String(saved.coverageDetails)).requirements[0]).toMatchObject({dueDate:'2027-01-15',responsibleParty:'Insured',status:'OPEN'});
});

it('flags percentage fees and ambiguous agency charges without inventing payable amounts',()=>{
 const offer=extractQuoteOffers('Tax: 3% of premium\nAdministrative fee: $100 (agency or carrier to confirm)').offers[0];
 expect(offer.extraCandidates??[]).toHaveLength(0);expect(offer.warnings).toHaveLength(2);expect(offer.warnings.join()).toContain('page 1');
});
