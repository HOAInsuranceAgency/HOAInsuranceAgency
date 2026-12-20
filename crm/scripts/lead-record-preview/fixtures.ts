import { accounts, communicationRequest as baseRequest, scenario as baseScenario } from '../lead-list-preview/fixtures';
import type { CarrierWork } from '../../../shared/carrierWork';
import { emptyCommercialPlan } from '../../../shared/quotePackages';
export const scenario = baseScenario;
type Row = Record<string, any>;
const copy = <T,>(value: T): T => structuredClone(value);
const account = accounts[0];
Object.assign(account, { name:'Maple Grove Condominium Association (fictional)', currentAgent:'Regional Insurance (fictional)', yearBuilt:1998, stage:scenario==='client'||scenario==='letter'?'CLIENT':'LEAD' });
const rows: Record<string, Row[]> = {
  Account: [account],
  Contact: [{id:'contact-maple',accountId:'maple',name:'Jordan Ellis (fictional)',type:'PRESIDENT',email:'board@example.invalid',phone:'6175550100',isPrimary:true}],
  PriorCarrier: [{id:'prior-1',accountId:'maple',carrierName:'Harbor Mutual (fictional)',lineOfBusiness:'Property',policyNumber:'SAMPLE-2026',premium:42000,effectiveDate:'2026-02-01',expirationDate:'2027-02-01'}],
  Loss: [{id:'loss-1',accountId:'maple',dateOfLoss:'2025-03-12',lineOfBusiness:'Property',typeOfLoss:'Water damage',description:'Fictional kitchen pipe leak; repairs completed.',amountPaid:8500,amountReserved:0,claimStatus:'CLOSED'}],
  Building: [{id:'building-1',accountId:'maple',label:'Main residential building',streetAddress:'125 Sample Drive',sqft:84000,individualBuildingValue:24000000,city:'Worcester',state:'MA',zip:'01608',yearBuilt:1998,unitCount:84}],
  Document: [],
  Carrier: [{ id:'market-one', name:'Harbor Mutual (fictional)', appointed:true, marketType:'DIRECT_CARRIER', states:['MA','RI'], primaryUnderwriterName:'Taylor Reed (fictional)', primaryUnderwriterEmail:'taylor@example.invalid', notes:'Fictional appointment for layout review.' }],
  AppetiteGuide: [
    {id:'appetite-one',carrierId:'market-one',states:['MA','RI'],linesWritten:['Commercial Property','General Liability'],minValue:1000000,maxValue:30000000,minConstructionYear:1980,notes:'Condominium associations. Confirm current underwriting terms before submitting.',bestFitBusiness:'Well-maintained associations'},
    {id:'appetite-two',carrierId:'market-two',states:['MA'],linesWritten:['Commercial Property','General Liability'],maxRentalPct:20,maxLosses:1,notes:'Five-year loss runs and rental occupancy are required.'},
    {id:'appetite-three',carrierId:'market-three',states:['RI'],linesWritten:['General Liability'],maxValue:10000000},
  ],
  Party: [{ id:'management',kind:'ORGANIZATION',name:'Maple Community Management (fictional)',email:'manager@example.invalid',phone:'6175550101',categories:['MANAGEMENT_COMPANY'],archived:false,notes:'Coordinates board meetings and renewal documents.',version:1 }],
  AgencySettings: [{ id:'AGENCY',agencyNpn:'00000000',drlpNpn:'00000000',agencyEin:'00-0000000' }],
  Invoice: [{ id:'invoice-sent',accountId:'maple',number:'SAMPLE-SENT',status:'SENT',issuedAt:'2026-12-01',dueAt:'2026-12-15' },{id:'invoice-failed',accountId:'maple',number:'SAMPLE-FAILED',status:'SENT',stripePaymentIntentId:'pi_fictional_failed',issuedAt:'2026-12-01',dueAt:'2026-12-15'}],
  InvoiceLine: [{id:'line-sent',invoiceId:'invoice-sent',kind:'PREMIUM',description:'Fictional premium',retailAmount:1200,costAmount:960},{id:'line-failed',invoiceId:'invoice-failed',kind:'PREMIUM',description:'Fictional premium',retailAmount:850,costAmount:680}],
  Activity: [{id:'activity-1',entityId:'maple',occurredAt:'2026-12-07T14:00:00Z',summary:'Property details reviewed (fictional)',actorName:'Alex Sales'}],
};
rows.Carrier.push(
  {id:'market-two',name:'Northfield Specialty (fictional)',appointed:true,marketType:'DIRECT_CARRIER',states:['MA']},
  {id:'market-three',name:'Coastal Markets (fictional)',appointed:true,marketType:'DIRECT_CARRIER',states:['RI']},
);
if (scenario === 'letter') {
  const year = new Date().getFullYear();
  const common = { accountId: 'maple', status: 'ACTIVE', billType: 'DIRECT', datePolicyBound: new Date().toISOString(),
    effectiveDate: year + '-12-01', expirationDate: (year + 1) + '-12-01', updatedAt: new Date().toISOString() };
  rows.Policy = [
    { ...common, id: 'property', policyNumber: 'SAMPLE-101', carrierId: 'market-one', lines: ['Commercial Property'],
      premium: 42000, blanketLimit: 24000000, replacementCostType: 'RC', perOccurrenceDeductible: 10000,
      coverageDetails: { terms: { property: { schedule: 'Main residential building' } } } },
    { ...common, id: 'liability', policyNumber: 'SAMPLE-102', carrierId: 'market-two', lines: ['General Liability'],
      premium: 3600, glEachOccurrence: 1000000, glGeneralAggregate: 2000000 },
    { ...common, id: 'directors', policyNumber: 'SAMPLE-103', carrierId: 'market-three', lines: ['D&O'],
      premium: 1900, coverageDetails: { terms: { directors: { limit: '$1,000,000 each claim / $2,000,000 aggregate' } } } },
  ];
}
const modelNames = ['Account','Contact','PriorCarrier','Loss','Building','Blanket','GlApplication','GlClassCode','DoApplication','DoCoveragePart','Quote','Policy','Invoice','InvoiceLine','Certificate','Document','PfLoan','Activity','Party','HoneycombSubmission','HoneycombEstimate','UserProfile','Carrier','AppetiteGuide','AgencySettings','Commission'];
function editable() { if(scenario==='read-only') throw new Error('This example is read-only.'); }
function model(name: string) {
  const data = rows[name] ?? (rows[name] = []);
  const listRows = async () => ({data:copy(data),nextToken:null});
  const methods: Record<string, (...args: any[]) => Promise<any>> = {
    list:listRows, get:async ({id}:Row) => ({data:copy(data.find(r=>r.id===id)??null)}),
    create:async (input:Row) => { editable(); const row={...input,id:crypto.randomUUID()};data.push(row);return {data:copy(row)}; },
    update:async (input:Row) => { editable(); const row=data.find(r=>r.id===input.id);if(!row)throw new Error('Fictional row not found.');Object.assign(row,input);return {data:copy(row)}; },
    delete:async ({id}:Row) => { editable();const index=data.findIndex(r=>r.id===id);if(index<0)throw new Error('Fictional row not found.');return {data:copy(data.splice(index,1)[0])}; },
  };
  return new Proxy(methods,{get:(target,key:string)=>target[key]??(key.startsWith('list')?listRows:undefined)});
}
const unavailable = async () => { throw new Error('This action is outside the local layout review. No live services are connected.'); };
export const client = {
  models:Object.fromEntries(modelNames.map(name=>[name,model(name)])),
  queries:new Proxy({honeycombSubmissionSettings:async()=>({data:{enabled:false,environment:'disabled'}})},{get:(target,key:string)=>target[key as keyof typeof target]??unavailable}),
  mutations:new Proxy({}, {get:()=>unavailable}),
};
const notes: Row[] = [{id:'note-initial',channel:'NOTE',direction:'INTERNAL',at:'2026-12-07T14:15:00Z',text:'Board requested a follow-up on the renewal (fictional).'}];
let work: CarrierWork = { accountId: 'maple', entries: [], version: 0 };
let uploadLinkVersion = 0;
let uploadLinkExpiry = '2027-01-30T15:00:00Z';
export async function communicationRequest(operation:string,input:Row={}) {
  if (scenario === 'letter' && input.accountId === 'maple') {
    if (operation === 'policyHandoffs') return { actorId: 'rep-alex', handoffs: [{
      accountId: 'maple', policyId: 'property', ownerId: 'rep-alex', version: 1,
      tasks: [{ id: 'policyReview', label: 'Review policy and final number', ownerId: 'rep-alex', status: 'DONE',
        completedAt: new Date().toISOString(), dueAt: new Date().toISOString() }], escalations: {},
    }] };
    if (operation === 'handoffResources') return { policies: rows.Policy.map(p => ({
      policyId: p.id, documents: copy(rows.Document.filter(doc => doc.policyId === p.id)), invoices: [],
    })) };
    if (operation === 'relationshipContext') return { version: 1, relationships: [
      { id: 'link-1', partyId: 'management', accountId: 'maple', role: 'MANAGER', validFrom: '2026-01-01' },
    ] };
  }
  if(operation==='carrierWork' || operation==='updateCarrierWork') {
    if(input.accountId!=='maple') throw new Error('Fictional account not found.');
    if(operation==='updateCarrierWork') {
      editable();
      if(input.version!==work.version)throw new Error('Carrier work changed. Refresh before saving.');
      if(input.action==='add' && !rows.Carrier.some(c=>c.id===input.carrierId && c.appointed)) throw new Error('Choose an appointed carrier.');
      const entries=input.action==='remove' ? work.entries.filter(e=>e.carrierId!==input.carrierId) : work.entries.some(e=>e.carrierId===input.carrierId) ? work.entries : [...work.entries,{carrierId:input.carrierId,addedAt:new Date().toISOString(),addedBy:'rep-alex'}];
      work={...work,entries,version:work.version+1};
    }
    return {work:copy(work),losses:copy(rows.Loss.filter(loss=>loss.accountId===input.accountId))};
  }
  if(operation==='commercialTable') {
    const result=await baseRequest(operation,input);
    return {...result,items:result.items.map((item:Row)=>({...item,plan:{...item.plan,requiredLines:['Commercial Property','General Liability']}}))};
  }
  if(operation==='context') {
    const current=await baseRequest('leadProgress',{accountId:'maple'});
    const people=await baseRequest('team');
    return {...current,...people,tasks:[],communications:copy(notes),issues:[]};
  }
  if(operation==='relationshipContext')return {relationships:[],version:0};
  if(operation==='relationshipProfiles')return {items:copy(rows.Party.filter(row=>(input.ids??[]).includes(row.id)))};
  if(operation==='relationshipSearch')return {items:copy(rows.Party.filter(row=>(!input.kind||row.kind===input.kind)&&(!input.query||row.name.toLowerCase().includes(String(input.query).toLowerCase()))))};
  if(operation==='relationshipPortfolio')return {items:[{id:'link-1',relationship:{id:'link-1',accountId:'maple',partyId:'management',role:'MANAGER',validFrom:'2026-01-01'},account:copy(account)}]};
  if(operation==='relationshipAffiliations')return {items:[]};
  if(operation==='documentUploadLink'||operation==='renewDocumentUploadLink') {
    if(operation==='renewDocumentUploadLink') { editable(); if(input.version!==uploadLinkVersion)throw new Error('Refresh the fictional upload link.'); uploadLinkVersion++; uploadLinkExpiry=new Date(Date.now()+60*86400000).toISOString(); }
    return {version:uploadLinkVersion,portal:{id:'sample-portal',url:'https://example.invalid/documents/?t=fictional-review-only',expiresAt:uploadLinkExpiry,expired:Date.parse(uploadLinkExpiry)<=Date.now(),revoked:false,full:false}};
  }
  if(operation==='commercial')return {plan:emptyCommercialPlan('maple'),quotes:[],policies:[]};
  if(operation==='addNote') { editable(); notes.unshift({id:crypto.randomUUID(),channel:'NOTE',direction:'INTERNAL',text:input.text??input.body??input.note,at:new Date().toISOString()});return {ok:true}; }
  return baseRequest(operation,input);
}
// The local letter preview keeps test PDFs in this tab only.
const files = new Map<string, URL>();
export async function getUrl({ path }: { path: string }) {
  const url = files.get(path);
  return url ? { url } : unavailable();
}
export function uploadData({ path, data }: { path: string; data: File }) {
  if (scenario !== 'letter' || !path.startsWith('documents/ACCOUNT/maple/')) return { result: unavailable() };
  files.set(path, new URL(URL.createObjectURL(data)));
  return { result: Promise.resolve({ path }) };
}
export const downloadData=()=>({result:unavailable()});
export const certificateUploadExists=unavailable;
export const remove=unavailable;
export const list=async()=>({items:[]});
