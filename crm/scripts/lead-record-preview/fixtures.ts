import { accounts, communicationRequest as baseRequest, scenario as baseScenario } from '../lead-list-preview/fixtures';
import { emptyCommercialPlan } from '../../../shared/quotePackages';
export const scenario = baseScenario;
type Row = Record<string, any>;
const copy = <T,>(value: T): T => structuredClone(value);
const account = accounts[0];
Object.assign(account, { name:'Maple Grove Condominium Association (fictional)', currentAgent:'Regional Insurance (fictional)', yearBuilt:1998, stage:scenario==='client'?'CLIENT':'LEAD' });
const rows: Record<string, Row[]> = {
  Account: [account],
  Contact: [{id:'contact-maple',accountId:'maple',name:'Jordan Ellis (fictional)',type:'PRESIDENT',email:'board@example.invalid',phone:'6175550100',isPrimary:true}],
  PriorCarrier: [{id:'prior-1',accountId:'maple',carrierName:'Harbor Mutual (fictional)',lineOfBusiness:'Property',policyNumber:'SAMPLE-2026',premium:42000,effectiveDate:'2026-02-01',expirationDate:'2027-02-01'}],
  Loss: [{id:'loss-1',accountId:'maple',dateOfLoss:'2025-03-12',lineOfBusiness:'Property',typeOfLoss:'Water damage',description:'Fictional kitchen pipe leak; repairs completed.',amountPaid:8500,amountReserved:0,claimStatus:'CLOSED'}],
  Building: [{id:'building-1',accountId:'maple',label:'Main residential building',streetAddress:'125 Sample Drive',sqft:84000,individualBuildingValue:24000000,city:'Worcester',state:'MA',zip:'01608',yearBuilt:1998,unitCount:84}],
  Document: [],
};
const modelNames = ['Account','Contact','PriorCarrier','Loss','Building','Blanket','GlApplication','GlClassCode','DoApplication','DoCoveragePart','Quote','Policy','Invoice','Certificate','Document','PfLoan','Activity','Party','HoneycombSubmission','HoneycombEstimate','UserProfile','Carrier','AgencySettings','Commission'];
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
const notes: Row[] = [];
export async function communicationRequest(operation:string,input:Row={}) {
  if(operation==='context') {
    const current=await baseRequest('leadProgress',{accountId:'maple'});
    const people=await baseRequest('team');
    return {...current,...people,tasks:[],communications:copy(notes),issues:[]};
  }
  if(operation==='relationshipContext')return {relationships:[],version:0};
  if(operation==='relationshipProfiles'||operation==='relationshipSearch')return {items:[]};
  if(operation==='commercial')return {plan:emptyCommercialPlan('maple'),quotes:[],policies:[]};
  if(operation==='addNote') { editable(); notes.unshift({id:crypto.randomUUID(),channel:'NOTE',body:input.body??input.note,occurredAt:new Date().toISOString(),createdAt:new Date().toISOString()});return {ok:true}; }
  return baseRequest(operation,input);
}
export const getUrl=unavailable;
export const uploadData=()=>({result:unavailable()});
export const downloadData=()=>({result:unavailable()});
export const remove=unavailable;
export const list=async()=>({items:[]});
