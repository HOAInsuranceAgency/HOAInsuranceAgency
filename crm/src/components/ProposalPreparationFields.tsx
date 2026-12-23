import {programSummary} from '../../../shared/proposalProgram';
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



export default function ProposalPreparationFields({value,onChange,data,workspace=false,showRequired=false,reload,removal}:{removal?:import('../../../shared/proposalProgram').RemovalRequest;reload?:()=>void;showRequired?:boolean;value:ProposalPreparation;onChange:(value:ProposalPreparation)=>void;data:ProposalFormData;workspace?:boolean}) {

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

  const program=programSummary(value,data.optionalCandidates.flatMap(q=>q.quote&&q.currentMarket!==false?[q.quote]:[]));
  const [reviewState,setReviewState]=useState({input:'',key:''}),[draftError,setDraftError]=useState('');

  let reviewInput='';

  try { if(value.recommendation)reviewInput=recommendationReviewInput(value.recommendation,alternatives,quotes,optional,program); } catch { /* Missing quote details are shown below. */ }

  useEffect(()=>{let active=true;setReviewState({input:'',key:''});if(reviewInput)void recommendationReviewKey(reviewInput).then(key=>{if(active)setReviewState({input:reviewInput,key});}).catch(()=>{if(active)setDraftError('Could not confirm the quote details. Refresh before sharing.');});return()=>{active=false;};},[reviewInput]);

  const reviewKey=reviewState.input===reviewInput?reviewState.key:'';

  const omitted=(value.omittedQuoteIds??[]).filter(id=>additions.some(a=>a.candidate.id===id));
  const outstanding=additions.filter(({candidate})=>!value.optionalQuoteIds.includes(candidate.id)&&!omitted.includes(candidate.id)).length;
  function recommend(next:ProposalRecommendation|undefined,offered=value.optionalQuoteIds,replace=false,excluded=omitted,comparisonOnly=value.comparisonOnly,rules=value.program){

    setDraftError('');

    if(next){

      next={...next,reviewKey:undefined};

      if(replace||!value.recommendation?.rationale.trim()||value.recommendation.rationale===value.recommendation.draftText){

        try {const text=draftProposalRecommendation(next,alternatives,quotes,optional,!!rules);next={...next,rationale:text,draftText:text};}

        catch(error){setDraftError(error instanceof Error?error.message:'Complete the selected quote details before drafting.');}

      }

    }

    onChange({...value,program:rules,applications:rules?value.applications?.filter(a=>offered.includes(a.quoteId)||quotes.some(q=>q.id===a.quoteId)):value.applications,buildingSchedule:[],optionalQuoteIds:offered,recommendation:next,omittedQuoteIds:excluded,comparisonOnly:next?undefined:comparisonOnly});

  }

  const requested=new Set(removal?.quoteIds);
  const pendingRemoval=value.optionalQuoteIds.some(id=>requested.has(id));
  function revise(){
    if(!program||!value.recommendation||!removal)return;
    const keep=value.optionalQuoteIds.filter(id=>!requested.has(id));
    const exclude=[...new Set([...omitted,...removal.quoteIds])];
    recommend({...value.recommendation,optionalQuoteIds:keep},keep,false,exclude,false,
      {removableQuoteIds:program.removableQuoteIds.filter(id=>!requested.has(id))});
  }
  const recommendedCost=value.recommendation?quoteCost([...quotes.filter(q=>alternatives.find(a=>a.id===value.recommendation!.optionId)?.quoteIds.includes(q.id)),...optional.filter(q=>value.recommendation!.optionalQuoteIds.includes(q.id))]):null;

  return <div className={`proposal-preparation-fields${workspace?' proposal-preparation-workspace':''}`}>

    {program&&removal&&<section className="proposal-change-alert" role="status">
      <strong>{pendingRemoval?'Requested removal':'Removed from this draft'} · {removal.labels.join(' · ')}</strong>
      <p>{pendingRemoval?'Update this draft, then check your recommendation and revised total.':'Review your recommendation and new total. Signing remains paused on the prior version.'}</p>
      {pendingRemoval&&<Button variant="secondary" onClick={revise}>Apply requested removals</Button>}
    </section>}
    <PreparationSection workspace={workspace} open id="proposal-recommendation" className="proposal-recommendation-setup" title={<>{program?'Program summary':'Agency recommendation'}{recommendedCost&&<span className="proposal-cost-inline">{recommendedCost} with fees</span>}</>}>

      {program?<div className="program-base">
        <strong>{alternatives[0]?.name}</strong>
        {quotes.map(q=><div key={q.id}><span>{q.lines.join(', ')} · {q.carrierName}</span><strong>{quoteCost([q])}</strong></div>)}
        <p className="small muted">Included in every signature. Change the package on the Quotes tab.</p>
      </div>:<>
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

      </>}
      {value.recommendation&&<>

        {program?<ProgramHighlights value={value.recommendation.rationale} onChange={rationale=>onChange({...value,recommendation:{...value.recommendation!,rationale,reviewKey:undefined}})}/>:
        <label className="field">Why we recommend this program *<Textarea required rows={workspace?6:3} maxLength={800} placeholder="Explain the coverage fit, material tradeoffs and items the client should review." value={value.recommendation.rationale} onChange={e=>onChange({...value,recommendation:{...value.recommendation!,rationale:e.target.value,reviewKey:undefined}})}/></label>}

        <div className="proposal-recommendation-draft-tools"><p className="small muted">{program?'Edit the highlights that appear on page 2.':'Edit the quote-based draft to reflect your advice.'}</p><Button variant="secondary" onClick={()=>recommend(value.recommendation,value.optionalQuoteIds,true)}>Replace with updated quote draft</Button></div>

        {draftError&&<p role="alert" className="error">{draftError}</p>}

      </>}

    </PreparationSection>

    {program?<PreparationSection workspace={workspace} open id="proposal-additions" title={<>Other carrier quotes <span className="muted">· {value.optionalQuoteIds.length} included</span></>}>
      <p className="small muted">All included lines count toward the total. Only removable lines show Request to bind and Decline. Declining removes only that policy and its cost. Alternative Marketing is for reference only.</p>
      {additions.map(({candidate:q,overlap})=>{
        const included=value.optionalQuoteIds.includes(q.id);
        const use=included?program.removableQuoteIds.includes(q.id)?'REMOVABLE':'REQUIRED':omitted.includes(q.id)||q.currentMarket===false?'EXCLUDE':'MARKET';
        const invalid=q.currentMarket===false||q.effectiveDate!==data.information.effectiveDate||q.expirationDate!==data.information.expirationDate;
        return <div className={'proposal-addition-row program-row '+(included?'included':'')} key={q.id}>
          <div><strong>{q.lines.join(', ') || 'Coverage not recorded'}</strong><p>{q.carrierName} · {q.quote&&q.premium?quoteCost([q.quote]):'Check price'}</p>
            {q.quote&&<small>{recommendationDeductibles(q.quote).join(' · ')}</small>}
            {invalid?<p className="proposal-line-check">Check term, offer and quote details before including.</p>:!!overlap.length&&included&&<p className="proposal-line-check">Also in package · {overlap.join(', ')}</p>}
          </div>
          <Select aria-label={'Proposal use for '+q.carrierName+' '+q.lines.join(', ')} value={use} onChange={e=>{
            const use=e.target.value;
            const keep=use==='REQUIRED'||use==='REMOVABLE';
            const ids=value.optionalQuoteIds.filter(id=>id!==q.id);
            const remove=program.removableQuoteIds.filter(id=>id!==q.id);
            const excluded=omitted.filter(id=>id!==q.id);
            if(keep)ids.push(q.id);
            if(use==='REMOVABLE')remove.push(q.id);
            if(use==='EXCLUDE')excluded.push(q.id);
            recommend({...value.recommendation!,optionalQuoteIds:ids},ids,false,excluded,false,{removableQuoteIds:remove});
          }}>
            <option value="REQUIRED" disabled={invalid}>Include · required</option>
            <option value="REMOVABLE" disabled={invalid}>Include · removable</option>
            <option value="MARKET" disabled={q.currentMarket===false}>Alternative Marketing</option>
            <option value="EXCLUDE">Leave out</option>
          </Select>
        </div>;
      })}
      {!additions.length&&<p>No other current quotes.</p>}
      {value.optionalQuoteIds.filter(id=>!data.optionalCandidates.some(c=>c.id===id)).map(id=><Button key={id} variant="link" onClick={()=>{
        const ids=value.optionalQuoteIds.filter(v=>v!==id);
        recommend({...value.recommendation!,optionalQuoteIds:ids},ids,false,omitted,false,{removableQuoteIds:program.removableQuoteIds.filter(v=>v!==id)});
      }}>Remove unavailable policy {id}</Button>)}
    </PreparationSection>:<PreparationSection workspace={workspace} id="proposal-additions" title={<>Quoted additions <span className="muted">· {value.optionalQuoteIds.length} offered{outstanding>0 && ` · ${outstanding} to choose`}</span></>}>

      <p className="small muted">Choose a use for every quote. Recommend includes the cost in your recommended total. Choose Do not offer for superseded quotes.</p>

      {!data.optionalCandidates.length&&<p className="small">No additional open quotes on this lead.</p>}

      {additions.map(({candidate:q,overlap})=><div className="proposal-addition-row" key={q.id}>

        <div><strong>{q.lines.join(', ') || 'Coverage not recorded'}</strong><p className="small muted">{q.carrierName} · {q.quote?quoteCost([q.quote]):q.premium==null?'Cost not recorded':q.premium.toLocaleString('en-US',{style:'currency',currency:'USD'})}</p>{q.quote&&<p className="small">{recommendationDeductibles(q.quote).join(' · ')}</p>}
          {!!overlap.length && <p id={`line-check-${q.id}`} className="small proposal-line-check">Also in a base option · {overlap.join(', ')}. Check before adding.</p>}
        </div>

        <label className="field"><span>Proposal use <span className="quote-required" aria-hidden="true">*</span></span><Select required aria-invalid={showRequired&&!value.optionalQuoteIds.includes(q.id)&&!omitted.includes(q.id)} aria-describedby={overlap.length?`line-check-${q.id}`:undefined} aria-label={`Proposal use for ${q.carrierName} · ${q.lines.join(', ')}`} value={value.recommendation?.optionalQuoteIds.includes(q.id)?'RECOMMEND':value.optionalQuoteIds.includes(q.id)?'OFFER':omitted.includes(q.id)?'OMIT':''} onChange={e=>{

          const offered=e.target.value==='OMIT'?value.optionalQuoteIds.filter(id=>id!==q.id):[...new Set([...value.optionalQuoteIds,q.id])];

          const r=value.recommendation;

          recommend(r?{...r,optionalQuoteIds:e.target.value==='RECOMMEND'?[...new Set([...r.optionalQuoteIds,q.id])]:r.optionalQuoteIds.filter(id=>id!==q.id)}:undefined,offered,false,e.target.value==='OMIT'?[...omitted,q.id]:omitted.filter(id=>id!==q.id));

        }}><option value="" disabled>Choose use…</option><option value="OMIT">Do not offer</option><option value="OFFER" disabled={q.currentMarket===false}>Offer as an addition</option><option value="RECOMMEND" disabled={!value.recommendation||q.currentMarket===false}>Recommend</option></Select></label>

      </div>)}

      {value.optionalQuoteIds.filter(id=>!data.optionalCandidates.some(q=>q.id===id)).map(id=><p role="alert" key={id}>A selected optional quote is no longer available. <Button variant="link" onClick={()=>recommend(value.recommendation?{...value.recommendation,optionalQuoteIds:value.recommendation.optionalQuoteIds.filter(v=>v!==id)}:undefined,value.optionalQuoteIds.filter(v=>v!==id))}>Remove unavailable quote</Button></p>)}

    </PreparationSection>}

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

      <label className="field">Add an expiring policy<Select value="" onChange={e=>{const c=data.expiringCandidates.find(c=>`${c.source}:${c.id}`===e.target.value);if(c)onChange({...value,expiring:[...value.expiring,{source:c.source,id:c.id,updatedAt:c.updatedAt,annualPremium:Number.NaN,optionIds:program?alternatives.map(a=>a.id):[],scope:''}]});}}><option value="">Choose recorded coverage…</option>{data.expiringCandidates.filter(c=>!value.expiring.some(e=>e.source===c.source&&e.id===c.id)).map(c=><option key={`${c.source}:${c.id}`} value={`${c.source}:${c.id}`} disabled={!c.updatedAt}>{c.carrierName??'Carrier not recorded'} · {c.lineOfBusiness??'Coverage not recorded'} · {c.expirationDate??'Term not recorded'} ({c.source==='POLICY'?'issued policy':'prior coverage'})</option>)}</Select></label>

      {value.expiring.map((item,index)=>{const c=data.expiringCandidates.find(c=>c.id===item.id&&c.source===item.source);const change=(patch:Partial<typeof item>)=>onChange({...value,expiring:value.expiring.map((e,i)=>i===index?{...e,...patch}:e)});return <section className="card" key={`${item.source}:${item.id}`}><strong>{c?.carrierName??'Policy unavailable'}</strong><p className="small muted">{c?.lineOfBusiness} · {c?.effectiveDate} to {c?.expirationDate}<br/>Recorded term premium: {c?.premium==null?'Not recorded':c.premium.toLocaleString('en-US',{style:'currency',currency:'USD'})}</p>

        {(!c||c.updatedAt!==item.updatedAt)&&<p role="alert">This record changed. Remove and re-select it to review the current values.</p>}

      <label className="field">Reviewed annual premium ($) *<AnnualPremium value={item.annualPremium} onChange={annualPremium=>change({annualPremium})}/></label>

        <label className="field">Comparable coverage / premium basis *<Input required maxLength={400} placeholder="Example: Property + GL; annual premium before fees" value={item.scope} onChange={e=>change({scope:e.target.value})}/></label>

        {!program&&<p className="small">Compare with these proposal options *</p>}{!program&&data.alternatives.map(a=><label className="proposal-section-choice" key={a.id}><Input type="checkbox" checked={item.optionIds.includes(a.id)} onChange={e=>change({optionIds:e.target.checked?[...item.optionIds,a.id]:item.optionIds.filter(id=>id!==a.id)})}/>{a.name}</label>)}

        <Button variant="link" onClick={()=>onChange({...value,expiring:value.expiring.filter((_,i)=>i!==index)})}>Remove comparison</Button></section>;})}

    </PreparationSection>

    {data.sources&&<ProposalCarrierFiles data={data} value={value} onChange={onChange} reload={reload}/>}

    {!program&&<PreparationSection workspace={workspace} id="proposal-questions" className="proposal-coverage-questions" title={<>Additional coverage review <span className="muted">· {value.coverageRequests.length} items</span></>}><p className="small muted">These ask about different or unquoted terms, separate from the quoted additions above. Keep relevant questions; blank client answers remain unanswered.</p><div className="proposal-coverage-question-grid">{COVERAGE_REVIEW_ITEMS.map(([id,label,details])=>{const selected=value.coverageRequests.find(r=>r.id===id);return <div key={id}><label className="proposal-section-choice"><Input type="checkbox" checked={!!selected} onChange={e=>onChange({...value,coverageRequests:e.target.checked?[...value.coverageRequests,{id,details}]:value.coverageRequests.filter(r=>r.id!==id)})}/>{label}</label>{selected&&<><p className="small muted">{selected.details}</p><details><summary>Edit review question</summary><label className="field small">{label} review details<Textarea maxLength={400} value={selected.details} onChange={e=>onChange({...value,coverageRequests:value.coverageRequests.map(r=>r.id===id?{...r,details:e.target.value}:r)})}/></label></details></>}</div>;})}</div></PreparationSection>}

    {value.recommendation&&<PreparationSection workspace={workspace} id="proposal-confirmation" className="proposal-recommendation-confirmation" title={program?'Confirm the program':'Confirm your recommendation'}>

      <p className="small">{data.alternatives.find(a=>a.id===value.recommendation!.optionId)?.name} · {program?`${quotes.length+value.optionalQuoteIds.length} included · ${program.removableQuoteIds.length} removable · ${program.marketing.length} for reference`:`${value.recommendation.optionalQuoteIds.length} recommended additions`}</p>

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

function ProgramHighlights({value,onChange}:{value:string;onChange:(text:string)=>void}){
  const rows=value.split('\n');
  const update=(index:number,next:string)=>{
    const copy=[...rows];copy[index]=next;
    onChange(copy.join('\n'));
  };
  return <fieldset className="program-highlights">
    <legend>Program highlights <span className="quote-required" aria-hidden="true">*</span></legend>
    <ol>
      {rows.map((row,index)=><li key={index}>
        <Textarea controlSize="compact" aria-label={'Program highlight '+(index+1)} value={row} rows={1}
          aria-required={rows.length===1} placeholder="Add a detail for the client"
          maxLength={800-value.length+row.length}
          ref={el=>{if(el){el.style.height='auto';el.style.height=(el.scrollHeight+2)+'px';}}}
          onChange={e=>update(index,e.target.value)}/>
        <Button variant="ghost" controlSize="compact" iconOnly type="button" aria-label={'Remove highlight '+(index+1)} title="Remove highlight"
          disabled={rows.length===1&&!row} onClick={()=>onChange(rows.filter((_,i)=>i!==index).join('\n'))}>×</Button>
      </li>)}
    </ol>
    <div>
      <Button type="button" variant="link" disabled={value.length>=799||!rows[rows.length-1].trim()}
        onClick={e=>{
          const parent=e.currentTarget.closest('fieldset');
          onChange(value+'\n');
          requestAnimationFrame(()=>parent?.querySelector<HTMLTextAreaElement>('li:last-child textarea')?.focus());
        }}>+ Add highlight</Button>
      <small className="muted">{value.length} / 800</small>
    </div>
  </fieldset>;
}
