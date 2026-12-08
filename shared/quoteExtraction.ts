import { validCalendarDate } from './renewalPolicy';
import { EXTRACTION_FIELDS, QUOTE_EXTRACT_FIELDS, type QuoteExtractField } from './quoteExtractionFields';
export { EXTRACTION_FIELDS, QUOTE_EXTRACT_FIELDS, quoteExtractionPreviousValues, quoteExtractionStorageValues, type QuoteExtractField } from './quoteExtractionFields';
export interface QuoteEvidence { field:QuoteExtractField; value:string; page:number; excerpt:string; confidence:'MEDIUM'|'LOW'; componentLabel?:string }
export interface ExtractedQuoteOffer { kind?:'OFFER'|'COVERAGE_PART'|'ADD_ON'; parentOfferId?:string; includedComponentIds?:string[]; id:string; label:string; evidence:QuoteEvidence[]; warnings:string[] }
export interface QuoteExtraction { documentId:string; documentName:string; sourceVersion:string; offers:ExtractedQuoteOffer[]; warnings:string[] }
export interface QuoteExtractionHistory { hasArchivedSource?:boolean; id:string; quoteId:string; documentId:string; documentName:string; sourceVersion:string; confirmedAt:string; actor:string; offer:ExtractedQuoteOffer; values:Record<string,string|number|null|string[]>; previousValues?:Record<string,unknown>; }
const dateFields=new Set<string>((Object.keys(EXTRACTION_FIELDS) as QuoteExtractField[]).filter(field=>EXTRACTION_FIELDS[field][1]==='date'));
const aliases: Record<QuoteExtractField, string> = {
 premium: '(?:(?:annual|quoted|policy|total|estimated annual|total annual) )?premium',
 effectiveDate: '(?:policy |coverage |proposed )?(?:effective|inception)(?: date)?',
 expirationDate: '(?:policy |coverage |proposed )?(?:expiration|expiry)(?: date)?',
 offerExpiresAt: 'offer valid through|quote expir(?:es|ation)(?: date)?|valid until|quotation valid until',
 blanketLimit: '(?:property )?blanket limit|building(?:s)? (?:and personal property )?limit|total insured value|TIV',
 perOccurrenceDeductible: '(?:property )?per[- ]occurrence deductible|all other perils deductible|AOP deductible',
 perUnitDeductible: 'per[- ]unit deductible', coinsurancePct: '(?:property )?co[- ]?insurance(?: percentage| percent| %)?',
 glEachOccurrence: '(?:GL |general liability |CGL )?each occurrence(?: limit)?',
 glGeneralAggregate: '(?:GL |general liability |CGL )?(?:general )?aggregate(?: limit)?',
 glDamageToRentedPremises: '(?:GL )?damage to (?:premises rented to you|rented premises)(?: limit)?|fire damage limit',
 glMedicalExpense: '(?:GL )?medical (?:expense|payments)(?: limit)?',
 glPersonalAdvInjury: '(?:GL )?personal (?:and|&) advertising injury(?: limit)?',
 glProductsCompletedOps: '(?:GL )?products[- /]*(?:and|&)?[- /]*completed (?:operations|ops)(?: aggregate| limit)?',
 quoteReference: 'quote (?:number|no\\.?|reference|#)|quotation (?:number|reference)', program: '(?:carrier |insurance )?program(?: name)?',
 propertyCausesOfLoss: '(?:property )?causes of loss|property coverage form', propertySchedule: '(?:property |building )schedule(?: and limits)?',
 windHail: 'wind(?:storm)?(?: and |/| & | )hail deductible(?: and basis)?|wind(?:storm)? deductible', otherDeductibles: 'other deductibles(?: and basis)?',
 liabilityRetention: '(?:general liability|GL|CGL) (?:retention|deductible)', liabilityBasis: '(?:general liability|GL|CGL) (?:coverage )?(?:basis|form)',
 directorsLimit: '(?:D&O|directors (?:and|&) officers) (?:liability )?limit', directorsRetention: '(?:D&O|directors (?:and|&) officers) (?:retention|deductible)',
 directorsBasis: '(?:D&O|directors (?:and|&) officers) (?:coverage )?(?:basis|form)', directorsRetroactiveDate: '(?:D&O )?(?:retroactive date|prior acts)', directorsDefenseCosts: '(?:D&O )?defense costs',
 crimeCoverages: '(?:crime|fidelity|employee dishonesty) (?:coverages?(?: and limits)?|limit)', crimeDeductible: '(?:crime|fidelity|employee dishonesty) (?:deductible|retention)', crimePropertyManager: '(?:crime |fidelity )?property manager coverage',
 umbrellaLimit: '(?:umbrella|excess)(?: liability)? limit', umbrellaAttachment: '(?:umbrella|excess) attachment(?: point)?', umbrellaUnderlying: '(?:umbrella |excess )?(?:required underlying(?: policies| limits)?|underlying requirements)', umbrellaAggregate: '(?:umbrella|excess) aggregate(?: limit)?', umbrellaBasis: '(?:umbrella|excess) (?:coverage )?(?:basis|form)|follow form',
};
const patterns = (Object.keys(aliases) as QuoteExtractField[]).map(field=>({field,pattern:new RegExp('^(?:'+aliases[field]+')(?=$|[\\s:|=\\u2013\\u2014])','i')}));
function date(value:string) {
 let iso=value.trim(),m=/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(iso);
 if(m)iso=`${m[3]}-${m[1].padStart(2,'0')}-${m[2].padStart(2,'0')}`;
 const named=/^([A-Za-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})$/.exec(iso);
 if(named){const months=['january','february','march','april','may','june','july','august','september','october','november','december'];const month=months.findIndex(m=>m===named[1].toLowerCase()||m.slice(0,3)===named[1].toLowerCase())+1;if(month)iso=`${named[3]}-${String(month).padStart(2,'0')}-${named[2].padStart(2,'0')}`;}
 return validCalendarDate(iso)?iso:'';
}
function parsedValue(field:QuoteExtractField,raw:string):string {
 const kind=EXTRACTION_FIELDS[field][1],value=raw.trim().replace(/^\|\s*|\s*\|$/g,'').trim();
 if(kind==='date')return date(value);
 if(kind==='text')return value.length<=1200&&!/[\x00-\x1f\x7f]/.test(value)?value:'';
 // Never reinterpret percentages, ranges, units, currency conversions or subjectivities as a flat dollar limit.
 const token=(kind==='percent'?/^(\d+(?:\.\d{1,2})?)\s*%?$/:/^(?:USD\s*|\$\s*)?((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)(?:\s*USD)?$/i).exec(value);
 if(!token)return '';
 const result=token[1].replaceAll(',','');return kind==='percent'&&Number(result)>100?'':result;
}
/** Conservative labeled OCR candidates across inline, table and stacked layouts. */
export function extractQuoteOffers(text:string):Pick<QuoteExtraction,'offers'|'warnings'> {
 if(text.length>350000 || /\[truncated\]/i.test(text))throw new Error('This PDF was not extracted completely. Split it into complete offers before reviewing.');
 const offers:ExtractedQuoteOffer[]=[{id:'offer-1',label:'Carrier offer',evidence:[],warnings:[]}];let current=offers[0],baseOffer=offers[0],page=1,group='';
 const rows=text.split(/\r?\n/);
 for(let index=0;index<rows.length;index++) {
  const line=rows[index].trim().replace(/^[\u2022]\s*/,''),marker=/^--- page (\d+) ---$/i.exec(line);
  if(marker){page=Number(marker[1]);continue;}
  const component=/^(coverage part|optional (?:coverage|endorsement|add[- ]on)|add[- ]on)\s*[:–-]\s*(.+)$/i.exec(line);
  if(component&&line.length<160){
   if(offers.length>=20)throw new Error('Review no more than 20 offers or coverage components at once.');
   current={id:`offer-${offers.length+1}`,label:line,kind:/^coverage part$/i.test(component[1])?'COVERAGE_PART':'ADD_ON',parentOfferId:baseOffer.id,evidence:[],warnings:[]};offers.push(current);group='';continue;
  }
  if(/^(?:option|alternative|offer)\s+(?:\d+|[A-Z])\b/i.test(line)&&line.length<120){
   if(!current.evidence.length&&current.label==='Carrier offer')current.label=line;
   else{if(offers.length>=20)throw new Error('Review no more than 20 offers at once.');current={id:`offer-${offers.length+1}`,label:line,evidence:[],warnings:[]};offers.push(current);}baseOffer=current;group='';continue;
  }
  const heading=line.replace(/[:|]$/,'').trim().toLowerCase();
  const groups: Record<string,string> = {'commercial property':'property','property':'property','general liability':'liability','commercial general liability':'liability','d&o':'directors','directors & officers':'directors','directors and officers':'directors','crime':'crime','fidelity':'crime','umbrella':'umbrella','excess liability':'umbrella'};
  if(groups[heading]){group=groups[heading];continue;}
  const contextual: Record<string,Record<string,QuoteExtractField>> = {
   directors:{'limit of liability':'directorsLimit','limit':'directorsLimit','retention':'directorsRetention','coverage basis':'directorsBasis'},
   umbrella:{'limit of liability':'umbrellaLimit','limit':'umbrellaLimit','aggregate':'umbrellaAggregate','attachment point':'umbrellaAttachment','coverage basis':'umbrellaBasis'},
   crime:{'limit':'crimeCoverages','deductible':'crimeDeductible'},
   liability:{'retention':'liabilityRetention','coverage basis':'liabilityBasis'},
  };
  const context=/^([^:|=]+)\s*[:|=]\s*(.+)$/.exec(line),contextField=contextual[group]?.[context?.[1].trim().toLowerCase()??''];
  if(contextField&&context){const value=parsedValue(contextField,context[2]);if(value)current.evidence.push({field:contextField,value,page,excerpt:line.slice(0,300),confidence:'LOW'});continue;}
  // Explicit paired terms only. A quote-valid-through date is not a policy expiration.
  const period=/^(?:policy period|policy term|coverage period)\s*[:|=]\s*(.+?)\s+(?:to|through|[-–—])\s+(.+)$/i.exec(line);
  if(period){const from=date(period[1]),to=date(period[2]);if(from&&to&&to>from){current.evidence.push({field:'effectiveDate',value:from,page,excerpt:line.slice(0,300),confidence:'MEDIUM'},{field:'expirationDate',value:to,page,excerpt:line.slice(0,300),confidence:'MEDIUM'});}else current.warnings.push(`Review the policy period on page ${page}.`);continue;}
  for(const {field,pattern} of patterns){
   const match=pattern.exec(line);if(!match)continue;
   let remainder=line.slice(match[0].length).replace(/^\s*[:|=–—]\s*/,'').trim(),excerpt=line,stacked=false;
   if(!remainder){
    let next=index+1;while(next<rows.length&&!rows[next].trim())next++;
    const candidate=rows[next]?.trim()??'';
    if(candidate&&!/^--- page |^(?:option|alternative|offer|coverage part|optional |add[- ]on)\b/i.test(candidate)&&!patterns.some(p=>p.pattern.test(candidate))){remainder=candidate;excerpt=`${line} ${candidate}`;stacked=true;}
   }
   const value=parsedValue(field,remainder);
   if(!value){current.warnings.push(`Review ${QUOTE_EXTRACT_FIELDS[field].toLowerCase()} on page ${page}; the value could not be interpreted safely.`);break;}
   current.evidence.push({field,value,page,excerpt:excerpt.slice(0,300),confidence:stacked?'LOW':'MEDIUM'});break;
  }
 }
 for(const offer of offers)for(const field of Object.keys(aliases)){const values=new Set(offer.evidence.filter(item=>item.field===field).map(item=>item.value));if(values.size>1)offer.warnings.push(`Conflicting ${QUOTE_EXTRACT_FIELDS[field as QuoteExtractField].toLowerCase()} values. Choose the correct offer and check the source.`);}
 return {offers,warnings:['Review the original PDF and confirm each offer. Explicit coverage parts and add-ons remain attached to their parent offer. Select only included components; premiums are never automatically added together. Unrecognized or ambiguous terms require manual review.']};
}
export function quotePrefill(offer:ExtractedQuoteOffer):Record<QuoteExtractField,string>{
  return Object.fromEntries(Object.keys(QUOTE_EXTRACT_FIELDS).map(field=>{const values=[...new Set(offer.evidence.filter(item=>item.field===field).map(item=>item.value))];return[field,values.length===1?values[0]:''];})) as Record<QuoteExtractField,string>;
}
export function quoteFieldChange(field:QuoteExtractField,previous:unknown,current:string):'UNCHANGED'|'ADDED'|'CHANGED'|'CLEARED' {
 const before=previous==null?'':String(previous),after=current.trim();
 if(!before&&!after)return 'UNCHANGED';
 if(!after)return 'CLEARED';
 if(!before)return 'ADDED';
 return (['date','text'].includes(EXTRACTION_FIELDS[field][1])?before.trim()===after:Number.isFinite(Number(before))&&Number(before)===Number(after))?'UNCHANGED':'CHANGED';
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
    else if(EXTRACTION_FIELDS[field as QuoteExtractField][1]==='text'){if(typeof value!=='string'||value.length>1200||/[\x00-\x1f\x7f]/.test(value))throw new Error(`Review ${QUOTE_EXTRACT_FIELDS[field as QuoteExtractField]}.`);out[field]=value.trim();}
    else {const number=typeof value==='string' && /^\d+(?:\.\d{1,2})?$/.test(value)?Number(value):NaN;if(!Number.isFinite(number)||number<0||(field==='coinsurancePct'&&number>100)||!Number.isSafeInteger(Math.round(number*100)))throw new Error(`Review ${QUOTE_EXTRACT_FIELDS[field as QuoteExtractField]}.`);out[field]=number;}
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
 return {...base,includedComponentIds:components.map(c=>c.id),evidence,warnings:[...base.warnings,...components.flatMap(c=>c.warnings),...(components.length?['Confirm the final total premium. Component premiums are evidence, not an instruction to add or replace the base premium.']:[])]};
}
