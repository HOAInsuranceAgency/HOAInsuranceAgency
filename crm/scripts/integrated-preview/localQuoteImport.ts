import {linkQuoteDocument} from '../../../shared/quoteDocumentLinks';
import {applyQuoteExtraCandidates} from '../../../shared/quoteExtractionExtras';
import {reviewedOfferStatus,extractQuoteOffers,reviewedQuoteOffer,validateQuoteExtractionValues,quoteExtractionStorageValues,quoteExtractionPreviousValues} from '../../../shared/quoteExtraction';
import {usesIpfs} from '../../../shared/ipfsCollection';
type Row=Record<string,any>;
export function createLocalQuoteImport(env:{rows:(name:string)=>Row[];source:(path:string)=>Promise<string>;text:(url:string)=>Promise<string>;changed:()=>void}){
 return async function operation(op:string,input:Row):Promise<Row|undefined>{
  const history=env.rows('LocalQuoteReview');
  if(op==='quoteExtractionSource'){
   const review=history.find(r=>r.id===input.reviewId&&r.accountId===input.accountId);
   if(!review)return undefined;
   return {url:await env.source(review.sourcePath)};
  }
  if(!['quoteExtraction','confirmQuoteExtraction'].includes(op)||input.documentId==='carrier-pdf')return undefined;
  const doc=env.rows('Document').find(d=>d.id===input.documentId&&d.entityId===input.accountId&&d.entityType==='ACCOUNT');
  if(!doc||doc.contentType!=='application/pdf'||doc.s3Key==='pending')throw new Error('Choose a completed PDF upload on this account.');
  const url=await env.source(doc.s3Key),text=await env.text(url);
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
  const sourceVersion=Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
  const extraction={...extractQuoteOffers(text),documentId:doc.id,documentName:doc.name,sourceVersion};
  if(op==='quoteExtraction')return {extraction};
  if(input.confirmed!==true)throw new Error('Confirm your review before saving.');
  if(input.sourceVersion!==sourceVersion)throw new Error('The PDF changed. Read and review it again.');
  const values=validateQuoteExtractionValues(input.values),offer=reviewedQuoteOffer(extraction.offers,input.offerId,input.componentIds??[]);
  if(!env.rows('Carrier').some(c=>c.id===values.carrierId))throw new Error('Choose an available carrier.');
  const status=reviewedOfferStatus(input,new Date().toISOString());
  const priorReview=history.find(r=>r.documentId===doc.id&&r.sourceVersion===sourceVersion&&r.offer.id===offer.id);
  const fingerprint=JSON.stringify({values,...(status.billType?{paymentRoute:status.billType}:{}),extraIds:input.extraIds??[],components:offer.includedComponentIds,revision:input.revisionQuoteId??null});
  if(priorReview){if(priorReview.fingerprint!==fingerprint)throw new Error('This offer was already saved with different values. Edit the saved quote.');return {quoteId:priorReview.quoteId};}
  const quotes=env.rows('Quote'),original=input.revisionQuoteId?quotes.find(q=>q.id===input.revisionQuoteId&&q.accountId===input.accountId):undefined;
  if(input.revisionQuoteId&&(!original||original.status==='BOUND'||original.ipfsRegisteredPolicyId||original.updatedAt!==input.quoteVersion))throw new Error('Refresh and select a current unbound quote.');
  if(original&&(original.bindAuthorizedAt||Number(original.brokerFee)>0||usesIpfs(original)||env.rows('Invoice').some(i=>i.quoteId===original.id)||env.rows('PfLoan').some(i=>i.quoteId===original.id)))throw new Error('This quote has authorization or billing history. Save a new alternative.');
  const at=new Date(Math.max(Date.now(),original?Date.parse(original.updatedAt)+1:0)).toISOString(),quoteId=original?.id??crypto.randomUUID();
  const next={...original,...applyQuoteExtraCandidates(quoteExtractionStorageValues(values,original),offer.extraCandidates??[],input.extraIds,original),id:quoteId,accountId:input.accountId,carrierId:values.carrierId,lines:values.lines,...status,updatedAt:at,createdAt:original?.createdAt??at,...(original?{coverageReviewRequired:true}:{})};
  Object.assign(doc,linkQuoteDocument(doc,quoteId),{updatedAt:at,ocrStatus:'COMPLETE',ocrText:text});
  history.push({id:crypto.randomUUID(),accountId:input.accountId,quoteId,documentId:doc.id,documentName:doc.name,sourceVersion,offer,values,...(status.billType?{paymentRoute:status.billType}:{}),extraIds:input.extraIds??[],fingerprint,sourcePath:doc.s3Key,hasArchivedSource:false,actor:'local-reviewer',confirmedAt:at,...(original?{previousValues:quoteExtractionPreviousValues(original)}:{})});
  if(original)quotes.splice(quotes.indexOf(original),1,next);else quotes.push(next);
  env.changed();return {quoteId};
 };
}
