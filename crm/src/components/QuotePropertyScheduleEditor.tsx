import QuoteBuildingWorkspace from './QuoteBuildingWorkspace';
import {useEffect,useState} from 'react';
import {client} from '../lib/client';
import {useAsyncResource} from '../lib/useAsyncResource';
import {listAllPages} from '../../../shared/pagination';
import {projectProposalBuildings,PROPOSAL_BUILDING_FIELDS} from '../../../shared/proposalBuildings';
import {emptyQuotePropertySchedule,quotePropertyScheduleIssues,type QuotePropertySchedule} from '../../../shared/quotePropertySchedule';
import {Button} from './ui/Button';
import {Field} from './ui/Field';
import {currencyTerms} from './inputs';
import {Input} from './ui/Input';
import {Select} from './ui/Select';
import './QuotePropertyScheduleEditor.css';

export default function QuotePropertyScheduleEditor({accountId,value,onChange,showErrors=false,disabled=false,workspace=false}:{accountId:string;value?:QuotePropertySchedule;onChange:(value:QuotePropertySchedule|undefined)=>void;showErrors?:boolean;disabled?:boolean;workspace?:boolean}){
 const [open,setOpen]=useState(false);
 useEffect(()=>{if(showErrors&&value)setOpen(true);},[showErrors,value]);
 if(workspace)return <QuoteBuildingWorkspace accountId={accountId} value={value??emptyQuotePropertySchedule()} onChange={onChange} showErrors={showErrors} disabled={disabled}/>;
 return <details className="coverage-entry-section quote-property-schedule" open={open} onToggle={e=>setOpen(e.currentTarget.open)}><summary>Buildings &amp; blankets <span className="muted">{value?.buildings.length?`· ${value.buildings.length} linked`: '· Add only when quoted'}</span></summary>
   {open&&<ScheduleFields accountId={accountId} value={value??emptyQuotePropertySchedule()} onChange={onChange} showErrors={showErrors} disabled={disabled}/>}
 </details>;
}
function ScheduleFields({accountId,value,onChange,showErrors,disabled}:{accountId:string;value:QuotePropertySchedule;onChange:(value:QuotePropertySchedule|undefined)=>void;showErrors:boolean;disabled:boolean}){
 const buildings=useAsyncResource(async()=>projectProposalBuildings(await listAllPages(nextToken=>client.models.Building.list({filter:{accountId:{eq:accountId}},nextToken,selectionSet:[...PROPOSAL_BUILDING_FIELDS]})),accountId),[accountId],{initialData:[],clearDataOnError:()=>true});
 const change=(patch:Partial<QuotePropertySchedule>)=>onChange({...value,...patch,reviewed:false});
 const issues=quotePropertyScheduleIssues(value);
 const missing=(v:string)=>showErrors&&!v.trim();
 return <div className="quote-property-body">
  <p className="small muted">Link the buildings covered by this carrier quote. Enter scheduled limits individually, or define a blanket once and link its buildings. Limits and deductible bases come from the carrier, not property values.</p>
  {buildings.error&&<p role="alert">{buildings.error} <Button type="button" variant="link" onClick={()=>void buildings.refetch()}>Reload buildings</Button></p>}
  <div className="quote-property-actions"><Field label="Add a covered building">{c=><Select {...c} disabled={disabled||buildings.loading||!!buildings.error||value.buildings.length>=20} value="" onChange={e=>{const b=buildings.data?.find(b=>b.id===e.target.value);if(b)change({buildings:[...value.buildings,{buildingId:b.id,buildingVersion:b.updatedAt,label:b.label,address:b.streetAddress,blanketId:'',limit:'',deductible:'',windHail:''}]});}}><option value="">{buildings.loading?'Loading buildings…':'Choose a building…'}</option>{buildings.data?.filter(b=>!value.buildings.some(v=>v.buildingId===b.id)).map(b=><option key={b.id} value={b.id}>{b.label||'Building'} · {b.streetAddress||'Address not recorded'}</option>)}</Select>}</Field><Button type="button" variant="secondary" disabled={disabled||value.blankets.length>=20} onClick={()=>change({blankets:[...value.blankets,{id:crypto.randomUUID(),label:`Blanket ${value.blankets.length+1}`,limit:'',deductible:'',windHail:''}]})}>Add shared blanket</Button></div>
  {!buildings.loading&&!buildings.error&&!buildings.data?.length&&<p className="small">Add the building records under Property &amp; coverage first. Quoted amounts will still be entered here.</p>}
  {value.blankets.map((g,i)=>{const update=(p:Partial<typeof g>)=>change({blankets:value.blankets.map((v,n)=>n===i?{...v,...p}:v)});return <section className="quote-blanket-card" key={g.id}>
   <div className="quote-property-row"><Field label={<>Blanket name / covered property <span className="quote-required">*</span></>} error={missing(g.label)?'Name this blanket.':undefined}>{c=><Input {...c} aria-required="true" maxLength={120} value={g.label} onChange={e=>update({label:e.target.value})}/>}</Field><Field label={<>Shared quoted limit <span className="quote-required">*</span></>} error={missing(g.limit)?'Enter the quoted limit.':undefined}>{c=><Input {...c} aria-required="true" maxLength={400} placeholder="$24,000,000 across linked buildings" value={g.limit} onBlur={e=>{const text=currencyTerms(e.target.value);if(text!==e.target.value && text.length<=400)update({limit:text});}} onChange={e=>update({limit:e.target.value})}/>}</Field></div>
   <details><summary>Blanket deductibles</summary><div className="quote-property-row"><Field label="Blanket deductible / basis">{c=><Input {...c} maxLength={400} placeholder="$10,000 per occurrence" value={g.deductible} onBlur={e=>{const text=currencyTerms(e.target.value);if(text!==e.target.value && text.length<=400)update({deductible:text});}} onChange={e=>update({deductible:e.target.value})}/>}</Field><Field label="Blanket wind / hail terms">{c=><Input {...c} maxLength={400} placeholder="2% of TIV; $25,000 minimum" value={g.windHail} onBlur={e=>{const text=currencyTerms(e.target.value);if(text!==e.target.value && text.length<=400)update({windHail:text});}} onChange={e=>update({windHail:e.target.value})}/>}</Field></div></details>
   <div className="quote-property-footer"><span className="small muted">{value.buildings.filter(b=>b.blanketId===g.id).length} linked buildings · One shared limit</span><Button type="button" variant="link" disabled={disabled||value.buildings.some(b=>b.blanketId===g.id)} onClick={()=>change({blankets:value.blankets.filter(b=>b.id!==g.id)})}>Remove blanket</Button></div>
   {value.buildings.some(b=>b.blanketId===g.id)&&<span className="small muted">Reassign linked buildings before removing this blanket.</span>}
  </section>;})}
  {value.buildings.map((b,i)=>{const current=buildings.data?.find(v=>v.id===b.buildingId),stale=!!current&&(current.updatedAt!==b.buildingVersion||current.label!==b.label||current.streetAddress!==b.address),update=(p:Partial<typeof b>)=>change({buildings:value.buildings.map((v,n)=>n===i?{...v,...p}:v)});return <section className="quote-building-card" key={b.buildingId}>
   <div className="quote-property-footer"><div><strong>{b.label||'Building'}</strong><p className="small muted">{b.address||'Address not recorded'}</p></div><Button type="button" variant="link" onClick={()=>change({buildings:value.buildings.filter(v=>v.buildingId!==b.buildingId)})}>Remove building</Button></div>
   {stale&&<p role="alert" className="small error-text">The property record changed. <Button type="button" variant="link" onClick={()=>update({buildingVersion:current!.updatedAt,label:current!.label,address:current!.streetAddress})}>Refresh building link</Button> Then review its quoted terms.</p>}
   {!buildings.loading&&!buildings.error&&!current&&<p role="alert" className="small error-text">This building is unavailable. Remove this link and select a current building.</p>}
   <div className="quote-property-row"><Field label={`Limit arrangement for ${b.label||b.address}`}>{c=><Select {...c} value={b.blanketId} onChange={e=>update({blanketId:e.target.value,...(e.target.value?{limit:''}:{})})}><option value="">Individual scheduled limit</option>{value.blankets.map(g=><option key={g.id} value={g.id}>{g.label||'Unnamed blanket'}</option>)}</Select>}</Field>
   {!b.blanketId?<Field label={<>Quoted limit for {b.label||b.address} <span className="quote-required">*</span></>} error={missing(b.limit)?'Enter the quoted building limit.':undefined}>{c=><Input {...c} aria-required="true" maxLength={400} value={b.limit} onBlur={e=>{const text=currencyTerms(e.target.value);if(text!==e.target.value && text.length<=400)update({limit:text});}} placeholder="$12,000,000" onChange={e=>update({limit:e.target.value})}/>}</Field>:<p className="small quote-shared-limit">Shared limit: <strong>{value.blankets.find(g=>g.id===b.blanketId)?.limit||'Not recorded'}</strong><br/>Not an additional building limit</p>}</div>
   <details><summary>{b.blanketId?'Building deductible exceptions':'Building deductibles'}</summary><p className="small muted">{b.blanketId?'Leave blank to use the blanket terms. Enter an exception only when the carrier specifies it.':'Include the basis, percentage, minimum and maximum where quoted. Blank terms remain not recorded.'}</p><div className="quote-property-row"><Field label={`Deductible for ${b.label||b.address}`}>{c=><Input {...c} maxLength={400} value={b.deductible} onBlur={e=>{const text=currencyTerms(e.target.value);if(text!==e.target.value && text.length<=400)update({deductible:text});}} onChange={e=>update({deductible:e.target.value})}/>}</Field><Field label={`Wind / hail for ${b.label||b.address}`}>{c=><Input {...c} maxLength={400} value={b.windHail} onBlur={e=>{const text=currencyTerms(e.target.value);if(text!==e.target.value && text.length<=400)update({windHail:text});}} onChange={e=>update({windHail:e.target.value})}/>}</Field></div></details>
  </section>;})}
  {!!(value.buildings.length||value.blankets.length)&&<>
   <details><summary>Carrier source reference</summary><div className="quote-property-row"><Field label="Schedule source document / revision">{c=><Input {...c} maxLength={200} value={value.source} onChange={e=>change({source:e.target.value})}/>}</Field><Field label="Schedule source page">{c=><Input {...c} type="number" min={1} max={10000} value={value.page??''} onChange={e=>change({page:e.target.value?Number(e.target.value):null})}/>}</Field></div><p className="small muted">Source references stay internal. Review the carrier PDF before confirming.</p></details>
   <label className="proposal-section-choice"><Input type="checkbox" aria-required="true" aria-invalid={showErrors&&!value.reviewed||undefined} checked={value.reviewed} onChange={e=>onChange({...value,reviewed:e.target.checked})}/>I reviewed the building links, limits and deductible terms against the carrier quote.</label>
   {showErrors&&issues.length>0&&<p className="small error-text" role="alert">{issues.join('. ')}.</p>}
   <p className="small muted">These terms appear with this carrier in the proposal. They do not change the quoted premium.</p>
  </>}
 </div>;
}
