import {QueryCommand} from '@aws-sdk/lib-dynamodb';
import type {PolicyHandoff} from '../../../../shared/policyHandoff';
import type {BindingRecord} from '../../../../shared/bindingWorkflow';
import {batchGet,db,table,type Row} from '../communications/store';
import {reminderWork,requiresReminderReview} from '../communications/reminderWork';

const partitions=[reminderWork,'POLICY_HANDOFF','BINDING_WORKFLOW'] as const;
type Cursor={part:number; key?:Record<string,string>};
const invalid=()=>new Error('Invalid reminder page. Refresh the preview.');

function decode(token:string):Cursor {
  try {
    if(token.length>4096)throw invalid();
    const {part,key}=JSON.parse(Buffer.from(token,'base64url').toString());
    if(!Number.isInteger(part)||part<0||part>=partitions.length)throw invalid();
    if(key===undefined)return {part};
    if(typeof key.id!=='string'||!key.id)throw invalid();
    // A cursor can only resume its fixed partition, never supply a table or query.
    if(part===0){
      if(key.workKind!==reminderWork||typeof key.workAt!=='string'||!key.workAt)throw invalid();
      return {part,key:{id:key.id,workKind:reminderWork,workAt:key.workAt}};
    }
    if(key.kind!==partitions[part])throw invalid();
    return {part,key:{id:key.id,kind:key.kind}};
  } catch {throw invalid();}
}

export async function reminderSourcePage(token?:string) {
  let {part,key}=token===undefined?{part:0,key:undefined}:decode(token);
  const ids=new Set<string>();
  // Bound both database pages and live billing lookups per interactive request.
  // Legacy records have no work tag until edited. Page that fallback separately
  // so a long run of closed records never becomes a false "no work" result.
  for(let reads=0;reads<4 && part<partitions.length && ids.size<20;reads++){
    const legacy=part!==0, partition=partitions[part];
    const binding=partition==='BINDING_WORKFLOW';
    const names:Record<string,string>={'#id':'id','#partition':legacy?'kind':'workKind'};
    if(legacy)Object.assign(names,{'#tracked':'reminderIndexed','#data':'data','#field':binding?'state':'tasks'});
    const page=await db.send(new QueryCommand({
      TableName:table(),IndexName:legacy?'kind':'work',
      KeyConditionExpression:'#partition = :partition',
      ExpressionAttributeNames:names,
      ExpressionAttributeValues:{':partition':partition,...(binding?{':requested':'REQUESTED'}:{})},
      ProjectionExpression:legacy?'#id, #data.#field':'#id',
      FilterExpression:legacy?'attribute_not_exists(#tracked)'+(binding?' AND #data.#field = :requested':''):undefined,
      // Skip large stretches of archived history without a click per 20 rows.
      ExclusiveStartKey:key,Limit:legacy?500:20-ids.size,
    }));
    key=page.LastEvaluatedKey;
    const items=page.Items??[];
    for(const [index,row] of items.entries()){
      if(!legacy||requiresReminderReview(partition,row.data))ids.add(row.id);
      if(legacy && ids.size===20 && index+1<items.length){
        // The kind index uses (kind, id). Resume at the last consumed item,
        // not the service's end of page, so any excess open work is retained.
        key={kind:partition,id:row.id};
        break;
      }
    }
    if(!key)part++;
  }
  const handoffs:Row<PolicyHandoff>[]=[], bindings:Row<BindingRecord>[]=[];
  const fresh=await batchGet<PolicyHandoff|BindingRecord>([...ids]);
  for(const id of ids) {
    const row=fresh.get(id);
    if(!row || !requiresReminderReview(row.kind,row.data))continue;
    if(row.kind==='POLICY_HANDOFF')handoffs.push(row as Row<PolicyHandoff>);
    else bindings.push(row as Row<BindingRecord>);
  }
  const nextToken=part<partitions.length?Buffer.from(JSON.stringify({part,key})).toString('base64url'):undefined;
  return {handoffs,bindings,nextToken};
}

// A scheduled digest must cover all pages or fail before any reservation.
// The interactive preview instead returns the continuation to the administrator.
export async function reminderSources(preview?:{nextToken?:string}){
  const first=await reminderSourcePage(preview?.nextToken);
  if(preview || !first.nextToken)return first;
  const seen=new Set<string>(), ids=new Set([...first.handoffs,...first.bindings].map(r=>r.id));
  while(first.nextToken){
    if(seen.has(first.nextToken))throw new Error('Unable to verify all reminder pages.');
    seen.add(first.nextToken);
    const next=await reminderSourcePage(first.nextToken);
    for(const row of next.handoffs)if(!ids.has(row.id)){first.handoffs.push(row);ids.add(row.id);}
    for(const row of next.bindings)if(!ids.has(row.id)){first.bindings.push(row);ids.add(row.id);}
    first.nextToken=next.nextToken;
  }
  return first;
}
