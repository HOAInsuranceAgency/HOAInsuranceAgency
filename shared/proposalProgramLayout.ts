import type {PublicProposalQuote as Quote} from './frontBusinessDelivery';
import {clientChargeBreakdown} from './clientCharges';
import {COVERAGE_FIELDS, coverageGroups, publicCoverageDetails} from './coverageDetails';
import {hasLiabilityTerms} from './proposalComparison';
import {formatUsdDollars, formatUsdCents} from './money';
import {quotePropertyScheduleFacts} from './quotePropertySchedule';

const order = ['property','liability','umbrella','workers','crime','directors'] as const;
type Group = (typeof order)[number];
const optionalLine = /earthquake|\bflood\b|cyber/i;

function lineGroups(q:Quote) {
  return new Set(coverageGroups(q.lines));
}

/** Sort copies only. Never change the quote IDs, price or signing order on the stored package. */
export function programOrder(quotes:Quote[]) {
  const rank=(q:Quote)=>{
    const groups=lineGroups(q);
    const i=order.findIndex(group=>groups.has(group));
    return i<0?order.length:i;
  };
  return [...quotes].sort((a,b)=>rank(a)-rank(b));
}

export function coverageName(q:Quote) {
  return [...q.lines].sort((a,b)=>Number(/property/i.test(b))-Number(/property/i.test(a))).join(', ');
}

export function programBreakdown(quotes:Quote[]) {
  // Each bundled premium appears exactly once, even when the terms span several tables.
  const groups=new Map<string,number>();
  for(const q of programOrder(quotes)){
    const g=lineGroups(q);
    const title=g.has('property')?(g.size>1?'Property package':'Property'):
      g.has('liability')?'General liability':g.has('umbrella')?'Umbrella':
      g.has('workers')?'Workers’ comp':g.has('crime')?(g.has('directors')?'Crime and D&O':'Crime'):
      g.has('directors')?'D&O':'Other coverage';
    groups.set(title,(groups.get(title)??0)+clientChargeBreakdown(q).clientTotalCents);
  }
  const items=[...groups];
  if(items.length>3)items.splice(2,items.length-2,['Other coverage',items.slice(2).reduce((sum,[,cost])=>sum+cost,0)]);
  return items;
}

type Row=[string,string];
export type ProgramTable={heading:string;rows:Row[];quote?:Quote};
export type ProgramSection={heading:string;tables:ProgramTable[]};
const groupTitle:Record<Group,string>={
  property:'Property',liability:'General liability',umbrella:'Umbrella',workers:'Workers’ compensation',
  crime:'Crime / Fidelity',directors:'Directors & Officers'
};
const optionalKeys=['earthquake','flood','cyber','cyberExtortion'] as const;
const optionalLabels=['Earthquake','Flood','Cyber','Cyber extortion, payment fraud and computer fraud'];
const optionalIndex=(line:string)=>/earthquake/i.test(line)?0:/\bflood\b/i.test(line)?1:/cyber.*(?:extortion|payment|fraud)/i.test(line)?3:/cyber/i.test(line)?2:-1;
const endorsementStatus={INCLUDED:'Included',OPTIONAL:'Outside the quoted program',EXCLUDED:'Excluded',CONFIRM:'Confirm with representative'};
export function endorsementText(e:ReturnType<typeof publicCoverageDetails>['endorsements'][number]){
  return [endorsementStatus[e.status],e.form,e.edition,e.explanation].filter(Boolean).join(' · ');
}

/** One client-safe projection shared by the single-program PDF and the portal.
 * Terms are grouped by coverage, prices remain attached to the indivisible carrier quote. */
export function programSections(quotes:Quote[]):ProgramSection[] {
  const tables=new Map<Group,ProgramTable[]>(order.map(key=>[key,[]]));
  const optional:Row[][]=optionalKeys.map(()=>[]);
  const other:ProgramTable[]=[];
  for(const q of programOrder(quotes)){
    const d=publicCoverageDetails(q.coverageDetails), groups=lineGroups(q);
    const price=formatUsdCents(clientChargeBreakdown(q).clientTotalCents);
    const fields:Record<Group,Row[]>={property:[],liability:[],workers:[],umbrella:[],crime:[],directors:[]};
    const amount=(key:Group,label:string,value?:number|null)=>{
      if(value!=null)fields[key].push([label,formatUsdDollars(value)]);
    };
    const primary=order.find(key=>groups.has(key));
    const ungrouped:Row[]=[];
    const deductible=(label:string,value?:number|null)=>{
      if(primary)amount(primary,label,value);
      else if(value!=null)ungrouped.push([label,formatUsdDollars(value)]);
    };
    amount('property','Blanket building limit',q.blanketLimit);
    deductible('Per-occurrence deductible',q.perOccurrenceDeductible);
    deductible('Per-unit deductible',q.perUnitDeductible);
    if(q.coinsurancePct!=null)fields.property.push(['Coinsurance',q.coinsurancePct+'%']);
    if(q.replacementCostType)fields.property.push(['Property valuation',({RC:'Replacement cost',ERC:'Extended replacement cost',GRC:'Guaranteed replacement cost'} as Record<string,string>)[q.replacementCostType]??q.replacementCostType]);
    if(hasLiabilityTerms(q)){
      amount('liability','Bodily injury and property damage, each occurrence',q.glEachOccurrence);
      amount('liability','General aggregate',q.glGeneralAggregate);
      amount('liability','Products and completed operations',q.glProductsCompletedOps);
      amount('liability','Personal and advertising injury',q.glPersonalAdvInjury);
      amount('liability','Damage to rented premises',q.glDamageToRentedPremises);
      amount('liability','Medical expenses, each person',q.glMedicalExpense);
      if(q.glClaimsMade!=null)fields.liability.push(['Coverage form',q.glClaimsMade?'Claims made':'Occurrence']);
      if(q.glAggregateAppliesTo)fields.liability.push(['Aggregate applies to',q.glAggregateAppliesTo.replace(/_/g,' ')]);
    }
    for(const key of order) {
      if(key==='liability'&&!hasLiabilityTerms(q))continue;
      for(const [id,name] of Object.entries(COVERAGE_FIELDS[key])){
        if(key==='property' && optionalKeys.some(v=>v===id))continue;
        const value=d.terms[key]?.[id];
        if(!value)continue;
        if(key==='crime'&&id==='coverages'){
          for(const entry of value.split('\n').filter(v=>v.trim())){
            const split=/^([^:]{1,100}):\s*(.+)$/.exec(entry);
            fields.crime.push(split?[split[1].trim(),split[2]]:[name,entry]);
          }
        }else fields[key].push([name,value]);
      }
    }
    for(const [name,value] of quotePropertyScheduleFacts(d.propertySchedule))fields.property.push([name,value]);
    for(const e of d.endorsements){
      if(optionalLine.test(e.title))continue;
      const group=/ordinance|sewer|water backup|equipment breakdown/i.test(e.title)?'property':
        /hired|non[- ]owned/i.test(e.title)?'liability':primary;
      (group?fields[group]:ungrouped).push([e.title,endorsementText(e)]);
    }
    const onlySpecialty=q.lines.every(line=>optionalLine.test(line));
    for(const [i,id] of optionalKeys.entries()){
      const value=d.terms.property?.[id];
      const standalone=q.lines.some(name=>optionalIndex(name)===i);
      const matched=d.endorsements.filter(e=>optionalIndex(e.title)===i);
      const notes=matched.map(e=>e.title+' · '+endorsementText(e));
      const recorded=id==='cyber'?q.clientConditions?.split('\n').find(v=>/^Cyber liability limit \$[\d,.]+ included in the quoted total\.$/i.test(v.trim())):undefined;
      if(!standalone&&!value&&!notes.length&&!recorded)continue;
      const amount=standalone&&q.lines.length===1?price:null;
      const shared=onlySpecialty&&standalone?ungrouped.map(([name,v])=>name+': '+v):[];
      const terms=[value,...notes,recorded,...shared].filter(Boolean).join('\n')||'Terms not recorded';
      optional[i].push([optionalLabels[i],[q.carrierName,amount,terms].filter(Boolean).join(' · ')]);
    }
    for(const key of order){
      const rows=fields[key];
      if(!groups.has(key)&&!rows.length)continue;
      if(!rows.length)rows.push([groupTitle[key],'Terms not recorded']);
      tables.get(key)!.push({heading:groupTitle[key]+' · '+q.carrierName,quote:q,rows});
    }
    const extra=q.lines.filter(line=>!coverageGroups([line]).length&&!optionalLine.test(line));
    if(extra.length)other.push({heading:q.carrierName,quote:q,rows:[...extra.map((line):Row=>[line,q.clientConditions||'Terms not recorded']),...ungrouped]});
  }
  const property=tables.get('property')!;
  const propertyMissing:Row[]=[];
  const found=(pattern:RegExp)=>property.some(t=>t.rows.some(([key])=>pattern.test(key)));
  if(!found(/ordinance/i))propertyMissing.push(['Ordinance & Law','Not quoted in this program']);
  if(!found(/sewer|water back[ -]?up/i))propertyMissing.push(['Sewer or Drain','Not quoted in this program']);
  if(propertyMissing.length){
    if(property.length===1)property[0].rows.push(...propertyMissing);
    else property.push({heading:'Additional property terms',rows:propertyMissing});
  }
  const board=[...tables.get('crime')!,...tables.get('directors')!];
  const missing:Row[]=[];
  for(const key of ['crime','directors'] as const)if(!tables.get(key)!.length)missing.push([groupTitle[key],'Not quoted in this program']);
  if(missing.length)board.push({heading:'Coverage status',rows:missing});
  const liability=[...tables.get('liability')!,...tables.get('umbrella')!,...tables.get('workers')!];
  const optionalRows=optional.flatMap((rows,i):Row[]=>rows.length?rows:i<3?[[optionalLabels[i],'Not quoted in this program']]:[]);
  return [
    {heading:'Property coverage and deductibles',tables:property},
    {heading:'Optional coverages',tables:[{heading:'',rows:optionalRows}]},
    {heading:tables.get('workers')!.length?'Liability and workers’ compensation':'Liability coverage',tables:liability},
    {heading:'Crime and board liability',tables:board},
    {heading:'Other coverage',tables:other}
  ].filter(section=>section.tables.length);
}
