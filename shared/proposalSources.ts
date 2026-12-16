import { relationshipCurrent, type DatedRelationship } from './relationships';
import type { ProposalAddress, ProposalPreparation } from './proposalPreparation';

export interface ManagerAddress {
  relationshipId:string; partyId:string; name:string; address:ProposalAddress;
  relationshipRevision:number; partyRevision:number;
}
type ManagerLink=DatedRelationship & {accountId?:string;role?:string|null;id?:string;partyId?:string;revision?:number};
type ManagerProfile={id?:string;name?:string;kind?:string|null;revision?:number;archived?:boolean|null;mailingStreet?:string|null;mailingCity?:string|null;mailingState?:string|null;mailingZip?:string|null};
export function currentManagerAddress(accountId:string,links:ManagerLink[],parties:ManagerProfile[],day?:string):ManagerAddress|undefined {
  const active=links.filter(r=>r.accountId===accountId&&r.role==='MANAGER'&&relationshipCurrent(r,day));
  if(active.length!==1)return;
  const r=active[0], p=parties.find(p=>p.id===r.partyId);
  if(!r.id||!r.revision||!p?.id||p.kind!=='ORGANIZATION'||p.archived||!p.revision||!p.name)return;
  const address={address:p.mailingStreet?.trim()||'',city:p.mailingCity?.trim()||'',state:p.mailingState?.trim()||'',zip:p.mailingZip?.trim()||''};
  if(!Object.values(address).every(Boolean))return;
  return {relationshipId:r.id,partyId:p.id,name:p.name,address,relationshipRevision:r.revision,partyRevision:p.revision};
}
export type CarrierDocument = {id:string;updatedAt:string;name:string;quoteIds:string[];decline?:{carrier:string;reason:string;page:number}};
export type ProposalSources = {manager?:ManagerAddress; documents:CarrierDocument[]};
export function declineCandidate(text:string) {
  if(!text || text.length>350000 || /\[truncated\]|declaration of condominium/i.test(text))return;
  let carrier='',page=1;
  const rows=text.split(/\r?\n/).map(s=>s.replace(/\s*\|\s*/g,' ').replace(/\s+/g,' ').trim()).filter(Boolean);
  for(const [index,line] of rows.entries()){
    const marker=/^--- page (\d+) ---$/i.exec(line);
    if(marker){page=Number(marker[1]);continue;}
    const named=/^(?:carrier|insurance company|insurer|underwriter company)\s*:\s*(.{1,140})$/i.exec(line);
    if(named)carrier=named[1];
    if(!/^(?:(?:we (?:regret (?:that )?|are sorry (?:that )?)?(?:must |have to )?(?:decline|are unable to (?:(?:provide|offer) (?:a |an )?(?:quote|quotation|coverage|terms)|quote))\b)|(?:declination(?: of coverage| notice)?|quote declined|reason for (?:declination|declining)|declination reason|unable to (?:quote|provide a quote))\b)/i.test(line))continue;
    const block=rows.slice(index,index+6).join('\n').split('--- page ')[0];
    const reason=/(?:^|\n)(?:reason(?: for declination| for declining)?|declination reason)\s*[:–-]\s*([^\n]+)/i.exec(block)?.[1]
      ?? /(?:because |due to |reason being )(.+)/i.exec(line)?.[1] ?? '';
    return {carrier,reason:reason.slice(0,320),page};
  }
}
export function carrierDocument(d:{id:string;entityType?:string|null;entityId?:string|null;name:string;s3Key?:string;contentType?:string|null;updatedAt:string;category?:string|null;quoteId?:string|null;quoteIds?:readonly (string|null)[]|null;ocrStatus?:string|null;ocrText?:string|null}, accountId:string):CarrierDocument[] {
  if(d.entityType!=='ACCOUNT'||d.entityId!==accountId||d.contentType!=='application/pdf'||!d.updatedAt||!d.s3Key||d.s3Key==='pending'||!['OTHER','QUOTE_DOC','ACORD_FORM'].includes(d.category||'OTHER'))return [];
  return [{id:d.id,name:d.name,updatedAt:d.updatedAt,quoteIds:[...new Set([d.quoteId,...d.quoteIds??[]].filter((v):v is string=>!!v))],
    decline:d.ocrStatus==='COMPLETE'?declineCandidate(d.ocrText??''):undefined}];
}
export function checkProposalSources(p:ProposalPreparation,sources:ProposalSources,quoteIds:string[]){
  const m=sources.manager;
  if(p.mailing.mode==='MANAGER'&&(!m||m.relationshipId!==p.mailing.relationshipId||m.partyId!==p.mailing.partyId||Object.entries(m.address).some(([key,v])=>v!==p.mailing.address?.[key as keyof ProposalAddress])))
    throw new Error('The management relationship or address changed. Refresh and confirm the mailing address again.');
  for(const d of [...(p.declines??[]),...(p.applications??[])]){
    const doc=sources.documents.find(v=>v.id===d.documentId&&v.updatedAt===d.updatedAt);
    if(!doc)throw new Error('A carrier document changed. Refresh and review the current file before sharing.');
    if('quoteId' in d&&(!quoteIds.includes(d.quoteId)||doc.decline||doc.quoteIds.length&&!doc.quoteIds.includes(d.quoteId)))
      throw new Error('Match each carrier application to a quote included in this proposal.');
  }
}
