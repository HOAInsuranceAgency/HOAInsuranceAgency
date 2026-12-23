import {draftProposalRecommendation} from '../../../shared/proposalRecommendation';
import {programSummary} from '../../../shared/proposalProgram';
import './ProposalPreviewButton.css';

import {parseProposalPreparation,proposalDecisionGaps} from '../../../shared/proposalPreparation';

import {assertRecommendationReviewed} from '../../../shared/proposalRecommendation';

import {focusPreparationSection} from '../lib/proposalPreparationNavigation';

import { defaultProposalPreparation, type ProposalPreparation } from '../../../shared/proposalPreparation';



import ProposalPreparationFields from './ProposalPreparationFields';



import { lazy, Suspense } from 'react';



const PdfPreview = lazy(()=>import('./PdfPreview'));



import { useEffect, useRef, useState } from 'react';



import { communicationRequest } from '../lib/communications';



import { useAsyncResource } from '../lib/useAsyncResource';



import { assertProposalContactCurrent } from '../../../shared/proposalDesign';
import type { ProposalDesign } from '../../../shared/proposalDesign';



import { useAccountPermissions } from './AccountPermissions';



import { Button, ButtonLink } from './ui/Button';



import { Input } from './ui/Input';



import { Textarea } from './ui/Textarea';



import { Select } from './ui/Select';



import Modal from './Modal';



import { useLiveUpdateBlock } from '../lib/useLiveUpdates';







export default function ProposalPreviewButton({accountId,optionId,alternativeOptionIds,removal,disabled,onContinue,openRequest=0,onOpenHandled}: {accountId:string;optionId:string;alternativeOptionIds?:string[];removal?:import('../../../shared/proposalProgram').RemovalRequest;disabled?:boolean;onContinue?:()=>void;openRequest?:number;onOpenHandled?:()=>void}) {



  const [open,setOpen]=useState(false);

  useEffect(()=>{if(openRequest){setOpen(true);onOpenHandled?.();}},[openRequest,onOpenHandled]);



  return <><Button variant="primary" disabled={disabled} onClick={()=>setOpen(true)}>Customize & preview PDF</Button>{open && <ProposalEditor removal={removal} accountId={accountId} optionId={optionId} alternativeOptionIds={alternativeOptionIds} onClose={()=>setOpen(false)} onContinue={onContinue?()=>{setOpen(false);onContinue();}:undefined}/>}</>;



}



function ProposalEditor({accountId,optionId,alternativeOptionIds,removal,onClose,onContinue}: {accountId:string;optionId:string;alternativeOptionIds?:string[];removal?:import('../../../shared/proposalProgram').RemovalRequest;onClose:()=>void;onContinue?:()=>void}) {



  const resource=useAsyncResource(()=>communicationRequest('proposalDesign',{accountId,optionId}),[accountId,optionId],{initialData:null,errorMessage:'Could not load proposal settings.'});



  const closeHandler=useRef(onClose);

  return <Modal title="Prepare proposal & preview" onClose={()=>closeHandler.current()} className="proposal-preview-modal">{resource.error && <p role="alert">{resource.error} <Button onClick={()=>void resource.refetch()}>Retry</Button></p>}{resource.data?<ProposalEditorContent removal={removal} key={resource.data.design.version} accountId={accountId} optionId={optionId} alternativeOptionIds={alternativeOptionIds} initial={resource.data.design} closeHandler={closeHandler} onClose={onClose} onContinue={onContinue}/>:<p>Loading proposal…</p>}</Modal>;



}



function ProposalEditorContent({accountId,optionId,alternativeOptionIds,removal,initial,closeHandler,onClose,onContinue}: {accountId:string;optionId:string;alternativeOptionIds?:string[];removal?:import('../../../shared/proposalProgram').RemovalRequest;initial:ProposalDesign;closeHandler:React.MutableRefObject<()=>void>;onClose:()=>void;onContinue?:()=>void}) {



  const [design,setDesign]=useState(initial),[draft,setDraft]=useState<ProposalDesign["customization"] & {preparation:ProposalPreparation}>({...initial.customization,preparation:{...(initial.customization.preparation??defaultProposalPreparation()),buildingSchedule:[]}}),[busy,setBusy]=useState(false),[error,setError]=useState('');



  const [editing,setEditing]=useState(true),[closeRequested,setCloseRequested]=useState(false),[notice,setNotice]=useState('');

  const savedDraft=useRef(JSON.stringify({...initial.customization,preparation:{...(initial.customization.preparation??defaultProposalPreparation()),buildingSchedule:[]}}));

  const [showRequired,setShowRequired]=useState(false);
  const previewHeading=useRef<HTMLHeadingElement>(null);

  const workspaceScroll=useRef<HTMLDivElement>(null);
  const [fitPage,setFitPage]=useState(false);

  const [pdf,setPdf]=useState<{url:string;filename:string}|null>(null),lock=useRef(false),permissions=useAccountPermissions();



  const form=useAsyncResource(()=>communicationRequest('proposalFormData',{accountId,optionId,alternativeOptionIds}),[accountId,optionId,JSON.stringify(alternativeOptionIds)],{initialData:null});



  // Only migrate a working draft. Previously published proposal versions remain immutable.
  const single=alternativeOptionIds?.length===1;
  const initialized=useRef(false);
  useEffect(()=>{
    const data=form.data?.formData, base=data?.alternatives[0];
    if(!single||!data||!base||initialized.current)return;
    initialized.current=true;
    const previous=draft.preparation;
    // Refresh only the old untouched automatic paragraph. A rep's edits are never replaced.
    const old=previous.recommendation;
    if(previous.program && (!old || old.rationale!==old.draftText || !old.rationale.startsWith('We recommend ')))return;
    const policies=base.policies.map(p=>p.quote);
    const extras=previous.recommendation?.optionId===base.id
      ? previous.recommendation.optionalQuoteIds.filter(id=>data.optionalCandidates.some(c=>c.id===id))
      : [];
    let rationale='';
    try{
      rationale=draftProposalRecommendation({optionId:base.id,optionalQuoteIds:extras,rationale:''},[{id:base.id,name:base.name,quoteIds:policies.map(q=>q.id)}],policies,data.optionalCandidates.flatMap(q=>q.quote?[q.quote]:[]),true);
    }catch{ /* The rep can supply wording when quoted details are incomplete. */ }
    const customized=previous.recommendation?.optionId===base.id&&previous.recommendation.rationale!==previous.recommendation.draftText?previous.recommendation.rationale:undefined;
    if(previous.program && old){
      if(rationale)setDraft({...draft,preparation:{...previous,recommendation:{...old,rationale,draftText:rationale,reviewKey:undefined}}});
      return;
    }
    const next={...draft,preparation:{...previous,program:{removableQuoteIds:[]},optionalQuoteIds:extras,coverageRequests:[],comparisonOnly:undefined,
      recommendation:{optionId:base.id,optionalQuoteIds:extras,rationale:customized||rationale,draftText:rationale},
      expiring:previous.expiring.filter(e=>e.optionIds.includes(base.id)).map(e=>({...e,optionIds:[base.id]})),
      applications:previous.applications?.filter(a=>[...policies.map(q=>q.id),...extras].includes(a.quoteId))}};
    setDraft(next);
    savedDraft.current=JSON.stringify(next);
  },[form.data,single,draft]);
  const dirty=!!design.contentTemplateUnavailable||JSON.stringify(draft)!==JSON.stringify(design.customization);



  const unsaved=JSON.stringify(draft)!==savedDraft.current;

  useEffect(()=>{closeHandler.current=()=>{if(busy)return;if(unsaved)setCloseRequested(true);else onClose();};},[busy,unsaved,onClose,closeHandler]);

  useEffect(()=>{if(!unsaved)return;const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue='';};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn);},[unsaved]);



  // Keep background lead refreshes from unmounting the preview after saving.

  useLiveUpdateBlock(true);



  useEffect(()=>()=>{if(pdf)URL.revokeObjectURL(pdf.url);},[pdf]);



  const displayedContact=draft.contactOverride??design.defaultContact??design.contact;
  const showingPreview=!!pdf&&!editing;
  async function continueToSigning(){
    if(lock.current||!onContinue)return;
    lock.current=true;setBusy(true);setError('');
    try{
      const {design:latest}=await communicationRequest('proposalDesign',{accountId,optionId});
      assertProposalContactCurrent(design.defaultContact??design.contact,latest);
      if(latest.version!==design.version||latest.templateVersion!==design.templateVersion)
        throw new Error('The proposal draft or template changed. Reopen the editor and review the latest PDF.');
      onContinue();
    }catch(failure){
      setPdf(null);setEditing(true);
      setError(failure instanceof Error?failure.message:'Refresh and review the proposal before continuing.');
    }finally{lock.current=false;setBusy(false);}
  }

  useEffect(()=>{if(workspaceScroll.current)workspaceScroll.current.scrollTop=0;previewHeading.current?.focus();},[showingPreview]);



  async function preview(generate=true){



    if(lock.current)return;lock.current=true;setBusy(true);setError('');setNotice('');if(generate)setPdf(null);



    try{



      if(generate)setShowRequired(true);
      try {parseProposalPreparation(draft.preparation);} catch(e) {

        const message=e instanceof Error?e.message:'Complete the selected fields.';

        focusPreparationSection(/mailing/i.test(message)?'proposal-mailing':/expiring|annual premium|comparable/i.test(message)?'proposal-expiring':/recommend/i.test(message)?'proposal-recommendation':'proposal-additions');

        throw e;

      }

      if(generate&&form.data){
        const data=form.data.formData;
        const gaps=proposalDecisionGaps(draft.preparation,data.optionalCandidates,data.alternatives.map(a=>a.id));
        if(gaps.length){
          requestAnimationFrame(()=>focusPreparationSection(gaps[0].section));
          throw new Error(gaps.map(g=>g.message).join(' '));
        }
      }
      if(generate&&draft.preparation.recommendation&&form.data){

        const data=form.data.formData;

        try {await assertRecommendationReviewed(draft.preparation.recommendation,data.alternatives.map(a=>({id:a.id,name:a.name,quoteIds:a.policies.map(p=>p.quote.id)})),data.alternatives.flatMap(a=>a.policies.map(p=>p.quote)),data.optionalCandidates.flatMap(q=>q.quote?[q.quote]:[]),programSummary(draft.preparation,data.optionalCandidates.flatMap(q=>q.quote&&q.currentMarket!==false?[q.quote]:[])));}

        catch(e){focusPreparationSection('proposal-confirmation');throw e;}

      }

      let current=design;



      if(dirty){const saved=await communicationRequest('saveProposalDesign',{accountId,optionId,version:design.version,templateVersion:design.templateVersion,reviewedContact:design.defaultContact??design.contact,customization:draft},true);current=saved.design;setDesign(current);const next={...current.customization,preparation:{...(current.customization.preparation??defaultProposalPreparation()),buildingSchedule:[]}};setDraft(next);savedDraft.current=JSON.stringify(next);}

      if(!generate){setNotice('Draft saved. Nothing has been sent or published.');setCloseRequested(false);return;}



      const result=await communicationRequest('previewProposalPdf',{accountId,optionId,alternativeOptionIds,version:current.version,templateVersion:current.templateVersion,reviewedContact:current.defaultContact??current.contact},true);



      const bytes=Uint8Array.from(atob(result.base64),character=>character.charCodeAt(0));



      setPdf({url:URL.createObjectURL(new Blob([bytes],{type:'application/pdf'})),filename:result.filename});setEditing(false);



    }catch(failure){setError(failure instanceof Error?failure.message:'Could not preview the proposal.');}



    finally{lock.current=false;setBusy(false);}



  }



  const sections=[
        ['proposal-recommendation',single?'Program summary':'Recommendation'],
        ['proposal-additions',single?'Policies & other quotes':'Additions (' + draft.preparation.optionalQuoteIds.length + ')'],
        ['proposal-mailing','Address & carrier files'],
        ['proposal-expiring','Prior premium'],
        ...(!single?[['proposal-questions','Questions (' + draft.preparation.coverageRequests.length + ')']]:[]),
        ['proposal-message','Message & contact'],
        ...(draft.preparation.recommendation ? [['proposal-confirmation','Confirm review']] : [])
      ];
  function jumpToSection(id:string){
    const target=workspaceScroll.current?.querySelector<HTMLElement>('#'+id);
    target?.scrollIntoView?.({block:'start'});
    target?.focus({preventScroll:true});
  }

  return <div className="proposal-composer workflow-surface">

    <div className="proposal-composer-heading">

      <div><span className="proposal-composer-eyebrow">{showingPreview?'STEP 2 · REVIEW DOCUMENT':'STEP 1 · PREPARE PROPOSAL'}</span><h2 ref={previewHeading} tabIndex={-1}>{showingPreview?'Review your proposal':single?'Review the proposed program':'Choose what the client will see'}</h2></div>

      <div className="proposal-composer-contact"><span>Proposal contact</span><strong>{displayedContact.name}</strong><span>{displayedContact.email}</span><span>{displayedContact.phone}</span></div>

    </div>

    {!showingPreview && form.data && <nav className="proposal-section-nav" aria-label="Proposal sections">
      <Select aria-label="Jump to proposal section" value="" controlSize="compact" onChange={e=>jumpToSection(e.target.value)}>
        <option value="" disabled>Jump to section…</option>
        {sections.map(([id,title])=><option key={id} value={id}>{title}</option>)}
      </Select>
      {sections.map(([id,title])=><Button key={id} variant="ghost" controlSize="compact" type="button" onClick={()=>jumpToSection(id)}>{title}</Button>)}
    </nav>}
    <div className="proposal-composer-scroll" ref={workspaceScroll}>

      {showingPreview?<section className={fitPage?'proposal-ready-preview fit-page':'proposal-ready-preview'} aria-label="Generated proposal PDF"><Suspense fallback={<p role="status">Loading document viewer…</p>}><PdfPreview title="HOA proposal PDF" url={pdf!.url} onToggleFit={()=>setFitPage(v=>!v)} fitPage={fitPage}/></Suspense></section>:<>

        <fieldset disabled={busy || !permissions.edit} className="proposal-setup-fields">

          {form.error&&<p role="alert">{form.error} <Button onClick={()=>void form.refetch()}>Reload proposal information</Button></p>}

          {form.data?<ProposalPreparationFields removal={removal} workspace reload={()=>void form.refetch()} showRequired={showRequired} data={form.data.formData} value={draft.preparation} onChange={preparation=>{setError('');setNotice('');setDraft({...draft,preparation});setPdf(null);}}/>:<p className="small muted">Loading proposal information…</p>}

          <div className="proposal-customization-grid" id="proposal-message" tabIndex={-1}>

            <section className="proposal-setup-card"><h3>Content & client message</h3><p className="small muted">Figures come from the reviewed quote package. Template version {design.templateVersion}.</p>

              {design.contentTemplateUnavailable&&<p role="alert">The previous content template was withdrawn. Choose and save a current option before preparing this proposal.</p>}

              {!!design.template.contentTemplates?.length&&<label className="field">Approved content template<Select value={draft.contentTemplateId??''} onChange={event=>{setDraft({...draft,contentTemplateId:event.target.value||undefined});setPdf(null);}}><option value="">Standard agency proposal</option>{design.template.contentTemplates.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</Select></label>}

              {design.template.allowPersonalMessage && <label className="field">Client message<Textarea value={draft.personalMessage} maxLength={1800} rows={4} onChange={event=>{setDraft({...draft,personalMessage:event.target.value});setPdf(null);}}/></label>}

              {design.template.optionalSections.map(section=><label className="proposal-section-choice" key={section}><Input type="checkbox" checked={draft.sections.includes(section)} onChange={event=>{setDraft({...draft,sections:event.target.checked?[...draft.sections,section]:draft.sections.filter(value=>value!==section)});setPdf(null);}}/>{section==='aboutAgency'?'About HOA Insurance Agency':'Next steps'}</label>)}

            </section>

            <section className="proposal-setup-card"><h3>Contact & required wording</h3>

              {design.template.allowContactOverride && <>

                <label className="proposal-section-choice"><Input type="checkbox" checked={!!draft.contactOverride} onChange={event=>{const contact=design.defaultContact ?? design.contact;setDraft({...draft,contactOverride:event.target.checked?{name:contact.name,email:contact.email,phone:contact.phone,reason:''}:undefined});setPdf(null);}}/>Use a different proposal contact</label>

                {draft.contactOverride && <><div className="proposal-contact-fields">{(['name','email','phone','reason'] as const).map(key=><label className="field" key={key}>{({name:'Contact name',email:'Contact email',phone:'Contact phone',reason:'Reason for override (internal)'})[key]}<Input type={key==='email'?'email':'text'} maxLength={key==='reason'?600:key==='email'?254:key==='phone'?80:160} value={draft.contactOverride![key]} onChange={event=>{setDraft({...draft,contactOverride:{...draft.contactOverride!,[key]:event.target.value}});setPdf(null);}}/></label>)}</div><p className="muted small">Changes the contact shown on this proposal. The assigned rep and email sender are managed separately.</p></>}

              </>}

              <details className="proposal-required-wording"><summary>View required wording</summary><p className="small">{design.template.requiredWording}</p></details>

              <p className="small muted">Correct pricing and coverage details in the quote, then review the package again.</p>

            </section>

          </div>

        </fieldset>

      </>}

    </div>

    <div className="proposal-composer-actions">

      {closeRequested&&<div className="proposal-unsaved-notice" role="alert"><strong>You have unsaved proposal changes.</strong><Button onClick={()=>setCloseRequested(false)}>Keep editing</Button><Button disabled={busy} onClick={()=>void preview(false)}>Save draft</Button><Button variant="link" onClick={onClose}>Discard changes & close</Button></div>}

      <div className="proposal-composer-status" role="status">{error?<span className="error-text" role="alert">{error}</span>:busy?'Saving your work…':notice&&!unsaved?notice:showingPreview?'Generated from the current saved proposal settings.':unsaved?'Unsaved changes · Save a draft or generate the PDF.':'Review the information, then generate your branded PDF.'}</div>

      {showingPreview?<><Button variant="secondary" onClick={()=>setEditing(true)}>Edit proposal setup</Button><ButtonLink variant="primary" href={pdf!.url} download={pdf!.filename}>Download PDF</ButtonLink>{onContinue&&permissions.send&&<Button variant="primary" disabled={busy} onClick={()=>void continueToSigning()}>Continue to signer setup</Button>}</>:<>

        {!closeRequested&&<Button variant="secondary" disabled={busy||!permissions.edit||!form.data} onClick={()=>void preview(false)}>Save draft</Button>}

        {pdf&&<Button variant="secondary" onClick={()=>setEditing(false)}>View current PDF</Button>}

        <Button variant="primary" disabled={busy || !form.data || !!form.error || (dirty && !permissions.edit)} onClick={()=>void preview()}>{busy?'Preparing PDF…':dirty?'Save & preview PDF':'Preview PDF'}</Button>

      </>}

    </div>

  </div>;

}
