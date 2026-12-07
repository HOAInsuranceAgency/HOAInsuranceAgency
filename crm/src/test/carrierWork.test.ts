// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({ get: vi.fn(), commit: vi.fn(), account: vi.fn(), carrier: vi.fn(), query: vi.fn() }));
vi.mock('../../amplify/functions/communications/store', async original => ({
  ...await original<typeof import('../../amplify/functions/communications/store')>(), get: h.get, commit: h.commit, db: { send: h.query },
}));
vi.mock('../../amplify/functions/communications/data', () => ({ dataClient: async () => ({models: {Account: {get:h.account}, Carrier: {get:h.carrier}}}) }));
import { carrierWorkOperation } from '../../amplify/functions/communications/carrierWork';
afterEach(() => vi.unstubAllEnvs());
const input = { accountId: 'a', carrierId: 'market', action: 'add', version: 0 };
beforeEach(() => {
  vi.clearAllMocks(); vi.stubEnv('COMMUNICATION_TABLE', 'communication'); vi.stubEnv('ACTIVITY_TABLE', 'activity');
  vi.stubEnv('CARRIER_LOSS_TABLE', 'losses'); vi.stubEnv('CARRIER_LOSS_ACCOUNT_INDEX', 'byAccount');
  h.query.mockReset().mockResolvedValue({Items:[]});
  h.get.mockResolvedValue(undefined); h.commit.mockResolvedValue(undefined);
  h.account.mockResolvedValue({data:{id:'a'}}); h.carrier.mockResolvedValue({data:{id:'market',appointed:true}});
});
it('reads an empty shortlist without writing or contacting any provider', async () => {
  expect(await carrierWorkOperation('carrierWork',{accountId:'a'},'rep')).toEqual({work:{accountId:'a',version:0,entries:[]},losses:[]});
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
  vi.stubEnv('CARRIER_LOSS_TABLE', 'losses'); vi.stubEnv('CARRIER_LOSS_ACCOUNT_INDEX', 'byAccount');
  h.query.mockReset().mockResolvedValue({Items:[]});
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

it('queries only the account loss partition through every page and returns only matching facts', async () => {
  const cursor={accountId:'a',id:'loss-1'};
  h.query.mockResolvedValueOnce({Items:[{accountId:'a',dateOfLoss:'2026-01-01',amountPaid:500,notes:'private detail'}],LastEvaluatedKey:cursor})
    .mockResolvedValueOnce({Items:[{accountId:'a',dateOfLoss:'2025-01-01',amountReserved:250}]});
  const result=await carrierWorkOperation('carrierWork',{accountId:'a'},'rep');
  expect(result.losses).toEqual([{dateOfLoss:'2026-01-01',amountPaid:500},{dateOfLoss:'2025-01-01',amountReserved:250}]);
  expect(h.query).toHaveBeenCalledTimes(2);
  for (const [command] of h.query.mock.calls) {
    expect(command.constructor.name).toBe('QueryCommand');
    expect(command.input).toMatchObject({TableName:'losses',IndexName:'byAccount',KeyConditionExpression:'accountId = :account',ExpressionAttributeValues:{':account':'a'},ProjectionExpression:'accountId, dateOfLoss, amountPaid, amountReserved'});
    expect(command.input).not.toHaveProperty('FilterExpression');
  }
  expect(h.query.mock.calls[1][0].input.ExclusiveStartKey).toEqual(cursor);
  expect(h.commit).not.toHaveBeenCalled();
});
it('fails closed on missing loss configuration, crossed accounts, failed pages and cursor cycles', async () => {
  vi.stubEnv('CARRIER_LOSS_ACCOUNT_INDEX','');
  await expect(carrierWorkOperation('carrierWork',{accountId:'a'},'rep')).rejects.toThrow('not configured');
  expect(h.query).not.toHaveBeenCalled();
  vi.stubEnv('CARRIER_LOSS_ACCOUNT_INDEX','byAccount');
  h.query.mockResolvedValueOnce({Items:[{accountId:'other'}]});
  await expect(carrierWorkOperation('carrierWork',{accountId:'a'},'rep')).rejects.toThrow('verify');
  h.query.mockResolvedValueOnce({Items:[],LastEvaluatedKey:{id:'next'}}).mockRejectedValueOnce(new Error('Loss lookup failed'));
  await expect(carrierWorkOperation('carrierWork',{accountId:'a'},'rep')).rejects.toThrow('Loss lookup failed');
  h.query.mockResolvedValue({Items:[],LastEvaluatedKey:{id:'repeated'}});
  await expect(carrierWorkOperation('carrierWork',{accountId:'a'},'rep')).rejects.toThrow('complete account loss history');
});
it('rejects an over-budget loss history instead of returning a partial assessment', async () => {
  let page=0;
  h.query.mockImplementation(async()=>({Items:[],LastEvaluatedKey:{id:String(++page)}}));
  await expect(carrierWorkOperation('carrierWork',{accountId:'a'},'rep')).rejects.toThrow('complete account loss history');
  expect(h.query).toHaveBeenCalledTimes(20);
});
