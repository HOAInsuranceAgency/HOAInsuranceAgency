import { getRow } from '../broker-fees/store';
import {readEvidencePdf,archiveEvidence} from './archivedEvidence';
import { quoteExtractionPreviousValues, quoteExtractionStorageValues, extractQuoteOffers, reviewedQuoteOffer, validateQuoteExtractionValues } from '../../../../shared/quoteExtraction';
import { dataClient } from './data';
import { readCompleteModels } from './completeReads';
import { usesIpfs } from '../../../../shared/ipfsCollection';
import { allowedDocument, deliveryId, deliveryAccount } from './businessDeliverySources';
import { audit, commit, get, hash, put, row, canonical, absent } from './store';
export async function quoteExtractionOperation(operation:string,input:Record<string,unknown>,actor:string){
  const accountId=deliveryId(input.accountId,'account'),documentId=deliveryId(input.documentId,'document');
  await deliveryAccount(accountId);
  const client=await dataClient(),result=await client.models.Document.get({id:documentId}),document=result.data;
  if(result.errors?.length || !document || !allowedDocument(document,accountId,true))throw new Error('Choose an account PDF document.');
  if(document.ocrStatus!=='COMPLETE'||!document.ocrText)throw new Error('Wait for the document text extraction to finish, then try again.');
  const source=await readEvidencePdf(document.s3Key);
  const sourceVersion=hash(canonical({id:document.id,updatedAt:document.updatedAt,key:document.s3Key,text:document.ocrText,pdfSha256:source.sha256}));
  const extracted=extractQuoteOffers(document.ocrText), extraction={...extracted,documentId,documentName:document.name,sourceVersion};
  if(operation==='quoteExtraction')return {extraction};
  if(operation!=='confirmQuoteExtraction'||input.confirmed!==true)throw new Error('Confirm the reviewed offer before saving.');
  if(input.sourceVersion!==sourceVersion)throw new Error('The PDF changed. Extract and review the current version.');
  const offer=reviewedQuoteOffer(extracted.offers,String(input.offerId),input.componentIds??[]);
  const values=validateQuoteExtractionValues(input.values);
  const carrier=await client.models.Carrier.get({id:values.carrierId});if(carrier.errors?.length||!carrier.data)throw new Error('The carrier is unavailable.');
  const key=`quote-extraction-review:${hash(`${accountId}:${documentId}:${sourceVersion}:${offer.id}`)}`;
  const previous=await get<{quoteId:string;valuesHash:string}>(key),valuesHash=hash(canonical({values,componentIds:offer.includedComponentIds,revisionQuoteId:input.revisionQuoteId ?? null}));
  if(previous){if(previous.data.valuesHash!==valuesHash)throw new Error('This offer was already saved with different values. Edit its saved quote.');const saved=await client.models.Quote.get({id:previous.data.quoteId});if(saved.errors?.length)throw new Error('Could not verify the previously saved quote. Try again.');if(!saved.data||saved.data.accountId!==accountId)throw new Error('The previously imported quote was deleted or is unavailable. Upload the PDF again to review it as a new import.');return {quoteId:previous.data.quoteId};}
  const quoteId=input.revisionQuoteId?deliveryId(input.revisionQuoteId,'revised quote'):`extracted-${hash(key).slice(0,32)}`;
  let original:Record<string,unknown>|undefined;
  if(input.revisionQuoteId){const q=await client.models.Quote.get({id:quoteId});if(q.errors?.length||!q.data||q.data.accountId!==accountId||(q.data.status==='BOUND'||q.data.ipfsRegisteredPolicyId!=null))throw new Error('Revisions must refer to an unbound quote on this account. Bound changes belong in servicing.');if(q.data.updatedAt!==input.quoteVersion)throw new Error('The quote changed. Review the revision comparison again.');original=JSON.parse(JSON.stringify(q.data)) as Record<string,unknown>;}
  if (original) {
    if (await getRow(`package-fee-source:${accountId}:${quoteId}`)) throw new Error('This quote supports a package broker fee. Save the revision as a new alternative and preserve its financial history.');
    // Financial edits use the existing fee/invoice reconciliation path. A PDF
    // import must never bypass it or rewrite already-authorized client terms.
    if (original.bindAuthorizedAt || Number(original.brokerFee ?? 0) > 0 || usesIpfs(original)) throw new Error('This quote has client authorization or financial terms. Save the revision as a new alternative and review the existing authorization and billing first.');
    const [invoices, loans] = await Promise.all([
      readCompleteModels(nextToken => client.models.Invoice.list({ filter: { quoteId: { eq: quoteId } }, nextToken }), 'relations', 'Could not verify existing quote invoices.'),
      readCompleteModels(nextToken => client.models.PfLoan.list({ filter: { quoteId: { eq: quoteId } }, nextToken }), 'relations', 'Could not verify existing quote financing.'),
    ]);
    if (invoices.length || loans.length) throw new Error('This quote has billing history. Save the revision as a new alternative and review the existing billing first.');
  }
  if(!process.env.QUOTE_TABLE||!process.env.DOCUMENT_TABLE)throw new Error('Quote review storage is not configured.');
  const at=new Date(Math.max(Date.now(),original?Date.parse(String(original.updatedAt))+1:0)).toISOString();
  const fields={...quoteExtractionStorageValues(values,original),carrierId:values.carrierId,lines:values.lines,status:'DRAFT',updatedAt:at,lastWriteBy:actor,...(original ? {coverageReviewRequired:true,bindAuthorizedAt:null,bindAuthorizedBy:null,bindAuthorizedTerms:null} : {})};
  const archivedSource=await archiveEvidence(accountId,'quote',document.s3Key,source);
  const review=row('QUOTE_EXTRACTION_REVIEW',key,{quoteId,documentId,documentName:document.name,sourceVersion,archivedSource,offer,values,valuesHash,actor,confirmedAt:at,...(original?{previousQuote:original,previousValues:quoteExtractionPreviousValues(original)}:{})},{accountId});
  const names=Object.fromEntries(Object.keys(fields).map((field,i)=>[`#f${i}`,field]));const expressionValues=Object.fromEntries(Object.values(fields).map((value,i)=>[`:f${i}`,value]));
  await commit([
    absent(`deleted-account:${accountId}`),
    ...(original ? [absent(`package-fee-source:${accountId}:${quoteId}`)] : []),
    {ConditionCheck:{TableName:process.env.DOCUMENT_TABLE,Key:{id:documentId},ConditionExpression:'updatedAt = :version',ExpressionAttributeValues:{':version':document.updatedAt}}},
    original?{Update:{TableName:process.env.QUOTE_TABLE,Key:{id:quoteId},UpdateExpression:'SET '+Object.keys(fields).map((_,i)=>`#f${i} = :f${i}`).join(', '),ConditionExpression:'updatedAt = :old AND #status <> :bound AND (attribute_not_exists(ipfsRegisteredPolicyId) OR attribute_type(ipfsRegisteredPolicyId, :nullType))',ExpressionAttributeNames:{...names,'#status':'status'},ExpressionAttributeValues:{...expressionValues,':old':original.updatedAt,':bound':'BOUND',':nullType':'NULL'}}}
      :{Put:{TableName:process.env.QUOTE_TABLE,Item:{id:quoteId,__typename:'Quote',accountId,createdAt:at,...fields},ConditionExpression:'attribute_not_exists(id)'}},
    put(review),audit(accountId,actor,original?'Reviewed a revised carrier quote':'Confirmed extracted carrier offer',{quoteId,documentId,offerId:offer.id,sourceVersion}),
  ]);
  return {quoteId};
}
