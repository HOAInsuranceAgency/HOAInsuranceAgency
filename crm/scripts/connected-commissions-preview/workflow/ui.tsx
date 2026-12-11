import { createContext, useContext, useState, type MutableRefObject, type ReactNode } from 'react';
import { Button } from '../../../src/components/ui/Button';
import { Input } from '../../../src/components/ui/Input';
import { Select } from '../../../src/components/ui/Select';
import type { Command } from './workflow';
import { dateLabel, money } from './workflow';
import type { Ref, Run, State } from './types';
export { Button, Input, Select };
export const DraftContext=createContext<MutableRefObject<Record<string,unknown>>|null>(null);
export const DraftScopeContext=createContext('workspace');
export const DraftFactsContext=createContext<{facts:Record<string,string>;changed:()=>void}>({facts:{},changed:()=>{}});
export function useFormDraft<T>(key:string,initial:T):[T,(value:T)=>void]{const scope=useContext(DraftScopeContext);return useDraftValue(`${scope}:${key}`,initial);}
export function useDraftValue<T>(key:string,initial:T):[T,(value:T)=>void]{const cache=useContext(DraftContext),scope=useContext(DraftScopeContext),source=useContext(DraftFactsContext);const [value,setValue]=useState<T>(()=>cache&&key in cache.current?cache.current[key] as T:initial);return [value,(next:T)=>{if(cache){if(JSON.stringify(next)===JSON.stringify(initial)){delete cache.current[key];if(!Object.keys(cache.current).some(k=>k.startsWith(scope+':')))delete cache.current[`$base:${scope}`];}else{cache.current[`$base:${scope}`]??=structuredClone(source.facts);cache.current[key]=next;}}setValue(next);source.changed();}];}
export type Focus = {kind:Ref['kind']|'add'|'schedule'|'approve'|'finish'|'settings'|'records'|'activity'|'calculations'|'history';id:string;version?:number};
export interface ViewProps { state:State; run:Run; writable:boolean; commit:(command:Command)=>boolean; open:(focus:Focus|null)=>void; }
export function Field({label,children,hint}:{label:string;children:ReactNode;hint?:string}) {return <div className="cw-field"><label><span>{label}</span>{children}</label>{hint&&<small>{hint}</small>}</div>;}
export function RecordLink({refValue,children,open}:{refValue:Focus;children:ReactNode;open:ViewProps['open']}) {return <a href={`#/record/${refValue.kind}/${encodeURIComponent(refValue.id)}`} onClick={e=>{if(e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;e.preventDefault();open(refValue);}}>{children}</a>;}
export function Notice({children}:{children:ReactNode}) {return <p className="cw-notice">{children}</p>;}
export function CurrencyInput({label,value,onChange}:{label:string;value:number;onChange:(cents:number)=>void}){
  const [editing,setEditing]=useState(false);const [raw,setRaw]=useState((value/100).toFixed(2));
  return <Field label={label}><Input inputMode="decimal" value={editing?raw:money(value)} onFocus={()=>{setRaw((value/100).toFixed(2));setEditing(true);}} onChange={e=>{setRaw(e.target.value);e.target.setCustomValidity(/^\d+(?:\.\d{0,2})?$/.test(e.target.value.replace(/[$,]/g,''))?'':'Enter a USD amount with up to two decimal places.');}} onBlur={()=>{const n=raw.replace(/[$,]/g,'');if(/^\d+(?:\.\d{0,2})?$/.test(n)){onChange(Math.round(Number(n)*100));setEditing(false);} }} aria-invalid={editing&&!/^\d+(?:\.\d{0,2})?$/.test(raw.replace(/[$,]/g,''))}/></Field>;
}
export function EvidencePicker({state,allowed,value,onChange,label='Supporting record',open}:{state:State;allowed:Ref[];value:string;onChange:(id:string)=>void;label?:string;open:ViewProps['open']}){
  const [search,setSearch]=useState('');
  const options=allowed.map(ref=>({ref,name:recordLabel(state,ref)}));const selected=options.find(x=>x.ref.id===value);
  const visible=options.filter(o=>o.ref.id===value||o.name.toLowerCase().includes(search.toLowerCase()));
  return <div className="cw-picker"><Field label={`Find ${label.toLowerCase()}`}><Input type="search" placeholder="Search by name or date" value={search} onChange={e=>setSearch(e.target.value)}/></Field><Field label={label}><Select value={value} onChange={e=>onChange(e.target.value)}><option value="">Choose a linked record</option>{visible.map(o=><option key={o.ref.id} value={o.ref.id}>{o.name}</option>)}</Select></Field>{selected&&<RecordLink refValue={selected.ref} open={open}>View selected record</RecordLink>}{!options.length&&<small>No applicable saved records. Add external evidence below.</small>}</div>;
}
export function recordLabel(s:State,r:Ref|Focus):string {
  if(r.kind==='account')return s.accounts.find(x=>x.id===r.id)?.name||r.id;
  if(r.kind==='policy')return s.policies.find(x=>x.id===r.id)?.number||r.id;
  if(r.kind==='agreement')return s.agreements.find(x=>x.id===r.id)?.name||r.id;
  if(r.kind==='statement')return s.statements.find(x=>x.id===r.id)?.name||r.id;
  if(r.kind==='receipt'){const x=s.receipts.find(x=>x.id===r.id);return x?`${x.reference} · ${money(x.amount)} · ${dateLabel(x.receivedOn)}`:r.id;}
  if(r.kind==='document'){const x=s.documents.find(x=>x.id===r.id);return x?`${x.name} · ${dateLabel(x.date)}`:r.id;}
  if(r.kind==='invoice')return s.invoices.find(x=>x.id===r.id)?.name||r.id;
  if(r.kind==='row')return 'Correct source row';
  return {add:'Add statements',schedule:'Payroll dates',approve:'Review payroll',finish:'Payroll handoff',settings:'Workflow settings',records:'Connected CRM records',activity:'Activity',calculations:'Calculation details',history:'Payroll history',report:'Approved report'}[r.kind]||r.id;
}
