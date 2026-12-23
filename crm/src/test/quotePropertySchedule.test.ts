import {expect,it} from 'vitest';
import {normalizeQuotePropertySchedule,quotePropertyScheduleFacts,quotePropertyScheduleIssues,assertQuoteBuildingSource,type QuotePropertySchedule} from '../../../shared/quotePropertySchedule';
import {normalizeCoverageDetails,publicCoverageDetails} from '../../../shared/coverageDetails';
import {authorizedQuoteTerms} from '../../../shared/quoteAuthorization';
import {quoteExtractionStorageValues} from '../../../shared/quoteExtractionFields';
import {packageAssessment,emptyCommercialPlan} from '../../../shared/quotePackages';
import {proposalComparisonRows} from '../../../shared/proposalComparison';
export const schedule=():QuotePropertySchedule=>({reviewed:true,source:'PRIVATE SOURCE REF',page:4,blankets:[{id:'shared',label:'Building blanket',limit:'$24,000,000',deductible:'$10,000 per occurrence',windHail:'2% of TIV; $25,000 minimum'}],buildings:[{buildingId:'b1',buildingVersion:'v1',label:'Building A',address:'125 Maple Drive',blanketId:'shared',limit:'',deductible:'',windHail:''},{buildingId:'b2',buildingVersion:'v1',label:'Building B',address:'127 Maple Drive',blanketId:'shared',limit:'',deductible:'$5,000 per occurrence',windHail:''}]});
it('keeps quoted text, explicit blanket membership and building exceptions without adding shared limits',()=>{
 const s=normalizeQuotePropertySchedule(schedule())!;
 expect(quotePropertyScheduleIssues(s)).toEqual([]);
 const facts=quotePropertyScheduleFacts(s);
 expect(facts[0][1]).toContain('shared across: Building A; Building B');
 expect(facts[1][1]).toContain('$10,000 per occurrence (blanket terms)');
 expect(facts[2][1]).toContain('$5,000 per occurrence');
 expect(facts[2][1]).toContain('not an additional building limit');
 expect(JSON.stringify(facts)).not.toContain('$48,000,000');
 const projected=publicCoverageDetails({propertySchedule:s});
 expect(JSON.stringify(projected)).not.toContain('PRIVATE SOURCE');
 expect(projected.propertySchedule?.page).toBeNull();
 expect(normalizeCoverageDetails(JSON.stringify(projected)).propertySchedule?.buildings).toEqual(s.buildings);
});
it('rejects dangling, duplicate and contradictory relationships and flags incomplete reviewed terms',()=>{
 const s=schedule();s.buildings[0].blanketId='foreign';expect(()=>normalizeQuotePropertySchedule(s)).toThrow('on this quote');
 s.buildings[0].blanketId='shared';s.buildings[0].limit='$12,000,000';expect(()=>normalizeQuotePropertySchedule(s)).toThrow('Clear its separate');
 s.buildings[0].limit='';s.buildings.push({...s.buildings[0]});expect(()=>normalizeQuotePropertySchedule(s)).toThrow('each building once');
 const incomplete=schedule();incomplete.reviewed=false;incomplete.blankets[0].limit='';
 expect(quotePropertyScheduleIssues(incomplete)).toContain('Give each blanket a name and quoted shared limit');
 expect(quotePropertyScheduleIssues(incomplete).join(' ')).toContain('Confirm');
});
it('validates account, version and customer-facing building identity',()=>{
 const b=schedule().buildings[0],source={id:'b1',accountId:'a',updatedAt:'v1',label:b.label,streetAddress:b.address};
 expect(()=>assertQuoteBuildingSource(b,source,'a')).not.toThrow();
 for(const patch of [{accountId:'other'},{updatedAt:'v2'},{streetAddress:'Changed address'},{label:'Changed label'}])expect(()=>assertQuoteBuildingSource(b,{...source,...patch},'a')).toThrow('changed or is unavailable');
});
it('retains mappings on PDF revision but requires a new review and invalidates changed authorizations',()=>{
 const original={coverageDetails:{propertySchedule:schedule()},premium:42000};
 const revised=quoteExtractionStorageValues({premium:43000},original);
 const s=normalizeCoverageDetails(revised.coverageDetails).propertySchedule!;
 expect(s.buildings).toEqual(schedule().buildings);expect(s.reviewed).toBe(false);
 expect(authorizedQuoteTerms(original)).not.toBe(authorizedQuoteTerms({...original,...revised}));
 const q={id:'q',accountId:'a',status:'QUOTED',carrierId:'c',lines:['Property'],premium:43000,effectiveDate:'2027-02-01',expirationDate:'2028-02-01',coverageDetails:{propertySchedule:s}};
 expect(packageAssessment({...emptyCommercialPlan('a'),requiredLines:['Property']},{id:'o',name:'Option',quoteIds:['q']},[q],'2027-01-01',false).problems.join(' ')).toContain('Confirm the building');
 const changed=schedule();changed.buildings[1].blanketId='';changed.buildings[1].limit='$12,000,000';
 expect(authorizedQuoteTerms({coverageDetails:{propertySchedule:changed}})).not.toBe(authorizedQuoteTerms(original));
 const rows=proposalComparisonRows([{...q,carrierName:'Carrier',coverageDetails:publicCoverageDetails(original.coverageDetails)}]);
 expect(rows['Total quoted policy cost']).toBe('$43,000.00');expect(rows['Building blanket (shared limit)']).toContain('$24,000,000 shared across');
});
