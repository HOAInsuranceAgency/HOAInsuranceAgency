// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({ comparison: vi.fn(), design: vi.fn(), buildings: vi.fn(), priors: vi.fn(), policies:vi.fn(), quotes:vi.fn(), carrier:vi.fn() }));
vi.mock('../../amplify/functions/communications/proposalComparison', () => ({ loadProposalComparison: h.comparison }));
vi.mock('../../amplify/functions/communications/proposalDesign', () => ({ readProposalDesign: h.design }));
vi.mock('../../amplify/functions/communications/data', () => ({ dataClient: async () => ({ models: { Document:{listDocumentByEntityId:async()=>({data:[]})}, AccountRelationship:{listAccountRelationshipByAccountId:async()=>({data:[]})}, Account: {get: async ({id}: {id:string}) => ({data:{
    id, buildings:h.buildings, priorCarriers:h.priors, policies:h.policies, quotes:h.quotes,
  }})}, Carrier:{get:h.carrier} } }) }));
import { proposalFormData } from '../../amplify/functions/communications/proposalFormData';
import { communicationOperationMode } from '../../../shared/apiOperations';

beforeEach(() => {
  vi.clearAllMocks();h.buildings.mockResolvedValue({data:[],nextToken:null});h.carrier.mockResolvedValue({data:{id:'carrier',name:'Carrier'}});
  const base = { carrierName: 'Carrier', lines: ['Property', 'General Liability'], effectiveDate: '2027-02-01', expirationDate: '2028-02-01', billType: 'AGENCY' };
  h.comparison.mockResolvedValue({ source: { account: { id: 'a', name: 'Display name', legalName: 'Legal association', address: '123 Main', city: 'Boston', state: 'MA', notes: 'private notes', fein: 'private identifier' }, quotes: [
    { ...base, id: 'q1', premium: 1000.01, brokerFee: 50, passThroughCharges: [{ id: 'tax', kind: 'TAX', description: 'Tax', amountCents: 1234 }] },
    { ...base, id: 'q2', premium: 2000, brokerFee: 0 },
  ] }, alternatives: [{ id: 'o1', name: 'First', quoteIds: ['q1'] }, { id: 'o2', name: 'Second', quoteIds: ['q2'] }] });
  h.design.mockResolvedValue({ design: { contact: { name: 'Rep', email: 'rep@example.invalid', phone: '555', source: 'ASSIGNED_REP' } } });
  h.policies.mockResolvedValue({data:[],nextToken:null});h.quotes.mockResolvedValue({data:[],nextToken:null});
  h.priors.mockResolvedValue({ data: [], nextToken: null });
});
const read = () => proposalFormData({ accountId: 'a', optionId: 'o1', alternativeOptionIds: ['o1', 'o2'] });
it('projects account data and calculates each alternative separately with fees in cents', async () => {
  const { formData: data } = await read();
  expect(communicationOperationMode('proposalFormData')).toBe('read');
  expect(data.information.firstNamedInsured).toBe('Legal association');
  expect(data.information.mailingAddress).toBeNull();
  expect(data.alternatives.map(a => a.charges.clientTotalCents)).toEqual([106235, 200000]);
  expect(data.alternatives[0].policies[0].charges).toMatchObject({ premiumCents: 100001, brokerFeeCents: 5000, passThroughCents: 1234 });
  expect(JSON.stringify(data)).not.toContain('private');
  expect(data.expiringTotal).toBeNull();
  expect(data.gaps.map(g => g.field)).not.toContain('carrierForms');
});
it('reads all prior-policy pages without treating missing or multi-year premiums as an annual total', async () => {
  h.priors.mockResolvedValueOnce({ data: [{ id: 'old', accountId: 'a', carrierName: 'Old', premium: 900, effectiveDate: '2024-02-01', expirationDate: '2027-02-01', extractionSourceKey: 'private' }], nextToken: 'page2' })
    .mockResolvedValueOnce({ data: [{ id: 'unknown', accountId: 'a', premium: null }], nextToken: null });
  const { formData: data } = await read();
  expect(h.priors.mock.calls[1][0].nextToken).toBe('page2');
  expect(data.expiringCandidates).toHaveLength(2);
  expect(data.expiringCandidates[1].premium).toBeNull();
  expect(data.expiringCandidates[0]).not.toHaveProperty('extractionSourceKey');
  expect(data.expiringTotal).toBeNull();
});
it('fails rather than returning a partial or cross-account comparison', async () => {
  h.priors.mockResolvedValueOnce({ data: [], errors: [{ message: 'read failure' }] });
  await expect(read()).rejects.toThrow('all expiring coverage');
  h.priors.mockResolvedValueOnce({ data: [{ id: 'foreign', accountId: 'b' }] });
  await expect(read()).rejects.toThrow('this account');
});
it('rejects invalid record identifiers before reading proposal data', async () => {
  await expect(proposalFormData({ accountId: '../a', optionId: 'o1' })).rejects.toThrow('valid account');
  expect(h.comparison).not.toHaveBeenCalled();
});

it('offers issued policies as explicit sources and never copies their private fields',async()=>{
 h.policies.mockResolvedValueOnce({data:[{id:'policy',accountId:'a',carrierId:'carrier',updatedAt:'v1',lines:['Property'],premium:900,effectiveDate:'2026-02-01',expirationDate:'2027-02-01',commissionPct:15,notes:'PRIVATE'}],nextToken:null});
 const data=(await read()).formData;
 expect(data.expiringCandidates[0]).toMatchObject({source:'POLICY',id:'policy',carrierName:'Carrier',premium:900});
 expect(JSON.stringify(data)).not.toMatch(/commissionPct|PRIVATE/);expect(data.expiringTotal).toBeNull();
});
it('returns reviewed cents and lets the editor recover from a stale expiring selection',async()=>{
 const {defaultProposalPreparation}=await import('../../../shared/proposalPreparation');const prep=defaultProposalPreparation();
 prep.expiring=[{source:'PRIOR_CARRIER',id:'old',updatedAt:'v1',annualPremium:900.01,scope:'Annual property premium before fees',optionIds:['o1']}];
 h.design.mockResolvedValue({design:{customization:{preparation:prep},contact:{name:'Rep'}}});
 h.priors.mockResolvedValue({data:[{id:'old',accountId:'a',updatedAt:'v1',premium:2700}],nextToken:null});
 expect((await read()).formData.expiringTotal).toBe(90001);
 h.priors.mockResolvedValue({data:[{id:'old',accountId:'a',updatedAt:'v2',premium:3000}],nextToken:null});
 const data=(await read()).formData;expect(data.expiringTotal).toBeNull();expect(data.gaps.some(g=>g.message.includes('changed'))).toBe(true);expect(data.expiringCandidates[0].updatedAt).toBe('v2');
});
it('fails closed for incomplete policy reads and foreign optional candidates',async()=>{
 h.policies.mockResolvedValueOnce({data:[],errors:[{message:'failed'}]});await expect(read()).rejects.toThrow('all expiring policies');
 h.quotes.mockResolvedValueOnce({data:[{id:'foreign',accountId:'b'}],nextToken:null});await expect(read()).rejects.toThrow('this account');
});

it('loads every building page and fails closed on partial or foreign inventory',async()=>{
 h.buildings.mockResolvedValueOnce({data:[{id:'b1',accountId:'a',updatedAt:'v1',label:'Main',notes:'PRIVATE'}],nextToken:'buildings-2'}).mockResolvedValueOnce({data:[{id:'b2',accountId:'a',updatedAt:'v1',individualBuildingValue:0}],nextToken:null});
 const data=(await read()).formData;
 expect(data.buildingCandidates).toHaveLength(2);expect(h.buildings.mock.calls[1][0].nextToken).toBe('buildings-2');
 expect(data.buildingCandidates?.[1].individualBuildingValue).toBe(0);expect(JSON.stringify(data.buildingCandidates)).not.toContain('PRIVATE');
 h.buildings.mockResolvedValueOnce({data:[],errors:[{message:'read failure'}]});await expect(read()).rejects.toThrow('complete building schedule');
 h.buildings.mockResolvedValueOnce({data:[{id:'foreign',accountId:'b',updatedAt:'v1'}]});await expect(read()).rejects.toThrow('this account');
});

it("follows only this account's indexed quote pages, including empty intermediate pages", async () => {
  h.quotes.mockResolvedValueOnce({data:[], nextToken:"account-next"});
  await read();
  expect(h.quotes).toHaveBeenCalledTimes(2);
  expect(h.quotes).toHaveBeenLastCalledWith({nextToken:"account-next", limit:100});
});

it('leaves incomplete alternatives visible but outside the program and marketing summary', async () => {
  const q = {accountId:'a',status:'QUOTED',carrierId:'carrier',premium:800,effectiveDate:'2097-01-01',expirationDate:'2098-01-01'};
  h.quotes.mockResolvedValueOnce({data:[{...q,id:'blank',lines:null},{...q,id:'complete',lines:['Crime']}]});
  const {optionalCandidates} = (await read()).formData;
  expect(optionalCandidates[0]).toMatchObject({id:'blank',lines:[],currentMarket:false});
  expect(optionalCandidates[0]).not.toHaveProperty('quote');
  expect(optionalCandidates[1]).toMatchObject({id:'complete',currentMarket:true,quote:{premium:800,lines:['Crime']}});
  expect(h.carrier).toHaveBeenCalledTimes(1);
});

it('reads only distinct alternative carriers, five at a time, in stable quote order', async () => {
  const offers = Array.from({length:20},(_,i)=>({accountId:'a',status:'QUOTED',id:'a'+i,carrierId:'c'+i%8}));
  h.quotes.mockResolvedValueOnce({data:offers});
  let active=0,peak=0;
  h.carrier.mockImplementation(async ({id})=>{
    peak=Math.max(++active,peak);
    await Promise.resolve();
    active--;
    return {data:{id,name:'Name '+id}};
  });
  const data = (await read()).formData;
  expect(h.carrier).toHaveBeenCalledTimes(8);
  expect(peak).toBe(5);
  expect(data.optionalCandidates.map(q=>q.carrierName)).toEqual(offers.map(q=>'Name '+q.carrierId));
});
