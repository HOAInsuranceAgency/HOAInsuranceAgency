// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({ get: vi.fn(), commit: vi.fn(), profiles: vi.fn() }));
vi.mock('../../amplify/functions/communications/store', async original => ({ ...await original<typeof import('../../amplify/functions/communications/store')>(), get: h.get, commit: h.commit }));
vi.mock('../../amplify/functions/communications/data', () => ({ dataClient: async () => ({ models: { UserProfile: { listUserProfileByUserId: h.profiles } } }) }));
vi.mock('../../amplify/functions/communications/businessDeliverySources', () => ({ deliveryId: (v: string) => v, deliveryAccount: async () => ({ id: 'a' }) }));
import { readProposalDesign, proposalDesignOperation } from '../../amplify/functions/communications/proposalDesign';
import { DEFAULT_PROPOSAL_TEMPLATE } from '../../../shared/proposalDesign';
const custom = { personalMessage: '', sections: ['nextSteps'], contactOverride: { name: 'Backup Rep', email: 'backup@example.invalid', phone: '508-233-2261', reason: 'Vacation cover' } };
let enabled = true;
beforeEach(() => {
  vi.clearAllMocks(); enabled = true; process.env.COMMUNICATION_TABLE = 'Communication'; process.env.USER_PROFILE_TABLE = 'UserProfile'; process.env.ACTIVITY_TABLE = 'Activity';
  h.profiles.mockResolvedValue({ data: [{ firstName: 'Assigned', lastName: 'Rep', email: 'assigned@example.invalid' }] });
  h.get.mockImplementation(async id => id === 'proposal-template:published' ? { id, version: 3, data: { template: { ...DEFAULT_PROPOSAL_TEMPLATE, allowContactOverride: enabled } } } : id.startsWith('proposal-design:') ? { id, version: 2, data: { customization: custom } } : id === 'workflow:a' ? { id, version: 1, data: { salespersonId: 'rep' } } : undefined);
});
it('restores assigned rep contact when administrators withdraw override permission', async () => {
  expect((await readProposalDesign('a', 'option')).design.contact).toMatchObject({ name: 'Backup Rep', source: 'OVERRIDE' });
  enabled = false;
  const result = await readProposalDesign('a', 'option');
  expect(result.design.contact).toMatchObject({ name: 'Assigned Rep', source: 'ASSIGNED_REP' });
  expect(result.design.customization.contactOverride).toBeUndefined();
});
it('rejects stale or unpermitted contact changes before saving', async () => {
  const input = { accountId: 'a', optionId: 'option', customization: custom, version: 2, templateVersion: 3 };
  await expect(proposalDesignOperation('saveProposalDesign', { ...input, templateVersion: 2 }, 'rep')).rejects.toThrow('changed');
  enabled = false;
  await expect(proposalDesignOperation('saveProposalDesign', input, 'rep')).rejects.toThrow('disabled');
  expect(h.commit).not.toHaveBeenCalled();
});
it('records override reasons internally and fences the published template version', async () => {
  const saved = await proposalDesignOperation('saveProposalDesign', { accountId: 'a', optionId: 'option', customization: custom, version: 2, templateVersion: 3 }, 'rep');
  expect(saved.design?.contact).toMatchObject({ source: 'OVERRIDE', name: 'Backup Rep' });
  const writes = h.commit.mock.calls[0][0];
  expect(writes.some((w: any) => w.ConditionCheck?.Key.id === 'proposal-template:published')).toBe(true);
  expect(writes.find((w: any) => w.Put?.TableName === 'Activity').Put.Item.changes).toContain('Vacation cover');
  expect(saved.design?.contact).not.toHaveProperty('reason');
});

it('requires a new saved choice when an administrator withdraws a selected content template',async()=>{
 const original=h.get.getMockImplementation()!;
 h.get.mockImplementation(async id=>{const value=await original(id);if(id.startsWith('proposal-design:'))value.data.customization={...custom,contentTemplateId:'withdrawn'};return value;});
 const result=await readProposalDesign('a','option');expect(result.design.contentTemplateUnavailable).toBe(true);expect(result.design.customization.contentTemplateId).toBeUndefined();
 const saved=await proposalDesignOperation('saveProposalDesign',{accountId:'a',optionId:'option',version:2,templateVersion:3,customization:custom},'rep');
 expect(saved.design?.contentTemplateUnavailable).toBe(false);
});

it('keeps reviewed proposal inputs when loading and saving a versioned design',async()=>{
 const {defaultProposalPreparation}=await import('../../../shared/proposalPreparation');
 const preparation=defaultProposalPreparation();preparation.mailing={mode:'PROPERTY'};
 const original=h.get.getMockImplementation()!;
 h.get.mockImplementation(async id=>{const result=await original(id);if(id.startsWith('proposal-design:'))result.data.customization={...custom,preparation};return result;});
 expect((await readProposalDesign('a','option')).design.customization.preparation).toEqual(preparation);
 const saved=await proposalDesignOperation('saveProposalDesign',{accountId:'a',optionId:'option',version:2,templateVersion:3,customization:{...custom,preparation}},'rep');
 expect(saved.design?.customization.preparation).toEqual(preparation);
});

it('reserves agency template reads and publishing for administrators and prevents stale publishing',async()=>{
  const {proposalTemplateOperation:act}=await import('../../amplify/functions/communications/proposalDesign');
  const update={version:3,template:DEFAULT_PROPOSAL_TEMPLATE};
  for(const op of ['proposalTemplate','publishProposalTemplate']){
    await expect(act(op,update,'rep',false)).rejects.toThrow(/administrators/);
  }
  await expect(act('publishProposalTemplate',{...update,version:2},'admin',true)).rejects.toThrow(/changed/);
  expect(h.commit).not.toHaveBeenCalled();
  expect((await act('proposalTemplate',{},'admin',true)).version).toBe(3);
  expect((await act('publishProposalTemplate',update,'admin',true)).version).toBe(4);
  expect(h.commit.mock.calls[0][0]).toHaveLength(2);
});

it('checks the reviewed underlying assignment even when a saved override masks a reassignment',async()=>{
  const before=(await readProposalDesign('a','option')).design;
  h.profiles.mockResolvedValue({data:[{id:'profile-2',firstName:'Taylor',lastName:'Brooks',email:'taylor@example.invalid',updatedAt:'v2'}]});
  const input={accountId:'a',optionId:'option',version:2,templateVersion:3,customization:custom,reviewedContact:before.defaultContact};
  for(const op of ['saveProposalDesign','previewProposalPdf']){
    await expect(proposalDesignOperation(op,input,'rep')).rejects.toThrow(/assigned proposal contact changed/);
    await expect(proposalDesignOperation(op,{...input,version:1},'rep')).rejects.toThrow(/settings changed/);
  }
  expect(h.commit).not.toHaveBeenCalled();
  const latest=(await readProposalDesign('a','option')).design;
  expect(latest.contact.email).toBe(custom.contactOverride.email);
  const result=await proposalDesignOperation('saveProposalDesign',{...input,reviewedContact:latest.defaultContact,
    customization:{personalMessage:'',sections:[]}},'rep');
  expect(result.design?.contact).toMatchObject({name:'Taylor Brooks',source:'ASSIGNED_REP'});
  const checks=h.commit.mock.calls[0][0].flatMap((a:any)=>a.ConditionCheck?.Key?.id??[]);
  expect(checks).toEqual(expect.arrayContaining(['workflow:a','profile-2','proposal-template:published']));
});

it('uses the agency fallback for missing or ambiguous reps and never saves an override without a reason',async()=>{
  for(const data of [[],[{firstName:'Taylor',email:''}],[{firstName:'A'},{firstName:'B'}]]){
    h.profiles.mockResolvedValue({data});
    expect((await readProposalDesign('a','option')).design.defaultContact?.source).toBe('AGENCY');
  }
  const customization={...custom,contactOverride:{...custom.contactOverride,reason:' '}};
  await expect(proposalDesignOperation('saveProposalDesign',{accountId:'a',optionId:'option',version:2,templateVersion:3,customization},'rep')).rejects.toThrow();
  expect(h.commit).not.toHaveBeenCalled();
});

it('loads the assigned rep by user ID and checks later pages for duplicate profiles', async () => {
  const profile = { id: 'first', firstName: 'Rep', email: 'rep@example.invalid' };
  h.profiles.mockResolvedValueOnce({data:[profile],nextToken:'more'})
    .mockResolvedValueOnce({data:[{...profile,id:'duplicate'}]});
  const result = await readProposalDesign('a', 'option');
  expect(h.profiles).toHaveBeenLastCalledWith({userId:'rep'}, {nextToken:'more',limit:100});
  expect(result.design.defaultContact?.source).toBe('AGENCY');
  expect(result.contactProfile).toBeUndefined();
});
