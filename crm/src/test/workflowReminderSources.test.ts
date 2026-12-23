// @vitest-environment node
import {it,expect,vi,beforeEach,afterEach} from 'vitest';
import {BatchGetCommand,QueryCommand} from '@aws-sdk/lib-dynamodb';
import {row,db} from '../../amplify/functions/communications/store';
import {reminderSourcePage,reminderBatch} from '../../amplify/functions/sales-workflow-reminders/reminderSources';

beforeEach(()=>vi.stubEnv('COMMUNICATION_TABLE','communications'));
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllEnvs();});

it('maintains pending work on source writes, keeping live billing eligible for reversals',()=>{
  const binding=row('BINDING_WORKFLOW','binding:q',{state:'REQUESTED'});
  expect(binding.workKind).toBe('WORKFLOW_REMINDER');
  expect(row('BINDING_WORKFLOW','binding:q',{state:'CONFIRMED'},{previous:binding}).workKind).toBeUndefined();
  const task={id:'policyDelivery',status:'DONE'};
  const done=row('POLICY_HANDOFF','handoff:p',{tasks:[task]});
  expect(done.workKind).toBeUndefined();
  expect(row('POLICY_HANDOFF','handoff:p',{tasks:[{...task,status:'OPEN'}]},{previous:done}).workKind).toBe(binding.workKind);
  expect(row('POLICY_HANDOFF','handoff:p',{tasks:[{...task,id:'invoicePreparation'}]}).workKind).toBe(binding.workKind);
  expect(row('EVENT','event:q',{processedAt:'yes'})).not.toHaveProperty('reminderIndexed');
});

it('checks fresh states in one batch and filters out closed or removed sources',async()=>{
  const batch=vi.fn();
  vi.spyOn(db,'send').mockImplementation((async(command:QueryCommand|BatchGetCommand)=>{
    if(command instanceof BatchGetCommand){
      batch(command.input.RequestItems?.communications);
      return {Responses:{communications:[
        row('BINDING_WORKFLOW','binding:q',{state:'CONFIRMED'}),
        row('POLICY_HANDOFF','handoff:p',{tasks:[{id:'policyCollection',status:'OPEN'}]})]}};
    }
    const {IndexName,ExpressionAttributeValues:values,FilterExpression}=command.input;
    if(IndexName==='work')return {Items:[{id:'handoff:p'},{id:'binding:q'},{id:'removed'}]};
    expect(FilterExpression).toContain('attribute_not_exists');
    if(values?.[':partition']==='BINDING_WORKFLOW')expect(values[':requested']).toBe('REQUESTED');
    return {Items:[]};
  }) as any);
  const result=await reminderSourcePage();
  expect(result.bindings).toEqual([]);
  expect(result.handoffs.map(r=>r.id)).toEqual(['handoff:p']);
  expect(batch).toHaveBeenCalledOnce();
  expect(batch).toHaveBeenCalledWith({Keys:[{id:'handoff:p'},{id:'binding:q'},{id:'removed'}],ConsistentRead:true});
});

it('continues through over 100 closed history pages and retains an older pending request without rewriting it',async()=>{
  const request={kind:'BINDING_WORKFLOW',id:'binding:q',data:{state:'REQUESTED'}};
  const send=vi.spyOn(db,'send').mockImplementation((async(command:QueryCommand|BatchGetCommand)=>{
    if(command instanceof BatchGetCommand)return {Responses:{communications:[request]}};
    expect(command).toBeInstanceOf(QueryCommand);
    const {ExclusiveStartKey:key,ExpressionAttributeValues:values}=command.input;
    if(values?.[':partition']!=='BINDING_WORKFLOW')return {Items:[]};
    const n=Number(key?.id??0);
    return n<105?{Items:[],LastEvaluatedKey:{kind:'BINDING_WORKFLOW',id:String(n+1)}}:{Items:[request]};
  }) as any);
  let result=await reminderSourcePage();
  expect(result.bindings).toEqual([]);
  expect(result.nextToken).toBeTruthy();
  expect(send).toHaveBeenCalledTimes(4);
  let pages=1;
  while(result.nextToken && pages++<40)result=await reminderSourcePage(result.nextToken);
  expect(pages).toBeGreaterThan(1);
  expect(result.bindings).toEqual([request]);
  let batch=await reminderBatch();
  for(let i=0;batch.next.legacy && i<40;i++)batch=await reminderBatch(batch.next);
  expect(batch.bindings).toEqual([request]);
  send.mockClear();
  await expect(reminderSourcePage('invalid')).rejects.toThrow(/Refresh/);
  expect(send).not.toHaveBeenCalled();
});

it('resumes a busy legacy page at the last reviewed id without skipping the rest',async()=>{
  const work=Array.from({length:21},(_,n)=>({
    id:'binding:'+String(n).padStart(3,'0'),kind:'BINDING_WORKFLOW',data:{state:'REQUESTED'},
  }));
  vi.spyOn(db,'send').mockImplementation((async(command:QueryCommand|BatchGetCommand)=>{
    if(command instanceof BatchGetCommand){
      const keys=command.input.RequestItems!.communications.Keys!;
      return {Responses:{communications:work.filter(item=>keys.some(k=>k.id===item.id))}};
    }
    const {ExclusiveStartKey:key,ExpressionAttributeValues:values}=command.input;
    if(values?.[':partition']!=='BINDING_WORKFLOW')return {Items:[]};
    return {Items:work.filter(item=>!key || item.id>key.id)};
  }) as any);
  const first=await reminderSourcePage();
  expect(first.bindings).toHaveLength(20);
  const second=await reminderSourcePage(first.nextToken);
  expect(second.bindings).toEqual([work[20]]);
  expect(second.nextToken).toBeUndefined();
});
