// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
const h=vi.hoisted(()=>({transaction:vi.fn(),fee:vi.fn()}));
vi.mock('../../amplify/functions/broker-fees/store',()=>({transact:h.transaction,getFee:h.fee,table:()=> 'Fees',modelTable:(name:string)=>name,versionCheck:(name:string,row:any)=>({ConditionCheck:{TableName:name,Key:{id:row.id},ConditionExpression:'#v = :v',ExpressionAttributeNames:{'#v':'version'},ExpressionAttributeValues:{':v':row.version}}})}));
vi.mock('../../amplify/functions/crm-access/user-status',()=>({activeTeamUserCheck:()=>({ConditionCheck:{TableName:'Users',Key:{userId:'admin'}}})}));
import { deleteQuoteAtomically } from '../../amplify/functions/crm-access/quote-atomic-delete';
const quote={id:'q',accountId:'a',status:'QUOTED',updatedAt:'2026-12-01T12:00:00Z'};
const context={model:'Quote',field:'deleteQuote',operation:'delete',arguments:{input:{id:'q'}}};
const access=()=>({admin:true,actor:'admin',write:vi.fn(),requireRecord:vi.fn(async()=>({...quote})),get:vi.fn(async()=>undefined)});
beforeEach(()=>{vi.resetAllMocks();h.fee.mockResolvedValue(undefined);});
it('returns the server-deleted record only after authorization and the transaction finish',async()=>{
 const auth=access();const result=await deleteQuoteAtomically(auth as any,context);
 expect(auth.write).toHaveBeenCalledWith('Quote','delete',{id:'q'});expect(result).toEqual({committed:true,quote});
 const writes=h.transaction.mock.calls[0][0];expect(writes.find((w:any)=>w.Delete).Delete.Key).toEqual({id:'q'});
 expect(writes.some((w:any)=>w.ConditionCheck?.Key.id==='commercial:a')).toBe(true);
 expect(writes.some((w:any)=>w.ConditionCheck?.TableName==='Fees'&&w.ConditionCheck.Key.id==='package-fee-source:a:q')).toBe(true);
});
it.each(['status','updatedAt','sourcePricingInvoiceId','sourcePricingLoanId'])('rejects a concurrent change to %s before deleting',async field=>{
 h.transaction.mockImplementation(async writes=>{
  const d=writes.find((w:any)=>w.Delete).Delete;
  const name=Object.keys(d.ExpressionAttributeNames).find(key=>d.ExpressionAttributeNames[key]===field)!;
  expect(d.ConditionExpression).toContain(name);
  if(field in quote) expect(d.ExpressionAttributeValues[name.replace('#',':')]).toBe(quote[field as keyof typeof quote]);
  else expect(d.ConditionExpression).toContain(`attribute_not_exists(${name})`);
  throw new Error('ConditionalCheckFailed');
 });
 await expect(deleteQuoteAtomically(access() as any,context)).rejects.toThrow('ConditionalCheckFailed');
});
it('fences a package linked after dependency reads',async()=>{
 h.transaction.mockImplementation(async writes=>{expect(writes.find((w:any)=>w.ConditionCheck?.Key.id==='commercial:a').ConditionCheck.ConditionExpression).toBe('attribute_not_exists(id)');throw new Error('Package changed');});
 await expect(deleteQuoteAtomically(access() as any,context)).rejects.toThrow('Package changed');
});
it('preserves native conditions and refuses unauthorized callers before any transaction',async()=>{
 await expect(deleteQuoteAtomically({...access(),admin:false} as any,context)).rejects.toThrow();
 await expect(deleteQuoteAtomically(access() as any,{...context,nativeConditions:[{status:{eq:'DRAFT'}}]})).rejects.toThrow('conditional');
 expect(h.transaction).not.toHaveBeenCalled();
});
it('fences unsigned fee records and refuses newly signed history',async()=>{
 h.fee.mockResolvedValue({id:'fee:q',version:2});await deleteQuoteAtomically(access() as any,context);
 expect(h.transaction.mock.calls[0][0]).toContainEqual({ConditionCheck:{TableName:'Fees',Key:{id:'fee:q'},ConditionExpression:'#v = :v',ExpressionAttributeNames:{'#v':'version'},ExpressionAttributeValues:{':v':2}}});
 h.transaction.mockClear();h.fee.mockResolvedValue({id:'fee:q',version:3,signedAt:'now'});
 await expect(deleteQuoteAtomically(access() as any,context)).rejects.toThrow('history');expect(h.transaction).not.toHaveBeenCalled();
});
