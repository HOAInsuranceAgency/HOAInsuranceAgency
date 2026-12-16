import type { ExpiringCandidate } from '../../../shared/proposalPreparation';
type Row=Record<string,any>;
/** Same explicit source choices as the backend, using fictional local records only. */
export function localExpiringCandidates(rows:(name:string)=>Row[],accountId:string):ExpiringCandidate[]{
  return (['PriorCarrier','Policy'] as const).flatMap(model=>rows(model).filter(p=>p.accountId===accountId).map(p=>({
    source:model==='Policy'?'POLICY' as const:'PRIOR_CARRIER' as const,id:p.id,updatedAt:p.updatedAt??'',
    carrierName:model==='Policy'?rows('Carrier').find(c=>c.id===p.carrierId)?.name??null:p.carrierName??null,
    lineOfBusiness:model==='Policy'?p.lines?.join(', ')??null:p.lineOfBusiness??null,
    premium:p.premium??null,effectiveDate:p.effectiveDate??null,expirationDate:p.expirationDate??null,
  })));
}

import {carrierDocument,currentManagerAddress, type ProposalSources} from '../../../shared/proposalSources';
export function localProposalSources(rows:(name:string)=>Row[],accountId:string):ProposalSources{
  const manager=currentManagerAddress(accountId,rows('AccountRelationship')??[],rows('Party')??[]);
  return {...(manager?{manager}:{}), documents:(rows('Document')??[]).flatMap(d=>carrierDocument(d as Parameters<typeof carrierDocument>[0],accountId))};
}
