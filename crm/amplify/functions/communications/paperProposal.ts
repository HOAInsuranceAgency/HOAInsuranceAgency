import {declineProgram, policyDecision, decisionLines, requireBindRequests, DECLINED_MESSAGE} from '../../../../shared/proposalProgram';
import { isDeepStrictEqual } from 'node:util';
import {createHash,randomUUID} from 'node:crypto';
import {paperAcknowledgments,assertSeparatePaperReturn,type PublishedProposal,type PaperProposalPacket} from '../../../../shared/proposalClient';
import {assertAcceptanceCurrent,parseProposalDecision,type ProposalSignedRecord} from '../../../../shared/proposalAcceptance';
import {normalizedSignatureName,signatureRecordEvidence} from '../../../../shared/proposalSignature';
import {currentProposal,proposalKey,proposalPdfBytes,proposalDownload,writeProposalPdf} from '../proposal-client/store';
import {paperPacketPdf} from '../proposal-client/paperPdf';
import {renderSignedRecordPdf} from '../proposal-client/renderRecordPdf';
import {readEvidencePdf,archiveEvidence} from './archivedEvidence';
import {deliveryId,allowedDocument} from './businessDeliverySources';
import {get,check,absent,put,row,commit,audit} from './store';
import {accountRows} from './workflow';
import {dataClient} from './data';
const sha=(bytes:Uint8Array|string)=>createHash('sha256').update(bytes).digest('hex');
const clean=(v:unknown,label:string,max=2000)=>{if(typeof v!=='string'||!v.trim()||v.length>max||/[\x00-\x1f]/.test(v))throw new Error(`Record ${label}.`);return v.trim();};
export async function paperProposalOperation(operation:string,input:Record<string,unknown>,actor:string,admin:boolean){
 const accountId=deliveryId(input.accountId,'account'),proposalId=deliveryId(input.proposalId,'proposal');
 const proposal=await get<PublishedProposal>(proposalKey(proposalId));
 if(!proposal||proposal.data.snapshot.accountId!==accountId)throw new Error('Choose a proposal on this account.');
 const p=proposal.data;
 if(operation==='paperProposalContext')return {policyElections:p.information?.program?.choiceMode==='POLICY_ELECTIONS',decisionLines:decisionLines(p),singleProgram:p.snapshot.singleProgram,proposalId,reference:p.snapshot.reference,version:p.snapshot.version,packageId:p.optionId,alternatives:p.alternatives,options:p.snapshot.options,signers:p.snapshot.signers,canVerify:admin,acknowledgments:paperAcknowledgments(p.signatures),
 packets:(await accountRows<PaperProposalPacket>(accountId,'PAPER_PROPOSAL_PACKET')).filter(r=>r.data.proposalId===proposalId).map(({data:{pdfKey,...packet}})=>packet)};
 const current=await currentProposal(proposal),now=new Date().toISOString();
 const pointer=await get<{proposalId:string}>(`proposal-current:${accountId}:${p.optionId}`);
 if(p.snapshot.programDecline)throw new Error(DECLINED_MESSAGE);
 if(p.snapshot.removalRequest)throw new Error('Signing is paused. Issue a revised proposal before processing paper signatures.');
 if(p.snapshot.singleProgram && input.blankDecisions===true)throw new Error('Print the complete proposed program for signature.');
 if(!pointer||pointer.data.proposalId!==proposalId||p.snapshot.revokedAt||p.snapshot.sourceFingerprint!==current.fingerprint)throw new Error('Use the current, unchanged proposal version.');
 if(operation==='preparePaperProposal'){
  assertAcceptanceCurrent(p.snapshot,current.fingerprint,now);
  const signer=p.snapshot.signers.find(s=>s.id===input.signerId);if(!signer)throw new Error('Choose a required signer.');
  if(!['ACKNOWLEDGMENT','BINDING_AUTHORIZATION'].includes(String(input.intent)))throw new Error('Choose the signing intent.');
  const intent=input.intent as ProposalSignedRecord['intent'],decision=parseProposalDecision(input.decision,p.snapshot);
  if(p.signatures.some(s=>s.signerId===signer.id&&s.intent===intent))throw new Error('This signer already completed this intent. Retain the original or create a reviewed replacement proposal.');
  if(input.blankDecisions===true&&intent!=='ACKNOWLEDGMENT')throw new Error('Blank decision forms are only available for proposal acknowledgment.');
  if(intent==='BINDING_AUTHORIZATION'){
   const ack=p.signatures.find(s=>s.signerId===signer.id&&s.intent==='ACKNOWLEDGMENT');
   if(!ack||!isDeepStrictEqual(ack.decision,decision)||decision.questions||decision.elections.some(e=>['UNDECIDED','REQUEST_QUOTE'].includes(e.choice)))throw new Error('Verify acknowledgment and resolve all choices before preparing separate binding authorization.');
  }
  const id=randomUUID(),original=await proposalPdfBytes(p.pdfKey),pdfKey=`proposals/${accountId}/${proposalId}/paper-${id}.pdf`;
  const packet:PaperProposalPacket={id,proposalId,signerId:signer.id,intent,decision,blankDecisions:input.blankDecisions===true,createdAt:now,createdBy:actor,pdfKey,documentSha256:sha(original),pdfSha256:''};
  const bytes=await paperPacketPdf(p,packet,original);packet.pdfSha256=sha(bytes);await writeProposalPdf(pdfKey,bytes);
  await commit([put(row('PAPER_PROPOSAL_PACKET',`paper-packet:${id}`,packet,{accountId})),check(proposal),check(pointer),...current.checks,absent(`deleted-account:${accountId}`),audit(accountId,actor,'Prepared paper signing packet',{proposalId,packetId:id,signerId:signer.id,intent})]);
  return {packetId:id,url:await proposalDownload(pdfKey)};
 }
 if(operation!=='verifyPaperProposal'||!admin)throw new Error('An administrator must verify returned paper signatures.');
 const packet=await get<PaperProposalPacket>(`paper-packet:${deliveryId(input.packetId,'paper packet')}`);
 if(!packet||packet.accountId!==accountId||packet.data.proposalId!==proposalId)throw new Error('Choose the exact paper signing packet.');
 const signer=p.snapshot.signers.find(s=>s.id===packet.data.signerId)!;
 if(!signer)throw new Error('The designated signer is unavailable.');
 const declining=input.declinedQuoteId!==undefined;
 if(input.exactVersionReviewed!==true||input.authorityReviewed!==true||input.decisionsReviewed!==true||
    (declining?input.declineReviewed!==true:input.signatureReviewed!==true))
   throw new Error(declining?'Verify the packet, marked decline, name, date and authority directly with the designated signer.':'Verify the exact version, written signature, authority and recorded coverage decisions.');
 if(declining&&input.requestedQuoteIds!==undefined)throw new Error('Resolve conflicting responses before recording a decline.');
 const decision=packet.data.intent==='ACKNOWLEDGMENT' && p.information?.program?.choiceMode==='POLICY_ELECTIONS'
   ? policyDecision(p,input.requestedQuoteIds,input.declinedQuoteIds)
   : packet.data.blankDecisions?parseProposalDecision(input.decision,p.snapshot):packet.data.decision;
 const name=clean(input.name,'the signer’s printed name',160),title=clean(input.title,'the signer’s title',160),verificationEvidence=clean(input.evidence,'how signer identity, authority and the returned document were verified');
 if(normalizedSignatureName(name)!==normalizedSignatureName(signer.name))throw new Error('The printed name must match the designated signer. Resolve authority changes before signing.');
 const signedAt=clean(input.signedAt,declining?'the decline date, time and timezone':'the signed date, time and timezone',40);
 if(!/(Z|[+-]\d{2}:\d{2})$/.test(signedAt)||!Number.isFinite(Date.parse(signedAt))||Date.parse(signedAt)>Date.parse(now)||Date.parse(signedAt)<Date.parse(packet.data.createdAt))throw new Error(declining?'Use the time of decline after packet preparation and no later than now.':'Use the actual signing time after packet preparation and no later than now.');
 assertAcceptanceCurrent(p.snapshot,current.fingerprint,signedAt);
 const documentId=deliveryId(input.documentId,'returned signed document'),document=(await (await dataClient()).models.Document.get({id:documentId})).data;
 if(!document||!allowedDocument(document,accountId,true)||document.updatedAt!==input.documentVersion)throw new Error('Select and review the current returned PDF on this account.');
 const source=await readEvidencePdf(document.s3Key),existing=p.signatures.find(s=>s.signerId===signer.id&&s.intent===packet.data.intent);
 if(source.sha256===packet.data.pdfSha256||source.sha256===packet.data.documentSha256||
    (await accountRows<PaperProposalPacket>(accountId,'PAPER_PROPOSAL_PACKET')).some(r=>r.data.pdfSha256===source.sha256))
  throw new Error(declining?'Upload the returned PDF showing the decline.':'Upload the returned signed scan. The unmodified proposal or signing packet cannot be used.');
 if(existing){
  if(declining)throw new Error('A signed record cannot be replaced with a decline.');
  const evidence=existing.paperEvidence;
  if(evidence?.packetId===packet.data.id&&evidence.sourceDocumentId===documentId&&evidence.sourceSha256===source.sha256&&
     evidence.verificationEvidence===verificationEvidence&&existing.name===name&&existing.title===title&&
     Date.parse(existing.signedAt)===Date.parse(signedAt)&&isDeepStrictEqual(existing.decision,decision))
   return {recordId:existing.id};
  throw new Error('This intent is already signed. Existing records cannot be replaced.');
 }
 assertSeparatePaperReturn(p.signatures,source.sha256);
 if(packet.data.intent==='BINDING_AUTHORIZATION'){
  const ack=p.signatures.find(s=>s.signerId===signer.id&&s.intent==='ACKNOWLEDGMENT');
  if(!ack||Date.parse(signedAt)<Date.parse(ack.signedAt)||!isDeepStrictEqual(ack.decision,decision))throw new Error('Binding authorization must follow the matching acknowledgment.');
 }
 const original=await proposalPdfBytes(p.pdfKey);
 if(sha(original)!==packet.data.documentSha256)throw new Error('The original proposal no longer matches its signing packet.');
 if(declining){
   const programDecline=declineProgram(p,signer.id,input.declinedQuoteId,input.confirmEntireProposal,signedAt,'PAPER_VERIFIED');
   const archive=await archiveEvidence(accountId,'paper',document.s3Key,source);
   const next=row('PROPOSAL_ACCEPTANCE',proposal.id,{...p,snapshot:{...p.snapshot,programDecline}},{accountId,previous:proposal});
   const event=row('PROPOSAL_DECLINED','proposal:'+proposalId+':declined',{
     ...programDecline,proposalId,version:p.snapshot.version,verifiedAt:now,verifiedBy:actor,verificationEvidence,
     packetId:packet.data.id,documentId,archive,sourceSha256:source.sha256,name,title,declineReviewed:true
   },{accountId});
   await commit([put(next,proposal),put(event),check(packet),check(pointer),...current.checks,absent('deleted-account:'+accountId),
     {ConditionCheck:{TableName:process.env.DOCUMENT_TABLE!,Key:{id:documentId},ConditionExpression:'updatedAt = :at',ExpressionAttributeValues:{':at':document.updatedAt}}},
     audit(accountId,actor,'Verified decline of entire proposal',{proposalId,packetId:packet.data.id,documentId})]);
   return {declined:true};
 }
 requireBindRequests(p,input.requestedQuoteIds);
 const archive=await archiveEvidence(accountId,'paper',document.s3Key,source),id=randomUUID();
 const record:ProposalSignedRecord={proposalId,proposalVersion:p.snapshot.version,sourceFingerprint:p.snapshot.sourceFingerprint,signerId:signer.id,intent:packet.data.intent,decision,signedAt,name,title,authorityConfirmed:true,method:'PAPER_VERIFIED',verifiedAt:now,wordingVersion:p.snapshot.wordingVersion,paperEvidence:{packetId:packet.data.id,sourceDocumentId:documentId,sourceSha256:source.sha256,verifiedBy:actor,verificationEvidence}};
 const bytes=await renderSignedRecordPdf(p,record,original,source.bytes),pdfKey=`proposals/${accountId}/${proposalId}/paper-verified-${id}.pdf`;
 await writeProposalPdf(pdfKey,bytes);
 const signed={...record,id,pdfKey,pdfSha256:sha(bytes)},next=row('PROPOSAL_ACCEPTANCE',proposal.id,{...p,signatures:[...p.signatures,signed]},{accountId,previous:proposal});
 await commit([put(next,proposal),check(packet),check(pointer),...current.checks,absent(`deleted-account:${accountId}`),{ConditionCheck:{TableName:process.env.DOCUMENT_TABLE!,Key:{id:documentId},ConditionExpression:'updatedAt = :at',ExpressionAttributeValues:{':at':document.updatedAt}}},put(row('PAPER_SIGNATURE_EVIDENCE',`paper-evidence:${id}`,{recordId:id,proposalId,packet:packet.data,archive,recordSha256:sha(signatureRecordEvidence(record)),verifiedBy:actor,verifiedAt:now},{accountId})),audit(accountId,actor,'Verified returned paper signature',{proposalId,recordId:id,packetId:packet.data.id,documentId,intent:record.intent})]);
 return {recordId:id};
}
