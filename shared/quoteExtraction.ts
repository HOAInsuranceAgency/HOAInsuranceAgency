import {umbrellaQuoteTable} from './umbrellaQuoteTable';
import { validCalendarDate } from './renewalPolicy';
import { EXTRACTION_FIELDS, EXTRACTION_CHOICES, QUOTE_EXTRACT_FIELDS, type QuoteExtractField } from './quoteExtractionFields';
import { coverageIdentity, quoteExtraCandidate, type QuoteExtraCandidate, type QuoteIdentityEvidence } from './quoteExtractionExtras';
export { EXTRACTION_FIELDS, QUOTE_EXTRACT_FIELDS, quoteExtractionPreviousValues, quoteExtractionStorageValues, type QuoteExtractField } from './quoteExtractionFields';
export interface QuoteEvidence { field:QuoteExtractField; value:string; page:number; excerpt:string; confidence:'MEDIUM'|'LOW'; componentLabel?:string }
export interface ExtractedQuoteOffer { carrierTotalCents?:number; kind?:'OFFER'|'COVERAGE_PART'|'ADD_ON'; parentOfferId?:string; includedComponentIds?:string[]; id:string; label:string; evidence:QuoteEvidence[]; warnings:string[]; identityEvidence?:QuoteIdentityEvidence[]; extraCandidates?:QuoteExtraCandidate[] }
export interface QuoteExtraction { documentId:string; documentName:string; sourceVersion:string; offers:ExtractedQuoteOffer[]; warnings:string[] }
export interface QuoteExtractionHistory { paymentRoute?:'DIRECT'|'AGENCY'; hasArchivedSource?:boolean; extraIds?:string[]; id:string; quoteId:string; documentId:string; documentName:string; sourceVersion:string; confirmedAt:string; actor:string; offer:ExtractedQuoteOffer; values:Record<string,string|number|null|string[]>; previousValues?:Record<string,unknown>; }
const dateFields=new Set<string>((Object.keys(EXTRACTION_FIELDS) as QuoteExtractField[]).filter(field=>EXTRACTION_FIELDS[field][1]==='date'));
const aliases: Record<QuoteExtractField, string> = {
 premium: '(?:(?:annual|quoted|policy|total policy|total|estimated annual|total annual) )?premium',
 effectiveDate: '(?:policy |coverage |proposed )?(?:effective|inception)(?: date)?',
 expirationDate: '(?:policy |coverage |proposed )?(?:expiration|expiry)(?: date)?',
 offerExpiresAt: 'offer valid through|quote expir(?:es|ation)(?: date)?|valid until|quotation valid until',
 blanketLimit: '(?:property )?blanket limit',
 perOccurrenceDeductible: '(?:property )?per[- ]occurrence deductible|all other perils deductible|AOP deductible',
 perUnitDeductible: 'per[- ]unit deductible', coinsurancePct: '(?:property )?co[- ]?insurance(?: percentage| percent| %)?',
 glEachOccurrence: '(?:GL |general liability |CGL )?each occurrence(?: limit)?',
 glGeneralAggregate: '(?:GL |general liability |CGL )?(?:general )?aggregate(?: limit)?',
 glDamageToRentedPremises: '(?:GL )?damage to (?:premises rented to you|rented premises)(?: limit)?|fire damage limit',
 glMedicalExpense: '(?:GL )?medical (?:expenses?-any one person|expense|payments)(?: limit)?',
 glPersonalAdvInjury: '(?:GL )?personal (?:and|&) advertising injury(?: liability| limit)?',
 glProductsCompletedOps: '(?:GL )?products[- /]*(?:and|&)?[- /]*completed (?:operations|ops)(?: aggregate| limit)?',
 quoteReference: 'proposal number|quote (?:number|no\\.?|reference|#)|quotation (?:number|reference)', program: '(?:carrier |insurance )?program(?: name)?',
 revisionDate: 'quote revision date|revision date|revised date', minimumEarnedPremiumPct: 'minimum earned premium(?: percentage| percent| %)?|MEP',
 clientConditions: 'client conditions|carrier conditions|conditions of quote|quotation conditions|cancellation terms',
 replacementCostType: '(?:property )?valuation(?: basis)?|replacement cost type',
 glClaimsMade: '(?:GL|general liability|CGL) coverage form',
 glAggregateAppliesTo: '(?:GL |general liability |CGL )?aggregate applies (?:to|per)',
 propertyCausesOfLoss: '(?:property )?causes of loss|property coverage form', propertySchedule: '(?:property |building )schedule(?: and limits)?',
 windHail: 'wind(?:storm)?(?: and |/| & | )hail deductible(?: and basis)?|wind(?:storm)? deductible', otherDeductibles: 'other deductibles(?: and basis)?',
 ordinanceLaw: '(?:ordinance *(?:and|or|&|/) *law|law (?:and|or|&) ordinance)(?: (?:limit|terms|coverage))?',
 sewerDrain: '(?:sewer (?:or |and |& )?drain|sewer/drain|sewer|water) back[ -]?up(?: and sump overflow)?(?: (?:limit|terms|coverage))?|sewer (?:or|and|&) drain (?:limit|coverage)',
 cyber: 'cyber(?: liability| coverage)? (?:limit|terms)',
 inflationGuard: "inflation guard(?: / extended replacement cost)?",
 equipmentBreakdown: "equipment breakdown(?: coverage| terms| limit)?",
 businessIncome: "business income(?: (?:with|and|/) extra expense)?(?: limit| terms)?",
 ordinanceA: "ordinance (?:and|or|&) law (?:coverage )?a(?:,? undamaged portion)?",
 ordinanceBC: "ordinance (?:and|or|&) law (?:coverage )?b (?:and|&) c",
 earthquake: "earthquake (?:coverage|terms|limit)(?: and deductible)?",
 flood: "flood (?:coverage|terms|limit)(?: and deductible)?",
 cyberExtortion: "cyber extortion(?:,? misdirected payments? and computer fraud)?(?: limit| terms)?",
 hiredAuto: "hired (?:and|&) non[- ]owned auto(?: liability)?(?: limit)?",
 productsBasis: "products (?:and|/) completed operations (?:basis|terms)",
 workersBenefits: "workers[’']? (?:compensation|comp) (?:benefits|terms|statutory benefits)",
 employerAccident: "employers[’']? liability(?:,| -)? (?:bodily injury by accident )?each accident",
 diseasePolicy: "(?:bodily injury by )?disease(?:,| -)? policy limit",
 diseaseEmployee: "(?:bodily injury by )?disease(?:,| -)? each employee",
 volunteerBoard: "volunteer (?:and|&) board member coverage",
 liabilityRetention: '(?:general liability|GL|CGL) (?:retention|deductible)', liabilityBasis: '(?:general liability|GL|CGL) (?:coverage )?(?:basis|form)',
 directorsLimit: '(?:D&O|directors (?:and|&) officers) (?:liability )?limit', directorsRetention: '(?:D&O|directors (?:and|&) officers) (?:retention|deductible)',
 directorsBasis: '(?:D&O|directors (?:and|&) officers) (?:coverage )?(?:basis|form)', directorsRetroactiveDate: '(?:D&O )?(?:retroactive date|prior acts)', directorsDefenseCosts: '(?:D&O )?defense costs',
 crimeCoverages: '(?:crime|fidelity|employee dishonesty) (?:coverages?(?: and limits)?|limit)', crimeDeductible: '(?:crime|fidelity|employee dishonesty) (?:deductible|retention)', crimePropertyManager: '(?:crime |fidelity )?property manager coverage',
 umbrellaLimit: '(?:umbrella|excess)(?: liability)? limit', umbrellaAttachment: '(?:umbrella|excess) attachment(?: point)?', umbrellaUnderlying: '(?:umbrella |excess )?(?:required underlying(?: policies| limits)?|underlying requirements)', umbrellaAggregate: '(?:umbrella|excess) aggregate(?: limit)?', umbrellaBasis: '(?:umbrella|excess) (?:coverage )?(?:basis|form)|follow form',
};
const patterns = (Object.keys(aliases) as QuoteExtractField[]).map(field=>({field,pattern:new RegExp('^(?:'+aliases[field]+')(?=$|[\\s:|=\\u2013\\u2014])','i')}));
function date(value:string) {
 // OCR sometimes inserts a table border between a month and its day.
 let iso=value.trim().replace(/^([A-Za-z]+\.?)\s*\|\s*(?=\d{1,2},?\s+\d{4}$)/,'$1 '),m=/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(iso);
 if(m)iso=`${m[3]}-${m[1].padStart(2,'0')}-${m[2].padStart(2,'0')}`;
 const named=/^([A-Za-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})$/.exec(iso);
 if(named){const months=['january','february','march','april','may','june','july','august','september','october','november','december'];const month=months.findIndex(m=>m===named[1].toLowerCase()||m.slice(0,3)===named[1].toLowerCase())+1;if(month)iso=`${named[3]}-${String(month).padStart(2,'0')}-${named[2].padStart(2,'0')}`;}
 return validCalendarDate(iso)?iso:'';
}
const textLimit=(field:QuoteExtractField)=>['quoteReference','program'].includes(field)?200:1200;
function parsedValue(field:QuoteExtractField,raw:string):string {
 const kind=EXTRACTION_FIELDS[field][1],value=raw.trim().replace(/^\|\s*|\s*\|$/g,'').trim();
 if(kind==='date')return date(value);
 if(kind==='choice'){
  const normalized=value.toLowerCase().replace(/[-_]/g,' ').replace(/\s+/g,' ').trim();
  return EXTRACTION_CHOICES[field]?.find(([key,label])=>key.toLowerCase()===normalized||label.toLowerCase()===normalized||field==='glAggregateAppliesTo'&&`per ${label.toLowerCase()}`===normalized)?.[0]??'';
 }
 if(kind==='multiline')return value.length<=6000&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)?value:'';
 if(kind==='text')return value.length<=textLimit(field)&&!/[\x00-\x1f\x7f]/.test(value)?value:'';
 // Never reinterpret percentages, ranges, units, currency conversions or subjectivities as a flat dollar limit.
 const token=(kind==='percent'?/^(\d+(?:\.\d{1,2})?)\s*%?$/:/^(?:USD\s*|\$\s*)?((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)(?:\s*USD)?$/i).exec(value);
 if(!token)return '';
 const result=token[1].replaceAll(',','');return kind==='percent'&&Number(result)>100?'':result;
}
// Some CGL declarations print the amount before the label. A neighboring
// excess limit or underlying schedule must never supply the primary limit.
const declarationLimits: [QuoteExtractField, RegExp][] = [
  ['glGeneralAggregate', /^general aggregate limit(?: \(other than products\s*[-–]\s*completed operations\))?$/i],
  ['glEachOccurrence', /^each occurrence limit$/i],
  ['glPersonalAdvInjury', /^personal (?:and|&) advertising injury limit(?: \(any one person or organization\))?$/i],
  ['glDamageToRentedPremises', /^damage to premises rented to you limit(?: \(any one premises\))?$/i],
  ['glMedicalExpense', /^medical expenses? limit(?: \(any one person\))?$/i],
  ['glProductsCompletedOps', /^products[\s/-]+completed operations aggregate limit$/i],
];

/** Conservative labeled OCR candidates across inline, table and stacked layouts. */
import {businessownersOffers} from './businessownersOffer';
export function extractQuoteOffers(text:string):Pick<QuoteExtraction,'offers'|'warnings'> {
 if(text.length>350000 || /\[truncated\]/i.test(text))throw new Error('This PDF was not extracted completely. Split it into complete offers before reviewing.');
 if(/CAU GEN APP\s*\(/i.test(text)&&/required attachments/i.test(text)&&!/package policy premium summary|total policy premium|quotation for umbrella/i.test(text))
   throw new Error('This is an insurance application. Upload the carrier quote or proposal to review priced offers.');
 const bop=businessownersOffers(text);
 if(bop)return {offers:bop,warnings:['Each premium is the complete price for one alternative. Review each separately.']};
 const umbrella=umbrellaQuoteTable(text,date);
 if(umbrella&&/package policy premium summary|^\s*(?:option|alternative|offer)\s+(?:\d+|[a-z])\b|^\s*total (?:policy )?premium\s*[:|$]/im.test(text))
   throw new Error('This document combines an umbrella options table with other offers. Upload the offers separately to keep the terms distinct.');
 if(umbrella)return {offers:umbrella,warnings:['Review each umbrella alternative against its source row. Select only one limit for each quote.']};
 const offers:ExtractedQuoteOffer[]=[{id:'offer-1',label:'Carrier offer',evidence:[],warnings:[]}];let current=offers[0],baseOffer=offers[0],page=1,group='';
 const rows=text.split(/\r?\n/);let detailSection='',declarationEnd=-1,limitsEnd=-1;
 for(let index=0;index<rows.length;index++) {
  const raw=rows[index].trim(),line=raw.replace(/^[\u2022■]\s*/,'').replace(/\s+■\s+/g,' | ').replace(/(\d)\s+,\s*(?=\d{3}\b)/g,'$1,'),marker=/^--- page (\d+) ---$/i.exec(line);
  if(marker){page=Number(marker[1]);detailSection='';declarationEnd=limitsEnd=-1;continue;}
  if(!line){detailSection='';continue;}
  const add=(field:QuoteExtractField,value:string,excerpt=raw)=>{
    if(value)current.evidence.push({field,value,page,excerpt:excerpt.slice(0,500),confidence:'MEDIUM'});
  };
  if (/^commercial general liability coverage part declarations\s*[-–—:]?$/i.test(line)) {
    declarationEnd=index+15;limitsEnd=-1;group='liability';detailSection='';
    (current.identityEvidence??=[]).push({field:'coverage',value:'General Liability',page,excerpt:raw});
    continue;
  }
  if (/^(?:commercial )?(?:excess|umbrella)(?: liability)? (?:coverage part )?declarations\b|^(?:schedule of )?underlying (?:insurance|policies)\b/i.test(line)) {
    group='other liability';declarationEnd=limitsEnd=-1;continue;
  }
  if (/^(?:option|alternative|offer|coverage part|optional |add[- ]on)\b/i.test(line) || group!=='liability')declarationEnd=limitsEnd=-1;
  if (index<=declarationEnd && /^limits of insurance\s*:?$/i.test(line)) {
    limitsEnd=index+12;declarationEnd=-1;continue;
  }
  if (index<=limitsEnd) {
    const reversed=/^(\$\s*[\d,.]+)\s+(?:\|\s*)?(.+)$/.exec(line);
    const field=reversed && declarationLimits.find(([,pattern])=>pattern.test(reversed[2]))?.[0];
    if (field && reversed) {
      const value=parsedValue(field,reversed[1]);
      if(value)add(field,value);
      else current.warnings.push('Review the liability limit on page '+page+'.');
      continue;
    }
    // Keep reading the same table after a dropped or garbled amount. Never
    // reconstruct the amount from a neighboring cell or guess OCR characters.
    const labelOnly=line.replace(/^(?:\$[\d,.Oo ]+|\|)\s*(?:\|\s*)?/,'').trim();
    const missing=declarationLimits.find(([,pattern])=>pattern.test(labelOnly));
    if(missing && !/^\$\s*[\d,.]+$/.test(rows[index+1]?.trim()??'')){
      current.warnings.push('Review '+QUOTE_EXTRACT_FIELDS[missing[0]].toLowerCase()+' on page '+page+'. The amount is missing or unclear.');
      continue;
    }
    if(/^(?:included|not covered)\s/i.test(line)){
      current.warnings.push('Check the non-numeric liability term on page '+page+': '+raw.slice(0,160)+'. No separate dollar limit was inferred.');
      continue;
    }
    limitsEnd=-1;
  }
  if(/^(?:\d+\.\s*)?directors (?:and|&) officers liability\s*[-–]\s*claims made$/i.test(line)){
    group='directors';add('directorsBasis','Claims made');
    (current.identityEvidence??=[]).push({field:'coverage',value:'D&O',page,excerpt:raw});continue;
  }
  if(/^(?:\d+\.\s*)?environmental impairment liability\s*[-–]\s*claims made/i.test(line)){
    group='environmental';continue;
  }
  if(group==='environmental'&&/^(?:aggregate|retroactive date|prior acts|defense costs)\b/i.test(line))continue;
  const wrongful=/^each [“"]?wrongful act[”"]?\s+(\$[\d,]+)\s+directors (?:and|&) officers liability$/i.exec(line);
  if(group==='directors'&&wrongful){add('directorsLimit',wrongful[1]+' each wrongful act');continue;}
  // Package limits can be arranged as columns in either reading order.
  const cells=line.replace(/\s*\|\s*/g,' ').replace(/\s+/g,' ').trim();
  const occurrence=/^per [“"]?occurrence[”"]?\s+(\$\s*[\d,]+)\s+[“"]?bodily injury[”"]? and [“"]?property damage[”"]?$/i.exec(cells)
    ?? /^[“"]?bodily injury[”"]? and [“"]?property damage[”"]?\s+(\$\s*[\d,]+)\s+per [“"]?occurrence[”"]?$/i.exec(cells);
  if(occurrence){add('glEachOccurrence',parsedValue('glEachOccurrence',occurrence[1]));continue;}
  const personal=/^per [“"]?offense[”"]?\s+(\$\s*[\d,]+)\s+[“"]?personal injury[”"]? (?:&|and) [“"]?advertising injury[”"]?$/i.exec(cells)
    ?? /^[“"]?personal injury[”"]? (?:&|and) [“"]?advertising injury[”"]?\s+(\$\s*[\d,]+)\s+per [“"]?offense[”"]?$/i.exec(cells);
  if(personal){add('glPersonalAdvInjury',parsedValue('glPersonalAdvInjury',personal[1]));continue;}
  if(/^(?:[“"]?bodily injury[”"]? and [“"]?property damage[”"]?|[“"]?personal injury[”"]? (?:&|and) [“"]?advertising injury[”"]?) per [“"]?(?:occurrence|offense)[”"]?$/i.test(cells)){
    current.warnings.push('Missing liability limit on page '+page+'. Check the carrier table before saving.');
    continue;
  }
  const previous=rows[index-1]?.trim()||rows[index-2]?.trim()||'';
  if(/^property and inland marine coverages and options:?$/i.test(previous) && /^policy level deductible\s*[:|]\s*\$\s*(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{2})?$/i.test(line)){
    add('otherDeductibles',line,previous+' '+raw);continue;
  }
  const term=/^(?:(?:for policy effective|effective dates?|coverage effective dates)\s*[:|]\s*)?(\d{1,2}\/\d{1,2}\/\d{4})\s+(?:through|to|[-–])\s+(\d{1,2}\/\d{1,2}\/\d{4})$/i.exec(line);
  const dated=/^\d{2}\/\d{2}\/\d{4}\s+(\d{2}\/\d{2}\/\d{4})\s+-\s+(\d{2}\/\d{2}\/\d{4})$/.exec(line);
  const pair=term&&(/effective/i.test(line)||/^for policy effective:$/i.test(previous))?term:
    dated&&/quotation date.*policy period/i.test(previous)?dated:null;
  if(pair&&date(pair[1])&&date(pair[2])>date(pair[1])){
    const excerpt=/effective/i.test(line)?raw:previous+' '+raw;
    add('effectiveDate',date(pair[1]),excerpt);add('expirationDate',date(pair[2]),excerpt);continue;
  }
  const summary=/^the annual package policy premium is\s+(\$[\d,.]+?)\.(?:\s|$)/i.exec(line);
  if(summary){add('premium',parsedValue('premium',summary[1]));continue;}
  const reference=/^quote number\s*:\s*([\w-]+)\s+(?:proposal date|named insured):/i.exec(line);
  if(reference){add('quoteReference',reference[1]);continue;}
  const reversed=/^([\d/]+)\s+effective date:$/i.exec(line);
  if(reversed){add('effectiveDate',date(reversed[1]));continue;}
  const company=/^company quoted:\s*(.*)$/i.exec(line);
  if(company){
    const value=company[1]||rows[index+1]?.trim();
    if(value&&value.length<=150&&/insurance (?:company|co\.?)$/i.test(value))
      (current.identityEvidence??=[]).push({field:'carrier',value,page,excerpt:company[1]?raw:raw+' '+value});
    continue;
  }
  const rating=/^(general liability|commercial property|property|crime)\s*\|?\s*\$[\d,.]+$/i.exec(line);
  if(rating)(current.identityEvidence??=[]).push({field:'coverage',value:rating[1],page,excerpt:raw});
  const directors=/^directors and officers liability\s*\|\s*(\$[\d,.]+)$/i.exec(line);
  if(directors){add('directorsLimit',directors[1]);continue;}
  const basic=/^A (\$[\d,]+) basic deductible\b/i.exec(line);
  if(basic){
    const next=rows[index+1]?.trim()??'';
    const full=line.includes('(')&&!line.includes(')')&&/^[a-z ]+\)$/i.test(next)?line+' '+next:line;
    if(!full.includes('(')||full.includes(')'))add('otherDeductibles',full,full);
    else current.warnings.push('Review the complete deductible basis on page '+page+'.');
    continue;
  }
  if(/^(?:crime|employee dishonesty|fidelity) coverages?\s+(?:extensions?|is available|description)\b/i.test(line)||/^crime coverages?:?$/i.test(line)&&/coverage description/i.test(rows[index+1]??''))continue;
  if(/^causes of loss\s+per occurrence/i.test(line))continue;
  if(/^per occurrence\s/i.test(line)&&/^causes of loss$/i.test(previous))continue;
  if(/^(?:subjectivities|binding requirements|endorsements|exclusions|forms(?: and endorsements)?)\s*[:|]?$/i.test(line)){
   detailSection=/subjectivities|requirements/i.test(line)?'Binding requirement':/exclusions/i.test(line)?'Exclusion':'Endorsement';continue;
  }
  if(detailSection){
   if(patterns.some(p=>p.pattern.test(line))||coverageIdentity(line.replace(/[:|]$/,''))||/^(?:option|alternative|offer|coverage part|optional |add[- ]on)\b/i.test(line)||/[:=]/.test(line))detailSection='';
   else {const candidate=quoteExtraCandidate(`${detailSection}: ${line}`,page,index);if(candidate){candidate.excerpt=line;(current.extraCandidates??=[]).push(candidate);continue;}detailSection='';}
  }
  const component=/^(coverage part|optional (?:coverage|endorsement|add[- ]on)|add[- ]on)\s*[:–-]\s*(.+)$/i.exec(line);
  if(component&&line.length<160){
   if(offers.length>=20)throw new Error('Review no more than 20 offers or coverage components at once.');
   current={id:`offer-${offers.length+1}`,label:line,kind:/^coverage part$/i.test(component[1])?'COVERAGE_PART':'ADD_ON',parentOfferId:baseOffer.id,evidence:[],warnings:[]};offers.push(current);if(coverageIdentity(component[2]))current.identityEvidence=[{field:'coverage',value:component[2],page,excerpt:line}];group='';continue;
  }
  if(/^(?:option|alternative|offer)\s+(?:\d+|[A-Z])\b/i.test(line)&&line.length<120){
   if(!current.evidence.length&&!current.extraCandidates?.length&&current.label==='Carrier offer')current.label=line;
   else{if(offers.length>=20)throw new Error('Review no more than 20 offers at once.');current={id:`offer-${offers.length+1}`,label:line,evidence:[],warnings:[]};offers.push(current);}baseOffer=current;group='';continue;
  }
  const heading=line.replace(/[:|]$/,'').trim().toLowerCase();
  const carrier=/^(?:carrier|insurer|insurance company|issuing company|underwritten by)\s*[:|=]\s*(.{1,200})$/i.exec(line);
  const coverage=/^(?:coverage lines?|lines? of business)\s*[:|=]\s*(.+)$/i.exec(line);
  if(carrier)(current.identityEvidence??=[]).push({field:'carrier',value:carrier[1],page,excerpt:line});
  if(coverage)for(const value of coverage[1].split(/\s*[,;|]\s*/))if(coverageIdentity(value))(current.identityEvidence??=[]).push({field:'coverage',value,page,excerpt:line});
  if(coverageIdentity(heading))(current.identityEvidence??=[]).push({field:'coverage',value:heading,page,excerpt:line});
  const extra=quoteExtraCandidate(line,page,index);if(extra){(current.extraCandidates??=[]).push(extra);continue;}
  if(/^(?:carrier fee|policy fee|wholesaler fee|surplus lines (?:tax|fee)|stamping fee|tax|administrative fee|binding requirement|subjectivity|carrier requirement|bind subject to|included endorsement|excluded endorsement|exclusion|endorsement|form)\s*[:|=]/i.test(line)){
   current.warnings.push(`Additional carrier term needs manual review on page ${page}: ${line.slice(0,250)}`);continue;
  }
  // Preserve schedules as carrier text, not fabricated links to CRM building IDs.
  if(/^(?:(?:building|location)\s+\d+|buildings? limit|total insured value|TIV)\s*[:|]/i.test(line)){
   current.evidence.push({field:'propertySchedule',value:line,page,excerpt:line,confidence:'LOW'});continue;
  }
  const groups: Record<string,string> = {'commercial property':'property','property':'property','general liability':'liability','commercial general liability':'liability','d&o':'directors','directors & officers':'directors','directors and officers':'directors','crime':'crime','fidelity':'crime','umbrella':'umbrella','excess liability':'umbrella'};
  if(groups[heading]){group=groups[heading];continue;}
  const contextual: Record<string,Record<string,QuoteExtractField>> = {
   directors:{'limit of liability':'directorsLimit','limit':'directorsLimit','retention':'directorsRetention','coverage basis':'directorsBasis'},
   umbrella:{'limit of liability':'umbrellaLimit','limit':'umbrellaLimit','aggregate':'umbrellaAggregate','attachment point':'umbrellaAttachment','coverage basis':'umbrellaBasis'},
   crime:{'limit':'crimeCoverages','deductible':'crimeDeductible'},
   liability:{'retention':'liabilityRetention','coverage basis':'liabilityBasis','coverage form':'glClaimsMade','aggregate applies to':'glAggregateAppliesTo'},
  };
  const context=/^([^:|=]+)\s*[:|=]\s*(.+)$/.exec(line),contextField=contextual[group]?.[context?.[1].trim().toLowerCase()??''];
  if(contextField&&context){const value=parsedValue(contextField,context[2]);if(value){current.evidence.push({field:contextField,value,page,excerpt:line.slice(0,300),confidence:'LOW'});if(contextField==='liabilityBasis'){const form=parsedValue('glClaimsMade',value);if(form)current.evidence.push({field:'glClaimsMade',value:form,page,excerpt:line,confidence:'LOW'});}}else current.warnings.push(`Review ${QUOTE_EXTRACT_FIELDS[contextField]} on page ${page}.`);continue;}
  // Explicit paired terms only. A quote-valid-through date is not a policy expiration.
  const period=/^(?:policy period|policy term|coverage period)\s*[:|=]\s*(.+?)\s+(?:to|through|[-–—])\s+(.+)$/i.exec(line);
  if(period){const from=date(period[1]),to=date(period[2]);if(from&&to&&to>from){current.evidence.push({field:'effectiveDate',value:from,page,excerpt:line.slice(0,300),confidence:'MEDIUM'},{field:'expirationDate',value:to,page,excerpt:line.slice(0,300),confidence:'MEDIUM'});}else current.warnings.push(`Review the policy period on page ${page}.`);continue;}
  // Rejoin a split label only when the entire label is a known field before
  // an explicit separator. Keep the raw source and never combine value cells.
  const separator=line.search(/[:=]/);
  const label=separator>0?line.slice(0,separator).trim():'';
  const joined=label.replace(/\s*\|\s*/,' ');
  const fieldLine=joined!==label&&patterns.some(({pattern})=>pattern.exec(joined)?.[0]===joined)
   ? joined+line.slice(separator) : line;
  for(const {field,pattern} of [...patterns].sort((a,b)=>(b.pattern.exec(fieldLine)?.[0].length??0)-(a.pattern.exec(fieldLine)?.[0].length??0))){
   const match=pattern.exec(fieldLine);if(!match)continue;
   // A generic aggregate within another coverage section is not a GL limit.
   if(field.startsWith('gl')&&group&&group!=='liability'&&!/^(?:GL|CGL|general liability)\b/i.test(line))continue;
   let remainder=fieldLine.slice(match[0].length).replace(/^\s*[:|=–—]\s*/,'').trim(),excerpt=line,stacked=false;
   if(field==='clientConditions'){
    const parts=remainder?[remainder]:[];let next=index+1;
    while(next<rows.length){const candidate=rows[next].trim();if(!candidate||/^--- page |^(?:option|alternative|offer|coverage part|optional |add[- ]on)\b/i.test(candidate)||patterns.some(p=>p.pattern.test(candidate))||coverageIdentity(candidate.replace(/[:|]$/,''))||/[:|=]/.test(candidate))break;parts.push(candidate);next++;}
    remainder=parts.join('\n');excerpt=rows.slice(index,next).join('\n');index=next-1;
   }
   if(!remainder){
    let next=index+1;while(next<rows.length&&!rows[next].trim())next++;
    const candidate=rows[next]?.trim()??'';
    if(field==='propertyCausesOfLoss'&&/^per occurrence\b/i.test(candidate))break;
    if(candidate&&!/^--- page |^(?:option|alternative|offer|coverage part|optional |add[- ]on)\b/i.test(candidate)&&!coverageIdentity(candidate.replace(/[:|]$/,''))&&!/[:|=]/.test(candidate)&&!patterns.some(p=>p.pattern.test(candidate))){remainder=candidate;excerpt=`${line} ${candidate}`;stacked=true;}
   }
   const value=parsedValue(field,remainder);
   if(!value){current.warnings.push(`Review ${QUOTE_EXTRACT_FIELDS[field].toLowerCase()} on page ${page}; the value could not be interpreted safely.`);break;}
   current.evidence.push({field,value,page,excerpt:(excerpt===line?raw:excerpt).slice(0,6000),confidence:stacked?'LOW':'MEDIUM'});
   if(field==='liabilityBasis'){const form=parsedValue('glClaimsMade',value);if(form)current.evidence.push({field:'glClaimsMade',value:form,page,excerpt,confidence:'LOW'});}
   break;
  }
 }
 for(const offer of offers){
  offer.warnings=[...new Set(offer.warnings)];
  if(offer.extraCandidates && offer.extraCandidates.length>100)throw new Error('Review no more than 100 additional quote details at once.');
  for(const field of Object.keys(aliases)){const values=new Set(offer.evidence.filter(item=>item.field===field).map(item=>item.value));if(values.size>1&&!['propertySchedule','clientConditions'].includes(field))offer.warnings.push(`Conflicting ${QUOTE_EXTRACT_FIELDS[field as QuoteExtractField].toLowerCase()} values. Choose the correct offer and check the source.`);}
  for(const field of ['propertySchedule','clientConditions'] as const){const joined=[...new Set(offer.evidence.filter(e=>e.field===field).map(e=>e.value))].join('; ');if(joined.length>(field==='clientConditions'?6000:1200))offer.warnings.push(`The ${QUOTE_EXTRACT_FIELDS[field].toLowerCase()} exceeds the field length. Review the full source references and enter the terms manually; text has not been truncated into the quote.`);}
 }
 return {offers,warnings:['Review the original PDF and confirm each offer. Explicit coverage parts and add-ons remain attached to their parent offer. Select only included components; premiums are never automatically added together. Unrecognized or ambiguous terms require manual review.']};
}
export function quotePrefill(offer:ExtractedQuoteOffer):Record<QuoteExtractField,string>{
  return Object.fromEntries(Object.keys(QUOTE_EXTRACT_FIELDS).map(field=>{const values=[...new Set(offer.evidence.filter(item=>item.field===field).map(item=>item.value))];const joined=values.join(field==='clientConditions'?'\n':'; ');return[field,['propertySchedule','clientConditions'].includes(field)?(joined.length<=(field==='clientConditions'?6000:1200)?joined:''):values.length===1?values[0]:''];})) as Record<QuoteExtractField,string>;
}
export function quoteFieldChange(field:QuoteExtractField,previous:unknown,current:string):'UNCHANGED'|'ADDED'|'CHANGED'|'CLEARED' {
 const before=previous==null?'':String(previous),after=current.trim();
 if(!before&&!after)return 'UNCHANGED';
 if(!after)return 'CLEARED';
 if(!before)return 'ADDED';
 return (!['money','percent'].includes(EXTRACTION_FIELDS[field][1])?before.trim()===after:Number.isFinite(Number(before))&&Number(before)===Number(after))?'UNCHANGED':'CHANGED';
}
export function validateQuoteExtractionValues(value:unknown): Record<QuoteExtractField,string|number|null> & {carrierId:string;lines:string[]} {
  if(!value || typeof value!=='object')throw new Error('Review the quote fields.');
  const raw=value as Record<string,unknown>,out:Record<string,string|number|null>={};
  if(typeof raw.carrierId!=='string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(raw.carrierId))throw new Error('Choose the quoted carrier.');
  if(!Array.isArray(raw.lines) || !raw.lines.length || raw.lines.length>20 || raw.lines.some(line=>typeof line!=='string'||!line.trim()||line.length>100))throw new Error('Choose the quoted coverages.');
  for(const field of Object.keys(QUOTE_EXTRACT_FIELDS)){
    if (!(field in raw)) continue;
    const value=raw[field];
    if(value==null || value===''){out[field]=null;continue;}
    if(dateFields.has(field)){if(typeof value!=='string'||!validCalendarDate(value))throw new Error(`Review ${QUOTE_EXTRACT_FIELDS[field as QuoteExtractField]}.`);out[field]=value;}
    else if(EXTRACTION_FIELDS[field as QuoteExtractField][1]==='choice'){if(typeof value!=='string'||!EXTRACTION_CHOICES[field as QuoteExtractField]?.some(([key])=>key===value))throw new Error(`Review ${QUOTE_EXTRACT_FIELDS[field as QuoteExtractField]}.`);out[field]=value;}
    else if(EXTRACTION_FIELDS[field as QuoteExtractField][1]==='multiline'){if(typeof value!=='string'||!parsedValue(field as QuoteExtractField,value))throw new Error(`Review ${QUOTE_EXTRACT_FIELDS[field as QuoteExtractField]}.`);out[field]=value.trim();}
    else if(EXTRACTION_FIELDS[field as QuoteExtractField][1]==='text'){if(typeof value!=='string'||value.length>textLimit(field as QuoteExtractField)||/[\x00-\x1f\x7f]/.test(value))throw new Error(`Review ${QUOTE_EXTRACT_FIELDS[field as QuoteExtractField]}.`);out[field]=value.trim();}
    else {const number=typeof value==='string' && /^\d+(?:\.\d{1,2})?$/.test(value)?Number(value):NaN;if(!Number.isFinite(number)||number<0||(EXTRACTION_FIELDS[field as QuoteExtractField][1]==='percent'&&number>100)||!Number.isSafeInteger(Math.round(number*100)))throw new Error(`Review ${QUOTE_EXTRACT_FIELDS[field as QuoteExtractField]}.`);out[field]=number;}
  }
  if(!(Number(out.premium)>0)||!out.effectiveDate||!out.expirationDate||out.expirationDate<=out.effectiveDate)throw new Error('Confirm a positive premium and valid policy term.');
  return {...out,carrierId:raw.carrierId,lines:[...new Set(raw.lines as string[])]} as Record<QuoteExtractField,string|number|null> & {carrierId:string;lines:string[]};
}

/** Components provide evidence, never an independently bindable policy or inferred total. */
export function reviewedQuoteOffer(offers:ExtractedQuoteOffer[],offerId:string,componentIds:unknown=[]):ExtractedQuoteOffer {
 const base=offers.find(o=>o.id===offerId);
 if(!base||base.kind&&base.kind!=='OFFER')throw new Error('Select the parent carrier offer. Coverage parts and add-ons cannot be saved as standalone policies.');
 if(!Array.isArray(componentIds)||componentIds.length>19||new Set(componentIds).size!==componentIds.length)throw new Error('Review the included coverage components.');
 const components=componentIds.map(id=>{const c=offers.find(o=>o.id===id);if(!c||c.parentOfferId!==base.id||!['COVERAGE_PART','ADD_ON'].includes(c.kind??''))throw new Error('Choose components belonging to this offer.');return c;});
 const evidence=[...base.evidence,...components.flatMap(c=>c.evidence.map(e=>({...e,componentLabel:c.label})))];
 return {...base,includedComponentIds:components.map(c=>c.id),evidence,identityEvidence:[...(base.identityEvidence??[]),...components.flatMap(c=>c.identityEvidence??[])],extraCandidates:[...(base.extraCandidates??[]),...components.flatMap(c=>c.extraCandidates??[])],warnings:[...base.warnings,...components.flatMap(c=>c.warnings),...(components.length?['Confirm the final total premium. Component premiums are evidence, not an instruction to add or replace the base premium.']:[])]};
}

/** Revisions always require a retained terms review before promotion. */
export function reviewedOfferStatus(input:Record<string,unknown>, at:string) {
  if (input.markQuoted!==undefined && typeof input.markQuoted!=='boolean') throw new Error('Choose draft or quoted.');
  if (!input.markQuoted) return {status:'DRAFT' as const};
  if (input.revisionQuoteId) throw new Error('Review the revised terms in the saved draft before marking quoted.');
  const billType=input.paymentRoute;
  if (billType!=='DIRECT' && billType!=='AGENCY') throw new Error('Choose who the client pays.');
  return {status:'QUOTED',readyAt:at,billType,clientBillingSelected:true} as const;
}
