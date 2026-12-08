import {afterEach,beforeEach,it,expect,vi} from 'vitest';
const h=vi.hoisted(()=>({models:vi.fn(),query:vi.fn(),get:vi.fn(),documents:vi.fn()}));
vi.mock('../../amplify/functions/broker-fees/store',()=>({accountModels:h.models,db:{send:h.documents},modelTable:()=> 'Documents'}));
vi.mock('../../amplify/functions/communications/store',()=>({query:h.query}));
import {assertQuoteDeletion} from '../../amplify/functions/crm-access/quote-deletion';
const quote={id:'q',accountId:'a',status:'QUOTED'};
beforeEach(()=>{vi.resetAllMocks();vi.stubEnv('ACCESS_INDEXES',JSON.stringify({'Document.entityId':'documentsByEntity'}));h.documents.mockResolvedValue({Items:[]});h.models.mockResolvedValue([]);h.query.mockResolvedValue({items:[]});h.get.mockResolvedValue(undefined);});
afterEach(()=>vi.unstubAllEnvs());
it('allows an unused quote only after checking references',async()=>{await expect(assertQuoteDeletion(quote,h.get)).resolves.toBeUndefined();expect(h.models).toHaveBeenCalledTimes(3);expect(h.query).toHaveBeenCalled();});
it.each(['BOUND','PRESENTED'])('retains %s quotes',async status=>{await expect(assertQuoteDeletion({...quote,status},h.get)).rejects.toThrow();});
it('protects a quote appearing in an optional published offer',async()=>{h.query.mockResolvedValue({items:[{data:{quotes:[],optionalQuotes:[{id:'q'}]}}]});await expect(assertQuoteDeletion(quote,h.get)).rejects.toThrow('proposal');});
it('protects package references and financial records',async()=>{
 h.get.mockResolvedValue({data:{options:[{quoteIds:['q']}]}});await expect(assertQuoteDeletion(quote,h.get)).rejects.toThrow();
 h.get.mockResolvedValue(undefined);h.models.mockImplementation(async model=>model==='Invoice'?[{quoteId:'q'}]:[]);await expect(assertQuoteDeletion(quote,h.get)).rejects.toThrow('billing');
});
it('does not delete when history cannot be read completely',async()=>{h.query.mockRejectedValue(new Error('Unavailable'));await expect(assertQuoteDeletion(quote,h.get)).rejects.toThrow();});
it('protects alternative quote IDs retained in a published comparison',async()=>{h.query.mockResolvedValue({items:[{data:{alternatives:[{quoteIds:['q']}]}}]});await expect(assertQuoteDeletion(quote,h.get)).rejects.toThrow('proposal');});
it.each([
 {entityType:'ACCOUNT',entityId:'a',quoteId:'q'},
 {entityType:'ACCOUNT',entityId:'a',quoteIds:['other','q']},
 {entityType:'QUOTE',entityId:'q'},
])('protects linked documents on the server: %j',async doc=>{h.documents.mockResolvedValue({Items:[doc]});await expect(assertQuoteDeletion(quote,h.get)).rejects.toThrow('linked documents');});
it('checks every document page using the configured account index',async()=>{
 h.documents.mockImplementation(async command=>command.input.ExpressionAttributeValues[':entity']==='a' ? command.input.ExclusiveStartKey ? {Items:[{entityType:'ACCOUNT',entityId:'a',quoteIds:['q']}]} : {Items:[],LastEvaluatedKey:{id:'next'}} : {Items:[]});
 await expect(assertQuoteDeletion(quote,h.get)).rejects.toThrow('linked documents');
 expect(h.documents.mock.calls.every(([command])=>command.input.IndexName==='documentsByEntity')).toBe(true);
 expect(h.documents).toHaveBeenCalledTimes(3);
});
it('fails closed when the document index or complete read is unavailable',async()=>{
 vi.stubEnv('ACCESS_INDEXES','{}');await expect(assertQuoteDeletion(quote,h.get)).rejects.toThrow('linked quote documents');
 vi.stubEnv('ACCESS_INDEXES',JSON.stringify({'Document.entityId':'documentsByEntity'}));
 h.documents.mockRejectedValue(new Error('Unavailable'));await expect(assertQuoteDeletion(quote,h.get)).rejects.toThrow('Unavailable');
});
it('ignores documents attached to other quotes on the same account',async()=>{h.documents.mockResolvedValue({Items:[{entityType:'ACCOUNT',entityId:'a',quoteIds:['other']} ]});await expect(assertQuoteDeletion(quote,h.get)).resolves.toBeUndefined();});
