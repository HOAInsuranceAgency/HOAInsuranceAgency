// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({ get: vi.fn(), commit: vi.fn(), account: vi.fn(), carrier: vi.fn() }));
vi.mock('../../amplify/functions/communications/store', async original => ({
  ...await original<typeof import('../../amplify/functions/communications/store')>(), get: h.get, commit: h.commit,
}));
vi.mock('../../amplify/functions/communications/data', () => ({ dataClient: async () => ({models: {Account: {get:h.account}, Carrier: {get:h.carrier}}}) }));
import { carrierWorkOperation } from '../../amplify/functions/communications/carrierWork';
afterEach(() => vi.unstubAllEnvs());
const input = { accountId: 'a', carrierId: 'market', action: 'add', version: 0 };
beforeEach(() => {
  vi.clearAllMocks(); vi.stubEnv('COMMUNICATION_TABLE', 'communication'); vi.stubEnv('ACTIVITY_TABLE', 'activity');
  h.get.mockResolvedValue(undefined); h.commit.mockResolvedValue(undefined);
  h.account.mockResolvedValue({data:{id:'a'}}); h.carrier.mockResolvedValue({data:{id:'market',appointed:true}});
});
it('reads an empty shortlist without writing or contacting any provider', async () => {
  expect(await carrierWorkOperation('carrierWork',{accountId:'a'},'rep')).toEqual({work:{accountId:'a',version:0,entries:[]}});
  expect(h.commit).not.toHaveBeenCalled(); expect(h.carrier).not.toHaveBeenCalled();
});
it('adds once with actor/time and an atomic version condition plus audit', async () => {
  const result=await carrierWorkOperation('updateCarrierWork',input,'rep');
  expect(result.work).toMatchObject({accountId:'a',version:1,entries:[{carrierId:'market',addedBy:'rep',addedAt:expect.any(String)}]});
  const writes=h.commit.mock.calls[0][0];
  expect(writes).toHaveLength(2);
  expect(writes[0].Put).toMatchObject({Item:{id:'carrier-work:a',accountId:'a',kind:'CARRIER_WORK'},ConditionExpression:'attribute_not_exists(id)'});
  h.get.mockResolvedValue({version:1,data:{entries:result.work.entries}});
  h.commit.mockClear();
  expect((await carrierWorkOperation('updateCarrierWork',{...input,version:1},'rep')).work.version).toBe(1);
  expect(h.commit).not.toHaveBeenCalled();
});
it('removes a carrier even if its appointment has ended and checks the old version atomically', async () => {
  h.get.mockResolvedValue({version:4,data:{entries:[{carrierId:'market',addedAt:'2026-12-01',addedBy:'rep'}]}});
  expect((await carrierWorkOperation('updateCarrierWork',{...input,action:'remove',version:4},'rep')).work.entries).toEqual([]);
  expect(h.carrier).not.toHaveBeenCalled();
  expect(h.commit.mock.calls[0][0][0].Put).toMatchObject({ConditionExpression:'#v = :v',ExpressionAttributeValues:{':v':4}});
});
it('rejects stale edits and surfaces a competing transaction failure without reporting success', async () => {
  h.get.mockResolvedValue({version:1,data:{entries:[]}});
  await expect(carrierWorkOperation('updateCarrierWork',input,'rep')).rejects.toThrow('changed');
  expect(h.commit).not.toHaveBeenCalled();
  h.get.mockResolvedValue(undefined); h.commit.mockRejectedValue(new Error('Refresh before saving'));
  await expect(carrierWorkOperation('updateCarrierWork',input,'rep')).rejects.toThrow('Refresh');
});
it('rejects unappointed, unavailable and malformed choices without a write', async () => {
  h.carrier.mockResolvedValue({data:{appointed:false}});
  await expect(carrierWorkOperation('updateCarrierWork',input,'rep')).rejects.toThrow('appointed');
  h.account.mockResolvedValue({errors:[{message:'denied'}],data:{id:'a'}});
  await expect(carrierWorkOperation('updateCarrierWork',input,'rep')).rejects.toThrow('account');
  await expect(carrierWorkOperation('updateCarrierWork',{...input,action:'send'},'rep')).rejects.toThrow('action');
  await expect(carrierWorkOperation('carrierWork',{accountId:'../a'},'rep')).rejects.toThrow('account');
  expect(h.commit).not.toHaveBeenCalled();
});
it('bounds the shortlist and never silently drops an existing carrier', async () => {
  h.get.mockResolvedValue({version:1,data:{entries:Array.from({length:50},(_,i)=>({carrierId:`market-${i}`,addedAt:'date',addedBy:'rep'}))}});
  await expect(carrierWorkOperation('updateCarrierWork',{...input,version:1},'rep')).rejects.toThrow('50');
  expect(h.commit).not.toHaveBeenCalled();
});
