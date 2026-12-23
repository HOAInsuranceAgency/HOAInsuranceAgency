/** Explicit carrier terms. CRM property values never supply quoted limits. */
export interface QuoteBuildingTerm {
  buildingId:string; buildingVersion:string; label:string; address:string;
  blanketId:string; limit:string; deductible:string; windHail:string;
}
export interface QuoteBlanketTerm { id:string; label:string; limit:string; deductible:string; windHail:string }
export interface QuotePropertySchedule {
  buildings:QuoteBuildingTerm[]; blankets:QuoteBlanketTerm[];
  source:string; page:number|null; reviewed:boolean;
}
export const emptyQuotePropertySchedule = ():QuotePropertySchedule => ({buildings:[],blankets:[],source:'',page:null,reviewed:false});
function object(v:unknown):Record<string,unknown>{if(!v||typeof v!=='object'||Array.isArray(v))throw new Error('Review the building and blanket terms.');return v as Record<string,unknown>;}
function text(v:unknown,max=400){if(v==null)return '';if(typeof v!=='string'||v.length>max||/[\x00-\x1f\x7f]/.test(v))throw new Error('Review the building or blanket text.');return v.trim();}
function identifier(v:unknown){const s=text(v,128);if(!/^[a-zA-Z0-9_-]{1,128}$/.test(s))throw new Error('Select a saved building or blanket.');return s;}
function list(v:unknown){if(!Array.isArray(v)||v.length>20)throw new Error('Use up to 20 buildings and 20 blankets per quote.');return v;}
export function normalizeQuotePropertySchedule(v:unknown):QuotePropertySchedule|undefined {
  if(v==null)return undefined;
  const raw=object(v),buildings=list(raw.buildings).map(v=>{
    const b=object(v);return {buildingId:identifier(b.buildingId),buildingVersion:text(b.buildingVersion,80),label:text(b.label,200),address:text(b.address,300),blanketId:b.blanketId?identifier(b.blanketId):'',limit:text(b.limit),deductible:text(b.deductible),windHail:text(b.windHail)};
  }),blankets=list(raw.blankets).map(v=>{const b=object(v);return {id:identifier(b.id),label:text(b.label,120),limit:text(b.limit),deductible:text(b.deductible),windHail:text(b.windHail)};});
  if(new Set(buildings.map(b=>b.buildingId)).size!==buildings.length||new Set(blankets.map(b=>b.id)).size!==blankets.length)throw new Error('Link each building once and use distinct blanket identifiers.');
  if(buildings.some(b=>b.blanketId&&!blankets.some(g=>g.id===b.blanketId)))throw new Error('Choose a blanket on this quote or use a scheduled building limit.');
  if(buildings.some(b=>b.blanketId&&b.limit))throw new Error('A blanket-linked building uses its shared blanket limit. Clear its separate scheduled limit.');
  if(raw.page!=null&&(!Number.isInteger(raw.page)||Number(raw.page)<1||Number(raw.page)>10000))throw new Error('Source pages start at 1.');
  if(!buildings.length&&!blankets.length)return undefined;
  return {buildings,blankets,source:text(raw.source,200),page:raw.page==null?null:Number(raw.page),reviewed:raw.reviewed===true};
}
export function quotePropertyScheduleIssues(s:QuotePropertySchedule|undefined):string[] {
  if(!s)return [];
  const issues:string[]=[];
  if(!s.reviewed)issues.push('Confirm the building and blanket terms against the carrier quote');
  for(const b of s.buildings){
    if(!b.buildingVersion||!b.address)issues.push(`${b.label||'Building'}: select a current building with a recorded address`);
    if(!b.blanketId&&!b.limit.trim())issues.push(`${b.label||'Building'}: record the quoted building limit`);
  }
  for(const g of s.blankets){
    if(!g.label.trim()||!g.limit.trim())issues.push('Give each blanket a name and quoted shared limit');
    if(!s.buildings.some(b=>b.blanketId===g.id))issues.push(`${g.label||'Blanket'}: link at least one building`);
  }
  return issues;
}
export function assertQuoteBuildingSource(b:QuoteBuildingTerm,source:Record<string,unknown>|undefined,accountId:string){
  if(!source||source.accountId!==accountId||source.id!==b.buildingId||source.updatedAt!==b.buildingVersion||String(source.label??'').trim()!==b.label||String(source.streetAddress??'').trim()!==b.address)throw new Error('A quoted building changed or is unavailable on this account. Refresh its link in quote details and review the terms.');
}
/** Same text in internal comparison, customer portal and PDF. A shared limit is never summed. */
export function quotePropertyScheduleFacts(s:QuotePropertySchedule|undefined):[string,string][] {
  if(!s)return [];
  const unknown=(v:string)=>v||'Not recorded';
  return [
    ...s.blankets.map(g=>[`${g.label||'Blanket'} (shared limit)`,`${unknown(g.limit)} shared across: ${s.buildings.filter(b=>b.blanketId===g.id).map(b=>b.label||b.address).join('; ')}. Deductible: ${unknown(g.deductible)}. Wind / hail: ${unknown(g.windHail)}.`] as [string,string]),
    ...s.buildings.map(b=>{const g=s.blankets.find(g=>g.id===b.blanketId);return [`${b.label||'Building'} - ${b.address}`,`${g?`Part of ${g.label}; shared limit ${unknown(g.limit)} (not an additional building limit)`:`Scheduled limit: ${unknown(b.limit)}`}. Deductible: ${unknown(b.deductible||g?.deductible||'')}${g&&!b.deductible?' (blanket terms)':''}. Wind / hail: ${unknown(b.windHail||g?.windHail||'')}${g&&!b.windHail?' (blanket terms)':''}.`] as [string,string];})
  ];
}
