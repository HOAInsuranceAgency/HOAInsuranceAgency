import type {PublishedProposal} from './proposalClient';
import {selectedProposalQuotes} from './proposalComparison';
import {signerApplications} from './proposalClient';
import {normalizedSignatureName,parseProposalSignature,type ProposalSignature} from './proposalSignature';

/** Box edges are relative to the visible, rotated crop box, measured from top left. */
export interface ApplicationField {
  page:number;
  kind:'SIGNATURE'|'DATE';
  x:number; y:number; width:number; height:number;
}
export type ApplicationLayout={sha256:string; fields:ApplicationField[]};
export type ApplicationReview={quoteId:string;sha256:string;at:string};
export interface ApplicationRecord {
  id:string; proposalId:string; proposalVersion:number; quoteId:string;
  documentId:string; sourceSha256:string; sourceFingerprint:string; authorizationId:string;
  signerId:string; name:string; title:string; signedAt:string; verifiedAt:string;
  reviewedAt:string; signature:ProposalSignature; method:'EMAIL_CODE';
  consent:string; fields:ApplicationField[];
  requestId?:string; clientUserAgent?:string;
}
export type SignedApplication=Omit<ApplicationRecord,'signature'|'fields'> & {
  pdfKey:string;pdfSha256:string;recordSha256:string;
};
export interface FrozenApplication {
  quoteId:string; documentId:string; pdfKey:string; sha256:string;
  electronic?:{signerId:string;fields:ApplicationField[]};
  signed?:SignedApplication;
}
export const APPLICATION_CONSENT='I have reviewed this carrier application and am authorized to sign it. I consent to electronic records and adopt this signature for this application only.';

export function applicationLayout(value:unknown):ApplicationLayout {
  const v=value as ApplicationLayout;
  if(!v||typeof v.sha256!=='string'||!/^[a-f0-9]{64}$/.test(v.sha256)||!Array.isArray(v.fields)||!v.fields.length||v.fields.length>24)
    throw new Error('Mark the signature line on the current application.');
  const fields:ApplicationField[]=[];
  for(const f of v.fields){
    if(!f || !['DATE','SIGNATURE'].includes(f.kind)||!Number.isInteger(f.page)||f.page<1||
      ![f.x,f.y,f.width,f.height].every(Number.isFinite)||f.x<0||f.y<0||f.width<0.085||f.height<0.012||
      f.width>0.55||f.height>0.1||f.x+f.width>1.000001||f.y+f.height>1.000001)
      throw new Error('Keep each field inside the application page.');
    if(fields.some(b=>f.page===b.page&&f.x<b.x+b.width&&b.x<f.x+f.width&&f.y<b.y+b.height&&b.y<f.y+f.height))
      throw new Error('Separate overlapping fields on the application.');
    fields.push({page:f.page,kind:f.kind,x:f.x,y:f.y,width:f.width,height:f.height});
  }
  if(!fields.some(f=>f.kind==='SIGNATURE'))throw new Error('Place at least one signature on the application.');
  return {sha256:v.sha256,fields};
}

/** Resolve against this version's verified signer list, never a new recipient. */
export function forApplicationSigner(layout:ApplicationLayout|undefined,quoteId:string,
    signers:PublishedProposal['snapshot']['signers'],assignments:unknown){
  if(!layout)return {};
  const email=(assignments as Record<string,unknown>|undefined)?.[quoteId];
  const signer=signers.length===1?signers[0]:signers.find(s=>s.email===email);
  if(!signer?.required)throw new Error('Choose a required signer for each electronic carrier application.');
  return {electronic:{signerId:signer.id,fields:layout.fields}};
}

export function clientApplications(p:PublishedProposal,signerId:string){
  const forms=signerApplications(p,signerId);
  const ack=p.signatures.find(r=>r.intent==='ACKNOWLEDGMENT'&&r.signerId===signerId);
  const chosen=new Set(ack?selectedProposalQuotes(p,ack.decision).map(q=>q.id):[]);
  return {
    upcomingApplicationCount:p.applications?.filter(f=>f.electronic?.signerId===signerId&&chosen.has(f.quoteId)).length??0,
    applicationQuoteIds:forms.map(f=>f.quoteId),
    applicationForms:forms.map(f=>({
      quoteId:f.quoteId,
      ...(f.electronic?{sha256:f.sha256,fields:f.electronic.fields}:{}),
      ...(f.signed?{recordId:f.signed.id,signedAt:f.signed.signedAt}:{})
    }))
  };
}
export function pendingApplicationSigners(p:PublishedProposal){
  return p.snapshot.signers.flatMap(s=>signerApplications(p,s.id)
    .filter(f=>f.electronic&&!f.signed).map(f=>({signerId:s.id,label:applicationLabel(p,f.quoteId)})));
}
export function applicationHistory(p:PublishedProposal){
  return p.applications?.flatMap(f=>f.signed?[{id:f.signed.id,signerId:f.signed.signerId,quoteId:f.quoteId,
    label:applicationLabel(p,f.quoteId),signedAt:f.signed.signedAt}]:[])??[];
}
export function applicationLabel(p:PublishedProposal,quoteId:string){
  const q=[...p.quotes,...p.optionalQuotes].find(q=>q.id===quoteId);
  return q?[q.carrierName,q.lines.join(', ')].join(' · '):'Carrier application';
}
export function bindingApplication(p:PublishedProposal,quoteId:string):Pick<import('./bindingWorkflow').BindingContext['proposals'][number],'applicationRequired'|'applicationSigner'|'applicationRecordId'|'applicationSignedAt'>{
  const form=p.applications?.find(f=>f.quoteId===quoteId);
  if(!form)return {};
  return {applicationRequired:true,...(form.electronic?{
    applicationSigner:p.snapshot.signers.find(s=>s.id===form.electronic!.signerId)?.name,
    applicationRecordId:form.signed?.id,applicationSignedAt:form.signed?.signedAt
  }:{})};
}
export function checkElectronicReturn(p:PublishedProposal,form:FrozenApplication,input:Record<string,unknown>){
  const signed=form.signed;
  if(!form.electronic||!signed||signed.signerId!==form.electronic.signerId||signed.proposalId!==p.snapshot.id||
    signed.proposalVersion!==p.snapshot.version||signed.quoteId!==form.quoteId||signed.sourceSha256!==form.sha256||
    signed.sourceFingerprint!==p.snapshot.sourceFingerprint||signed.documentId!==form.documentId||
    input.applicationVerified!==true||input.applicationRecordId!==signed.id||input.documentId||
    !p.signatures.some(r=>r.id===signed.authorizationId&&r.intent==='BINDING_AUTHORIZATION'&&r.signerId===signed.signerId))
      throw new Error('Review the electronically signed carrier application for this policy before recording the request.');
  return signed;
}
export function applicationToSign(p:PublishedProposal,signerId:string,input:Record<string,unknown>,
    verifiedAt:string,review:ApplicationReview|undefined,signedAt:string,id:string,
    evidence:{requestId?:string;clientUserAgent?:string}={}){
  const form=signerApplications(p,signerId).find(f=>f.quoteId===input.quoteId);
  const auth=p.signatures.find(r=>r.intent==='BINDING_AUTHORIZATION'&&r.signerId===signerId);
  const ack=p.signatures.find(r=>r.intent==='ACKNOWLEDGMENT'&&r.signerId===signerId);
  const signer=p.snapshot.signers.find(s=>s.id===signerId);
  if(!form?.electronic||!auth||!ack||!signer||form.electronic.signerId!==signerId||
    input.sourceSha256!==form.sha256||input.proposalId!==p.snapshot.id||input.authorizationId!==auth.id||
    p.withdrawnSignerIds.includes(signerId)||normalizedSignatureName(auth.name)!==normalizedSignatureName(signer.name))
    throw new Error('Complete the current authorization for this application first.');
  if(!review||review.quoteId!==form.quoteId||review.sha256!==form.sha256||review.at<verifiedAt||review.at<auth.signedAt||
      review.at>signedAt||input.confirmed!==true||input.adoptSignature!==true)
    throw new Error('Review this application and confirm your signature separately.');
  const signature=parseProposalSignature(input.signature,auth.name);
  const record:ApplicationRecord={
    id,proposalId:p.snapshot.id,proposalVersion:p.snapshot.version,quoteId:form.quoteId,
    documentId:form.documentId,sourceSha256:form.sha256,sourceFingerprint:p.snapshot.sourceFingerprint,
    authorizationId:auth.id,signerId,name:auth.name,title:auth.title,signedAt,verifiedAt,reviewedAt:review.at,
    method:'EMAIL_CODE',signature,consent:APPLICATION_CONSENT,fields:form.electronic.fields,...evidence
  };
  return {form,record};
}
