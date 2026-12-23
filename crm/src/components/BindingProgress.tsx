import {eligibleApplicationReturn} from '../../../shared/bindingWorkflow';
import Modal from './Modal';
import {uploadDocument} from '../lib/storage';
import {getUrl} from '../lib/scopedStorage';
import {formatProposalEffectiveTime} from '../../../shared/proposalTime';
import {listAllPages} from '../../../shared/pagination';
import {useEffect,useState} from 'react';
import {Button} from './ui/Button';
import {Input} from './ui/Input';
import {Select} from './ui/Select';
import {communicationRequest} from '../lib/communications';
import {useAsyncResource} from '../lib/useAsyncResource';
import {useLiveUpdateBlock} from '../lib/useLiveUpdates';
import {client,type CrmDocument,friendlyError} from '../lib/client';
export default function BindingProgress({accountId,quoteId,onClose,onConfirmed,summary}:{summary?:string;accountId:string;quoteId:string;onClose:()=>void;onConfirmed:()=>void}) {
  const state=useAsyncResource(()=>communicationRequest('bindingWorkflow',{accountId,quoteId}),[accountId,quoteId],{live:true});
  const [selected,setSelected]=useState(''),[evidence,setEvidence]=useState(''),[reviewed,setReviewed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const [replaceConfirmed,setReplaceConfirmed]=useState(false);
  const [carrierDeadline,setCarrierDeadline]=useState('');
  const [attachment,setAttachment]=useState<{documentId:string;documentVersion:string}|null>(null),[attachOpen,setAttachOpen]=useState(false),[download,setDownload]=useState('');
  useLiveUpdateBlock(busy||replaceConfirmed||!!evidence||reviewed||!!attachment||!!carrierDeadline);
  const context=state.data,record=context?.binding,id=selected||(context?.proposals.some(p=>p.id===record?.proposalId&&p.ready)?record?.proposalId:undefined)||context?.proposals.find(p=>p.ready)?.id||context?.proposals[0]?.id||'',proposal=context?.proposals.find(p=>p.id===id),requestCurrent=record?.proposalId===id;
  useEffect(()=>{setReplaceConfirmed(false);setError('');setReviewed(false);setEvidence('');setAttachment(null);setCarrierDeadline('');setDownload('');},[context?.version,id,record?.state,proposal?.version,proposal?.ready]);
  const applicationRequired=proposal?.applicationRequired&&(!record||!requestCurrent);
  const electronic=proposal?.applicationRecordId;
  const [applicationVerified,setApplicationVerified]=useState(false);
  useEffect(()=>{setApplicationVerified(false);setError('');},[attachment,id,context?.version,electronic]);
  const statusUnavailable = state.loading || !!state.error || !!state.refreshError;
  const mismatchedConfirmation = record?.state === 'CONFIRMED' && !requestCurrent;
  async function save(){if(!context||!proposal||busy||statusUnavailable||(mismatchedConfirmation&&!replaceConfirmed))return;setBusy(true);setError('');try{
    const common={accountId,quoteId,proposalId:proposal.id,version:context.version,evidence,...attachment,...(applicationRequired?{applicationVerified,...(electronic?{applicationRecordId:electronic}:{})}:{}),requirementsReviewed:reviewed};
    if(record?.state==='REQUESTED'&&requestCurrent)await communicationRequest('recordCarrierConfirmation',{...common,effectiveAt:proposal.effectiveAt},true);
    else await communicationRequest('recordBindingRequest',{...common,...(mismatchedConfirmation&&replaceConfirmed?{replaceConfirmedProposalId:record?.proposalId}:{}),...(carrierDeadline?{carrierDeadlineAt:new Date(carrierDeadline).toISOString()}:{})},true);
    setEvidence('');setReviewed(false);setCarrierDeadline('');setAttachment(null);setAttachOpen(false);await state.refetch();
  }catch(e){setError(friendlyError(e,'Could not save binding progress.'));}finally{setBusy(false);}}
  async function prepareEvidence(intent:'REQUEST'|'CONFIRMATION'|'APPLICATION',historyVersion?:number){setError('');setDownload('');try{const result=await communicationRequest('bindingEvidenceDocument',{accountId,quoteId,intent,...(historyVersion?{historyVersion}:{}),...(intent==='APPLICATION'?{proposalId:id}:{})});
    if(intent==='APPLICATION'){
      if(!/^(https:\/\/|blob:)/.test(result.url))throw new Error('Invalid document link.');
      const link=document.createElement('a');link.href=result.url;link.download='Signed-carrier-application.pdf';link.rel='noopener';link.click();
      if(result.url.startsWith('blob:'))setTimeout(()=>URL.revokeObjectURL(result.url),60000);
    }else setDownload(result.url);}catch(e){setError(friendlyError(e,'Could not retrieve retained carrier evidence.'));}}
  const currentStep=statusUnavailable||(mismatchedConfirmation&&!replaceConfirmed)||!proposal?.ready?0:!record||!requestCurrent?1:record.state==='REQUESTED'?2:3;
  return <Modal title="Binding progress" className="binding-dialog" onClose={()=>{if(!busy)onClose();}}>
   <section className="workflow-surface binding-progress" aria-label="Binding progress">
   {summary&&<div className="binding-summary">{summary}</div>}

   <ol className="workflow-steps" aria-label="Binding stages">{['Client authorization','Carrier request','Carrier confirmation','Policy record'].map((label,i)=><li key={label} data-state={i<currentStep?'complete':i===currentStep?'current':'upcoming'} aria-current={i===currentStep?'step':undefined}><span aria-hidden="true">{i<currentStep?'✓':i+1}</span>{label}</li>)}</ol>
   {state.loading&&<p>Checking client authorization…</p>}{(state.error||state.refreshError)&&<p role="alert">{state.error||state.refreshError} <Button variant="link" disabled={busy||state.loading} onClick={()=>void state.refetch()}>Refresh binding status</Button></p>}
   {context&&(!context.proposals.length?<div className="workflow-empty"><h4>Client authorization needed</h4><p>Open the package’s <strong>Client review &amp; signing</strong> to obtain signed acknowledgment and separate binding authorization.</p></div>:<div className="binding-progress__layout"><div className="binding-progress__main">
    <div className="workflow-section-heading"><h4>{mismatchedConfirmation?replaceConfirmed?'Record the replacement request':'Review prior carrier confirmation':!proposal?.ready?'Complete client authorization':record?.state==='CONFIRMED'?'Ready for the policy record':record&&requestCurrent?'Record the carrier confirmation':'Record the sent request'}</h4><p>{!proposal?.ready?'Resolve the signing items below before recording a carrier request.':mismatchedConfirmation?'A new request needs fresh carrier confirmation.':record?.state==='CONFIRMED'?'Review the confirmation before continuing.':record&&requestCurrent?'Verify the carrier response against the signed terms.':'After sending the request, confirm it here to link the signed terms and quote.'}</p></div>
    {context.proposals.length===1&&proposal?<p className="small muted">Signed proposal · {proposal.reference} · Version {proposal.version}</p>:<label className="field">Signed proposal<Select value={id} disabled={busy||replaceConfirmed||record?.state==='CONFIRMED'&&!!context.proposals.find(p=>p.id===record.proposalId&&p.ready)} onChange={e=>{setSelected(e.target.value);setReviewed(false);setEvidence('');setAttachment(null);setCarrierDeadline('');}}><option value="">Choose a proposal</option>{context.proposals.map(p=><option value={p.id} key={p.id}>{p.reference} · Version {p.version}{!p.ready?' · Review needed':''}</option>)}</Select></label>}
    {proposal?.problems.map(p=><p key={p} role="status" className="binding-progress__warning">{p}</p>)}
    {record&&!requestCurrent&&record.state!=='CONFIRMED'&&<p className="binding-progress__warning">The previous request is for an earlier proposal. Send and record a fresh request for this authorized version.</p>}
    {mismatchedConfirmation&&<p role="status" className="binding-progress__warning">The retained carrier confirmation belongs to a different proposal. Review the changed terms and carrier confirmation before creating a policy record. The previous evidence remains unchanged.</p>}
    {mismatchedConfirmation&&proposal?.ready&&<label className="quote-authorization-check">
      <Input type="checkbox" checked={replaceConfirmed} disabled={busy||statusUnavailable}
        onChange={e=>{setReplaceConfirmed(e.target.checked);setReviewed(false);setApplicationVerified(false);setEvidence('');setAttachment(null);}}/>
      I resolved the earlier confirmation with the carrier and need a new request for these signed terms.
    </label>}
    {record?.state==='CONFIRMED'&&(!mismatchedConfirmation||!replaceConfirmed)?<><div className="binding-progress__confirmation"><strong>Carrier confirmation recorded</strong><p>{record.confirmationEvidence}</p>{record.confirmationDocument&&<Button variant="link" onClick={()=>void prepareEvidence('CONFIRMATION')}>Prepare retained confirmation PDF</Button>}</div><div className="form-actions"><Button variant="primary" onClick={onConfirmed} disabled={!proposal?.ready||!requestCurrent||statusUnavailable||busy}>Continue to policy record</Button></div></>:<>
      {proposal?.ready&&<>{record && requestCurrent ?
        <label className="field">Carrier confirmation reference<Input value={evidence} maxLength={2000} disabled={busy} onChange={e=>setEvidence(e.target.value)} placeholder="Carrier message, binder or document reference"/></label>
        : <details className="workflow-optional">
          <summary>Link a sent message <span>Optional</span></summary>
          <label className="field">Sent carrier request reference<Input value={evidence} maxLength={2000} disabled={busy} onChange={e=>setEvidence(e.target.value)} placeholder="Message ID or reference, if available"/></label>
        </details>}
      {(!record||!requestCurrent)&&<details className="workflow-optional"><summary>Carrier deadline <span>When provided</span></summary><label className="field">Exact carrier deadline (your local time)<Input type="datetime-local" value={carrierDeadline} disabled={busy} onChange={e=>setCarrierDeadline(e.target.value)}/></label><p className="small muted">An earlier carrier deadline takes priority over the routine follow-up. It is never moved for holidays or office hours.</p></details>}
      {applicationRequired?<div className="binding-application">
        {electronic?<><h4>Carrier application signed</h4>
          <p className="small">{proposal.applicationSigner} · {new Date(proposal.applicationSignedAt!).toLocaleString()} · Linked to this request</p>
          <Button variant="secondary" disabled={busy} onClick={()=>void prepareEvidence('APPLICATION')}>Download signed carrier application</Button>
        </>:<><h4>Signed carrier application required</h4>
        <p className="small">Review the returned application for this policy. The signed proposal alone cannot satisfy this requirement.</p>
        <CarrierEvidencePicker applicationQuoteId={quoteId} accountId={accountId} disabled={busy} selected={attachment?.documentId??''} onSelect={setAttachment}/>
        </>}
        {(attachment||electronic)&&<label className="quote-authorization-check"><Input type="checkbox" checked={applicationVerified} onChange={e=>setApplicationVerified(e.target.checked)}/> I verified the client's signature and the selected carrier terms on the returned application.</label>}
      </div>:<details className="workflow-optional" open={attachOpen} onToggle={e=>setAttachOpen(e.currentTarget.open)}><summary>Attach carrier PDF <span>Optional</span></summary>{attachOpen&&<CarrierEvidencePicker accountId={accountId} disabled={busy} selected={attachment?.documentId??''} onSelect={setAttachment}/>}<p className="small muted">The selected PDF is retained with this record. Later changes to Documents do not replace it.</p></details>}
      <label className="quote-authorization-check"><Input type="checkbox" checked={reviewed} disabled={busy} onChange={e=>setReviewed(e.target.checked)}/>{record&&requestCurrent?' I verified the carrier confirmed these exact terms and effective time, with all binding requirements satisfied.':' I reviewed all carrier requirements and sent this request for the signed terms.'}</label>
     </>}
      {proposal?.ready&&!statusUnavailable&&(!reviewed||applicationRequired&&!applicationVerified||record&&requestCurrent&&!evidence.trim())&&
        <p className="small muted">To continue: {applicationRequired&&!attachment&&!electronic?'choose or upload the signed application.':applicationRequired&&!applicationVerified?'verify the returned application.':record&&requestCurrent&&!evidence.trim() ?
          'enter the carrier confirmation reference.' : 'confirm the requirements review.'}</p>}
     <div className="form-actions"><Button variant="primary" disabled={busy||statusUnavailable||!proposal?.ready||!!applicationRequired&&((!attachment&&!electronic)||!applicationVerified)||!reviewed||!!record&&requestCurrent&&!evidence.trim()} onClick={()=>void save()}>{busy?'Saving…':record&&requestCurrent?'Record carrier confirmation':mismatchedConfirmation?'Record replacement request':'Record sent request'}</Button></div>
    </>}
    {download&&<p className="binding-progress__download"><a href={download} target="_blank" rel="noopener noreferrer">Download retained carrier PDF</a><span className="small muted"> · Available for two minutes</span></p>}
   </div><aside className="binding-progress__aside" aria-label="Authorization and carrier record"><h4>Authorization &amp; timing</h4>
    {context.timing&&(!context.timing.withinHours||!context.timing.beforeCutoff)&&<div className="binding-progress__warning"><strong>{!context.timing.withinHours?'Outside agency hours':'Past the routine binding cutoff'}</strong><p className="small">{!context.timing.withinHours?`Routine work resumes ${new Date(context.timing.nextStaffedAt).toLocaleString('en-US',{timeZone:context.timing.timezone})} (${context.timing.timezone}). No staffed after-hours coverage.`:`Requests after ${context.timing.cutoff} need timing review.`} Carrier deadlines and coverage effective times remain unchanged.</p></div>}
    {context.timing?.provisional&&<p className="small warning-text">The holiday calendar needs review for this date.</p>}
    <dl className="workflow-facts"><div><dt>Client authorization</dt><dd>{proposal?.ready?'All required signers complete':'Review needed'}</dd></div>{proposal&&<div><dt>Requested effective time</dt><dd>{formatProposalEffectiveTime(proposal.effectiveAt,proposal.requestedTimezone)}</dd></div>}{record?.carrierDeadlineAt&&<div><dt>Exact carrier deadline</dt><dd>{new Date(record.carrierDeadlineAt).toLocaleString()}</dd></div>}{record&&<div><dt>Carrier follow-up</dt><dd>{new Date(record.followUpAt).toLocaleString()}</dd></div>}</dl>
    {record&&<details className="workflow-optional"><summary>Recorded carrier request</summary><p className="small">{record.requestEvidence}</p><p className="small muted">Recorded {new Date(record.requestedAt).toLocaleString()}</p>{record.requestDocument&&<Button variant="link" onClick={()=>void prepareEvidence('REQUEST')}>Prepare retained request PDF</Button>}</details>}
    {!!context.history?.length&&<details className="workflow-optional"><summary>Previous carrier confirmations ({context.history.length})</summary>
      {context.history.map(item=><div key={item.version}>
        <p className="small">Proposal v{item.proposalVersion} &middot; Replaced {new Date(item.replacedAt).toLocaleDateString()}</p>
        {item.requestPdf&&<Button variant="link" onClick={()=>void prepareEvidence('REQUEST',item.version)}>Prepare previous request PDF</Button>}
        {item.confirmationPdf&&<Button variant="link" onClick={()=>void prepareEvidence('CONFIRMATION',item.version)}>Prepare previous confirmation PDF</Button>}
      </div>)}
    </details>}
    <p className="small muted">{record&&requestCurrent?'Different carrier terms require a revised proposal and fresh client authorization.':'The CRM links the signed proposal, quote and time of your confirmation. No message is sent.'}</p>
   </aside></div>)}{error&&<p role="alert" className="error-text">{error}</p>}
  </section></Modal>;
}

function CarrierEvidencePicker({applicationQuoteId,accountId,disabled,selected,onSelect}:{applicationQuoteId?:string;accountId:string;disabled:boolean;selected:string;onSelect:(value:{documentId:string;documentVersion:string}|null)=>void}){
 const [uploading,setUploading]=useState(false),[error,setError]=useState('');
 async function upload(file?:File){
   if(!file)return;
   setUploading(true);setError('');onSelect(null);
   try{
     if(file.size>20*1024*1024||await file.slice(0,5).text()!=='%PDF-')throw new Error('Choose a PDF up to 20 MB.');
     const doc=await uploadDocument({entityType:'ACCOUNT',entityId:accountId,category:'OTHER',...(applicationQuoteId?{quoteId:applicationQuoteId}:{}),file:file.type==='application/pdf'?file:new File([file],file.name,{type:'application/pdf'})});
     await docs.refetch();onSelect({documentId:doc.id,documentVersion:doc.updatedAt});
   }catch(e){setError(e instanceof Error?e.message:'Could not upload evidence.');}finally{setUploading(false);}
 }
 const docs=useAsyncResource(()=>listAllPages<CrmDocument>(nextToken=>client.models.Document.listDocumentByEntityId({entityId:accountId},{nextToken})),[accountId],{initialData:[]});
 return <><div className="binding-evidence"><label className="field">{applicationQuoteId?'Signed application':'Carrier evidence PDF'}<Select disabled={disabled||uploading} value={selected} onChange={e=>{const doc=docs.data.find(d=>d.id===e.target.value);onSelect(doc?{documentId:doc.id,documentVersion:doc.updatedAt}:null);}}><option value="">No PDF attached</option>{docs.data.filter(d=>d.entityType==='ACCOUNT'&&d.contentType==='application/pdf'&&d.s3Key!=='pending'&&!d.brokerFeeAgreementId&&(!applicationQuoteId||eligibleApplicationReturn(d,applicationQuoteId))).map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</Select></label><label className="field">{applicationQuoteId?'Upload signed return':'Upload carrier evidence'}<Input className="ui-document-picker" type="file" disabled={disabled||uploading} accept="application/pdf" onChange={e=>{void upload(e.target.files?.[0]);e.target.value='';}}/></label></div>
 {selected&&<Button variant="link" onClick={async()=>{const doc=docs.data.find(d=>d.id===selected);if(doc)try{const result=await getUrl({path:doc.s3Key});window.open(result.url.toString(),'_blank','noopener,noreferrer');}catch{setError('Could not open the PDF.');}}}>View selected PDF</Button>}
 {error&&<p role="alert">{error}</p>}<Button variant="link" disabled={disabled||docs.loading} onClick={()=>void docs.refetch()}>Refresh documents</Button>{docs.error&&<p role="alert">{docs.error}</p>}</>;
}
