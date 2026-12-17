import { readStoredTerms } from '../lib/quoteDisplay';
import { CLIENT_PAYS_LABELS } from '../lib/clientPaysLabels';
import QuoteExtractionHistory from './QuoteExtractionHistory';
import QuoteExtractionFields from './QuoteExtractionFields';
import QuoteExtractionExtras, {QuoteIdentitySources} from './QuoteExtractionExtras';
import {quoteIdentityPrefill} from '../../../shared/quoteExtractionExtras';
import { lazy, Suspense } from 'react';
const PdfPreview = lazy(()=>import('./PdfPreview'));
import { useEffect, useRef, useState } from 'react';
import { client, LINES_OF_BUSINESS, type Carrier, type CrmDocument, type Quote } from '../lib/client';
import { listAllPages } from '../../../shared/pagination';
import { quotePrefill, reviewedQuoteOffer, quoteExtractionPreviousValues, type QuoteExtraction, type QuoteExtractField } from '../../../shared/quoteExtraction';
import { communicationRequest } from '../lib/communications';
import { uploadDocument } from '../lib/storage';
import { quoteImportErrors, REQUIRED_QUOTE_IMPORT_FIELDS } from '../lib/quoteImportValidation';
import { getUrl } from '../lib/scopedStorage';
import { useAsyncResource } from '../lib/useAsyncResource';
import { useAccountPermissions } from './AccountPermissions';
import { useLiveUpdateBlock } from '../lib/useLiveUpdates';
import { Button } from './ui/Button';
import { Input } from './ui/Input';
import { Select } from './ui/Select';
import Modal from './Modal';

type Props={accountId:string;carriers:Carrier[];quotes:Quote[];onSaved:()=>void;onReviewQuote?:(id:string)=>Promise<void>;onOpenDocuments?:()=>void};
export default function QuotePdfReview(props:Props){
  return <AccountQuotePdfReview key={props.accountId} {...props}/>;
}
function AccountQuotePdfReview({accountId,carriers,quotes,onSaved,onReviewQuote,onOpenDocuments}:Props){
  const [open,setOpen]=useState(false),[working,setWorking]=useState(false),permissions=useAccountPermissions();
  const [dirty,setDirty]=useState(false),[pending,setPending]=useState<(()=>void)|null>(null);
  const close=()=>{setOpen(false);setDirty(false);setPending(null);};
  function requestChange(action:()=>void){if(working)return;if(dirty)setPending(()=>action);else action();}
  return <><Button variant="secondary" disabled={!permissions.edit} onClick={()=>setOpen(true)}>Import carrier PDF</Button>{open && <Modal title={pending?'Discard unsaved quote review?':'Review carrier PDF offers'} onClose={()=>{if(pending)setPending(null);else requestChange(close);}} className={`proposal-preview-modal quote-review-modal${pending?' quote-review-confirmation':''}`}>
    {pending&&<div className="quote-import-intro"><p>Your changes to this offer have not been saved. Keep reviewing, or discard those changes to continue. Uploaded PDFs stay in Documents.</p><div className="form-actions"><Button type="button" variant="primary" autoFocus onClick={()=>setPending(null)}>Keep reviewing</Button><Button type="button" variant="secondary" onClick={()=>{const action=pending;setPending(null);setDirty(false);action();}}>Discard review</Button></div></div>}
    <div hidden={!!pending}><Review onDirtyChange={setDirty} requestChange={requestChange} onBusyChange={setWorking} accountId={accountId} carriers={carriers} quotes={quotes} onSaved={onSaved} onReviewQuote={onReviewQuote?async id=>{await onReviewQuote(id);close();}:undefined} onOpenDocuments={onOpenDocuments?()=>requestChange(()=>{close();onOpenDocuments();}):undefined}/></div>
  </Modal>}</>;
}
function Review({accountId,carriers,quotes,onSaved,onReviewQuote,onBusyChange,onDirtyChange,requestChange}:Props & {onBusyChange:(value:boolean)=>void;onDirtyChange:(value:boolean)=>void;requestChange:(action:()=>void)=>void}){
  const documents=useAsyncResource(()=>listAllPages<CrmDocument>(nextToken=>client.models.Document.listDocumentByEntityId({entityId:accountId},{nextToken})),[accountId],{initialData:[],errorMessage:'Could not load account documents.'});
  const [documentId,setDocumentId]=useState(''),[extraction,setExtraction]=useState<QuoteExtraction|null>(null),[offerId,setOfferId]=useState(''),[values,setValues]=useState<Record<string,string>>({}),[lines,setLines]=useState<string[]>([]),[carrierId,setCarrierId]=useState(''),[revisionId,setRevisionId]=useState('');
  const [revisionSnapshot,setRevisionSnapshot]=useState<{
    id: string; updatedAt: Quote['updatedAt']; previous: Record<string, unknown>;
  }>();
  const [extraIds,setExtraIds]=useState<string[]>([]);
  const [componentIds,setComponentIds]=useState<string[]>([]),[savedQuoteId,setSavedQuoteId]=useState('');
  const [confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[saved,setSaved]=useState(''),[source,setSource]=useState(''),[page,setPage]=useState(1);
  const [evidence,setEvidence]=useState<{page:number;excerpt:string}|undefined>();
  const [attempted,setAttempted]=useState(false),[uploadMessage,setUploadMessage]=useState('');
  const [paymentRoute,setPaymentRoute]=useState<''|'DIRECT'|'AGENCY'>('');
 const [finishAttempt,setFinishAttempt]=useState(false),[quoted,setQuoted]=useState(false);
 const [cleanDraft,setCleanDraft]=useState('');
  const draftSignature=JSON.stringify({values,lines,carrierId,revisionId,componentIds,extraIds});
  const dirty=!!extraction&&!saved&&(confirmed||!!paymentRoute||draftSignature!==cleanDraft);
  useEffect(()=>{onDirtyChange(dirty);},[dirty,onDirtyChange]);
  const root=useRef<HTMLDivElement>(null),fileInput=useRef<HTMLInputElement>(null);
  const issues=quoteImportErrors(values,carrierId,lines,confirmed);
  if(finishAttempt&&!paymentRoute&&!revisionId)issues.paymentRoute='Choose who the client pays to finish this quote.';
 const issueCount=Object.keys(issues).length;
  const required=<span className="quote-required" aria-hidden="true"> *</span>;
  const focusError=()=>requestAnimationFrame(()=>{const target=root.current?.querySelector<HTMLElement>('[aria-invalid="true"]');target?.scrollIntoView?.({block:'center'});target?.focus();});
  const lock=useRef(false);useLiveUpdateBlock(busy || !!extraction);
  const offer=extraction&&offerId?reviewedQuoteOffer(extraction.offers,offerId,componentIds):undefined,revision=revisionSnapshot;
  const quotedTotal=offer?.carrierTotalCents;
  const reviewedCents=Math.round(Number(String(values.premium??'').replace(/[$,]/g,''))*100)+
    (offer?.extraCandidates??[]).reduce((sum,c)=>sum+(extraIds.includes(c.id)?c.amountCents??0:0),0);
  const dollars=(cents:number)=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(cents/100);
  const choose=(id:string,result=extraction)=>{const next=result?.offers.find(offer=>offer.id===id),values=next?quotePrefill(next):{},identity=quoteIdentityPrefill(next??{},carriers,LINES_OF_BUSINESS);setExtraIds([]);setPaymentRoute('');setQuoted(false);setFinishAttempt(false);setCleanDraft(JSON.stringify({values,lines:identity.lines,carrierId:identity.carrierId,revisionId:'',componentIds:[],extraIds:[]}));setAttempted(false);setOfferId(id);setPage(next?.evidence.length?Math.min(...next.evidence.map(item=>item.page)):1);setEvidence(undefined);setComponentIds([]);setSavedQuoteId('');setValues(values);setConfirmed(false);setSaved('');setRevisionId('');setRevisionSnapshot(undefined);setCarrierId(identity.carrierId);setLines(identity.lines);};
  async function read(){if(lock.current)return;if(!documentId){setError('Choose a PDF or upload a new one.');return;}lock.current=true;setBusy(true);onBusyChange(true);setError('');setSaved('');setExtraction(null);setSource('');try{const result=await communicationRequest('quoteExtraction',{accountId,documentId});documents.setData(current=>current.map(d=>d.id===documentId?{...d,ocrStatus:'COMPLETE'}:d));setUploadMessage('');setExtraction(result.extraction);choose(result.extraction.offers[0].id,result.extraction);const doc=documents.data.find(doc=>doc.id===documentId);if(doc){const url=await getUrl({path:doc.s3Key});setSource(url.url.toString());}}catch(failure){setError(failure instanceof Error?failure.message:'Could not read the PDF.');}finally{lock.current=false;setBusy(false);onBusyChange(false);}}
  async function save(finish=false){if(lock.current||!extraction)return;setAttempted(true);setFinishAttempt(finish);
 const invalid=Object.keys(issues).some(key=>key!=='paymentRoute') || (finish&&!paymentRoute);
 if(invalid){focusError();return;}lock.current=true;setBusy(true);onBusyChange(true);setError('');try{const result=await communicationRequest('confirmQuoteExtraction',{accountId,documentId,sourceVersion:extraction.sourceVersion,offerId,...(finish&&paymentRoute?{markQuoted:true,paymentRoute}:{}),componentIds,extraIds,confirmed:true,values:{...values,carrierId,lines},...(revision?{revisionQuoteId:revision.id,quoteVersion:revision.updatedAt}:{})},true);setQuoted(finish);setSavedQuoteId(result.quoteId);setSaved(finish?'Quote saved as Quoted. You can now use it in a proposal.':'Reviewed offer saved as a draft quote. Review billing, conditions and remaining coverage details before marking it quoted.');setConfirmed(false);setAttempted(false);onSaved();}catch(failure){setError(failure instanceof Error?failure.message:'Could not save the reviewed offer.');}finally{lock.current=false;setBusy(false);onBusyChange(false);}}
  async function upload(file?:File){
    if(!file||lock.current)return;
    setError('');setUploadMessage('');
    if(file.type!=='application/pdf'&&!file.name.toLowerCase().endsWith('.pdf')){setError('Choose a PDF file.');return;}
    if(!file.size||file.size>25*1024*1024){setError('Choose a PDF between 1 byte and 25 MB.');return;}
    lock.current=true;setBusy(true);onBusyChange(true);
    try{
      const bytes=new Uint8Array(await file.slice(0,5).arrayBuffer());
      if(String.fromCharCode(...bytes)!=='%PDF-')throw new Error('This file is not a readable PDF. Choose the original carrier PDF.');
      const pdf=file.type==='application/pdf'?file:new File([file],file.name,{type:'application/pdf'});
      const doc=await uploadDocument({entityType:'ACCOUNT',entityId:accountId,category:'QUOTE_DOC',file:pdf});
      documents.setData(current=>[doc,...current.filter(d=>d.id!==doc.id)]);
      setDocumentId(doc.id);setExtraction(null);setSaved('');setSource('');setAttempted(false);
      setUploadMessage(`${doc.name} uploaded and selected. Choose Read quote PDF to review it. If text is still processing, retry here shortly.`);
    }catch(e){setError(e instanceof Error?e.message:'Could not upload the PDF. Try again.');}
    finally{lock.current=false;setBusy(false);onBusyChange(false);if(fileInput.current)fileInput.current.value='';}
  }
  return <div ref={root} className="workflow-surface quote-import-workspace">
    <div className="quote-import-intro"><ol className="quote-import-steps" aria-label="Quote import progress"><li aria-current={!extraction?"step":undefined} data-complete={!!extraction}><span>1</span>Choose a PDF</li><li aria-current={extraction&&!saved?"step":undefined} data-complete={!!saved}><span>2</span>Review the offer</li><li aria-current={saved?"step":undefined}><span>3</span>Save the quote</li></ol><p className="muted small">Compare suggested values with the carrier PDF. Fields marked <span className="quote-required">*</span> are required.</p></div>
    <div className="toolbar quote-import-source"><label className="field"><span>Carrier PDF{required}</span><Select aria-label="Carrier PDF" aria-required="true" value={documentId} disabled={busy} onChange={event=>{const id=event.target.value;requestChange(()=>{setDocumentId(id);setExtraction(null);setSource('');setSaved('');setError('');setAttempted(false);setUploadMessage('');});}}><option value="">Choose a saved account PDF</option>{documents.data.filter(doc=>doc.contentType==='application/pdf' && doc.entityType==='ACCOUNT' && doc.s3Key!=='pending').map(doc=><option key={doc.id} value={doc.id}>{doc.name}{doc.ocrStatus==='COMPLETE'?'':` · ${doc.ocrStatus ?? 'Waiting for text'}`}</option>)}</Select></label>
    <Input ref={fileInput} type="file" accept="application/pdf,.pdf" hidden aria-label="Upload carrier PDF file" onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)requestChange(()=>void upload(file));}}/><Button variant="secondary" disabled={busy} onClick={()=>fileInput.current?.click()}>Upload new PDF</Button><Button variant="primary" disabled={busy} onClick={()=>requestChange(()=>void read())}>{busy?'Working…':'Read quote PDF'}</Button></div>
    {uploadMessage&&<p role="status" className="small">{uploadMessage}</p>}{(documents.error||error) && <p className="error-text" role="alert">{documents.error||error}</p>}
    {attempted&&Object.keys(issues).length>0&&<div className="quote-import-errors" role="alert"><strong>Complete {issueCount} required or invalid {issueCount===1?'item':'items'} before saving.</strong><ul>{Object.entries(issues).map(([key,message])=><li key={key}>{message}</li>)}</ul></div>}
    {saved&&<div className="quote-import-saved" role="status"><p>{saved}</p><span className="small muted">{quoted?'Source PDF linked in Documents. Close or review another offer.':'Choose another offer to continue reviewing this PDF, or complete this quote below.'}</span></div>}
    {!extraction && <QuoteExtractionHistory accountId={accountId} />}
    {extraction && <div className="quote-pdf-review"><div className="quote-review-form"><section className="quote-review-section quote-offer-section"><label className="field">Offer to review<Select value={offerId} disabled={busy} onChange={event=>{const id=event.target.value;requestChange(()=>choose(id));}}>{extraction.offers.filter(offer=>!offer.kind||offer.kind==='OFFER').map(offer=><option key={offer.id} value={offer.id}>{offer.label}</option>)}</Select></label>{extraction.warnings.length>0&&<details className="quote-source-notes"><summary>Source review notes</summary>{extraction.warnings.map(warning=><p className="muted small" key={warning}>{warning}</p>)}</details>}{offer&&<SourceWarnings warnings={offer.warnings}/>}</section>
      {extraction.offers.some(c=>c.parentOfferId===offerId)&&<fieldset disabled={busy||!!saved} className="quote-review-section quote-review-components"><legend>Included coverage parts &amp; optional add-ons</legend><p className="small muted">Choose only components included in this offer. Review the final premium; component amounts are never added automatically.</p>{extraction.offers.filter(c=>c.parentOfferId===offerId).map(c=><label key={c.id} className="proposal-section-choice quote-component-choice"><Input type="checkbox" checked={componentIds.includes(c.id)} onChange={e=>{const ids=e.target.checked?[...componentIds,c.id]:componentIds.filter(id=>id!==c.id);setComponentIds(ids);setExtraIds([]);const combined=reviewedQuoteOffer(extraction.offers,offerId,ids),beforeIdentity=quoteIdentityPrefill(offer!,carriers,LINES_OF_BUSINESS),afterIdentity=quoteIdentityPrefill(combined,carriers,LINES_OF_BUSINESS);if(JSON.stringify([...lines].sort())===JSON.stringify([...beforeIdentity.lines].sort()))setLines(afterIdentity.lines);const before=quotePrefill(offer!),after=quotePrefill(combined);setValues(current=>Object.fromEntries(Object.entries(after).map(([field,value])=>[field,current[field]===before[field as QuoteExtractField]?value:current[field]??value])));setConfirmed(false);}}/>{c.label}{c.kind==='ADD_ON'?' · Optional':''}</label>)}</fieldset>}
      <fieldset disabled={busy || !!saved} className="quote-review-fields"><section className="quote-review-section"><h3>Carrier &amp; coverage</h3><div className="form-grid"><label className="field">Save as<Select value={revisionId} onChange={event=>{
        const prior=quotes.find(quote=>quote.id===event.target.value);
        if(prior && !readStoredTerms(prior).ok) return;
        setPaymentRoute('');setFinishAttempt(false);setRevisionId(event.target.value);setConfirmed(false);
        // Amplify models include lazy relationship functions. Snapshot only the
        // scalar comparison values and the version used for the revision check.
        setRevisionSnapshot(prior ? {
          id: prior.id, updatedAt: prior.updatedAt, previous: quoteExtractionPreviousValues(prior),
        } : undefined);
        if(prior){setCarrierId(prior.carrierId ?? '');setLines(prior.lines?.filter((line):line is string=>!!line) ?? []);}
      }}><option value="">New quote / alternative</option>{quotes.filter(quote=>quote.status!=='BOUND').map(quote=>{
        const terms=readStoredTerms(quote);
        const reference=terms.ok ? terms.coverageDetails.quoteReference : '';
        return <option value={quote.id} key={quote.id} disabled={!terms.ok}>Revise {carriers.find(carrier=>carrier.id===quote.carrierId)?.name ?? 'carrier'} · {quote.lines?.filter(Boolean).join(', ') || 'Coverage not recorded'}{reference?` · Ref ${reference}`:''} · {quote.effectiveDate ?? 'undated'} · ${quote.premium ?? 'unknown'}{!terms.ok && ' · Review saved terms'}</option>;
      })}</Select></label><label className="field"><span>Carrier{required}</span><Select aria-label="Carrier" aria-required="true" aria-invalid={attempted&&!!issues.carrierId} value={carrierId} onChange={event=>{setCarrierId(event.target.value);setConfirmed(false);}}><option value="">Confirm the carrier</option>{carriers.map(carrier=><option value={carrier.id} key={carrier.id}>{carrier.name}</option>)}</Select>{attempted&&issues.carrierId&&<span className="error-text small">{issues.carrierId}</span>}</label></div>
      <fieldset className={`quote-review-coverages ${attempted&&issues.lines?'quote-field-invalid':''}`}><legend>Coverage lines{required}</legend><div className="quote-review-lines">{LINES_OF_BUSINESS.map(line=><label key={line}><Input type="checkbox" aria-invalid={attempted&&!!issues.lines} checked={lines.includes(line)} onChange={event=>{setLines(event.target.checked?[...lines,line]:lines.filter(value=>value!==line));setConfirmed(false);}}/>{line}</label>)}</div>{attempted&&issues.lines&&<p className="error-text small">{issues.lines}</p>}</fieldset></section>
      {revision && <p className="small">The previous quote is retained in review history. This revision returns the quote to Draft. Retained terms need explicit review against the new PDF before the offer can be proposed or bound. Bound policy changes must go through servicing.</p>}
      <QuoteIdentitySources evidence={offer?.identityEvidence??[]} onPage={(page,excerpt)=>{setPage(page);setEvidence({page,excerpt});}}/>
      <QuoteExtractionFields errors={attempted?issues:{}} requiredFields={REQUIRED_QUOTE_IMPORT_FIELDS} values={values} previous={revision?.previous} offer={offer} lines={lines} onChange={(field,value)=>{setValues({...values,[field]:value});setConfirmed(false);}} onPage={(page,excerpt)=>{setPage(page);setEvidence({page,excerpt});}}/>
      {quotedTotal!==undefined&&<p role="status" className={reviewedCents===quotedTotal?'small':'warning-text'}>
        <strong>Carrier total {dollars(quotedTotal)}</strong> · {Number.isFinite(reviewedCents)?dollars(reviewedCents):'Check premium'} in this import.
        {reviewedCents!==quotedTotal?' Check terrorism premium, membership and state charges against the source row.':' Import matches the source total.'}
        {revision?' Check retained charges separately in quote details.':''}
      </p>}
      <QuoteExtractionExtras candidates={offer?.extraCandidates??[]} selected={extraIds} onChange={ids=>{setExtraIds(ids);setConfirmed(false);}} onPage={(page,excerpt)=>{setPage(page);setEvidence({page,excerpt});}}/>
      {offer?.evidence.some(e=>e.field==='propertySchedule')&&<p className="small muted">Building terms are retained as source text. In Complete quote details, link the saved buildings and confirm each scheduled or shared blanket limit.</p>}
      </fieldset><section className="quote-review-save" aria-label="Quote save controls">
        {saved?<div className="quote-review-saved-actions"><div role="status"><strong>{quoted?'Quote ready':'Draft saved'}</strong><p className="small muted">{quoted?'Return to the lead to build your proposal.':'Next, complete billing and coverage details.'}</p></div>{onReviewQuote&&<Button type="button" variant="primary" disabled={busy} onClick={async()=>{setBusy(true);onBusyChange(true);setError('');try{await onReviewQuote(savedQuoteId);}catch(e){setError(e instanceof Error?e.message:'Could not open the saved quote.');}finally{setBusy(false);onBusyChange(false);}}}>{quoted?'Edit quote':'Complete quote details'}</Button>}{error&&<p className="error-text" role="alert">{error}</p>}</div>:<>
        {!revision&&<label className="field quote-payment-route">
        <span>Client pays{required}</span>
        <Select aria-label="Client pays" value={paymentRoute} disabled={busy} aria-required="true" aria-invalid={!!issues.paymentRoute}
          onChange={event=>setPaymentRoute(event.target.value as typeof paymentRoute)}>
          <option value="">Choose to save as quoted…</option>
          <option value="AGENCY">{CLIENT_PAYS_LABELS.AGENCY}</option>
          <option value="DIRECT">{CLIENT_PAYS_LABELS.DIRECT}</option>
        </Select>
        {issues.paymentRoute&&<span className="error-text small">{issues.paymentRoute}</span>}
      </label>}
      <label className="proposal-section-choice quote-review-attestation"><Input type="checkbox" disabled={busy} aria-required="true" aria-invalid={attempted&&!!issues.confirmed} checked={confirmed} onChange={event=>setConfirmed(event.target.checked)}/> <span>I reviewed this offer, its carrier, coverage parts, amounts and dates against the source PDF.{required}</span></label>
        <div className="quote-review-save-actions"><div className="quote-review-save-guidance" role="status" aria-live="polite">
          {error?<p className="error-text">Quote not saved. {error}</p>:attempted&&issueCount>0?<><p className="error-text">{issueCount} {issueCount===1?'item needs':'items need'} attention before saving.</p><Button type="button" variant="link" disabled={busy} onClick={focusError}>Review required fields</Button></>:<p className="muted">{busy?'Saving your reviewed quote…':revision?'Review retained terms in the draft before marking quoted.':paymentRoute?'Ready for proposal use after saving.':'For financing or more edits, save a draft.'}</p>}
        </div><Button type="button" variant={revision?'primary':'link'} disabled={busy} onClick={()=>void save()}>{busy?'Saving…':'Confirm & save draft quote'}</Button>
       {!revision&&<Button type="button" variant="primary" disabled={busy} onClick={()=>void save(true)}>Save as quoted</Button>}</div>
      </>}</section>
    </div><aside className="proposal-pdf-stage quote-review-source"><div className="quote-review-source-heading"><strong>Source document</strong><span>Use page references to check each value.</span></div>{source?<Suspense fallback={<p>Loading document viewer…</p>}><PdfPreview title="Carrier source PDF" url={source} page={page} onPageChange={setPage} evidence={evidence}/></Suspense>:<p>The source preview is unavailable. Open the original in Documents before confirming.</p>}</aside></div>}
  </div>;
}

function SourceWarnings({warnings}:{warnings:string[]}) {
  const notes=[...new Set(warnings)];
  const grouped=notes.filter(note=>/^Review .* on page [0-9]+; the value could not be interpreted safely/.test(note));
  const primary=grouped.length>2?notes.filter(note=>!grouped.includes(note)):notes;
  return <>
    {primary.map(note=><p className="warning-text small" key={note}>{note}</p>)}
    {grouped.length>2&&<details className="quote-source-notes">
      <summary>{grouped.length} source values need manual review</summary>
      {grouped.map(note=><p className="small" key={note}>{note}</p>)}
    </details>}
  </>;
}
