import { proposalTable } from './proposalTables';
import {forApplicationSigner} from '../../../../shared/carrierApplication';
import {checkApplicationPdf} from '../proposal-client/applicationPdf';
import {currentManagerAddress, carrierDocument, checkProposalSources, type ProposalSources} from '../../../../shared/proposalSources';
import type {ProposalPreparation} from '../../../../shared/proposalPreparation';
import {readCompleteModels} from './completeReads';
import {dataClient} from './data';
import {allowedDocument} from './businessDeliverySources';
import {readEvidencePdf} from './archivedEvidence';
import {writeProposalPdf} from '../proposal-client/store';
import type {Write} from './store';
import {relationshipCurrent} from '../../../../shared/relationships';

export async function proposalSources(accountId:string, needsManager=true, needsDocs=true):Promise<ProposalSources> {
  const client=await dataClient();
  const [links,docs]=await Promise.all([
    needsManager?readCompleteModels(nextToken=>client.models.AccountRelationship.listAccountRelationshipByAccountId(
      {accountId},{nextToken,limit:100,selectionSet:['id','role','revision','validFrom','validUntil','partyId','accountId'] as const}),
      'relations','Could not verify current management.'):[],
    needsDocs?readCompleteModels(nextToken=>client.models.Document.listDocumentByEntityId({entityId:accountId},{
      nextToken,limit:50,filter:{entityType:{eq:'ACCOUNT'},contentType:{eq:'application/pdf'}},
      selectionSet:['entityType','entityId','updatedAt','id','quoteId','quoteIds','contentType','name','category','s3Key','ocrStatus','ocrText'] as const}),
      'relations','Could not load account PDFs.'):[],
  ]);
  const active=links.filter(r=>r.role==='MANAGER'&&r.accountId===accountId&&relationshipCurrent(r));
  const party=active.length===1?await client.models.Party.get({id:active[0].partyId}):undefined;
  if(party?.errors?.length)throw new Error('Could not verify the management company.');
  const manager=currentManagerAddress(accountId,active,party?.data?[party.data]:[]);
  return {...(manager?{manager}:{}),documents:docs.flatMap(d=>allowedDocument(d,accountId,true)?carrierDocument(d,accountId):[])};
}

export async function proposalSourceChecks(accountId:string,p:ProposalPreparation,baseIds:string[]):Promise<Write[]>{
  if(p.mailing.mode!=='MANAGER'&&!p.applications?.length&&!p.declines?.length)return [];
  const sources=await proposalSources(accountId,p.mailing.mode==='MANAGER',!!(p.applications?.length||p.declines?.length));
  checkProposalSources(p,sources,[...baseIds,...p.optionalQuoteIds]);
  const checks:Write[]=[];
  if(sources.manager){
    const m=sources.manager;
    for(const [table,id,revision] of [[proposalTable('AccountRelationship'),m.relationshipId,m.relationshipRevision],[proposalTable('Party'),m.partyId,m.partyRevision]] as const){
      if(!table)throw new Error('Relationship storage unavailable.');
      checks.push({ConditionCheck:{TableName:table,Key:{id},ConditionExpression:'#r = :r',ExpressionAttributeNames:{'#r':'revision'},ExpressionAttributeValues:{':r':revision}}});
    }
  }
  for(const d of [...p.applications??[],...p.declines??[]])
    checks.push({ConditionCheck:{TableName:process.env.DOCUMENT_TABLE!,Key:{id:d.documentId},ConditionExpression:'updatedAt = :v AND entityId = :account',ExpressionAttributeValues:{':v':d.updatedAt,':account':accountId}}});
  return checks;
}

export async function freezeApplications(accountId:string,proposalId:string,forms:NonNullable<ProposalPreparation['applications']>,
    signers:import('../../../../shared/proposalClient').PublishedProposal['snapshot']['signers'],assignments:unknown){
  const client=await dataClient(), applications=[];
  for(const f of forms){
    const {data:d,errors}=await client.models.Document.get({id:f.documentId});
    if(errors?.length||!d||!allowedDocument(d,accountId,true)||d.updatedAt!==f.updatedAt||!carrierDocument(d,accountId).length)
      throw new Error('Review the current carrier application.');
    const pdf=await readEvidencePdf(d.s3Key);
    if(f.layout)await checkApplicationPdf(pdf.bytes,f.layout);
    const assigned=forApplicationSigner(f.layout,f.quoteId,signers,assignments);
    const pdfKey:string=`proposals/${accountId}/${proposalId}/application-${applications.length+1}.pdf`;
    await writeProposalPdf(pdfKey,pdf.bytes);
    applications.push({...assigned,quoteId:f.quoteId,documentId:f.documentId,pdfKey,sha256:pdf.sha256});
  }
  return applications;
}
