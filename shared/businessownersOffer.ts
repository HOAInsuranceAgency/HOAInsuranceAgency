import type { ExtractedQuoteOffer } from './quoteExtraction';
import type { QuoteExtractField } from './quoteExtractionFields';

/** A single businessowners proposal can list several all-in premiums on the same page. */
export function businessownersOffers(text: string): ExtractedQuoteOffer[] | undefined {
  if (!/total businessowners policy premium/i.test(text) || !/businessowners property coverage/i.test(text)) return;
  if ((text.match(/total businessowners policy premium/gi) ?? []).length !== 1 ||
      /^(?:option|alternative|offer)\s+[a-z0-9]\b/im.test(text)) {
    throw new Error('Separate the businessowners proposals before reviewing their alternatives.');
  }
  const base: ExtractedQuoteOffer = { id:'offer-1', label:'Businessowners · base policy', evidence:[], identityEvidence:[], warnings:[] };
  const alternatives: ExtractedQuoteOffer[] = [];
  let page=1, section='', period='', company='';
  const rows=text.split(/\r?\n/).map(s=>s.replace(/^[\s•■|]+/,'').replace(/[|\s]+/g,' ').trim()).filter(Boolean);
  const amount = '(\\$(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d{2})?)';
  const dollars=(s:string)=>s.replace(/[$,]/g,'');
  function add(field:QuoteExtractField,value:string,excerpt:string) {
    base.evidence.push({field,value,excerpt,page,confidence:'MEDIUM'});
  }
  for(let i=0;i<rows.length;i++){
    const line=rows[i], marker=/^--- page (\d+) ---$/i.exec(line);
    if(marker){page=Number(marker[1]);section='';continue;}
    const next=rows[i+1]??'';
    const carrier=/^underwritten by\s*:\s*(.*)$/i.exec(line);
    if(carrier) {
      const value=carrier[1]||next;
      if(/insurance (?:company|co\.?)$/i.test(value)){
        if(company&&company!==value)throw new Error('Separate the carrier proposals before reviewing their prices.');
        company=value;base.identityEvidence!.push({field:'carrier',value,page,excerpt:line+' '+value});
      }
    }
    if(/^businessowners (property|liability) coverage$/i.test(line)){
      section=/property/i.test(line)?'property':'liability';
      base.identityEvidence!.push({field:'coverage',value:section==='property'?'Commercial Property':'General Liability',page,excerpt:line});continue;
    }
    if(/^additional property coverage/i.test(line))section='extras';
    const term=/^policy period\s*:?\s*(\d{1,2}\/\d{1,2}\/(?:\d{2}|\d{4}))\s*(?:[-–—]|to)\s*(\d{1,2}\/\d{1,2}\/(?:\d{2}|\d{4}))$/i.exec(/^policy period\s*:?$/i.test(line)?line+' '+next:line);
    if(term){
      const dates=term.slice(1).map(s=>{const [m,d,y]=s.split('/');return (y.length===2?'20':'')+y+'-'+m.padStart(2,'0')+'-'+d.padStart(2,'0');});
      if(period&&period!==dates.join())throw new Error('Separate policy periods before reviewing this PDF.');
      period=dates.join();
      if(dates[0]<dates[1]&&dates.every(s=>!isNaN(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s)){
        add('effectiveDate',dates[0],term[0]);add('expirationDate',dates[1],term[0]);
      }else base.warnings.push('Verify the policy period on page '+page+'.');
    }
    const row=/^\$[\d,.]+$/.test(next)?line+' '+next:line;
    const price=new RegExp('^total businessowners policy premium\\s*:?\\s*'+amount+'$','i').exec(row);
    if(price){add('premium',dollars(price[1]),row);add('program','Businessowners policy',row);continue;}
    const choice=new RegExp('^total bop premium with (?:a )?'+amount+' cyber liability limit\\s*:?\\s*'+amount+'$','i').exec(row);
    if(choice){
      if(alternatives.length>=19)throw new Error('Split this PDF into fewer offers.');
      const label='Businessowners · '+choice[1]+' cyber liability';
      alternatives.push({id:'offer-'+(alternatives.length+2),label, warnings:[],evidence:[
        {field:'premium',value:dollars(choice[2]),page,excerpt:row,confidence:'MEDIUM'},
        {field:'program',value:label,page,excerpt:row,confidence:'MEDIUM'},
        {field:'clientConditions',value:'Cyber liability limit '+choice[1]+' included in the quoted total.',page,excerpt:row,confidence:'MEDIUM'}]});
      continue;
    }
    if(/^total (?:bop|businessowners)/i.test(line))base.warnings.push('Check the unmatched premium on page '+page+' before saving.');
    if(section==='property'&&/^valuation\s+replacement cost$/i.test(row))add('replacementCostType','RC',row);
    if(section==='property'&&/^location #\d+ building #\d+/i.test(line))add('propertySchedule',line,line);
    if(section==='property'&&/^automatic increase in building limit \d+%$/i.test(line))add('propertySchedule',line,line);
    if(section==='extras'&&/^(?:equipment breakdown included|business income \/ extra expense actual loss sustained|no waiting period for business income coverage)$/i.test(row))add('propertySchedule',row,row);
    const rules:[string,QuoteExtractField,string][]=[
      ['property','blanketLimit','building limit \\(blanket\\)\\*?'],
      ['property','perOccurrenceDeductible','deductible'],
      ['liability','glGeneralAggregate','general aggregate(?: \\(other than products [-–—] completed operations or fire legal liability\\))?'],
      ['liability','glProductsCompletedOps','products [-–—] completed operations aggregate'],
      ['liability','glEachOccurrence','liability and medical expenses \\(per occurrence\\)'],
      ['liability','glMedicalExpense','medical expenses \\(per person\\)']
    ];
    const joined=/^general aggregate .*completed$/i.test(line)&&/^operations or fire legal liability\)/i.test(next)?
      [line,next,...(/^\$[\d,.]+$/.test(rows[i+2]??'')?[rows[i+2]]:[])].join(' '):row;
    for(const [scope,field,pattern] of rules){
      if(scope!==section)continue;
      const match=new RegExp('^'+pattern+'\\s*:?\\s*'+amount+'$','i').exec(joined);
      if(match)add(field,dollars(match[1]),joined);
    }
    if(section==='liability'&&/^fire legal liability .* \$[\d,.]+$/i.test(row))add('liabilityBasis',row,row);
  }
  if(!base.evidence.some(e=>e.field==='premium'))base.warnings.push('Confirm the full policy premium against the carrier table.');
  base.warnings.push('Check enhancement sublimits and deductible exceptions against the original PDF.');
  for(const option of alternatives){
    option.identityEvidence=base.identityEvidence;
    option.evidence.push(...base.evidence.filter(e=>e.field!=='premium'&&e.field!=='program'));
    option.warnings=[...base.warnings];
  }
  return [base,...alternatives];
}
