import { proposalTable } from './proposalTables';
import {normalizeCoverageDetails} from '../../../../shared/coverageDetails';
import {assertQuoteBuildingSource,quotePropertyScheduleIssues} from '../../../../shared/quotePropertySchedule';
import type {PublicProposalQuote} from '../../../../shared/frontBusinessDelivery';
import {dataClient} from './data';
import type {Write} from './store';

/** Publication checks current records, then the frozen quote carries the reviewed relationship. */
export async function quotePropertyScheduleChecks(accountId:string,quotes:PublicProposalQuote[],existing:Write[]=[]):Promise<Write[]> {
 const schedules=quotes.map(q=>normalizeCoverageDetails(q.coverageDetails).propertySchedule).filter(s=>!!s);
 if(!schedules.length)return [];
 const refs=schedules.flatMap(s=>s.buildings),ids=[...new Set(refs.map(b=>b.buildingId))];
 if(ids.length>20)throw new Error('Use up to 20 distinct mapped buildings in one proposal.');
 for(const s of schedules){const issues=quotePropertyScheduleIssues(s);if(issues.length)throw new Error(issues.join('. '));}
 const client=await dataClient(),checks:Write[]=[];
 for(const id of ids){
   const result=await client.models.Building.get({id},{selectionSet:['id','accountId','updatedAt','label','streetAddress']});
   if(result.errors?.length||!result.data)throw new Error('Could not verify the quoted building. Review its link before preparing the proposal.');
   for(const b of refs.filter(b=>b.buildingId===id))assertQuoteBuildingSource(b,result.data as unknown as Record<string,unknown>,accountId);
   if(!existing.some(w=>w.ConditionCheck?.TableName===proposalTable('Building')&&w.ConditionCheck?.Key?.id===id))checks.push({ConditionCheck:{TableName:proposalTable('Building'),Key:{id},ConditionExpression:'updatedAt = :at AND accountId = :account',ExpressionAttributeValues:{':at':result.data.updatedAt,':account':accountId}}});
 }
 return checks;
}
