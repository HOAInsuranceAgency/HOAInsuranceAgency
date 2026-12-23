// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({ rows: new Map<string, any>(), models: {} as Record<string, any>, ready: vi.fn(), confirmed: vi.fn(), account: vi.fn() }));
vi.mock('../../amplify/functions/communications/store', () => ({ get: async (id: string) => h.rows.get(id) }));
vi.mock('../../amplify/functions/communications/data', () => ({ dataClient: async () => ({ models: h.models }) }));
vi.mock('../../amplify/functions/communications/workflow', () => ({ accountRows: async (accountId: string, kind: string) => [...h.rows.values()].filter(r => r.kind === kind && r.data.accountId === accountId) }));
vi.mock('../../amplify/functions/communications/bindingWorkflow', () => ({ verifiedBindingProposal: h.ready, confirmedBindingChecks: h.confirmed }));
vi.mock('../../amplify/functions/communications/businessDeliverySources', () => ({ deliveryAccount: h.account, deliveryId: (id: string) => id }));
vi.mock('../../amplify/functions/proposal-client/store', () => ({ proposalKey: (id: string) => `proposal:${id}` }));
import { handoffResources, packageProgress } from '../../amplify/functions/communications/salesProgress';
beforeEach(() => {
  vi.clearAllMocks(); h.rows.clear(); h.ready.mockResolvedValue({}); h.confirmed.mockResolvedValue({}); h.account.mockResolvedValue({ id: 'a' });
  for (const name of ['Policy', 'Quote', 'Invoice', 'InvoiceLine']) h.models[name] = { list: vi.fn().mockResolvedValue({ data: [] }) };
  h.models.Account = { get:vi.fn(async ({id})=>({data:{id,quotes:h.models.Quote.list,policies:h.models.Policy.list,invoices:async (args:unknown)=>{
    const page=await h.models.Invoice.list(args);
    return {...page,data:page.data.map((invoice:any)=>({...invoice,lines:(options:unknown)=>h.models.InvoiceLine.list(invoice.id,options)}))};
  }}})) };
  h.models.Carrier = { get: vi.fn().mockImplementation(async ({id}) => ({data:{id,name:'Harbor Mutual'}})) };
  h.models.Document = { listDocumentByEntityId: vi.fn().mockResolvedValue({ data: [] }) };
  h.rows.set('commercial:a', { data: { accountId: 'a', requiredLines: ['Property','Liability'], selectedOptionId: 'o', options: [{ id: 'o', name: 'Package A', quoteIds: ['q1', 'q2'] }] } });
  h.models.Quote.list.mockResolvedValue({ data: [{ id: 'q1', carrierId: 'c1', accountId: 'a', status: 'QUOTED', lines: ['Property'] }, { id: 'q2', accountId: 'a', status: 'QUOTED', lines: ['Liability'] }] });
});
function proposal() {
  h.rows.set('proposal-current:a:o', { data: { proposalId: 'pr' } });
  const data = { optionId: 'o', snapshot: { id: 'pr', accountId: 'a', sourceFingerprint: 'terms', options: [{ id: 'optional', quoteId: 'q3' }] }, signatures: [] as any[] };
  h.rows.set('proposal:pr', { data }); return data;
}
it('distinguishes partial binding, outstanding tasks, and a carrier still awaiting authorization', async () => {
  h.models.Policy.list.mockResolvedValue({ data: [{ id: 'p1', quoteId: 'q1', accountId: 'a', policyNumber: 'P-1' }] });
  h.rows.set('handoff:p1', { kind: 'POLICY_HANDOFF', data: { accountId: 'a', policyId: 'p1', tasks: [{ status: 'DONE' }, { status: 'OPEN' }] } });
  const result = await packageProgress({ accountId: 'a', optionId: 'o' });
  expect(result.items).toMatchObject([{ stage: 'HANDOFF', policyId: 'p1', outstanding: 1, carrierName: 'Harbor Mutual' }, { stage: 'AUTHORIZATION' }]);
});
it('includes selected optional offers and rechecks current authorization for every unbound carrier', async () => {
  proposal().signatures.push({ intent: 'BINDING_AUTHORIZATION', decision: { elections: [{ optionId: 'optional', choice: 'SELECT' }] } });
  h.models.Quote.list.mockResolvedValue({ data: ['q1', 'q2', 'q3'].map(id => ({ id, accountId: 'a', status: 'QUOTED', lines: ['Property'] })) });
  h.rows.set('binding:q1', { data: { accountId: 'a', proposalId: 'pr', sourceFingerprint: 'terms', state: 'REQUESTED', followUpAt: '2027-02-02T22:00:00Z' } });
  h.rows.set('binding:q2', { data: { accountId: 'a', proposalId: 'pr', sourceFingerprint: 'terms', state: 'CONFIRMED' } });
  h.ready.mockImplementation(async (_a, q) => { if (q === 'q3') throw new Error('Second signer still required.'); });
  const result = await packageProgress({ accountId: 'a', optionId: 'o' });
  expect(result.items).toMatchObject([{ stage: 'CONFIRMATION' }, { stage: 'POLICY' }, { optional: true, stage: 'AUTHORIZATION', detail: 'Second signer still required.' }]);
  expect(h.confirmed).toHaveBeenCalledWith('a', 'q2');
});
it('does not treat an old carrier request or stale confirmation as current authorization', async () => {
  proposal(); h.rows.set('binding:q1', { data: { accountId: 'a', proposalId: 'old', sourceFingerprint: 'old', state: 'REQUESTED' } });
  h.rows.set('binding:q2', { data: { accountId: 'a', state: 'CONFIRMED' } }); h.confirmed.mockRejectedValue(new Error('Terms changed.'));
  expect((await packageProgress({ accountId: 'a', optionId: 'o' })).items).toMatchObject([{ stage: 'REQUEST' }, { stage: 'AUTHORIZATION', detail: 'Terms changed.' }]);
});
it('keeps an unchosen alternative separate from the selected policy and additions',async()=>{
  const p=proposal();
  p.signatures.push({intent:'BINDING_AUTHORIZATION',decision:{packageId:'alternative',elections:[{optionId:'optional',choice:'SELECT'}]}});
  Object.assign(p,{alternatives:[{id:'alternative',quoteIds:['other']}]});
  h.rows.get('commercial:a').data.selectedOptionId='alternative';
  const result=await packageProgress({accountId:'a',optionId:'o'});
  expect(result.selected).toBe(false);
  expect(result.items.map(i=>i.quoteId)).toEqual(['q1','q2']);
});
it('rejects an unavailable package and checks the account before reading records', async () => {
  await expect(packageProgress({ accountId: 'a', optionId: 'elsewhere' })).rejects.toThrow('current package');
  h.account.mockRejectedValue(new Error('Account unavailable'));
  await expect(handoffResources({ accountId: 'other' })).rejects.toThrow('Account unavailable');
  expect(h.models.Invoice.list).not.toHaveBeenCalled();
});
it('matches pre-bind and grouped invoice anchors without exposing another account or private storage fields', async () => {
  h.models.Policy.list.mockResolvedValue({ data: [{ id: 'p1', quoteId: 'q1', accountId: 'a' }, { id: 'p2', accountId: 'a' }] });
  h.models.Document.listDocumentByEntityId.mockResolvedValue({ data: [
    { id: 'd1', entityType: 'ACCOUNT', entityId: 'a', quoteId: 'q1', name: 'Binder.pdf', s3Key: 'private', deliveredAt: '2027-01-02T12:00:00Z' },
    { id: 'd2', entityType: 'ACCOUNT', entityId: 'elsewhere', policyId: 'p1', name: 'Foreign.pdf' },
  ] });
  h.models.Invoice.list.mockResolvedValueOnce({ data: [{ id: 'pre', accountId: 'a', quoteId: 'q1', status: 'SENT', stripePaymentIntentId: 'pi' }], nextToken: 'page2' }).mockResolvedValueOnce({ data: [
    { id: 'group', accountId: 'a', status: 'PAID', policyId: 'p1', groupedPolicyIds: ['p1', 'p2'] },
    { id: 'foreign', accountId: 'b', status: 'PAID', policyId: 'p1' },
    { id: 'line-only', accountId: 'a', status: 'SENT' },
  ] });
  h.models.InvoiceLine.list.mockResolvedValue({ data: [{ invoiceId: 'line-only', accountId: 'a', policyId: 'p2' }] });
  const result = await handoffResources({ accountId: 'a' });
  expect(result.policies[0].invoices).toMatchObject([{ id: 'pre', status: 'PAYMENT_FAILED', shared: false }, { id: 'group', status: 'PAID', shared: true }]);
  expect(result.policies[1].invoices.map(i => i.id)).toEqual(['group', 'line-only']);
  expect(result.policies[0].documents.map(d => d.id)).toEqual(['d1']); expect(JSON.stringify(result)).not.toContain('private'); expect(JSON.stringify(result)).not.toContain('foreign');
  expect(h.models.Invoice.list).toHaveBeenCalledTimes(2);
  expect(h.models.Account.get).toHaveBeenCalledWith({id:'a'});
  expect(h.models.Invoice.list).toHaveBeenLastCalledWith({nextToken:'page2'});
  expect(h.models.InvoiceLine.list.mock.calls.map(([id]:string[])=>id)).toEqual(['pre','group','line-only']);
});
it('does not report missing invoices when a paginated billing read fails', async () => {
  h.models.Invoice.list.mockResolvedValue({ data: [], errors: [{ message: 'Unavailable' }] });
  await expect(handoffResources({ accountId: 'a' })).rejects.toThrow('billing status');
});

it('keeps a completed task list in handoff while a final policy number still needs review',async()=>{
 h.models.Policy.list.mockResolvedValue({data:[{id:'p1',quoteId:'q1',accountId:'a'}]});
 h.rows.set('handoff:p1',{kind:'POLICY_HANDOFF',data:{accountId:'a',policyId:'p1',tasks:[{status:'DONE'}],policyNumberChange:{status:'PENDING'}}});
 expect((await packageProgress({accountId:'a',optionId:'o'})).items[0]).toMatchObject({stage:'HANDOFF',outstanding:0,detail:'Final policy number awaiting review.'});
});

it('does not hide a missing package quote behind the completed handoff of the other carrier',async()=>{
 h.models.Quote.list.mockResolvedValue({data:[{id:'q1',accountId:'a',status:'BOUND',carrierId:'c1',lines:['Property'],premium:1000,effectiveDate:'2099-01-01',expirationDate:'2100-01-01'}]});
 h.models.Policy.list.mockResolvedValue({data:[{id:'p1',accountId:'a',quoteId:'q1'}]});
 h.rows.set('handoff:p1',{kind:'POLICY_HANDOFF',data:{accountId:'a',policyId:'p1',tasks:[{status:'DONE'}]}});
 const result=await packageProgress({accountId:'a',optionId:'o'});
 expect(result.items).toMatchObject([{stage:'COMPLETE'},{stage:'REVIEW'}]);
 expect(result.coverageProblems).toEqual(expect.arrayContaining(['A quote is missing','Missing Liability']));
});

it('fails closed when the next page of a linked invoice cannot be read',async()=>{
  h.models.Invoice.list.mockResolvedValue({data:[{id:'one',accountId:'a',status:'PAID'}]});
  h.models.InvoiceLine.list.mockResolvedValueOnce({data:[],nextToken:'next-line'})
    .mockResolvedValueOnce({data:[],errors:[{message:'Unavailable'}]});
  await expect(handoffResources({accountId:'a'})).rejects.toThrow('shared invoices');
  expect(h.models.InvoiceLine.list).toHaveBeenLastCalledWith('one',{nextToken:'next-line'});
});

it('reads long invoice histories and a legacy shared charge on the final invoice',async()=>{
  const bills=Array.from({length:125},(_,n)=>({id:'i'+n,accountId:'a',status:'PAID'}));
  h.models.Invoice.list.mockResolvedValueOnce({data:bills.slice(0,100),nextToken:'more'})
    .mockResolvedValueOnce({data:bills.slice(100)});
  h.models.Policy.list.mockResolvedValue({data:[{id:'p',accountId:'a'}]});
  h.models.InvoiceLine.list.mockImplementation(async (id:string)=>({data:id==='i124'?
    [{invoiceId:id,policyId:'p'}]:[{accountId:'other',invoiceId:id,policyId:'p'}]}));
  const result=await handoffResources({accountId:'a'});
  expect(h.models.InvoiceLine.list).toHaveBeenCalledTimes(125);
  expect(result.policies[0].invoices).toMatchObject([{id:'i124'}]);
});

it('pages account connections for progress and handoff without scanning unrelated quotes or policies', async () => {
  const quotes = vi.fn().mockResolvedValueOnce({ data: [], nextToken: 'q-page' })
    .mockResolvedValue({ data: [{ id: 'q1', accountId: 'a', status: 'QUOTED' }] });
  const policies = vi.fn().mockResolvedValueOnce({ data: [], nextToken: 'p-page' })
    .mockResolvedValue({ data: [{ id: 'p1', accountId: 'a', quoteId: 'q1' }] });
  h.models.Account.get.mockResolvedValue({ data: { id: 'a', policies, quotes, invoices: h.models.Invoice.list } });
  const progress = await packageProgress({accountId:'a', optionId:'o'});
  expect(progress.items[0].policyId).toBe('p1');
  expect(quotes).toHaveBeenLastCalledWith({nextToken:'q-page',limit:100});
  expect(policies).toHaveBeenLastCalledWith({nextToken:'p-page',limit:100});
  expect((await handoffResources({accountId:'a'})).policies[0].policyId).toBe('p1');
  expect(h.models.Quote.list).not.toHaveBeenCalled();
  expect(h.models.Policy.list).not.toHaveBeenCalled();
});
