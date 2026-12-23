import {quotePropertyScheduleIssues} from './quotePropertySchedule';
import type { ProposalFormData } from './proposalFormData';
import type { ProposalPreparation } from './proposalPreparation';
import { publicCoverageDetails } from './coverageDetails';

export interface ProposalMappingIssue { id: string; area: string; message: string }

/** Staff guidance from the current draft, not a coverage determination or new publishing gate. */
export function proposalMappingReview(data: ProposalFormData, draft: ProposalPreparation): ProposalMappingIssue[] {
  const issues: ProposalMappingIssue[] = [];
  const add=(id:string,area:string,message:string)=>issues.push({id,area,message});
  if(!data.information.firstNamedInsured.trim())add('insured','Account details','Record the named insured before sharing.');
  if(Object.values(data.information.propertyAddress).some(v=>!v?.trim()))add('property','Account details','Complete the property street, city, state and postal code.');
  if(draft.mailing.mode==='UNCONFIRMED')add('mailing','Information summary','Confirm the mailing address before generating the PDF.');
  if(draft.mailing.mode==='OTHER'&&(!draft.mailing.address||Object.values(draft.mailing.address).some(v=>!v.trim())))add('mailing','Information summary','Complete the separate mailing address.');
  if(!draft.expiring.length)add('prior','Expiring comparison','No reviewed annual baseline selected. Renewal changes will remain unavailable.');
  for(const e of draft.expiring){
    const source=data.expiringCandidates.find(c=>c.id===e.id&&c.source===e.source);
    if(!source||source.updatedAt!==e.updatedAt)add(`prior:${e.source}:${e.id}`,'Expiring comparison','A selected source changed or is unavailable. Remove and re-select it before reviewing the comparison.');
    else if(!Number.isFinite(e.annualPremium)||e.annualPremium<0||!e.scope.trim()||!e.optionIds.length||e.optionIds.some(id=>!data.alternatives.some(a=>a.id===id)))add(`prior:${e.source}:${e.id}`,'Expiring comparison','Confirm the annual premium, coverage basis and matching options for each selected policy.');
  }
  if(!draft.recommendation&&!draft.comparisonOnly)add('recommendation','Agency recommendation','Choose the recommended option and explain why it fits. Existing proposals without a recommendation retain their comparison layout.');
  else if(draft.recommendation&&(!data.alternatives.some(a=>a.id===draft.recommendation!.optionId)||!draft.recommendation.rationale.trim()))add('recommendation','Agency recommendation','Review the recommended option and client-facing rationale.');
  const seen=new Set<string>();
  for(const a of data.alternatives)for(const {quote:q} of a.policies){
    if(seen.has(q.id))continue;seen.add(q.id);
    const missing:string[]=[];
    if(!q.offerExpiresAt)missing.push('offer expiration');
    if(!q.billType)missing.push('payment route');
    const d=publicCoverageDetails(q.coverageDetails);
    for(const issue of quotePropertyScheduleIssues(d.propertySchedule))add(`schedule:${q.id}:${issue}`,q.carrierName,issue);
    for(const b of d.propertySchedule?.buildings??[]){
      const current=data.buildingCandidates?.find(v=>v.id===b.buildingId);
      if(!current||current.updatedAt!==b.buildingVersion||current.label!==b.label||current.streetAddress!==b.address)add(`schedule-building:${q.id}:${b.buildingId}`,q.carrierName,'A mapped building changed or is unavailable. Refresh its link in quote details and review the quoted terms.');
    }
    if(/property/i.test(q.lines.join(' '))){
      if(q.blanketLimit==null&&!d.terms.property?.schedule&&!d.propertySchedule?.buildings.length)missing.push('property limit or schedule');
      if(q.perOccurrenceDeductible==null&&q.perUnitDeductible==null&&!d.terms.property?.otherDeductibles&&!(d.propertySchedule?.buildings.length&&d.propertySchedule.buildings.every(b=>b.deductible||d.propertySchedule!.blankets.find(g=>g.id===b.blanketId)?.deductible)))missing.push('property deductible');
    }
    if(/general liability|cgl/i.test(q.lines.join(' '))&&(q.glEachOccurrence==null||q.glGeneralAggregate==null))missing.push('GL occurrence / aggregate limits');
    if(missing.length)add(`quote:${q.id}`,q.carrierName,`Review in quote details: ${missing.join(', ')}. Missing terms are not inferred.`);
    if(d.endorsements.some(e=>e.status==='CONFIRM')||d.requirements.some(r=>r.status==='CONFIRM'))add(`confirmation:${q.id}`,q.carrierName,'Some endorsements or requirements still need confirmation. Resolve them against the carrier source.');
  }
  for(const id of draft.optionalQuoteIds){
    const q=data.optionalCandidates.find(q=>q.id===id);
    if(!q)add(`optional:${id}`,'Optional policies','A selected optional quote is unavailable. Remove it or restore the reviewed quote.');
    else if(q.effectiveDate!==data.information.effectiveDate||q.expirationDate!==data.information.expirationDate)add(`optional:${id}`,q.carrierName,'The optional policy term differs from the base term. Review its eligibility before publishing.');
  }
  return issues;
}
