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

export async function reminderSourcePage(token?:string, end: number = partitions.length) {
  let {part,key}=token===undefined?{part:0,key:undefined}:decode(token);
  const ids=new Set<string>();
  // Bound both database pages and live billing lookups per interactive request.
  // Legacy records have no work tag until edited. Page that fallback separately
  // so a long run of closed records never becomes a false "no work" result.
  for(let reads=0;reads<4 && part<end && ids.size<20;reads++){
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
  const nextToken=part<end?Buffer.from(JSON.stringify({part,key})).toString('base64url'):undefined;
  return {handoffs,bindings,nextToken};
}

// Keep independent continuations. Each minute the worker can look at new work
// even if there are thousands of retained rows without the index marker.
export type ReminderProgress = { current?: string; legacy?: string };
const legacyStart = Buffer.from(JSON.stringify({part:1})).toString('base64url');

export async function reminderBatch(progress: ReminderProgress = {}) {
  const [current, legacy] = await Promise.all([
    reminderSourcePage(progress.current, 1),
    reminderSourcePage(progress.legacy ?? legacyStart),
  ]);
  const unique = <T extends {id:string}>(items:T[]) => [...new Map(items.map(r=>[r.id,r])).values()];
  return {
    handoffs: unique([...current.handoffs, ...legacy.handoffs]),
    bindings: unique([...current.bindings, ...legacy.bindings]),
    next: {current:current.nextToken, legacy:legacy.nextToken},
  };
}
