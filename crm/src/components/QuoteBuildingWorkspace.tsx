import {useEffect,useState} from 'react';
import {client} from '../lib/client';
import {useAsyncResource} from '../lib/useAsyncResource';
import {listAllPages} from '../../../shared/pagination';
import {projectProposalBuildings,PROPOSAL_BUILDING_FIELDS} from '../../../shared/proposalBuildings';
import {quotePropertyScheduleIssues,type QuotePropertySchedule,type QuoteBuildingTerm,type QuoteBlanketTerm} from '../../../shared/quotePropertySchedule';
import {Button} from './ui/Button';
import {Field} from './ui/Field';
import {Input} from './ui/Input';
import {CurrencyTermsInput} from './inputs';
import {Select} from './ui/Select';
import './QuoteBuildingWorkspace.css';

type Selection={kind:'building'|'blanket';id:string};
export default function QuoteBuildingWorkspace({accountId,value,onChange,showErrors,disabled}:{accountId:string;value:QuotePropertySchedule;onChange:(value:QuotePropertySchedule|undefined)=>void;showErrors:boolean;disabled:boolean}){
 const buildings=useAsyncResource(async()=>projectProposalBuildings(await listAllPages(nextToken=>client.models.Building.list({filter:{accountId:{eq:accountId}},nextToken,selectionSet:[...PROPOSAL_BUILDING_FIELDS]})),accountId),[accountId],{initialData:[],clearDataOnError:()=>true});
 const [selected,setSelected]=useState<Selection|null>(null);
 const [sourceOpen,setSourceOpen]=useState(!!value.source||value.page!=null);
 const [pendingAssignment,setPendingAssignment]=useState<{buildingId:string;blanketId:string}|null>(null);
 const currentSelection=selected&&(selected.kind==='building'?value.buildings.some(b=>b.buildingId===selected.id):value.blankets.some(b=>b.id===selected.id))?selected:value.blankets[0]?{kind:'blanket',id:value.blankets[0].id}:value.buildings[0]?{kind:'building',id:value.buildings[0].buildingId}:null;
 const b=currentSelection?.kind==='building'?value.buildings.find(b=>b.buildingId===currentSelection.id):undefined;
 const g=currentSelection?.kind==='blanket'?value.blankets.find(g=>g.id===currentSelection.id):undefined;
 const inherited=b?.blanketId?value.blankets.find(g=>g.id===b.blanketId):undefined;
 const issues=quotePropertyScheduleIssues(value);
 const update=(patch:Partial<QuotePropertySchedule>)=>onChange({...value,...patch,reviewed:false});
 const updateBuilding=(id:string,patch:Partial<QuoteBuildingTerm>)=>update({buildings:value.buildings.map(v=>v.buildingId===id?{...v,...patch}:v)});
 const updateBlanket=(id:string,patch:Partial<QuoteBlanketTerm>)=>update({blankets:value.blankets.map(v=>v.id===id?{...v,...patch}:v)});
 const assign=(building:QuoteBuildingTerm,blanketId:string)=>{
   if(blanketId&&building.limit.trim()){setPendingAssignment({buildingId:building.buildingId,blanketId});return;}
   updateBuilding(building.buildingId,{blanketId,limit:blanketId?'':building.limit});
 };
 const select=(next:Selection)=>{setSelected(next);setPendingAssignment(null);};
 // Open the first incomplete row when saving; never discard the other draft rows.
 useEffect(()=>{
   if(!showErrors)return;
   const invalidBlanket=value.blankets.find(g=>!g.label.trim()||!g.limit.trim()||!value.buildings.some(b=>b.blanketId===g.id));
   const invalidBuilding=value.buildings.find(b=>!b.address||!b.buildingVersion||(!b.blanketId&&!b.limit.trim()));
   if(invalidBlanket)setSelected({kind:'blanket',id:invalidBlanket.id});
   else if(invalidBuilding)setSelected({kind:'building',id:invalidBuilding.buildingId});
 },[showErrors]);
 const required=(text:string,message:string)=>showErrors&&!text.trim()?message:undefined;
 const current=b?buildings.data?.find(row=>row.id===b.buildingId):undefined;
 const stale=!!b&&!!current&&(current.updatedAt!==b.buildingVersion||current.label!==b.label||current.streetAddress!==b.address);
 return <fieldset disabled={disabled} className="building-workspace">
  <div className="building-workspace-heading"><div><h3>Buildings & blankets</h3><p>Define a shared limit once, then link its buildings. Enter individual terms only where the carrier specifies them.</p></div><span className={`building-review-state ${value.reviewed?'is-reviewed':''}`}>{value.buildings.length||value.blankets.length?value.reviewed?'Reviewed':'Review needed':'Optional detail'}</span></div>
  {buildings.error&&<p role="alert" className="quote-workspace-error">{buildings.error} <Button variant="link" onClick={()=>void buildings.refetch()}>Reload buildings</Button></p>}
  <div className="building-workspace-toolbar"><Field label="Add a covered building">{c=><Select {...c} value="" disabled={buildings.loading||!!buildings.error||value.buildings.length>=20} onChange={e=>{
   const row=buildings.data?.find(b=>b.id===e.target.value);if(!row)return;
   update({buildings:[...value.buildings,{buildingId:row.id,buildingVersion:row.updatedAt,label:row.label,address:row.streetAddress,blanketId:'',limit:'',deductible:'',windHail:''}]});select({kind:'building',id:row.id});
  }}><option value="">{buildings.loading?'Loading buildings…':'Choose a building…'}</option>{buildings.data?.filter(b=>!value.buildings.some(v=>v.buildingId===b.id)).map(b=><option key={b.id} value={b.id}>{b.label||'Building'} · {b.streetAddress||'Address not recorded'}</option>)}</Select>}</Field>
   <Button variant="secondary" disabled={value.blankets.length>=20} onClick={()=>{const id=crypto.randomUUID();update({blankets:[...value.blankets,{id,label:`Blanket ${value.blankets.length+1}`,limit:'',deductible:'',windHail:''}]});select({kind:'blanket',id});}}>Add shared blanket</Button>
  </div>
  {!buildings.loading&&!buildings.error&&!buildings.data?.length&&<p className="building-detail-help">Add building records under Property &amp; coverage first. Enter the carrier's quoted limits here after linking those buildings.</p>}
  <div className="building-workspace-layout">
   <nav className="building-workspace-list" aria-label="Quoted buildings and blankets">
    {!!value.blankets.length&&<h4>Shared blankets <span>{value.blankets.length}</span></h4>}
    {value.blankets.map(g=><Button key={g.id} variant="surface" aria-label={`Edit blanket: ${g.label||'Unnamed blanket'}`} aria-pressed={currentSelection?.kind==='blanket'&&currentSelection.id===g.id} onClick={()=>select({kind:'blanket',id:g.id})}><span className="building-choice"><strong>{g.label||'Unnamed blanket'}</strong><span>{g.limit||'Limit needed'} · {value.buildings.filter(b=>b.blanketId===g.id).length} linked</span></span></Button>)}
    <h4>Covered buildings <span>{value.buildings.length}</span></h4>
    {value.buildings.map(b=><Button key={b.buildingId} variant="surface" aria-label={`Edit building: ${b.label||b.address}`} aria-pressed={currentSelection?.kind==='building'&&currentSelection.id===b.buildingId} onClick={()=>select({kind:'building',id:b.buildingId})}><span className="building-choice"><strong>{b.label||'Building'}</strong><span>{b.address||'Address needed'}</span><span>{b.blanketId?value.blankets.find(g=>g.id===b.blanketId)?.label:b.limit||'Individual limit needed'}</span></span></Button>)}
    {!value.buildings.length&&<p>Add the buildings covered by this quote above.</p>}
   </nav>
   <div className="building-workspace-detail">
    {!currentSelection&&<div className="building-workspace-empty"><h4>Start with the carrier's schedule</h4><p>Add a building for an individual limit, or create a blanket for a shared limit. Property values are never copied into quoted limits.</p></div>}
    {g&&<><div className="building-detail-heading"><div><span className="quote-workspace-eyebrow">SHARED LIMIT</span><h4>{g.label||'New blanket'}</h4></div><Button variant="link" disabled={value.buildings.some(b=>b.blanketId===g.id)} onClick={()=>update({blankets:value.blankets.filter(v=>v.id!==g.id)})}>Remove blanket</Button></div>
     <div className="building-detail-fields">
      <Field label={<>Blanket name / covered property <span className="quote-required">*</span></>} error={required(g.label,'Name this blanket.')}>{c=><Input {...c} aria-required="true" maxLength={120} value={g.label} onChange={e=>updateBlanket(g.id,{label:e.target.value})}/>}</Field>
      <Field label={<>Shared quoted limit <span className="quote-required">*</span></>} error={required(g.limit,'Enter the shared quoted limit.')}>{c=><CurrencyTermsInput {...c} aria-required="true" maxLength={400} value={g.limit} placeholder="$24,000,000 across linked buildings" onChange={term=>updateBlanket(g.id,{limit:term})}/>}</Field>
      <Field label="Blanket deductible / basis">{c=><CurrencyTermsInput {...c} maxLength={400} value={g.deductible} placeholder="$10,000 per occurrence" onChange={term=>updateBlanket(g.id,{deductible:term})}/>}</Field>
      <Field label="Blanket wind / hail terms">{c=><CurrencyTermsInput {...c} maxLength={400} value={g.windHail} placeholder="2% of TIV; $25,000 minimum" onChange={term=>updateBlanket(g.id,{windHail:term})}/>}</Field>
     </div>
     <div className="blanket-members"><h4>Buildings sharing this limit</h4><p>Select from the buildings added to this quote. Unlink buildings before removing a blanket.</p>
      {value.buildings.map(row=><label key={row.buildingId}><Input type="checkbox" checked={row.blanketId===g.id} onChange={e=>assign(row,e.target.checked?g.id:'')}/><span><strong>{row.label||'Building'}</strong>{' '}<span>{row.address}{row.blanketId&&row.blanketId!==g.id?` · Currently in ${value.blankets.find(v=>v.id===row.blanketId)?.label}`:''}</span></span></label>)}
      {!value.buildings.length&&<p>Add a covered building above to link it here.</p>}
     </div>
    </>}
    {b&&<><div className="building-detail-heading"><div><span className="quote-workspace-eyebrow">BUILDING TERMS</span><h4>{b.label||'Building'}</h4><p>{b.address||'Address not recorded'}</p></div><Button variant="link" onClick={()=>update({buildings:value.buildings.filter(row=>row.buildingId!==b.buildingId)})}>Remove building</Button></div>
     {stale&&<p className="quote-workspace-error" role="alert">The property record changed. <Button variant="link" onClick={()=>updateBuilding(b.buildingId,{buildingVersion:current!.updatedAt,label:current!.label,address:current!.streetAddress})}>Refresh building link</Button> Then review these terms.</p>}
     {!buildings.loading&&!buildings.error&&!current&&<p role="alert" className="error-text">This building is unavailable. Remove it and select a current building.</p>}
     <div className="building-detail-fields"><Field label={`Limit arrangement for ${b.label||b.address}`}>{c=><Select {...c} value={b.blanketId} onChange={e=>assign(b,e.target.value)}><option value="">Individual scheduled limit</option>{value.blankets.map(g=><option key={g.id} value={g.id}>{g.label||'Unnamed blanket'}</option>)}</Select>}</Field>
      {!b.blanketId?<Field label={<>Quoted limit for {b.label||b.address} <span className="quote-required">*</span></>} error={required(b.limit,'Enter the quoted building limit.')}>{c=><CurrencyTermsInput {...c} aria-required="true" maxLength={400} value={b.limit} placeholder="$12,000,000" onChange={term=>updateBuilding(b.buildingId,{limit:term})}/>}</Field>:<div className="building-inherited-limit"><span>Shared quoted limit</span><strong>{inherited?.limit||'Not recorded'}</strong><span>Shared across linked buildings; not an additional limit.</span></div>}
     </div>
     <h4 className="building-deductible-heading">{b.blanketId?'Deductible exceptions':'Building deductibles'}</h4>
     <p className="building-detail-help">{b.blanketId?'Leave an exception blank to use the blanket terms shown below.':'Enter the quoted basis, including any percentage or minimum. Blank terms remain not recorded.'}</p>
     <div className="building-detail-fields"><Field label={`Deductible for ${b.label||b.address}`} help={b.blanketId?`Blanket: ${inherited?.deductible||'Not recorded'}`:undefined}>{c=><CurrencyTermsInput {...c} maxLength={400} value={b.deductible} placeholder={b.blanketId?'Use blanket deductible':'$10,000 per occurrence'} onChange={term=>updateBuilding(b.buildingId,{deductible:term})}/>}</Field><Field label={`Wind / hail for ${b.label||b.address}`} help={b.blanketId?`Blanket: ${inherited?.windHail||'Not recorded'}`:undefined}>{c=><CurrencyTermsInput {...c} maxLength={400} value={b.windHail} placeholder={b.blanketId?'Use blanket wind / hail terms':'Quoted wind / hail basis'} onChange={term=>updateBuilding(b.buildingId,{windHail:term})}/>}</Field></div>
    </>}
    {pendingAssignment&&<div className="building-assignment-confirm" role="alert"><p>Use the shared blanket instead of this building's entered individual limit? The individual amount will be cleared; deductible exceptions stay unchanged.</p><Button variant="primary" onClick={()=>{updateBuilding(pendingAssignment.buildingId,{blanketId:pendingAssignment.blanketId,limit:''});setPendingAssignment(null);}}>Use shared limit</Button> <Button variant="secondary" onClick={()=>setPendingAssignment(null)}>Keep individual limit</Button></div>}
   </div>
  </div>
  {!!(value.buildings.length||value.blankets.length)&&<div className="building-workspace-review">
   <div className="building-review-line"><label><Input type="checkbox" aria-required="true" aria-invalid={showErrors&&!value.reviewed||undefined} checked={value.reviewed} onChange={e=>onChange({...value,reviewed:e.target.checked})}/>I reviewed the building links, limits and deductible terms against the carrier quote.</label><Button variant="link" aria-expanded={sourceOpen} onClick={()=>setSourceOpen(!sourceOpen)}>{sourceOpen?'Hide source reference':value.source?'Edit source reference':'Add source reference'}</Button></div>
   {sourceOpen&&<div className="building-detail-fields"><Field label="Schedule source document / revision">{c=><Input {...c} maxLength={200} value={value.source} onChange={e=>update({source:e.target.value})}/>}</Field><Field label="Schedule source page">{c=><Input {...c} type="number" min={1} max={10000} value={value.page??''} onChange={e=>update({page:e.target.value?Number(e.target.value):null})}/>}</Field><p className="small muted">Source references stay internal.</p></div>}
   {showErrors&&issues.length>0&&<p className="error-text" role="alert">{issues.join('. ')}.</p>}
  </div>}
 </fieldset>;
}
