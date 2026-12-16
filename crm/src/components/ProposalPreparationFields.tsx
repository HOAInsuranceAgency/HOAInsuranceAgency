import ProposalCarrierFiles from "./ProposalCarrierFiles";
import {useEffect, useState, type ReactNode} from 'react';

import {draftProposalRecommendation, recommendationReviewInput, recommendationReviewKey} from '../../../shared/proposalRecommendation';

import type {ProposalRecommendation} from '../../../shared/proposalPreparation';

import { COVERAGE_REVIEW_ITEMS, type ProposalPreparation } from '../../../shared/proposalPreparation';

import type { ProposalFormData } from '../../../shared/proposalFormData';

import {focusPreparationSection, preparationIssueKind, preparationIssueTarget} from '../lib/proposalPreparationNavigation';

import { proposalMappingReview } from '../../../shared/proposalMappingReview';

import {clientChargeTotals} from '../../../shared/clientCharges';

import {recommendationDeductibles} from '../../../shared/proposalRecommendation';

import { CurrencyInput } from './inputs';
import { Input } from './ui/Input';

import { Textarea } from './ui/Textarea';

import { Select } from './ui/Select';

import { Button } from './ui/Button';



export default function ProposalPreparationFields({value,onChange,data,workspace=false,showRequired=false,reload}:{reload?:()=>void;showRequired?:boolean;value:ProposalPreparation;onChange:(value:ProposalPreparation)=>void;data:ProposalFormData;workspace?:boolean}) {

  const manager=data.sources?.manager;
  const review=proposalMappingReview(data,value);



  const alternatives=data.alternatives.map(a=>({id:a.id,name:a.name,quoteIds:a.policies.map(p=>p.quote.id)}));

  const quotes=[...new Map(data.alternatives.flatMap(a=>a.policies.map(p=>[p.quote.id,p.quote] as const))).values()];

  const optional=data.optionalCandidates.flatMap(q=>q.quote?[q.quote]:[]);

  // Flag matching line names for the rep. A second policy may still be intentional.
  const baseLines=new Set(quotes.flatMap(quote=>quote.lines.map(line=>line.trim().toLowerCase())));
  const additions=data.optionalCandidates.map(candidate=>({
    candidate,
    overlap:candidate.lines.filter(line=>baseLines.has(line.trim().toLowerCase())),
  })).sort((a,b)=>Number(!!a.overlap.length)-Number(!!b.overlap.length));

  const [reviewState,setReviewState]=useState({input:'',key:''}),[draftError,setDraftError]=useState('');

  let reviewInput='';

  try { if(value.recommendation)reviewInput=recommendationReviewInput(value.recommendation,alternatives,quotes,optional); } catch { /* Missing quote details are shown below. */ }

  useEffect(()=>{let active=true;setReviewState({input:'',key:''});if(reviewInput)void recommendationReviewKey(reviewInput).then(key=>{if(active)setReviewState({input:reviewInput,key});}).catch(()=>{if(active)setDraftError('Could not confirm the quote details. Refresh before sharing.');});return()=>{active=false;};},[reviewInput]);

  const reviewKey=reviewState.input===reviewInput?reviewState.key:'';

  const omitted=(value.omittedQuoteIds??[]).filter(id=>additions.some(a=>a.candidate.id===id));
  const outstanding=additions.filter(({candidate})=>!value.optionalQuoteIds.includes(candidate.id)&&!omitted.includes(candidate.id)).length;
  function recommend(next:ProposalRecommendation|undefined,offered=value.optionalQuoteIds,replace=false,excluded=omitted,comparisonOnly=value.comparisonOnly){

    setDraftError('');

    if(next){

      next={...next,reviewKey:undefined};

      if(replace||!value.recommendation?.rationale.trim()||value.recommendation.rationale===value.recommendation.draftText){

        try {const text=draftProposalRecommendation(next,alternatives,quotes,optional);next={...next,rationale:text,draftText:text};}

        catch(error){setDraftError(error instanceof Error?error.message:'Complete the selected quote details before drafting.');}

      }

    }

    onChange({...value,buildingSchedule:[],optionalQuoteIds:offered,recommendation:next,omittedQuoteIds:excluded,comparisonOnly:next?undefined:comparisonOnly});

  }

  const recommendedCost=value.recommendation?quoteCost([...quotes.filter(q=>alternatives.find(a=>a.id===value.recommendation!.optionId)?.quoteIds.includes(q.id)),...optional.filter(q=>value.recommendation!.optionalQuoteIds.includes(q.id))]):null;

  return <div className={`proposal-preparation-fields${workspace?' proposal-preparation-workspace':''}`}>

    <PreparationSection workspace={workspace} open id="proposal-recommendation" className="proposal-recommendation-setup" title={<>Agency recommendation{recommendedCost&&<span className="proposal-cost-inline">{recommendedCost} with fees</span>}</>}>

      <p className="small muted">Your recommendation appears on page 2. The client makes the final selections.</p>

      <label className="field"><span>Recommended coverage option <span aria-hidden="true" className="quote-required">*</span></span>
        <Select aria-label="Recommended coverage option" required aria-invalid={showRequired&&!value.recommendation&&!value.comparisonOnly}
          value={value.comparisonOnly?'__compare__':value.recommendation?.optionId??''}
          onChange={e=>e.target.value==='__compare__'
            ?recommend(undefined,value.optionalQuoteIds,false,omitted,true)
            :recommend({...value.recommendation,optionId:e.target.value,rationale:value.recommendation?.rationale??'',optionalQuoteIds:value.recommendation?.optionalQuoteIds??[]})}>
          <option disabled value="">Choose your recommendation…</option>
          {data.alternatives.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}
          <option value="__compare__">Comparison only · no recommendation</option>
        </Select>
      </label>

      {value.recommendation&&<>

        <label className="field">Why we recommend this program *<Textarea required rows={workspace?6:3} maxLength={800} placeholder="Explain the coverage fit, material tradeoffs and items the client should review." value={value.recommendation.rationale} onChange={e=>onChange({...value,recommendation:{...value.recommendation!,rationale:e.target.value,reviewKey:undefined}})}/></label>

        <div className="proposal-recommendation-draft-tools"><p className="small muted">Edit the quote-based draft to reflect your advice.</p><Button variant="secondary" onClick={()=>recommend(value.recommendation,value.optionalQuoteIds,true)}>Replace with updated quote draft</Button></div>

        {draftError&&<p role="alert" className="error">{draftError}</p>}

      </>}

    </PreparationSection>

    <PreparationSection workspace={workspace} id="proposal-additions" title={<>Quoted additions <span className="muted">· {value.optionalQuoteIds.length} offered{outstanding>0 && ` · ${outstanding} to choose`}</span></>}>

      <p className="small muted">Choose a use for every quote. Recommend includes the cost in your recommended total. Choose Do not offer for superseded quotes.</p>

      {!data.optionalCandidates.length&&<p className="small">No additional open quotes on this lead.</p>}

      {additions.map(({candidate:q,overlap})=><div className="proposal-addition-row" key={q.id}>

        <div><strong>{q.lines.join(', ')}</strong><p className="small muted">{q.carrierName} · {q.quote?quoteCost([q.quote]):q.premium==null?'Cost not recorded':q.premium.toLocaleString('en-US',{style:'currency',currency:'USD'})}</p>{q.quote&&<p className="small">{recommendationDeductibles(q.quote).join(' · ')}</p>}
          {!!overlap.length && <p id={`line-check-${q.id}`} className="small proposal-line-check">Also in a base option · {overlap.join(', ')}. Check before adding.</p>}
        </div>

        <label className="field"><span>Proposal use <span className="quote-required" aria-hidden="true">*</span></span><Select required aria-invalid={showRequired&&!value.optionalQuoteIds.includes(q.id)&&!omitted.includes(q.id)} aria-describedby={overlap.length?`line-check-${q.id}`:undefined} aria-label={`Proposal use for ${q.carrierName} · ${q.lines.join(', ')}`} value={value.recommendation?.optionalQuoteIds.includes(q.id)?'RECOMMEND':value.optionalQuoteIds.includes(q.id)?'OFFER':omitted.includes(q.id)?'OMIT':''} onChange={e=>{

          const offered=e.target.value==='OMIT'?value.optionalQuoteIds.filter(id=>id!==q.id):[...new Set([...value.optionalQuoteIds,q.id])];

          const r=value.recommendation;

          recommend(r?{...r,optionalQuoteIds:e.target.value==='RECOMMEND'?[...new Set([...r.optionalQuoteIds,q.id])]:r.optionalQuoteIds.filter(id=>id!==q.id)}:undefined,offered,false,e.target.value==='OMIT'?[...omitted,q.id]:omitted.filter(id=>id!==q.id));

        }}><option value="" disabled>Choose use…</option><option value="OMIT">Do not offer</option><option value="OFFER">Offer as an addition</option><option value="RECOMMEND" disabled={!value.recommendation}>Recommend</option></Select></label>

      </div>)}

      {value.optionalQuoteIds.filter(id=>!data.optionalCandidates.some(q=>q.id===id)).map(id=><p role="alert" key={id}>A selected optional quote is no longer available. <Button variant="link" onClick={()=>recommend(value.recommendation?{...value.recommendation,optionalQuoteIds:value.recommendation.optionalQuoteIds.filter(v=>v!==id)}:undefined,value.optionalQuoteIds.filter(v=>v!==id))}>Remove unavailable quote</Button></p>)}

    </PreparationSection>

    {!!review.length&&<PreparationSection workspace={workspace} className="proposal-mapping-review" title={<>Information to review <span className="muted">· {review.length} {review.length===1?'item':'items'}</span></>}><p className="small muted">Correct quote terms on the lead. Confirm proposal details here.</p><ul>{review.map(item=><li key={item.id}><strong>{item.area}</strong><span className="proposal-issue-kind">{preparationIssueKind(item.id,value)}</span><p className="small">{item.message}</p>{preparationIssueTarget(item.id)&&<Button variant="link" onClick={()=>focusPreparationSection(preparationIssueTarget(item.id)!)}>Review {item.area.toLowerCase()}</Button>}</li>)}</ul></PreparationSection>}

    <PreparationSection workspace={workspace} id="proposal-mailing" open title={<>Information summary</>}><p className="small muted">{data.information.firstNamedInsured}<br/>{Object.values(data.information.propertyAddress).filter(Boolean).join(', ')}</p>

      <label className="field"><span>Mailing address <span className="quote-required" aria-hidden="true">*</span></span><Select aria-label="Mailing address" required aria-invalid={showRequired&&value.mailing.mode==='UNCONFIRMED'} value={value.mailing.mode} onChange={e=>onChange({...value,mailing:e.target.value==='MANAGER'&&manager?{mode:'MANAGER',relationshipId:manager.relationshipId,partyId:manager.partyId,address:manager.address}:{mode:e.target.value as ProposalPreparation['mailing']['mode'],...(e.target.value==='OTHER'?{address:value.mailing.address??{address:'',city:'',state:'',zip:''}}:{})}})}>

        <option value="UNCONFIRMED">Choose mailing address…</option><option value="PROPERTY">Confirmed same as property</option>{(manager||value.mailing.mode==='MANAGER')&&<option value="MANAGER" disabled={!manager}>Property manager · {manager?.name??'No longer available'}</option>}<option value="OTHER">Use a different mailing address</option>

      </Select></label>

      {value.mailing.mode==='MANAGER'&&<div className="small" role="status">
        {manager&&manager.relationshipId===value.mailing.relationshipId&&manager.partyId===value.mailing.partyId&&Object.entries(manager.address).every(([k,v])=>v===value.mailing.address?.[k as keyof typeof manager.address])?
          <><strong>{manager.name}</strong> · {Object.values(manager.address).join(', ')}</>:
          <span className="error-text">Management changed. Choose the current mailing address again.</span>}
      </div>}
      {value.mailing.mode==='OTHER'&&<div className="form-grid">{(['address','city','state','zip'] as const).map(key=><label className="field" key={key}>{({address:'Street address',city:'City',state:'State',zip:'Postal code'})[key]} <span aria-hidden="true">*</span><Input required value={value.mailing.address?.[key]??''} onChange={e=>onChange({...value,mailing:{...value.mailing,address:{address:'',city:'',state:'',zip:'',...value.mailing.address,[key]:e.target.value}}})}/></label>)}</div>}


    </PreparationSection>

    <PreparationSection workspace={workspace} id="proposal-expiring" title={<>Expiring premium comparison <span className="muted">· {value.expiring.length} selected</span></>}>

      <p className="small muted">Optional. Choose comparable policies and confirm the annual premium before fees.</p>

      {!data.expiringCandidates.length&&<p className="small">No prior coverage or issued policies recorded. Add those on the lead before selecting a comparison.</p>}

      <label className="field">Add an expiring policy<Select value="" onChange={e=>{const c=data.expiringCandidates.find(c=>`${c.source}:${c.id}`===e.target.value);if(c)onChange({...value,expiring:[...value.expiring,{source:c.source,id:c.id,updatedAt:c.updatedAt,annualPremium:Number.NaN,optionIds:[],scope:''}]});}}><option value="">Choose recorded coverage…</option>{data.expiringCandidates.filter(c=>!value.expiring.some(e=>e.source===c.source&&e.id===c.id)).map(c=><option key={`${c.source}:${c.id}`} value={`${c.source}:${c.id}`} disabled={!c.updatedAt}>{c.carrierName??'Carrier not recorded'} · {c.lineOfBusiness??'Coverage not recorded'} · {c.expirationDate??'Term not recorded'} ({c.source==='POLICY'?'issued policy':'prior coverage'})</option>)}</Select></label>

      {value.expiring.map((item,index)=>{const c=data.expiringCandidates.find(c=>c.id===item.id&&c.source===item.source);const change=(patch:Partial<typeof item>)=>onChange({...value,expiring:value.expiring.map((e,i)=>i===index?{...e,...patch}:e)});return <section className="card" key={`${item.source}:${item.id}`}><strong>{c?.carrierName??'Policy unavailable'}</strong><p className="small muted">{c?.lineOfBusiness} · {c?.effectiveDate} to {c?.expirationDate}<br/>Recorded term premium: {c?.premium==null?'Not recorded':c.premium.toLocaleString('en-US',{style:'currency',currency:'USD'})}</p>

        {(!c||c.updatedAt!==item.updatedAt)&&<p role="alert">This record changed. Remove and re-select it to review the current values.</p>}

      <label className="field">Reviewed annual premium ($) *<AnnualPremium value={item.annualPremium} onChange={annualPremium=>change({annualPremium})}/></label>

        <label className="field">Comparable coverage / premium basis *<Input required maxLength={400} placeholder="Example: Property + GL; annual premium before fees" value={item.scope} onChange={e=>change({scope:e.target.value})}/></label>

        <p className="small">Compare with these proposal options *</p>{data.alternatives.map(a=><label className="proposal-section-choice" key={a.id}><Input type="checkbox" checked={item.optionIds.includes(a.id)} onChange={e=>change({optionIds:e.target.checked?[...item.optionIds,a.id]:item.optionIds.filter(id=>id!==a.id)})}/>{a.name}</label>)}

        <Button variant="link" onClick={()=>onChange({...value,expiring:value.expiring.filter((_,i)=>i!==index)})}>Remove comparison</Button></section>;})}

    </PreparationSection>

    {data.sources&&<ProposalCarrierFiles data={data} value={value} onChange={onChange} reload={reload}/>}

    <PreparationSection workspace={workspace} id="proposal-questions" className="proposal-coverage-questions" title={<>Additional coverage review <span className="muted">· {value.coverageRequests.length} items</span></>}><p className="small muted">These ask about different or unquoted terms, separate from the quoted additions above. Keep relevant questions; blank client answers remain unanswered.</p><div className="proposal-coverage-question-grid">{COVERAGE_REVIEW_ITEMS.map(([id,label,details])=>{const selected=value.coverageRequests.find(r=>r.id===id);return <div key={id}><label className="proposal-section-choice"><Input type="checkbox" checked={!!selected} onChange={e=>onChange({...value,coverageRequests:e.target.checked?[...value.coverageRequests,{id,details}]:value.coverageRequests.filter(r=>r.id!==id)})}/>{label}</label>{selected&&<><p className="small muted">{selected.details}</p><details><summary>Edit review question</summary><label className="field small">{label} review details<Textarea maxLength={400} value={selected.details} onChange={e=>onChange({...value,coverageRequests:value.coverageRequests.map(r=>r.id===id?{...r,details:e.target.value}:r)})}/></label></details></>}</div>;})}</div></PreparationSection>

    {value.recommendation&&<PreparationSection workspace={workspace} id="proposal-confirmation" className="proposal-recommendation-confirmation" title={<>Confirm your recommendation</>}>

      <p className="small">{data.alternatives.find(a=>a.id===value.recommendation!.optionId)?.name} · {value.recommendation.optionalQuoteIds.length} recommended {value.recommendation.optionalQuoteIds.length===1?'addition':'additions'}</p>

      <strong>{recommendedCost} including recorded fees</strong>

      <p className="small muted">Check the wording, policies and deductibles. Changes to these details require a fresh review.</p>

        <label className="proposal-section-choice"><Input type="checkbox" disabled={!reviewKey||!value.recommendation.rationale.trim()} checked={!!reviewKey&&value.recommendation.reviewKey===reviewKey} onChange={e=>onChange({...value,recommendation:{...value.recommendation!,reviewKey:e.target.checked?reviewKey:undefined}})}/>I reviewed this recommendation against the selected quotes and approve the wording for sharing.</label>

        {(!reviewKey||value.recommendation.reviewKey!==reviewKey)&&<p className="small muted">Review required before generating or sharing the PDF.</p>}

    </PreparationSection>}

  </div>;

}



function PreparationSection({workspace,title,children,className='',open=false,id}:{workspace:boolean;title:ReactNode;children:ReactNode;className?:string;open?:boolean;id?:string}) {

 return workspace?<section id={id} tabIndex={-1} className={`proposal-setup-card ${className}`}><h3>{title}</h3>{children}</section>:<details id={id} tabIndex={-1} className={className} open={open||undefined}><summary>{title}</summary>{children}</details>;

}



function quoteCost(quotes:Parameters<typeof clientChargeTotals>[0]) {

 if(!quotes.length||quotes.some(q=>q.premium==null))return 'Cost needs review';

 try{return (clientChargeTotals(quotes).clientTotalCents/100).toLocaleString('en-US',{style:'currency',currency:'USD'});}catch{return 'Cost needs review';}

}

function AnnualPremium({value,onChange}:{value:number;onChange:(amount:number)=>void}){
  const [raw,setRaw]=useState(Number.isFinite(value)?String(value):'');
  return <CurrencyInput aria-required="true" value={raw} onChange={s=>{setRaw(s);onChange(s===''?Number.NaN:Number(s));}}/>;
}
