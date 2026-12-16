import {packageTerms,type CommercialPlan} from '../../../shared/quotePackages';
type Row=Record<string,any>;
/** Add examples once without rewriting any existing quote, package or signature. */
export function addComparisonExamples(quotes:Row[],plan:CommercialPlan){
 const at=new Date().toISOString();
 const common={accountId:'demo',status:'QUOTED',lines:['Property','General Liability'],brokerFee:0,billType:'AGENCY',clientBillingSelected:true,effectiveDate:'2027-02-01',expirationDate:'2028-02-01',offerExpiresAt:'2027-01-15',blanketLimit:24000000,glEachOccurrence:1000000,glGeneralAggregate:2000000,commissionPct:null,createdAt:at,updatedAt:at};
 const details=(ref:string,terms:Row)=>({quoteReference:ref,program:'Fictional comparison example',revisionDate:'',terms,endorsements:[],requirements:[]});
 const seeds:Row[]=[
  {...common,id:'compare-northfield',carrierId:'market-two',premium:39500,perOccurrenceDeductible:25000,coverageDetails:details('LOCAL-MG-VALUE',{property:{causesOfLoss:'Special form',windHail:'2% of total insured value; $25,000 minimum'},liability:{basis:'Occurrence'}}),clientConditions:'Fictional comparison: higher property deductible; wind/hail uses a percentage deductible. Review the recorded terms.'},
  {...common,id:'compare-coastal',carrierId:'market-three',premium:46500,perOccurrenceDeductible:5000,coverageDetails:details('LOCAL-MG-LOW-DEDUCTIBLE',{property:{causesOfLoss:'Special form',windHail:'$5,000 flat deductible'},liability:{basis:'Occurrence'}}),clientConditions:'Fictional comparison: lower property deductible and flat wind/hail deductible. No real carrier offer.'},
  {...common,id:'compare-crime',carrierId:'market-one',lines:['Crime/Fidelity'],premium:1250,blanketLimit:null,glEachOccurrence:null,glGeneralAggregate:null,coverageDetails:details('LOCAL-MG-CRIME',{crime:{coverages:'Employee theft: $1,000,000',deductible:'$5,000',propertyManager:'Included as recorded'}}),clientConditions:'Optional separate policy; select or decline during client review.'},
  {...common,id:'compare-directors',carrierId:'market-two',lines:['D&O'],premium:2400,blanketLimit:null,glEachOccurrence:null,glGeneralAggregate:null,coverageDetails:details('LOCAL-MG-DO',{directors:{limit:'$1,000,000',retention:'$2,500',basis:'Claims made',defenseCosts:'Outside the limit',retroactiveDate:'Full prior acts for fictional example'}}),clientConditions:'Optional separate policy; select or decline during client review.'},
  {...common,id:'compare-umbrella',carrierId:'market-three',lines:['Umbrella'],premium:3200,blanketLimit:null,glEachOccurrence:null,glGeneralAggregate:null,coverageDetails:details('LOCAL-MG-UMBRELLA',{umbrella:{limit:'$5,000,000',attachment:'$1,000,000 each occurrence',underlying:'General liability: $1,000,000 each occurrence / $2,000,000 aggregate',aggregate:'$5,000,000',basis:'Occurrence; follow form subject to recorded terms'}}),clientConditions:'Optional separate policy; underlying general liability must meet the recorded limits.'},
 ];
 for(const seed of seeds){if(!quotes.some(q=>q.id===seed.id||q.accountId==='demo'&&q.status!=='BOUND'&&q.carrierId===seed.carrierId&&q.premium===seed.premium&&JSON.stringify(q.lines)===JSON.stringify(seed.lines)))quotes.push(seed);}
 for(const [id,name,quoteId] of [['compare-value-package','Lower premium · $25,000 property deductible','compare-northfield'],['compare-low-deductible-package','Lower deductible · $5,000 property deductible','compare-coastal']]){
  const quote=quotes.find(q=>q.id===quoteId);if(quote&&!plan.options.some(o=>o.id===id))plan.options.push({id,name,quoteIds:[quoteId],reviewed:{at,by:'local-example',terms:{[quoteId]:packageTerms({id:quote.id,accountId:quote.accountId,status:quote.status,...quote})}}});
 }
}
