import type { ExtractedQuoteOffer, QuoteEvidence } from './quoteExtraction';

/** The six monetary columns are limit, premium, terrorism, membership, state fees and total.
 * Require the matching headings and reconcile every row before suggesting a price. */
export function umbrellaQuoteTable(text:string, parseDate:(v:string)=>string):ExtractedQuoteOffer[]|undefined {
  const pages=text.split(/^--- page (\d+) ---\s*$/mi);
  const offers:ExtractedQuoteOffer[]=[];
  const currency=/\$\s*(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{2})?(?![\d.,%])/g;
  for(let i=0;i<pages.length;i+=2){
    const page=i?Number(pages[i-1]):1,body=pages[i];
    const header=/limits of insurance options\s*:?/i.exec(body);
    if(!header||!/umbrella\s*(?:&|and)\s*excess liability/i.test(body))continue;
    const section=body.slice(header.index).split(/\*+\s*Terrorism premium is/i)[0];
    const headings=section.slice(0,section.indexOf('$')).replace(/\s+/g,' ');
    if(!/limit\b.*annual.*terrorism.*membership.*state.*total/i.test(headings))continue;
    const term=/coverage effective dates\s*[:|]\s*([\d/]+)\s+to\s+([\d/]+)/i.exec(body);
    const rows=section.split(/\r?\n/);
    for(let n=0;n<rows.length;n++){
      const line=rows[n].trim();
      if(!line.includes('$'))continue;
      const tokens=line.match(currency)??[];
      const clean=tokens.map(t=>t.replace(/[$,\s]/g,''));
      const amounts=clean.map(v=>Math.round(Number(v)*100));
      const [limit,annual,terrorism,membership,state,total]=amounts;
      const prefix=line.split('$')[0].replace(/\|/g,' ').trim();
      const company=prefix||rows.slice(Math.max(0,n-2),n).join(' ').replace(/\s+/g,' ').trim();
      const carrier=/^([a-z .'-]+ Insurance Company)$/i.exec(company);
      const evidence:QuoteEvidence[]=[];
      const number=offers.length+1;
      if(number>20)throw new Error('Review no more than 20 umbrella options at once.');
      const offer:ExtractedQuoteOffer={id:'offer-'+number,label:'Umbrella option '+number,evidence,
        identityEvidence:[{field:'coverage',value:'Umbrella',page,excerpt:'Umbrella & Excess Liability'}],warnings:[]};
      offers.push(offer);
      if(carrier)offer.identityEvidence!.push({field:'carrier',value:carrier[1],excerpt:carrier[1],page});
      if(term){
        const from=parseDate(term[1]),to=parseDate(term[2]);
        if(from&&to&&to>from)for(const field of ['effectiveDate','expirationDate'] as const)
          evidence.push({field,value:field==='effectiveDate'?from:to,page,excerpt:term[0],confidence:'MEDIUM'});
      }
      const residue=line.slice(line.indexOf('$')).replace(currency,'').replace(/[\s|]/g,'');
      if(tokens.length!==6||residue||/[()−-]\s*$/.test(line.split('$')[0])||!amounts.every(Number.isSafeInteger)||!limit||!annual||annual+terrorism+membership+state!==total){
        offer.warnings.push('Incomplete or inconsistent umbrella row on page '+page+'. Verify the limit, premium, fees and total manually.');
        continue;
      }
      offer.label+=' · '+tokens[0].replace(/\s/g,'')+' limit';
      evidence.push({field:'umbrellaLimit',value:tokens[0].replace(/\s/g,''),page,excerpt:line,confidence:'MEDIUM'},
        {field:'premium',value:clean[1],page,excerpt:line,confidence:'MEDIUM'});
      offer.carrierTotalCents=total;
      offer.extraCandidates=[];
      for(const [label,cents,kind] of [['Membership fee',membership,'CARRIER_FEE'],['State fees / surcharges',state,'TAX']] as const){
        if(cents)offer.extraCandidates.push({id:'umbrella-'+number+'-'+offer.extraCandidates.length,kind:'CHARGE',chargeKind:kind,label,amountCents:cents,page,excerpt:line});
      }
      const separate=terrorism?' Review the separate '+tokens[2]+' terrorism premium with the '+tokens[1]+' annual premium.':'';
      offer.warnings.push('Carrier total '+tokens[5]+'.'+separate+' Verify the premium and additional fees against this amount.');
    }
  }
  return offers.length?offers:undefined;
}
