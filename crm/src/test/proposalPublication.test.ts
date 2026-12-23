// @vitest-environment node
import {beforeEach,afterEach,it,expect,vi} from 'vitest';
const h=vi.hoisted(()=>({rows:new Map<string,any>(),commit:vi.fn(),source:vi.fn(),design:vi.fn(),quote:vi.fn(),carrier:vi.fn(),building:vi.fn(),buildings:vi.fn(),priors:vi.fn(),policies:vi.fn(),pdf:vi.fn(),write:vi.fn()}));
vi.mock('../../amplify/functions/communications/store',async original=>({...await original<typeof import('../../amplify/functions/communications/store')>(),get:async(id:string)=>h.rows.get(id),commit:h.commit}));
vi.mock('../../amplify/functions/communications/businessDeliverySources',async original=>({...await original<typeof import('../../amplify/functions/communications/businessDeliverySources')>(),loadDeliverySource:h.source}));
vi.mock('../../amplify/functions/communications/proposalDesign',async original=>({...await original<typeof import('../../amplify/functions/communications/proposalDesign')>(),readProposalDesign:h.design}));
vi.mock('../../amplify/functions/communications/data',()=>({dataClient:async()=>({models:{Account:{get:async({id}:{id:string})=>({data:{
  id,buildings:h.buildings,quotes:async()=>({data:[base,optional]}),priorCarriers:h.priors,policies:h.policies,
}})},Building:{get:h.building},Quote:{get:h.quote},Carrier:{get:h.carrier}}})}));
vi.mock('../../amplify/functions/communications/businessProposalPdf',()=>({createBusinessProposalPdf:h.pdf}));
vi.mock('../../amplify/functions/proposal-client/store',async original=>({...await original<typeof import('../../amplify/functions/proposal-client/store')>(),writeProposalPdf:h.write,proposalDownload:async(key:string)=>`https://example.invalid/${key}`}));
vi.mock('../../amplify/functions/communications/workflow',()=>({accountRows:async(accountId:string)=>[...h.rows.values()].filter(r=>r.kind==='PROPOSAL_ACCEPTANCE'&&r.accountId===accountId)}));
import {proposalAcceptanceOperation,parseProposalSigners} from '../../amplify/functions/communications/proposalAcceptance';
import {materialQuote,materialFingerprint} from '../../amplify/functions/proposal-client/store';
import {row} from '../../amplify/functions/communications/store';
import {DEFAULT_PROPOSAL_TEMPLATE} from '../../../shared/proposalDesign';
const base={id:'q',accountId:'a',carrierId:'c',status:'QUOTED',lines:['Property'],premium:10000,effectiveDate:'2027-01-01',expirationDate:'2028-01-01',offerExpiresAt:'2026-12-20',updatedAt:'base-v1'};
const optional={...base,id:'optional',lines:['Crime'],premium:1000,commissionPct:17,notes:'PRIVATE COMMISSION NOTE',updatedAt:'optional-v1'};
const input={accountId:'a',optionId:'pkg',version:0,reviewed:true,templateVersion:0,designVersion:0,signers:[{name:'Board President',email:'board@example.invalid',authorityBasis:'Board president'}],optionalQuoteIds:['optional'],requestedDate:'2027-01-01',requestedTime:'00:01'};
beforeEach(()=>{
 vi.clearAllMocks();h.buildings.mockResolvedValue({data:[],nextToken:null});h.priors.mockResolvedValue({data:[]});h.policies.mockResolvedValue({data:[]});h.rows.clear();vi.useFakeTimers();vi.setSystemTime(new Date('2026-12-02T15:00:00Z'));
 for(const name of ['COMMUNICATION_TABLE','ACTIVITY_TABLE','QUOTE_TABLE','CARRIER_TABLE','ACCOUNT_TABLE','USER_PROFILE_TABLE','BUILDING_TABLE'])vi.stubEnv(name,name);
 vi.stubEnv('SITE_BASE_URL','https://example.invalid');
 h.source.mockResolvedValue({account:{id:'a',name:'Maple Grove'},quotes:[{...base,carrierName:'Harbor'}],quoteTerms:{q:materialQuote(base)},packageName:'Property package',requiredLines:['Property'],versions:[{model:'ACCOUNT',id:'a',updatedAt:'a-v1'},{model:'QUOTE',id:'q',updatedAt:'base-v1'},{model:'CARRIER',id:'c',updatedAt:'carrier-v1'}]});
 h.design.mockResolvedValue({design:{template:DEFAULT_PROPOSAL_TEMPLATE,templateVersion:0,version:0,customization:{personalMessage:'',sections:[]}},workflow:row('WORKFLOW','workflow:a',{salespersonId:'rep'}),contactProfile:{id:'rep-profile',updatedAt:'rep-v1'}});
 h.quote.mockResolvedValue({data:optional});h.carrier.mockResolvedValue({data:{id:'c',name:'Harbor',updatedAt:'carrier-v1'}});h.pdf.mockResolvedValue({bytes:new Uint8Array([1])});h.write.mockResolvedValue(undefined);
 h.commit.mockImplementation(async(writes:any[])=>{const keys=writes.map(w=>{const a=w.ConditionCheck??w.Put;return a?`${a.TableName}:${(a.Key??a.Item).id}`:undefined;}).filter(Boolean);expect(new Set(keys).size).toBe(keys.length);for(const w of writes)if(w.Put)h.rows.set(w.Put.Item.id,w.Put.Item);});
});
afterEach(()=>{vi.useRealTimers();vi.unstubAllEnvs();});
it('publishes frozen public terms, distinct source fences, and hashed signer links',async()=>{
 const result=await proposalAcceptanceOperation('publishProposalAcceptance',input,'rep',false) as any;
 const published=[...h.rows.values()].find(r=>r.kind==='PROPOSAL_ACCEPTANCE').data;
 expect(published.snapshot.sourceFingerprint).toBe(materialFingerprint({q:materialQuote(base),optional:materialQuote(optional)}));
 expect(JSON.stringify(published.optionalQuotes)).not.toContain('PRIVATE COMMISSION NOTE');expect(published.optionalQuotes[0]).not.toHaveProperty('commissionPct');
 const token=result.links[0].url.split('token=')[1];expect(token).toHaveLength(43);expect(JSON.stringify([...h.rows.values()])).not.toContain(token);
 const checks=h.commit.mock.calls[0][0].filter((w:any)=>w.ConditionCheck).map((w:any)=>w.ConditionCheck);
 expect(checks.filter((c:any)=>c.TableName==='CARRIER_TABLE')).toHaveLength(1);
 expect(checks).toContainEqual(expect.objectContaining({Key:{id:'workflow:a'}}));expect(checks).toContainEqual(expect.objectContaining({Key:{id:'rep-profile'}}));
 expect(published.quotes).toHaveLength(1);expect(published.optionalQuotes).toHaveLength(1);
});
it('refuses client links when any optional quote is from another account',async()=>{h.quote.mockResolvedValue({data:{...optional,accountId:'other'}});await expect(proposalAcceptanceOperation('publishProposalAcceptance',input,'rep',false)).rejects.toThrow('this account');expect(h.write).not.toHaveBeenCalled();});
it('requires administrator replacement after signing has begun',async()=>{
 await proposalAcceptanceOperation('publishProposalAcceptance',input,'rep',false);
 const published=[...h.rows.values()].find(r=>r.kind==='PROPOSAL_ACCEPTANCE');published.data.signatures=[{signerId:'signer-1',intent:'ACKNOWLEDGMENT',signedAt:'now'}];h.commit.mockClear();
 await expect(proposalAcceptanceOperation('publishProposalAcceptance',{...input,version:1},'rep',false)).rejects.toThrow('administrator');expect(h.commit).not.toHaveBeenCalled();
 await proposalAcceptanceOperation('publishProposalAcceptance',{...input,version:1},'owner',true);expect(h.rows.get(published.id).data.snapshot.revokedAt).toBeTruthy();
});
it('rejects duplicate signers and stale design reviews',async()=>{expect(()=>parseProposalSigners([input.signers[0],input.signers[0]])).toThrow('separate email');await expect(proposalAcceptanceOperation('publishProposalAcceptance',{...input,designVersion:99},'rep',false)).rejects.toThrow('design changed');expect(h.write).not.toHaveBeenCalled();});

it('retains staff access to expired and withdrawn signed copies without exposing another account',async()=>{
 const result=await proposalAcceptanceOperation('publishProposalAcceptance',input,'rep',false) as any;
 const published=[...h.rows.values()].find(r=>r.kind==='PROPOSAL_ACCEPTANCE');published.data.snapshot.revokedAt='2026-12-03T00:00:00Z';published.data.signatures=[{id:'signed-record',pdfKey:'proposals/a/signed.pdf',signerId:'signer-1',intent:'ACKNOWLEDGMENT',signedAt:'2026-12-02T16:00:00Z'}];
 vi.setSystemTime(new Date('2027-01-01T00:00:00Z'));
 expect(await proposalAcceptanceOperation('proposalAcceptanceHistory',input,'rep',false)).toMatchObject({proposals:[{revokedAt:'2026-12-03T00:00:00Z',signatures:[{id:'signed-record'}]}]});
 expect(await proposalAcceptanceOperation('proposalAcceptanceDocument',{...input,proposalId:result.proposal.id,recordId:'signed-record'},'rep',false)).toEqual({url:'https://example.invalid/proposals/a/signed.pdf'});
 await expect(proposalAcceptanceOperation('proposalAcceptanceDocument',{...input,accountId:'other',proposalId:result.proposal.id,recordId:'signed-record'},'rep',false)).rejects.toThrow('this account');
});

it('publishes alternatives as one snapshot with deduplicated quote and carrier checks',async()=>{
 const source=await h.source();const second={...base,id:'q2',premium:12000,updatedAt:'q2-v1'};
 h.source.mockImplementation(async({recordId}:any)=>recordId==='second'?{...source,packageName:'Second option',quotes:[{...second,carrierName:'Harbor'}],quoteTerms:{q2:materialQuote(second)},versions:source.versions.filter((v:any)=>v.model!=='QUOTE').concat({model:'QUOTE',id:'q2',updatedAt:'q2-v1'})}:source);
 const result=await proposalAcceptanceOperation('publishProposalAcceptance',{...input,alternativeOptionIds:['pkg','second']},'rep',false) as any;
 const p=h.rows.get(`proposal:${result.proposal.id}`).data;
 expect(result.links).toHaveLength(1);expect(p.snapshot.packageIds).toEqual(['pkg','second']);expect(p.alternatives[1]).toEqual({id:'second',name:'Second option',quoteIds:['q2']});expect(p.quotes).toHaveLength(2);
 expect(h.pdf).toHaveBeenLastCalledWith(expect.objectContaining({alternatives:p.alternatives}));
});
it('withdraws old independent links when combining their alternatives and keeps signed replacements admin-only',async()=>{
 const old=row('PROPOSAL_ACCEPTANCE','proposal:old',{snapshot:{id:'old',accountId:'a'},optionId:'second',signatures:[{id:'signed'}]},{accountId:'a'});
 h.rows.set(old.id,old);h.rows.set('proposal-current:a:second',row('PROPOSAL_CURRENT','proposal-current:a:second',{proposalId:'old'},{accountId:'a'}));
 await expect(proposalAcceptanceOperation('publishProposalAcceptance',{...input,alternativeOptionIds:['pkg','second']},'rep',false)).rejects.toThrow('administrator');
 await proposalAcceptanceOperation('publishProposalAcceptance',{...input,alternativeOptionIds:['pkg','second']},'owner',true);
 expect(h.rows.get(old.id).data.snapshot.revokedAt).toBeTruthy();expect(h.rows.get(old.id).data.signatures).toEqual([{id:'signed'}]);
});

it('freezes mapped information and all nine coverage choices, using saved optional quotes rather than stale signing inputs',async()=>{
 const {defaultProposalPreparation}=await import('../../../shared/proposalPreparation');
 const preparation=defaultProposalPreparation();preparation.comparisonOnly=true;preparation.mailing={mode:'OTHER',address:{address:'Mailing office',city:'Boston',state:'MA',zip:'02101'}};preparation.optionalQuoteIds=['optional'];
 const design=await h.design();design.design.customization.preparation=preparation;h.design.mockResolvedValue(design);
 await proposalAcceptanceOperation('publishProposalAcceptance',{...input,optionalQuoteIds:[],unquotedOptions:['Stale client input']},'rep',false);
 const p=[...h.rows.values()].find(r=>r.kind==='PROPOSAL_ACCEPTANCE').data;
 expect(p.information.mailingAddress.address).toBe('Mailing office');expect(p.snapshot.options.filter((o:any)=>o.id.startsWith('review-'))).toHaveLength(9);
 expect(p.optionalQuotes.map((q:any)=>q.id)).toEqual(['optional']);expect(JSON.stringify(p.snapshot.options)).not.toContain('Stale client input');
 expect(h.pdf).toHaveBeenCalledWith(expect.objectContaining({information:p.information,optionalQuotes:p.optionalQuotes}));
 preparation.mailing.address!.address='Changed later';expect(p.information.mailingAddress.address).toBe('Mailing office');
});

it('fences the exact reviewed prior-policy version and refuses changed prior records before writing a PDF',async()=>{
 const {defaultProposalPreparation}=await import('../../../shared/proposalPreparation');const preparation=defaultProposalPreparation();
 preparation.comparisonOnly=true;preparation.mailing={mode:'PROPERTY'};preparation.omittedQuoteIds=['optional'];
 preparation.expiring=[{source:'PRIOR_CARRIER',id:'prior',updatedAt:'prior-v1',annualPremium:9000,scope:'Annual property premium',optionIds:['pkg']}];
 const design=await h.design();design.design.customization.preparation=preparation;h.design.mockResolvedValue(design);
 h.priors.mockResolvedValue({data:[{id:'prior',accountId:'a',updatedAt:'prior-v2',premium:27000}]});
 await expect(proposalAcceptanceOperation('publishProposalAcceptance',input,'rep',false)).rejects.toThrow('changed');expect(h.write).not.toHaveBeenCalled();
 vi.stubEnv('PRIOR_CARRIER_TABLE','PRIOR_CARRIER_TABLE');h.priors.mockResolvedValue({data:[{id:'prior',accountId:'a',updatedAt:'prior-v1',premium:27000}]});
 await proposalAcceptanceOperation('publishProposalAcceptance',input,'rep',false);
 expect(h.commit.mock.calls[0][0]).toContainEqual({ConditionCheck:{TableName:'PRIOR_CARRIER_TABLE',Key:{id:'prior'},ConditionExpression:'updatedAt = :at',ExpressionAttributeValues:{':at':'prior-v1'}}});
});

import {DEFAULT_SALES_WORKFLOW_SETTINGS,SALES_WORKFLOW_SETTINGS_KEY} from '../../../shared/salesWorkflowSettings';
import {defaultProposalPreparation} from '../../../shared/proposalPreparation';
it('reads, reviews, freezes and transactionally fences the configured timezone',async()=>{
 const settings={...structuredClone(DEFAULT_SALES_WORKFLOW_SETTINGS),timezone:'America/Los_Angeles'};
 h.rows.set(SALES_WORKFLOW_SETTINGS_KEY,row('SETTINGS',SALES_WORKFLOW_SETTINGS_KEY,{settings,updatedBy:'admin'}));
 expect(await proposalAcceptanceOperation('proposalAcceptance',input,'rep',false)).toMatchObject({timezone:'America/Los_Angeles'});
 await expect(proposalAcceptanceOperation('publishProposalAcceptance',input,'rep',false)).rejects.toThrow('timezone changed');
 expect(h.write).not.toHaveBeenCalled();
 await proposalAcceptanceOperation('publishProposalAcceptance',{...input,reviewedTimezone:'America/Los_Angeles'},'rep',false);
 const published=[...h.rows.values()].find(r=>r.kind==='PROPOSAL_ACCEPTANCE').data;
 expect(published.snapshot).toMatchObject({requestedEffectiveAt:'2027-01-01T08:01:00.000Z',requestedTimezone:'America/Los_Angeles',offerExpiresAt:'2026-12-21T08:00:00.000Z'});
 expect(h.commit.mock.calls[0][0]).toContainEqual(expect.objectContaining({ConditionCheck:expect.objectContaining({Key:{id:SALES_WORKFLOW_SETTINGS_KEY}})}));
 settings.timezone='America/New_York';expect(published.snapshot.requestedTimezone).toBe('America/Los_Angeles');
});
it('freezes selected buildings and rejects changed sources before writing a PDF',async()=>{
 const prep={...defaultProposalPreparation(),comparisonOnly:true,mailing:{mode:'PROPERTY'},omittedQuoteIds:['optional'],buildingSchedule:[{id:'b',updatedAt:'v1'}]};
 const design=await h.design();design.design.customization.preparation=prep;
 h.buildings.mockResolvedValue({data:[{id:'b',accountId:'a',updatedAt:'v2',label:'Changed',notes:'PRIVATE'}]});
 await expect(proposalAcceptanceOperation('publishProposalAcceptance',input,'rep',false)).rejects.toThrow('building changed');
 expect(h.write).not.toHaveBeenCalled();
 h.buildings.mockResolvedValue({data:[{id:'b',accountId:'a',updatedAt:'v1',label:'Building A',individualBuildingValue:12345,notes:'PRIVATE'}]});
 await proposalAcceptanceOperation('publishProposalAcceptance',input,'rep',false);
 const published=[...h.rows.values()].find(r=>r.kind==='PROPOSAL_ACCEPTANCE').data;
 expect(published.information.buildings[0]).toMatchObject({id:'b',label:'Building A',individualBuildingValue:12345});
 expect(JSON.stringify(published.information)).not.toContain('PRIVATE');
 expect(h.pdf.mock.calls[0][0].information).toEqual(published.information);
 expect(h.commit.mock.calls[0][0]).toContainEqual({ConditionCheck:{TableName:'BUILDING_TABLE',Key:{id:'b'},ConditionExpression:'updatedAt = :at AND accountId = :account',ExpressionAttributeValues:{':at':'v1',':account':'a'}}});
});

it('verifies quoted building mappings, fences once with selected inventory, and freezes customer-safe terms',async()=>{
 const {emptyCoverageDetails}=await import('../../../shared/coverageDetails');
 const d=emptyCoverageDetails();d.propertySchedule={reviewed:true,source:'PRIVATE SCHEDULE SOURCE',page:4,blankets:[{id:'blanket',label:'Building blanket',limit:'$24,000,000',deductible:'$10,000 per occurrence',windHail:'2% of TIV; $25,000 minimum'}],buildings:[{buildingId:'b',buildingVersion:'v1',label:'Building A',address:'125 Maple Drive',blanketId:'blanket',limit:'',deductible:'',windHail:''}]};
 const source=await h.source();source.quotes[0].coverageDetails=d;
 const building={id:'b',accountId:'a',updatedAt:'v1',label:'Building A',streetAddress:'125 Maple Drive'};
 h.building.mockResolvedValue({data:{...building,accountId:'other'}});
 await expect(proposalAcceptanceOperation('publishProposalAcceptance',input,'rep',false)).rejects.toThrow('this account');expect(h.write).not.toHaveBeenCalled();
 h.building.mockResolvedValue({data:building});h.buildings.mockResolvedValue({data:[building]});
 const design=await h.design();design.design.customization.preparation={...defaultProposalPreparation(),comparisonOnly:true,mailing:{mode:'PROPERTY'},omittedQuoteIds:['optional'],buildingSchedule:[{id:'b',updatedAt:'v1'}]};
 await proposalAcceptanceOperation('publishProposalAcceptance',input,'rep',false);
 const checks=h.commit.mock.calls[0][0].filter((w:any)=>w.ConditionCheck?.TableName==='BUILDING_TABLE');expect(checks).toHaveLength(1);
 const saved=[...h.rows.values()].find(r=>r.kind==='PROPOSAL_ACCEPTANCE').data;
 expect(saved.quotes[0].coverageDetails.propertySchedule.buildings[0].blanketId).toBe('blanket');
 building.updatedAt='v2';expect(saved.quotes[0].coverageDetails.propertySchedule.buildings[0].buildingVersion).toBe('v1');
});

it('keeps current competing quotes out of the frozen signable terms and returns a compact paused-program flag',async()=>{
  const setup=await h.design();
  const preparation={mailing:{mode:'PROPERTY'},expiring:[],coverageRequests:[],program:{removableQuoteIds:[]},
    optionalQuoteIds:[],recommendation:{optionId:'pkg',optionalQuoteIds:[],rationale:'Proposed as reviewed'}};
  setup.design.customization.preparation=preparation;
  const published=await proposalAcceptanceOperation('publishProposalAcceptance',input,'rep',false) as any;
  const p=h.rows.get('proposal:'+published.proposal.id).data;
  expect(p.snapshot).toMatchObject({singleProgram:true,options:[],packageIds:['pkg']});
  expect(Object.keys(p.materialTerms)).toEqual(['q']);
  expect(p.information.program.marketing).toEqual([expect.objectContaining({carrier:'Harbor',coverage:'Crime',price:'$1,000.00'})]);
  expect(JSON.stringify(p.information.program)).not.toContain('COMMISSION');
  expect(p.wording.acknowledgment).toContain('complete program');
  h.rows.set('commercial:a',{data:{accountId:'a',options:[{id:'pkg'}]}});
  p.snapshot.removalRequest={quoteIds:['crime'],labels:['Crime with Harbor'],signerId:'signer-1',requestedAt:'2026-12-02T16:20:00Z'};
  const status=await proposalAcceptanceOperation('proposalAcceptance',{...input,programStatusOnly:true},'rep',false);
  expect(status).toMatchObject({proposal:null,programs:[{optionId:'pkg',removalRequest:{quoteIds:['crime']}}]});
  expect(JSON.stringify(status)).not.toContain('board@example.invalid');
  p.snapshot.revokedAt='2026-12-02T17:00:00Z';
  expect(await proposalAcceptanceOperation('proposalAcceptance',{...input,programStatusOnly:true},'rep',false)).toMatchObject({programs:[]});
});
