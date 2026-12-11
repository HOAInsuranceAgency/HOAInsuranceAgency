import type {State,Run} from './types';
import type {Focus} from './ui';
import {money} from './workflow';

/** Only facts used by this editor participate in its private-draft comparison. */
export function draftFacts(s:State,focus:Focus,run:Run):Record<string,string>{
  const records:Record<string,unknown>={};
  const statement=s.statements.find(st=>focus.kind==='row'?st.rows.some(r=>r.id===focus.id):st.id===focus.id);
  const receipt=s.receipts.find(r=>r.id===focus.id);
  const policy=s.policies.find(p=>p.id===focus.id);
  if(focus.kind==='policy'){
    records.Policy=policy;records.Account=s.accounts.find(a=>a.id===policy?.accountId);
    records.Agreements=s.agreements;records['Source decisions']=s.statements.flatMap(st=>st.rows.filter(r=>r.policyId===focus.id));
  }else if(focus.kind==='account')records.Account=s.accounts.find(a=>a.id===focus.id);
  else if(focus.kind==='statement'||focus.kind==='row'){
    records.Statement=statement;records.Receipts=s.receipts.filter(r=>r.portions[statement?.id||'']);records.Evidence=s.documents.filter(d=>d.carrierId===statement?.carrierId);
  }else if(focus.kind==='receipt'){
    records.Receipt=receipt;records.Evidence=s.documents.find(d=>d.id===receipt?.evidence.id);records.Statements=s.statements.filter(st=>st.carrierId===receipt?.carrierId);
  }else if(focus.kind==='settings')records.Settings=s.settings;
  else if(focus.kind==='schedule'){records.Schedule={from:run.from,cutoff:run.cutoff,payday:run.payday,carrierExceptions:run.carrierExceptions};records.Settings=s.settings;}
  else if(['finish','approve','report'].includes(focus.kind)){
    records.Payroll=run;records.Statements=s.statements.filter(st=>run.statementIds.includes(st.id));records.Policies=s.policies;records.Accounts=s.accounts;records.Agreements=s.agreements;records.Receipts=s.receipts;records.Evidence=s.documents.filter(d=>d.runId===run.id);
  }else if(focus.kind==='add'){records.Formats=s.formats;records.Carriers=s.carriers;}
  const result:Record<string,string>={};
  const names:Record<string,string>=Object.fromEntries([...s.accounts,...s.employees,...s.carriers,...s.agreements,...s.statements,...s.documents,...s.runs].map(x=>[x.id,x.name]));
  s.policies.forEach(p=>{names[p.id]=p.number;});s.receipts.forEach(r=>{names[r.id]=r.reference;});
  function flatten(value:unknown,path:string,key=''){
    if(value==null)return;
    if(Array.isArray(value)){value.forEach((v,i)=>flatten(v,`${path} · ${(v as {name?:string;number?:string;reference?:string;id?:string})?.name||(v as {number?:string})?.number||(v as {reference?:string})?.reference||(v as {id?:string})?.id||i+1}`,key));return;}
    if(typeof value==='object'){Object.entries(value).filter(([k])=>!['fingerprint','reviewedFingerprint'].includes(k)).forEach(([k,v])=>flatten(v,path+' · '+k.replace(/([A-Z])/g,' $1').toLowerCase(),k));return;}
    result[path]=typeof value==='number'&&/amount|premium|total|agency|employee|collected|supplierDue|credits/i.test(key)&&!key.endsWith('Bps')?money(value):typeof value==='number'&&key.endsWith('Bps')?`${value/100}%`:typeof value==='boolean'?(value?'Yes':'No'):names[String(value)]||String(value);
  }
  Object.entries(records).forEach(([label,value])=>flatten(value,label));
  return result;
}
export const draftBaseKey=(scope:string)=>`$base:${scope}`;
export function draftDifferences(before:Record<string,string>,after:Record<string,string>){return [...new Set([...Object.keys(before),...Object.keys(after)])].filter(k=>before[k]!==after[k]).map(label=>({label,before:before[label]||'Not saved',after:after[label]||'Not saved'}));}
