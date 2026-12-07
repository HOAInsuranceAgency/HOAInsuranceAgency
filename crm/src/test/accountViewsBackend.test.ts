// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import { normalizeAccountView, parseSavedAccountViews } from '../../../shared/accountViews';
const store=vi.hoisted(()=>({get:vi.fn(),commit:vi.fn(),put:vi.fn((record)=>record),row:vi.fn((kind,id,data)=>({kind,id,data,version:1}))}));
vi.mock('../../amplify/functions/communications/store',()=>store);
import { accountViewsOperation } from '../../amplify/functions/communications/accountViews';
beforeEach(()=>{vi.clearAllMocks();store.get.mockResolvedValue(undefined);});
it('always keys views to server identity and role, ignoring submitted user IDs',async()=>{
  await accountViewsOperation('accountViews',{stage:'LEAD',userId:'other',role:'OWNER'},'real-user','PRODUCER',false);
  expect(store.get).toHaveBeenCalledWith('account-views:real-user:PRODUCER:LEAD');
});
it('rejects stale saves without overwriting another device',async()=>{
  store.get.mockResolvedValue({version:3,data:{views:[]}});
  await expect(accountViewsOperation('saveAccountViews',{stage:'LEAD',version:2,views:[]},'real-user','PRODUCER',false)).rejects.toThrow('another device');
  expect(store.commit).not.toHaveBeenCalled();
});
it('projects only allowed preferences and keeps the identifying name column',()=>{
  const views=parseSavedAccountViews([{id:'v1',name:'My MA leads',view:{state:'MA',salesperson:'other',columns:['tiv','salesperson','private','tiv'],secret:'discard'}}],'LEAD',false);
  expect(views[0].view).toEqual({...normalizeAccountView({},'LEAD',false),state:'MA',sortKey:'name',columns:['name','tiv']});
});
it('rejects duplicate names and unbounded view lists',()=>{
  expect(()=>parseSavedAccountViews([{id:'a',name:'Same',view:{}},{id:'b',name:'same',view:{}}],'LEAD',true)).toThrow('unique');
  expect(()=>parseSavedAccountViews(Array(21).fill({}),'LEAD',true)).toThrow('20');
});

it.each(['ADMIN','PRODUCER','STAFF'])('isolates each verified %s role and account stage', async role => {
  for (const actor of ['alice','bob']) for (const stage of ['LEAD','CLIENT']) {
    await accountViewsOperation('accountViews',{stage,userId:'victim',role:'OWNER'},actor,role,role==='ADMIN');
    expect(store.get).toHaveBeenLastCalledWith(`account-views:${actor}:${role}:${stage}`);
  }
});
it('saves only normalized preferences through the conditional write',async()=>{
  const previous={version:3,data:{views:[]}};
  store.get.mockResolvedValue(previous);
  const result=await accountViewsOperation('saveAccountViews',{stage:'LEAD',version:3,views:[{id:'mine',name:'  Renewals  ',view:{columns:['name','units'],sortKey:'units',dir:'desc',accountRows:[{secret:'discard'}]}}]},'alice','PRODUCER',false);
  expect(store.row).toHaveBeenCalledWith('ACCOUNT_VIEWS','account-views:alice:PRODUCER:LEAD',{views:[{id:'mine',name:'Renewals',view:{...normalizeAccountView({},'LEAD',false),columns:['name','units'],sortKey:'units',dir:'desc'}}]},{previous});
  expect(store.put).toHaveBeenCalledWith(expect.objectContaining({kind:'ACCOUNT_VIEWS'}),previous);
  expect(store.commit).toHaveBeenCalledTimes(1);
  expect(result.views[0].name).toBe('Renewals');
});
it('does not hide a storage conflict or accept an unsupported stage',async()=>{
  store.commit.mockRejectedValueOnce(new Error('Conditional conflict'));
  await expect(accountViewsOperation('saveAccountViews',{stage:'LEAD',version:0,views:[]},'alice','PRODUCER',false)).rejects.toThrow('Conditional conflict');
  store.get.mockClear();
  await expect(accountViewsOperation('accountViews',{stage:'PAYROLL'},'alice','PRODUCER',false)).rejects.toThrow('leads or clients');
  expect(store.get).not.toHaveBeenCalled();
});
