import {requestPolicyRemoval,clientProgram,declineProgram,requirePolicyResponses} from '../../../../shared/proposalProgram';
import { isDeepStrictEqual } from 'node:util';
import {applicationToSign,clientApplications,type ApplicationReview} from '../../../../shared/carrierApplication';
import {signCarrierPdf} from './applicationPdf';
import {signerApplications} from '../../../../shared/proposalClient';
import { signedCopyContent,signedApplicationContent } from '../../../../shared/proposalInvitation';
import { clientRecommendation } from '../../../../shared/proposalRecommendation';
import {normalizedSignatureName,parseProposalSignature} from '../../../../shared/proposalSignature';
import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { SendEmailCommand } from '@aws-sdk/client-sesv2';
import { TransactionalMailClient } from '../transactional-mail/client';
import { signerChoicesDiffer, acceptanceReadiness, assertAcceptanceCurrent, parseProposalDecision, type ProposalSignedRecord } from '../../../../shared/proposalAcceptance';
import type { ClientProposalView, PublishedProposal } from '../../../../shared/proposalClient';
import { get, row, put, check, commit, hash, absent, type Row } from '../communications/store';
import { currentProposal, proposalKey, proposalDownload, writeProposalPdf, proposalPdfBytes } from './store';
import { signedRecordPdf } from './recordPdf';
interface Link { proposalId: string; signerId: string }
interface Challenge { nonce: string; codeHash: string; sentAt: string; expiresAt: string; attempts: number; sends: number; windowAt: string; sent: boolean; used: boolean }
interface Session extends Link { applicationReview?:ApplicationReview; tokenHash: string; verifiedAt: string; expiresAt: string; documentAccessedAt?: string }
const mail = new TransactionalMailClient('login');
const signedMail = new TransactionalMailClient('invite');
const opaque = (value: unknown) => { if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(value)) throw new Error('This proposal link is unavailable.'); return value; };
const clean = (value: unknown, label: string, max = 160) => { if(typeof value!=='string'||!value.trim()||value.length>max||/[\x00-\x1f]/.test(value))throw new Error(`Enter ${label}.`);return value.trim(); };
export async function proposalClientAction(input: Record<string, unknown>, requestEvidence: {requestId?:string;clientUserAgent?:string} = {}) {
  const tokenHash = hash(opaque(input.token)), link = await get<Link>(`proposal-token:${tokenHash}`);
  if (!link) throw new Error('This proposal link is unavailable.');
  const proposal = await get<PublishedProposal>(proposalKey(link.data.proposalId));
  if (!proposal) throw new Error('This proposal link is unavailable.');
  const p = proposal.data, signer = p.snapshot.signers.find(s=>s.id===link.data.signerId), now = new Date().toISOString();
  if (!signer || p.withdrawnSignerIds.includes(signer.id)) throw new Error('This signing link was withdrawn. Contact your representative for paper records or an updated link.');
  const current = await currentProposal(proposal);
  assertAcceptanceCurrent(p.snapshot,current.fingerprint,now,['view','download','requestCode','verifyCode','withdrawConsent'].includes(String(input.action)));
  const view = (session?: Row<Session>): ClientProposalView => ({ reference:p.snapshot.reference,expiresAt:p.snapshot.expiresAt,maskedEmail:signer.email.replace(/^(.).*(@.*)$/,'$1***$2'),verified:!!session,
    ...(session?{proposal:{...clientProgram(p),id:p.snapshot.id,version:p.snapshot.version,accountName:p.accountName,packageName:p.packageName,packageId:p.optionId,...(p.information?.declines?.length?{declines:p.information.declines.map(({carrier,reason})=>({carrier,reason}))}:{}),...(p.applications?.length?clientApplications(p,signer.id):{}),recommendation:clientRecommendation(p.information?.recommendation),alternatives:p.alternatives,quotes:p.quotes,optionalQuotes:p.optionalQuotes,options:p.snapshot.options,requestedEffectiveAt:p.snapshot.requestedEffectiveAt,requestedTimezone:p.snapshot.requestedTimezone,wording:p.wording,signerName:signer.name,requiredSigners:p.snapshot.signers.filter(s=>s.required).length,signatures:p.signatures.filter(s=>s.signerId===signer.id).map(({id,intent,signedAt,decision})=>({id,intent,signedAt,decision})),choicesDiffer:signerChoicesDiffer(p.snapshot,p.signatures),...acceptanceReadiness(p.snapshot,p.signatures,current.fingerprint,now,'SIGNER')}}:{}) });
  const action = input.action;
  if(action==='view' && !input.session)return {ok:true,...view()};
  const challengeKey = `proposal-challenge:${tokenHash}`;
  if(action==='requestCode') {
    const old = await get<Challenge>(challengeKey), elapsed = old ? Date.parse(now)-Date.parse(old.data.sentAt) : Infinity;
    const sameWindow = old && Date.parse(now)-Date.parse(old.data.windowAt)<3600000;
    if(elapsed<60000 || sameWindow && old.data.sends>=5)throw new Error('Please wait before requesting another code. You can request up to five codes per hour.');
    const code=String(randomInt(0,1000000)).padStart(6,'0'),nonce=randomBytes(24).toString('base64url');
    const challenge=row('PROPOSAL_CHALLENGE',challengeKey,{nonce,codeHash:hash(`${tokenHash}:${nonce}:${code}`),sentAt:now,expiresAt:new Date(Date.parse(now)+600000).toISOString(),attempts:0,sends:sameWindow?old.data.sends+1:1,windowAt:sameWindow?old.data.windowAt:now,sent:false,used:false},{previous:old});
    await commit([put(challenge,old),check(proposal),...current.checks,absent(`deleted-account:${p.snapshot.accountId}`)]);
    await mail.send(new SendEmailCommand({FromEmailAddress:'noreply@protectmyhoa.com',Destination:{ToAddresses:[signer.email]},Content:{Simple:{Subject:{Data:'Your HOA proposal verification code'},Body:{Text:{Data:`Your verification code is ${code}. It expires in 10 minutes.\n\nProposal ${p.snapshot.reference}. Verifying your email does not sign a document or authorize binding. If you did not request this code, ignore this email.`}}}}}),{idempotencyKey:`proposal-code:${nonce}`});
    await commit([put(row('PROPOSAL_CHALLENGE',challengeKey,{...challenge.data,sent:true},{previous:challenge}),challenge)]);
    return {ok:true,...view(),codeSent:true};
  }
  if(action==='verifyCode') {
    const old=await get<Challenge>(challengeKey);
    if(!old||!old.data.sent||old.data.used||old.data.attempts>=5||Date.parse(now)>=Date.parse(old.data.expiresAt))throw new Error('Request a fresh verification code.');
    const code=typeof input.code==='string'&&/^\d{6}$/.test(input.code)?input.code:'';
    const valid=timingSafeEqual(Buffer.from(old.data.codeHash,'hex'),Buffer.from(hash(`${tokenHash}:${old.data.nonce}:${code}`),'hex'));
    const next=row('PROPOSAL_CHALLENGE',challengeKey,{...old.data,attempts:old.data.attempts+1,used:valid},{previous:old});
    const rawSession=randomBytes(32).toString('base64url'),session=row<Session>('PROPOSAL_SESSION',`proposal-session:${hash(rawSession)}`,{...link.data,tokenHash,verifiedAt:now,expiresAt:new Date(Math.min(Date.parse(now)+3600000,Date.parse(p.snapshot.expiresAt))).toISOString()});
    await commit([put(next,old),check(proposal),...current.checks,...(valid?[put(session)]:[])]);
    if(!valid)throw new Error('That code did not match. Try again or request a new code.');
    return {ok:true,...view(session),session:rawSession};
  }
  const session=await get<Session>(`proposal-session:${hash(opaque(input.session))}`);
  if(!session||session.data.tokenHash!==tokenHash||session.data.proposalId!==p.snapshot.id||session.data.signerId!==signer.id||Date.parse(now)>=Date.parse(session.data.expiresAt))throw new Error('Verify your email again to continue.');
  if(action==='view')return {ok:true,...view(session)};
  if(action==='declineProgram'){
    const programDecline=declineProgram(p,signer.id,input.quoteId,input.confirmEntireProposal,now,'EMAIL_CODE');
    const updated={...p,snapshot:{...p.snapshot,programDecline}};
    const accountId=p.snapshot.accountId;
    const next=row('PROPOSAL_ACCEPTANCE',proposal.id,updated,{accountId,previous:proposal});
    const event=row('PROPOSAL_DECLINED','proposal:'+p.snapshot.id+':declined',
      {...programDecline,proposalId:p.snapshot.id,version:p.snapshot.version,verifiedAt:session.data.verifiedAt},{accountId});
    await commit([put(next,proposal),put(event),check(session),...current.checks,absent('deleted-account:'+accountId)]);
    p.snapshot=updated.snapshot;
    return {ok:true,...view(session)};
  }
  if(action==='requestRemoval'){
    const removalRequest=requestPolicyRemoval(p,signer.id,input.quoteIds,now);
    const updated={...p,snapshot:{...p.snapshot,removalRequest}};
    const next=row('PROPOSAL_ACCEPTANCE',proposal.id,updated,{accountId:p.snapshot.accountId,previous:proposal});
    const event=row('PROPOSAL_REMOVAL_REQUEST','proposal:'+p.snapshot.id+':removal',{...removalRequest,proposalId:p.snapshot.id,version:p.snapshot.version,verifiedAt:session.data.verifiedAt},{accountId:p.snapshot.accountId});
    await commit([put(next,proposal),put(event),check(session),...current.checks,absent(`deleted-account:${p.snapshot.accountId}`)]);
    p.snapshot=updated.snapshot;
    return {ok:true,...view(session)};
  }
  if(action==='downloadApplication'||action==='reviewApplication'){
    const form=signerApplications(p,signer.id).find(f=>f.quoteId===input.quoteId);
    if(!form)throw new Error('This application is unavailable for the signed selection.');
    if(action==='reviewApplication'){
      if(!form.electronic||form.signed||form.sha256!==input.sourceSha256)throw new Error('Refresh your carrier application.');
      const url=await proposalDownload(form.pdfKey,true);
      const applicationReview={quoteId:form.quoteId,sha256:form.sha256,at:now};
      await commit([put(row('PROPOSAL_SESSION',session.id,{...session.data,applicationReview},{previous:session}),session),check(proposal),...current.checks,absent(`deleted-account:${p.snapshot.accountId}`)]);
      return {ok:true,url};
    }
    if(input.recordId&&input.recordId!==form.signed?.id)throw new Error('Signed application unavailable.');
    return {ok:true,url:await proposalDownload(input.recordId?form.signed!.pdfKey:form.pdfKey)};
  }
  if(action==='signApplication'){
    const id=randomUUID();
    const {form,record}=applicationToSign(p,signer.id,input,session.data.verifiedAt,session.data.applicationReview,now,id,requestEvidence);
    if(form.signed)return {ok:true,recordId:form.signed.id};
    const pdfKey=`proposals/${p.snapshot.accountId}/${p.snapshot.id}/signed-application-${id}.pdf`;
    const result=await signCarrierPdf(p,record,await proposalPdfBytes(form.pdfKey),pdfKey);
    await writeProposalPdf(pdfKey,result.bytes);
    const completed={...form,signed:result.signed};
    const next=row('PROPOSAL_ACCEPTANCE',proposal.id,{...p,applications:p.applications!.map(f=>f===form?completed:f)},{accountId:p.snapshot.accountId,previous:proposal});
    const audit=row('APPLICATION_SIGNATURE',`proposal:${p.snapshot.id}:application-signature:${id}`,{record,sha256:result.signed.recordSha256,pdfSha256:result.signed.pdfSha256});
    if(Date.now()>=Date.parse(session.data.expiresAt))throw new Error('Verify your email again to continue.');
    await commit([put(next,proposal),put(audit),check(session),...current.checks,absent(`deleted-account:${p.snapshot.accountId}`)]);
    return deliverCopy(id,result.bytes,()=>signedApplicationContent(p,completed));
  }
  if(action==='download') {
    const signed=input.recordId?p.signatures.find(s=>s.id===input.recordId&&s.signerId===signer.id):undefined;
    if(input.recordId&&!signed)throw new Error('This signed record is unavailable.');
    const url=await proposalDownload(signed?.pdfKey??p.pdfKey);
    if(!signed)await commit([put(row('PROPOSAL_SESSION',session.id,{...session.data,documentAccessedAt:now},{previous:session}),session),check(proposal)]);
    return {ok:true,url};
  }
  if(action==='withdrawConsent') {
    await commit([put(row('PROPOSAL_ACCEPTANCE',proposal.id,{...p,withdrawnSignerIds:[...p.withdrawnSignerIds,signer.id]},{accountId:p.snapshot.accountId,previous:proposal}),proposal),check(session)]);
    return {ok:true,withdrawn:true};
  }
  if(action!=='sign'||!['ACKNOWLEDGMENT','BINDING_AUTHORIZATION'].includes(String(input.intent)))throw new Error('Choose a valid signing action.');
  if(input.consent!==true||input.authority!==true)throw new Error('Please explicitly confirm your authority and electronic-signature consent.');
  const decision=parseProposalDecision(input.decision,p.snapshot),name=clean(input.name,'your full name'),title=clean(input.title,'your title or role'),intent=input.intent as ProposalSignedRecord['intent'];
  // Decisions have sorted elections. DynamoDB can return map keys in a different order, including within signatures.
  const existing=p.signatures.find(s=>s.signerId===signer.id&&s.intent===intent);
  if(existing){if(existing.method!=='EMAIL_CODE'||!isDeepStrictEqual(existing.decision,decision)||existing.name!==name||existing.title!==title||(existing.signature&&!isDeepStrictEqual(existing.signature,parseProposalSignature(input.signature,name))))throw new Error('This document is already signed. Contact your representative to review changes.');return {ok:true,...view(session),recordId:existing.id};}
  if(intent==='ACKNOWLEDGMENT')requirePolicyResponses(p,decision,input.requestedQuoteIds,input.declinedQuoteIds);
  if(normalizedSignatureName(name)!==normalizedSignatureName(signer.name))throw new Error('Use the designated signer’s full name. Contact your representative if the signer needs to change.');
  if(input.adoptSignature!==true)throw new Error('Confirm that you adopt this signature for the document you are signing.');
  const signature=parseProposalSignature(input.signature,name),id=randomUUID();
  const record:ProposalSignedRecord={proposalId:p.snapshot.id,proposalVersion:p.snapshot.version,sourceFingerprint:p.snapshot.sourceFingerprint,signerId:signer.id,intent,decision,signedAt:now,name,title,authorityConfirmed:true,method:'EMAIL_CODE',verifiedAt:session.data.verifiedAt,electronicConsentAt:now,wordingVersion:p.snapshot.wordingVersion,signature,audit:{schemaVersion:'1',recordId:id,documentSha256:'',recordSha256:'',documentAccessedAt:session.data.documentAccessedAt,signatureAdoptedAt:now,...requestEvidence,...(intent==='BINDING_AUTHORIZATION'?{previousRecordId:p.signatures.find(s=>s.signerId===signer.id&&s.intent==='ACKNOWLEDGMENT')?.id}:{})}};
  if(intent==='BINDING_AUTHORIZATION'){
    const ack=p.signatures.find(s=>s.signerId===signer.id&&s.intent==='ACKNOWLEDGMENT');
    if(!ack||!isDeepStrictEqual(ack.decision,decision)||decision.questions||decision.elections.some(e=>['UNDECIDED','REQUEST_QUOTE'].includes(e.choice)))throw new Error('Complete acknowledgment and resolve questions and coverage choices before authorizing binding.');
  }
  const pdfKey=`proposals/${p.snapshot.accountId}/${p.snapshot.id}/signed-${id}.pdf`;
  const signedBytes=await signedRecordPdf(p,record);
  await writeProposalPdf(pdfKey,signedBytes);
  const signed={...record,id,pdfKey,pdfSha256:createHash('sha256').update(signedBytes).digest('hex')},next=row('PROPOSAL_ACCEPTANCE',proposal.id,{...p,signatures:[...p.signatures,signed]},{accountId:p.snapshot.accountId,previous:proposal});
  await commit([put(next,proposal),check(session),...current.checks,absent(`deleted-account:${p.snapshot.accountId}`)]);
  return deliverCopy(id,signedBytes,()=>signedCopyContent(p,signed));
}

async function deliverCopy(id:string,signedBytes:Uint8Array,content:()=>ReturnType<typeof signedCopyContent>){
  // Deliver only after the signature transaction succeeds. A transport failure cannot undo it.
  try {
    const copy=content();
    await signedMail.send(new SendEmailCommand({
      FromEmailAddress:copy.from, Destination:{ToAddresses:[copy.to]},
      ReplyToAddresses:copy.replyTo?[copy.replyTo]:undefined,
      Content:{Simple:{Subject:{Data:copy.subject}, Body:{Text:{Data:copy.text},Html:{Data:copy.html}},
        Attachments:[{FileName:copy.filename,ContentType:'application/pdf',RawContent:signedBytes}]}}
    }),{idempotencyKey:'proposal-signed:'+id,attachments:[{filename:copy.filename,contentType:'application/pdf',content:signedBytes}]});
    return {ok:true,recordId:id,delivery:'accepted'};
  } catch {
    console.warn('Signed PDF delivery not confirmed',{recordId:id});
    return {ok:true,recordId:id,delivery:'unconfirmed'};
  }
}
