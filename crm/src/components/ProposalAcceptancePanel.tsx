import {programHighlights} from '../../../shared/proposalRecommendation';
import './ProposalPreviewButton.css';

import {usePagedList} from '../lib/usePagedList';

import {client, type Contact} from '../lib/client';

import {currentContacts} from '../../../shared/contacts';

import {clientChargeTotals} from '../../../shared/clientCharges';

import {Select} from './ui/Select';

import PaperProposalPanel from './PaperProposalPanel';



import { useIsAdmin } from '../lib/auth';
import { InvitationPreview } from '../lib/proposalInvitationPreview';
import { useContext, useEffect, useRef, useState } from 'react';



import { communicationRequest } from '../lib/communications';



import { useAsyncResource } from '../lib/useAsyncResource';



import { useLiveUpdateBlock } from '../lib/useLiveUpdates';



import { useAccountPermissions } from './AccountPermissions';



import type { Quote, Carrier } from '../lib/client';



import { Table } from './ui/Table';
import { Textarea } from './ui/Textarea';
import { Button } from './ui/Button';



import { Input } from './ui/Input';



import Modal from './Modal';



import { proposalDecisionGaps } from '../../../shared/proposalPreparation';
import type { ProposalAcceptanceContext } from '../../../shared/proposalClient';



export default function ProposalAcceptancePanel({accountId,optionId,alternativeOptionIds,baseQuoteIds,quotes,carriers,disabled,openRequest=0,onOpenHandled,onPrepare,onDismiss,alternatives=[]}:{onDismiss?:()=>void;accountId:string;optionId:string;alternativeOptionIds?:string[];baseQuoteIds:string[];quotes:Quote[];carriers:Carrier[];disabled?:boolean;openRequest?:number;onOpenHandled?:()=>void;onPrepare?:()=>void;alternatives?:{id:string;name:string;quoteIds:string[]}[]}) {



  const [open,setOpen]=useState(false),permissions=useAccountPermissions();



  useEffect(()=>{if(openRequest&&permissions.send){setOpen(true);onOpenHandled?.();}},[openRequest,permissions.send,onOpenHandled]);

  return <><Button disabled={disabled||!permissions.send} onClick={()=>setOpen(true)}>Client review & signing</Button>{open&&<Modal title="Client review & signing" onClose={()=>{setOpen(false);onDismiss?.();}} className="proposal-preview-modal"><Editor accountId={accountId} optionId={optionId} alternativeOptionIds={alternativeOptionIds} baseQuoteIds={baseQuoteIds} quotes={quotes} carriers={carriers} alternatives={alternatives} onPrepare={onPrepare?()=>{setOpen(false);onDismiss?.();onPrepare();}:undefined}/></Modal>}</>;



}



function Editor({accountId,optionId,alternativeOptionIds,baseQuoteIds,quotes,carriers,onPrepare,alternatives}:{accountId:string;optionId:string;alternativeOptionIds?:string[];baseQuoteIds:string[];quotes:Quote[];carriers:Carrier[];onPrepare?:()=>void;alternatives:{id:string;name:string;quoteIds:string[]}[]}) {



  const resource=useAsyncResource(async()=>{const [acceptance,design]=await Promise.all([communicationRequest('proposalAcceptance',{accountId,optionId}),communicationRequest('proposalDesign',{accountId,optionId})]);return {acceptance,design:design.design};},[accountId,optionId],{initialData:null,clearDataOnError:()=>true});



  const [signers,setSigners]=useState([{name:'',email:'',authorityBasis:''}]),[optional,setOptional]=useState<string[]>([]),[unquoted,setUnquoted]=useState(''),[time,setTime]=useState('00:01'),[reviewed,setReviewed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[links,setLinks]=useState<NonNullable<ProposalAcceptanceContext['links']>>([]),[copied,setCopied]=useState(''),[linksProposalId,setLinksProposalId]=useState('');



  const previewInvitation=useContext(InvitationPreview);
  const [invited,setInvited]=useState<string[]>([]);



  const lock=useRef(false);useLiveUpdateBlock(true);



  const current=resource.data?.acceptance.proposal;
  const isAdmin=useIsAdmin();
  const requiresAdmin=!!current?.signatures.length&&!isAdmin;

  const [attempted,setAttempted]=useState(false);
  const linkHeading=useRef<HTMLHeadingElement>(null);
  const activeLinkSet = links.length && linksProposalId===current?.id && !current.revokedAt && !current.programDecline ? linksProposalId : '';
  useEffect(()=>{
    if(!activeLinkSet)return;
    linkHeading.current?.scrollIntoView?.({block:'start'});
    linkHeading.current?.focus({preventScroll:true});
  },[activeLinkSet]);

  const contactPage=usePagedList<Contact>(async nextToken=>{

    const page=await client.models.Contact.list({filter:{accountId:{eq:accountId}},limit:50,nextToken});

    if(page.errors?.length)throw new Error('Could not load account contacts. Enter signer details below or retry.');

    return {items:page.data,nextToken:page.nextToken??undefined};

  },[accountId]);

  const contacts=currentContacts(contactPage.items).filter(c=>c.accountId===accountId);

  const preparation=resource.data?.design.customization.preparation;
  const eForms=preparation?.applications?.filter(f=>f.layout)??[];
  const [applicationSigners,setApplicationSigners]=useState<Record<string,string>>({});

  const recommendedOption=alternatives.find(a=>a.id===preparation?.recommendation?.optionId);
  const recommendedQuotes=quotes.filter(q=>recommendedOption?.quoteIds.includes(q.id)||preparation?.recommendation?.optionalQuoteIds.includes(q.id));
  let recommendedCost='Cost needs review';
  if(recommendedOption&&recommendedQuotes.length&&recommendedQuotes.every(q=>q.premium!=null))try{recommendedCost=(clientChargeTotals(recommendedQuotes).clientTotalCents/100).toLocaleString('en-US',{style:'currency',currency:'USD'});}catch{/* Server validates recorded charges before publication. */}
  const setupGaps=preparation?proposalDecisionGaps(preparation,
    quotes.filter(q=>!baseQuoteIds.includes(q.id)&&['QUOTED','PRESENTED'].includes(q.status)&&!q.ipfsRegisteredPolicyId),
    alternatives.length?alternatives.map(a=>a.id):[optionId]):[];
  const missing:string[]=setupGaps.map(g=>g.message);
  const removal=current?.removalRequest;
  const decline=current?.programDecline;
  if(alternativeOptionIds?.length===1&&!preparation?.program)missing.push('Review the single program and save the proposal first.');
  if(removal?.quoteIds.some(id=>baseQuoteIds.includes(id)||preparation?.optionalQuoteIds.includes(id)))missing.push('Leave out the requested policies before issuing the replacement.');
  if(signers.length>1&&eForms.some(f=>!signers.some(s=>s.email.trim().toLowerCase()===applicationSigners[f.quoteId])))
    missing.push('Choose an application signer from the required signers.');

  signers.forEach((s,i)=>{if(!s.name.trim())missing.push(`Signer ${i+1}: full name`);if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.email.trim()))missing.push(`Signer ${i+1}: individual email`);if(!s.authorityBasis.trim())missing.push(`Signer ${i+1}: authority basis / role`);});

  if(new Set(signers.map(s=>s.email.trim().toLowerCase())).size!==signers.length)missing.push('Use a different individual email for each signer.');

  if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))missing.push('Requested effective time');

  if(!reviewed)missing.push('Confirm your review of the proposal and signer details.');

  if(!resource.data?.acceptance.timezone)missing.push('Refresh to load the configured timezone.');

  if(!preparation&&!current)missing.push('Prepare and preview the proposal first.');





  const history=useAsyncResource(()=>communicationRequest('proposalAcceptanceHistory',{accountId,optionId}),[accountId,optionId,current?.id],{initialData:{proposals:[]}});



  const [download,setDownload]=useState<{url:string;label:string;local:boolean}|null>(null);
  const downloadRequest=useRef(0);
  useEffect(()=>()=>{ downloadRequest.current++; },[accountId,optionId]);
  useEffect(()=>()=>{
    if(download?.local)URL.revokeObjectURL?.(download.url);
  },[download]);

  async function document(proposalId:string,recordId?:string){
    const request=++downloadRequest.current;
    setError('');
    setDownload(null);
    try {
      const result=await communicationRequest('proposalAcceptanceDocument',{accountId,optionId,proposalId,recordId});
      // Only the disconnected preview creates same-origin, in-memory PDF URLs.
      const local=!!previewInvitation && result.url.startsWith('blob:'+window.location.origin+'/');
      if(!local&&!result.url.startsWith('https://'))throw new Error('The download link is unavailable.');
      if(request!==downloadRequest.current){
        if(local)URL.revokeObjectURL(result.url);
        return;
      }
      setDownload({url:result.url,local,label:recordId?'Download signed record':'Download original proposal'});
    } catch(e) {
      if(request===downloadRequest.current)setError(e instanceof Error?e.message:'Could not open retained document.');
    }
  }







  async function publish(){setAttempted(true);if(missing.length){setError('');return;}if(lock.current||!resource.data||resource.loading||resource.error)return;lock.current=true;setBusy(true);setError('');try{const result=await communicationRequest('publishProposalAcceptance',{accountId,optionId,alternativeOptionIds,version:resource.data.acceptance.version,reviewedContact:resource.data.design.defaultContact??resource.data.design.contact,templateVersion:resource.data.design.templateVersion,designVersion:resource.data.design.version,signers,...(eForms.length&&signers.length>1?{applicationSigners}:{}),requestedDate:quotes.find(q=>baseQuoteIds.includes(q.id))?.effectiveDate??'',requestedTime:time,reviewedTimezone:resource.data.acceptance.timezone,optionalQuoteIds:optional,unquotedOptions:unquoted.split('\n').map(v=>v.trim()).filter(Boolean),reviewed},true);setLinks(result.links??[]);setInvited([]);setLinksProposalId(result.proposal?.id??'');setCopied('');setReviewed(false);await resource.refetch();}catch(e){setError(e instanceof Error?e.message:'Could not create signing links.');}finally{lock.current=false;setBusy(false);}}



  async function invite(link:NonNullable<ProposalAcceptanceContext['links']>[number]){if(lock.current||!current)return;lock.current=true;setBusy(true);setError('');try{await communicationRequest('sendProposalInvitation',{accountId,optionId,proposalId:current.id,signerId:link.signerId,url:link.url},true);setInvited(v=>[...v,link.signerId]);}catch(e){setError(e instanceof Error?e.message:'Could not send invitation. Check its delivery status before retrying.');}finally{lock.current=false;setBusy(false);}}



  async function revoke(){if(lock.current||!resource.data||resource.loading||resource.error)return;lock.current=true;setBusy(true);setError('');try{await communicationRequest('revokeProposalAcceptance',{accountId,optionId,version:resource.data.acceptance.version},true);setLinks([]);await resource.refetch();}catch(e){setError(e instanceof Error?e.message:'Could not withdraw the proposal.');}finally{lock.current=false;setBusy(false);}}



  return <div className="proposal-signing-editor workflow-surface"><div className="section-header"><p className="small muted">{current?'Review signatures and delivery for the current version.':'Confirm each signer’s authority and the requested effective time. Creating links sends no email.'}</p><Button variant="secondary" disabled={busy||resource.loading} onClick={()=>{setReviewed(false);void resource.refetch();void history.refetch();}}>{resource.loading?'Checking status…':'Refresh signing status'}</Button></div>{resource.error&&<p role="alert">{resource.error}</p>}{!resource.data?<p>{resource.loading?'Loading proposal controls…':'Refresh signing status to reload proposal controls. Your draft details are retained.'}</p>:<>



    {decline&&current&&<section className="proposal-change-alert" role="status">
      <strong>Entire proposal declined · Signing closed</strong>
      <p>{current.signers.find(s=>s.id===decline.signerId)?.name} · {new Date(decline.declinedAt).toLocaleString()} · {decline.method==='PAPER_VERIFIED'?'Verified paper return':'Verified online'}</p>
      <p>{decline.label}. No binding request can proceed on this version.</p>
    </section>}
    {removal&&current&&<section className="proposal-change-alert" role="status">
      <strong>Removal requested · Signing paused</strong>
      <p>{current.signers.find(s=>s.id===removal.signerId)?.name} · {new Date(removal.requestedAt).toLocaleString()}</p>
      <ul>{removal.labels.map((label,i)=><li key={i}>{label}</li>)}</ul>
      <p>Leave out the requested policies, review the revised total and issue new links to all signers.</p>
      {onPrepare&&<Button onClick={onPrepare}>Revise proposal</Button>}
    </section>}
    {current&&<section className="card"><h3>{current.reference} · Version {current.version}</h3><p>{decline?'Declined':current.revokedAt?'Withdrawn':`Link expires ${new Date(current.expiresAt).toLocaleString()}`}</p><Table><thead><tr><th>Signer</th><th>Acknowledgment</th><th>Binding authorization</th></tr></thead><tbody>{current.signers.map(s=><tr key={s.id}><td>{s.name}<br/><small>{s.email}</small></td>{(['ACKNOWLEDGMENT','BINDING_AUTHORIZATION'] as const).map(intent=><td key={intent}>{current.signatures.find(r=>r.signerId===s.id&&r.intent===intent)?'Signed':decline?'Closed':removal?'Paused':'Awaiting signature'}</td>)}</tr>)}</tbody></Table>
      {!decline&&!current.revokedAt&&current.pendingApplications?.map((f,i)=><p key={i} className="small">Awaiting application signature · {f.label} · {current.signers.find(s=>s.id===f.signerId)?.name}</p>)}
      {current.applicationRecords?.map(f=><p key={f.id} className="small">Application signed · {f.label} · {current.signers.find(s=>s.id===f.signerId)?.name}</p>)}
      {!current.revokedAt&&current.choicesDiffer&&<p className="alert" role="alert">Signer selections differ. Binding is on hold. Confirm the choices with the signers and ask an administrator to issue a new version.</p>}{!decline&&!current.revokedAt&&!requiresAdmin&&<Button disabled={busy||resource.loading} onClick={()=>void revoke()}>Withdraw this version</Button>}</section>}



    {!decline&&!removal&&links.length>0&&linksProposalId===current?.id&&!current.revokedAt&&Date.parse(current.expiresAt)>Date.now()&&<section className="card"><h3 ref={linkHeading} tabIndex={-1}>Private signer links</h3><p className="muted small">{previewInvitation?'Preview each private email and its paper acknowledgment PDF. No email leaves this browser.':'Send each signer their private link and a matching proposal PDF. Creating links alone sends nothing. Staff verify paper returns here.'}</p>{links.map(link=><div key={link.signerId} className="form-grid proposal-link-row"><label className="field">{link.name}<Input readOnly value={link.url}/></label><Button variant="primary" disabled={busy||invited.includes(link.signerId)||current.signatures.some(s=>s.signerId===link.signerId)||resource.loading||!!resource.error} onClick={()=>previewInvitation?previewInvitation({accountId,optionId,proposalId:current.id,signerId:link.signerId,url:link.url}):void invite(link)}>{current.signatures.some(s=>s.signerId===link.signerId)?'Already signed':previewInvitation?'Preview invitation':invited.includes(link.signerId)?'Invitation sent':'Send invitation with PDF'}</Button><span className="small muted">To: {current.signers.find(s=>s.id===link.signerId)?.email}</span><Button disabled={busy} onClick={()=>{void navigator.clipboard.writeText(link.url).then(()=>setCopied(link.signerId)).catch(()=>setError('Select and copy the link above.'));}}>{copied===link.signerId?'Copied':'Copy private link'}</Button></div>)}</section>}



    {!decline&&!removal&&current&&!current.revokedAt&&<PaperProposalPanel accountId={accountId} optionId={optionId} proposalId={current.id} onSaved={()=>{void resource.refetch();void history.refetch();}}/>}



    {!!history.data?.proposals.length&&<details><summary>Proposal versions & signed records</summary><p className="small muted">Retained originals stay available after signing links expire, including copies for clients.</p>{history.data?.proposals.map(p=><section key={p.id}><h4>{p.reference} · Version {p.version}{p.programDecline?' · Declined':p.revokedAt?' · Withdrawn':''}</h4><Button variant="link" onClick={()=>void document(p.id)}>Original proposal</Button>{p.signatures.map(s=>s.id&&<Button key={s.id} variant="link" onClick={()=>void document(p.id,s.id)}>{p.signers.find(v=>v.id===s.signerId)?.name} · {s.intent==='ACKNOWLEDGMENT'?'Signed acknowledgment':'Binding authorization'}</Button>)}{p.applicationRecords?.map(r=><Button key={r.id} variant="link" onClick={()=>void document(p.id,r.id)}>Signed application · {r.label} · {p.signers.find(s=>s.id===r.signerId)?.name}</Button>)}</section>)}{download&&<p><a href={download.url} download={download.local?download.label+'.pdf':undefined} target="_blank" rel="noopener noreferrer">{download.label}</a><span className="small muted"> · {download.local?'Local copy for this browser tab':'Link available for two minutes'}</span></p>}</details>}



    {history.error&&<p role="alert">Signed record history: {history.error}</p>}



    {(!preparation&&!current||alternativeOptionIds?.length===1&&!preparation?.program)?<section className="proposal-setup-card"><h3>Prepare your proposal first</h3><p>Confirm all included policies, save the program and review the branded PDF before setting up signers.</p>{onPrepare&&<Button variant="primary" onClick={onPrepare}>Prepare proposal & preview PDF</Button>}</section>:<div className="proposal-signing-layout"><div>

    {requiresAdmin?<p className="muted small">Signing has started. Only an administrator can withdraw or replace this version.</p>:<details open={!current}><summary>{current?'Create a replacement version':'Prepare client review'}</summary>



      {current&&<p className="muted small">A new version withdraws the old links and requires fresh signatures. Administrator review is required once signing has started.</p>}



      <fieldset disabled={busy||resource.loading} style={{border:0,padding:0}}><h3>Required signers</h3><p className="small muted">Choose a contact or enter details. Confirm the individual email and authority for each signer.</p>{contactPage.error&&<p role="alert">{contactPage.error} <Button onClick={()=>void contactPage.reload()}>Retry contacts</Button></p>}{contactPage.nextToken&&<Button onClick={()=>void contactPage.more()}>Load more contacts</Button>}{signers.map((s,i)=><div className="form-grid proposal-signer-fields" key={i}><label className="field">Account contact for signer {i+1}<Select value={contacts.find(c=>c.name===s.name&&c.email===s.email&&!!s.email)?.id??''} onChange={e=>{const c=contacts.find(c=>c.id===e.target.value);if(c){setSigners(signers.map((v,n)=>n===i?{name:c.name??'',email:c.email??'',authorityBasis:''}:v));setReviewed(false);}else{setSigners(signers.map((v,n)=>n===i?{name:'',email:'',authorityBasis:''}:v));setReviewed(false);}}}><option value="">Choose a contact or enter manually…</option>{contacts.map(c=><option key={c.id} value={c.id}>{c.name} · {c.email??'Email not recorded'}</option>)}</Select></label>{(['name','email','authorityBasis'] as const).map(key=><label className="field" key={key}><span>{({name:'Full name',email:'Individual email',authorityBasis:'Authority basis / role'})[key]} <span aria-hidden="true" className="quote-required">*</span></span><Input required aria-invalid={attempted&&(!s[key].trim()||(key==='email'&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.email.trim())))} type={key==='email'?'email':'text'} value={s[key]} maxLength={250} onChange={e=>{setSigners(signers.map((v,n)=>n===i?{...v,[key]:e.target.value}:v));setReviewed(false);}}/></label>)}{signers.length>1&&<Button variant="link" onClick={()=>{setSigners(signers.filter((_,n)=>n!==i));setReviewed(false);}}>Remove signer {i+1}</Button>}</div>)}<Button disabled={signers.length>=8} onClick={()=>{setSigners([...signers,{name:'',email:'',authorityBasis:''}]);setReviewed(false);}}>Add required signer</Button>
      {eForms.map(f=>{
        const q=quotes.find(q=>q.id===f.quoteId);
        return <div key={f.quoteId} className="carrier-source-row">
          <strong>Application · {carriers.find(c=>c.id===q?.carrierId)?.name} · {q?.lines?.join(', ')||'Selected policy'} · {q?.premium?.toLocaleString('en-US',{style:'currency',currency:'USD'})}</strong>
          {signers.length===1?<span className="small">Separate e-signature by {signers[0].name||'the designated signer'}{!preparation?.program&&' if selected'}</span>:
            <label className="field">Application signer<Select required value={applicationSigners[f.quoteId]??''} onChange={e=>{setApplicationSigners({...applicationSigners,[f.quoteId]:e.target.value});setReviewed(false);}}>
              <option value="">Choose one required signer…</option>{signers.filter(s=>s.email.trim()).map(s=><option key={s.email} value={s.email.trim().toLowerCase()}>{s.name} · {s.email}</option>)}
            </Select></label>}
        </div>;
      })}



      {!preparation&&current&&<>      <details><summary>Optional coverage choices</summary><p className="muted small">Select separate quoted policies that clients may add or decline. These are excluded from the base package total.</p>{quotes.filter(q=>!baseQuoteIds.includes(q.id)&&['QUOTED','PRESENTED'].includes(q.status)).map(q=><label className="proposal-section-choice" key={q.id}><Input type="checkbox" checked={optional.includes(q.id)} onChange={e=>{setOptional(e.target.checked?[...optional,q.id]:optional.filter(id=>id!==q.id));setReviewed(false);}}/>{carriers.find(c=>c.id===q.carrierId)?.name} · {q.lines?.join(', ')} · ${q.premium?.toLocaleString()}</label>)}<label className="field">Unquoted coverage choices (one per line)<Textarea rows={3} value={unquoted} onChange={e=>{setUnquoted(e.target.value);setReviewed(false);}}/></label><p className="muted small">Clients can request a quote, decline, or leave these undecided. They cannot select unquoted coverage as included.</p></details></>}





      <div className="form-grid"><label className="field">Requested effective date<Input readOnly value={quotes.find(q=>baseQuoteIds.includes(q.id))?.effectiveDate??''}/></label><label className="field">Requested effective time · {resource.data.acceptance.timezone ?? 'Timezone unavailable — refresh'}<Input type="time" value={time} onChange={e=>{setTime(e.target.value);setReviewed(false);}}/></label></div>



      <label className="proposal-section-choice"><Input type="checkbox" checked={reviewed} onChange={e=>setReviewed(e.target.checked)}/>I reviewed the proposal, included policies, signer authority and requested effective time.</label><Button variant="primary" disabled={busy||!resource.data.acceptance.timezone} onClick={()=>void publish()}>{busy?'Preparing…':current?'Create replacement & revoke old links':'Create private signing links'}</Button><div className="proposal-signing-checklist" role="status">{missing.length?<><strong>{missing.length} required {missing.length===1?'item':'items'} remaining</strong><ul>{missing.map(item=><li key={item}>{item}</li>)}</ul></>:<p>Ready to create private links. No email is sent until you choose Send invitation with PDF.</p>}</div></fieldset>



    </details>}</div><aside className="proposal-signing-summary"><h3>{setupGaps.length?'Finish proposal setup':'Proposal ready for client review'}</h3>{setupGaps.map(g=><p className="small error-text" key={g.section}>{g.message}</p>)}<p className="small">Saved design {resource.data.design.version} · Template {resource.data.design.templateVersion}</p>{resource.data.design.contact&&<p className="small"><strong>Reply contact</strong><br/>{resource.data.design.contact.name}<br/>{resource.data.design.contact.email}</p>}<p className="small muted">Links lock this version. Clients sign the acknowledgment and binding authorization separately.</p>{preparation&&<><h4>{preparation.program?'Included coverage':recommendedOption?.name??'Recommended policies'}</h4>{preparation.recommendation&&<strong>{recommendedCost} including recorded fees</strong>}<ul>{recommendedQuotes.map(q=><li key={q.id}>{carriers.find(c=>c.id===q.carrierId)?.name} · {q.lines?.join(', ')}</li>)}</ul>{preparation.recommendation&&(preparation.program?<ul>{programHighlights(preparation.recommendation.rationale).map((point,i)=><li key={i}>{point}</li>)}</ul>:<p className="small">{preparation.recommendation.rationale}</p>)}{preparation.program?<p>All lines are included. {preparation.program.removableQuoteIds.length>0&&'Clients may decline marked policies. Each decline removes only that policy and its cost.'}</p>:<><h4>Offered additions</h4><ul>{quotes.filter(q=>preparation.optionalQuoteIds.includes(q.id)).map(q=><li key={q.id}>{q.lines?.join(', ')} · {q.premium==null?'Cost not recorded':(clientChargeTotals([q]).clientTotalCents/100).toLocaleString('en-US',{style:'currency',currency:'USD'})}{preparation.recommendation?.optionalQuoteIds.includes(q.id)?' · Recommended':''}</li>)}</ul><p>{preparation.optionalQuoteIds.length} quoted additions · {preparation.coverageRequests.length} coverage review questions</p></>}{onPrepare&&<Button variant="secondary" onClick={onPrepare}>Return to proposal setup</Button>}</>}</aside></div>}</>}{error&&<p role="alert">{error}</p>}</div>;



}
