import { PDFDocument } from 'pdf-lib';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { createLocalWorkflow, type WorkflowEnvironment } from '../../scripts/integrated-preview/workflow';
import {dashboardLeadSelection, unfinishedSelectedPackage} from '../../../shared/dashboardLeadSelection';
import { emptyCommercialPlan, packageTerms, pendingCommission } from '../../../shared/quotePackages';
import { DEFAULT_SALES_WORKFLOW_SETTINGS } from '../../../shared/salesWorkflowSettings';
import { DEFAULT_PROPOSAL_TEMPLATE } from '../../../shared/proposalDesign';
const render=vi.hoisted(()=>({original:vi.fn(async()=>({bytes:new Uint8Array([37,80,68,70]),filename:'proposal.pdf'})),signed:vi.fn(async(..._args:unknown[])=>new Uint8Array([37,80,68,70,45]))}));
vi.mock('../../amplify/functions/communications/businessProposalPdf',()=>({createBusinessProposalPdf:render.original}));
vi.mock('../../amplify/functions/proposal-client/renderRecordPdf',()=>({renderSignedRecordPdf:render.signed}));
let rows:Record<string,any[]>,env:WorkflowEnvironment,w:ReturnType<typeof createLocalWorkflow>;
beforeEach(()=>{
  vi.useFakeTimers();vi.setSystemTime(new Date('2026-12-04T15:00:00Z'));vi.stubGlobal('crypto',webcrypto);URL.createObjectURL=vi.fn(()=>'blob:local-test');
  rows={Account:[{id:'a',name:'Local association',stage:'LEAD'},{id:'b',name:'Unrelated association',stage:'LEAD'}],Carrier:[{id:'c',name:'Test carrier'}],Quote:[{id:'q',accountId:'a',carrierId:'c',lines:['Property'],status:'QUOTED',premium:43210,billType:'AGENCY',effectiveDate:'2027-02-01',expirationDate:'2028-02-01',offerExpiresAt:'2027-01-15'},{id:'extra',accountId:'a',carrierId:'c',lines:['Crime'],status:'QUOTED',premium:1234,billType:'AGENCY',effectiveDate:'2027-02-01',expirationDate:'2028-02-01',offerExpiresAt:'2027-01-15'}],Policy:[]};
  const plan={...emptyCommercialPlan('a'),requiredLines:['Property'],options:[{id:'package',name:'My edited package',quoteIds:['q'],reviewed:{at:new Date().toISOString(),by:'rep',terms:{q:packageTerms(rows.Quote[0])}}}]};
  env={rows:name=>rows[name]??[],plans:new Map([['a',plan]]),design:async()=>({version:0,templateVersion:0,template:DEFAULT_PROPOSAL_TEMPLATE,customization:{}} as any),settings:async()=>structuredClone(DEFAULT_SALES_WORKFLOW_SETTINGS),changed:vi.fn(),origin:()=> 'http://127.0.0.1:8910'};
  w=createLocalWorkflow(env);render.original.mockClear();render.signed.mockClear();
});
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();});
const publish=(extra:Record<string,any>={})=>w.operation('publishProposalAcceptance',{accountId:'a',optionId:'package',version:0,designVersion:0,templateVersion:0,signers:[{name:'Test Signer',email:'signer@example.invalid',authorityBasis:'Board president'}],reviewed:true,requestedDate:'2027-02-01',requestedTime:'00:01',optionalQuoteIds:[],unquotedOptions:[],...extra});
const token=(p:any,index=0)=>new URL(p.links[index].url).searchParams.get('token')!;
const decision=(choice?:string)=>({packageId:'package',elections:choice?[{optionId:'extra',choice}]:[],questions:''});
async function verify(t:string){await w.clientRequest(t,{action:'requestCode'});await w.clientRequest(t,{action:'verifyCode',code:'123456'});await w.clientRequest(t,{action:'download'});}
async function sign(t:string,intent='ACKNOWLEDGMENT',d=decision(),marks:Record<string,string[]>={}){return w.clientRequest(t,{action:'sign',intent,decision:d,...marks,name:'Test Signer',title:'President',authority:true,consent:true,accessConfirmed:true,adoptSignature:true,signature:{kind:'TYPED',text:'Test Signer'}});}
async function authorize(p:any,d=decision()){const t=token(p);await verify(t);await sign(t,'ACKNOWLEDGMENT',d);await sign(t,'BINDING_AUTHORIZATION',d);return t;}
async function confirm(p:any,quoteId='q') {await w.operation('recordBindingRequest',{accountId:'a',quoteId,proposalId:p.proposal.id,version:0,evidence:'LOCAL sent request',requirementsReviewed:true});await w.operation('recordCarrierConfirmation',{accountId:'a',quoteId,proposalId:p.proposal.id,version:1,evidence:'LOCAL carrier confirmation',requirementsReviewed:true,effectiveAt:p.proposal.requestedEffectiveAt});}
const bind=(id='q')=>w.bindPolicy({quoteId:id,terms:packageTerms(rows.Quote.find(q=>q.id===id)),premium:String(rows.Quote.find(q=>q.id===id).premium),agencyRate:String(rows.Quote.find(q=>q.id===id).commissionPct??''),billType:'AGENCY',policyNumber:`LOCAL-${id}`});

describe('connected local lead workflow',()=>{
  it('carries edited quotes, exact PDFs, signatures, policy and handoff through the same lead',async()=>{
    const p=await publish();expect(render.original).toHaveBeenCalledWith(expect.objectContaining({packageName:'My edited package',quotes:[expect.objectContaining({premium:43210})]}));
    const t=await authorize(p);await confirm(p);const result=await bind();
    expect(result.account).toMatchObject({id:'a',stage:'CLIENT'});expect(rows.Account[1].stage).toBe('LEAD');expect(result.policy).toMatchObject({quoteId:'q',premium:43210,commissionSetupPending:true});
    expect(w.state.handoffs[0]).toMatchObject({accountId:'a',policyId:result.policy.id,quoteId:'q'});expect(w.state.proposals[0].signatures).toHaveLength(2);
    expect(render.signed.mock.calls[0]).toBeDefined();expect((await w.clientRequest(t,{action:'view'})).proposal.authorizedToRequestBinding).toBe(true);
    expect((await bind()).policy.id).toBe(result.policy.id);expect(rows.Policy).toHaveLength(1);
  });
  it('does not allow acknowledgment alone to request or record binding',async()=>{
    const p=await publish(),t=token(p);await verify(t);await sign(t);
    await expect(confirm(p)).rejects.toThrow(/authorization/);await expect(bind()).rejects.toThrow(/signing/);
  });
  it('requires every signer and consistent decisions',async()=>{
    const p=await publish({optionalQuoteIds:['extra'],signers:[{name:'Test Signer',email:'one@example.invalid',authorityBasis:'President'},{name:'Test Signer',email:'two@example.invalid',authorityBasis:'Secretary'}]});
    await authorize(p,decision('SELECT'));expect((await w.operation('bindingWorkflow',{accountId:'a',quoteId:'q'}))?.proposals[0].ready).toBe(false);
    const t=token(p,1);await verify(t);await sign(t,'ACKNOWLEDGMENT',decision('DECLINE'));await sign(t,'BINDING_AUTHORIZATION',decision('DECLINE'));
    expect((await w.operation('bindingWorkflow',{accountId:'a',quoteId:'q'}))?.proposals[0].problems).toContain('Signer decisions differ. Resolve the changes and obtain approval on one version.');
  });
  it('binds selected optional coverage separately and preserves incomplete package progress',async()=>{
    const p=await publish({optionalQuoteIds:['extra']});await authorize(p,decision('SELECT'));await confirm(p);await bind();
    let progress=await w.operation('packageProgress',{accountId:'a',optionId:'package'});expect(progress?.items.map((i:any)=>i.stage)).toEqual(['HANDOFF','REQUEST']);
    await confirm(p,'extra');await bind('extra');expect(rows.Policy).toHaveLength(2);expect(w.state.handoffs).toHaveLength(2);
    progress=await w.operation('packageProgress',{accountId:'a',optionId:'package'});expect(progress?.items.every((i:any)=>i.stage==='HANDOFF')).toBe(true);
  });
  it.each(['q','extra'])('keeps the lead until both policies are bound, starting with %s',async first=>{
    const second=first==='q'?'extra':'q';
    rows.Quote.forEach(q=>q.commissionPct=10);
    const plan=env.plans.get('a')!;
    plan.options[0].reviewed!.terms.q=packageTerms(rows.Quote[0]);
    const p=await publish({optionalQuoteIds:['extra']});
    await authorize(p,decision('SELECT'));
    await confirm(p,first);
    const [a,b]=await Promise.all([bind(first),bind(first)]);
    expect(a.policy.id).toBe(b.policy.id);
    expect(w.state.handoffs).toHaveLength(1);
    const h=w.state.handoffs[0];
    await w.operation('updatePolicyHandoff',{accountId:'a',policyId:h.policyId,version:h.version,action:'TASK',taskId:'binderDelivery',status:'DONE',evidence:'Local binder'});
    w=createLocalWorkflow(env,JSON.parse(JSON.stringify(w.state)));
    const selection=dashboardLeadSelection(plan)!;
    expect(unfinishedSelectedPackage(selection,rows.Quote)).toBe(true);
    expect(pendingCommission(plan,rows.Quote,'2026-12-04')).toMatchObject({unfinished:true,label:'Partially bound',cents:second==='q'?432100:12340});
    await expect(bind(second)).rejects.toThrow('confirmation');
    await confirm(p,second);await bind(second);
    expect(unfinishedSelectedPackage(selection,rows.Quote)).toBe(false);
    expect(pendingCommission(plan,rows.Quote,'2026-12-04')).toMatchObject({unfinished:false,label:'Fully bound',cents:0});
    expect(w.state.handoffs).toHaveLength(2);
    expect(w.state.handoffs[0]).toEqual(h);
    const progress=await w.operation('packageProgress',{accountId:'a',optionId:'package'});
    expect(progress?.items.find((i:any)=>i.quoteId===first)).toMatchObject({outstanding:5});
    expect(progress?.items.find((i:any)=>i.quoteId===second)).toMatchObject({outstanding:6});
  });
  it('does not authorize declined optional coverage',async()=>{
    const p=await publish({optionalQuoteIds:['extra']});await authorize(p,decision('DECLINE'));await expect(confirm(p,'extra')).rejects.toThrow(/authorization/);
    expect((await w.operation('packageProgress',{accountId:'a',optionId:'package'}))?.items).toHaveLength(1);
    expect(dashboardLeadSelection(env.plans.get('a')!)).toMatchObject({selectedQuoteIds:['q'],alternativeQuoteIds:['extra']});
  });
it('continues through binding and handoff when the signed program excludes a marked policy',async()=>{
 const design=await env.design({});
 const preparation={mailing:{mode:'PROPERTY' as const},expiring:[],coverageRequests:[],program:{removableQuoteIds:['extra']},
   optionalQuoteIds:['extra'],recommendation:{optionId:'package',optionalQuoteIds:['extra'],rationale:'Proposed as reviewed'}};
 env.design=async()=>({...design,customization:{...design.customization,preparation}});
 const p=await publish(), t=token(p);
 await verify(t);
 expect(w.state.proposals[0].snapshot.declinableQuoteIds).toEqual(['extra']);
 await sign(t,'ACKNOWLEDGMENT',decision('DECLINE'),{requestedQuoteIds:[],declinedQuoteIds:['extra']});
 await expect(confirm(p)).rejects.toThrow(/authorization/);
 await sign(t,'BINDING_AUTHORIZATION',decision('DECLINE'));
 await expect(confirm(p,'extra')).rejects.toThrow(/authorization/);
 expect(env.plans.get('a')).toMatchObject({selectedOptionalQuoteIds:[],declinedOptionalQuoteIds:['extra']});
 await confirm(p);
 const result=await bind();
 expect(result.account.stage).toBe('CLIENT');
 expect(rows.Policy.map(v=>v.quoteId)).toEqual(['q']);
 expect(w.state.handoffs.map(h=>h.quoteId)).toEqual(['q']);
});
  it('invalidates authorization on quote revisions without overwriting signed snapshots',async()=>{
    const p=await publish();await authorize(p);await confirm(p);rows.Quote[0].premium=50000;
    await expect(bind()).rejects.toThrow(/signing/);expect(w.state.proposals[0].quotes[0].premium).toBe(43210);
    await expect(w.clientRequest(token(p),{action:'requestCode'})).rejects.toThrow(/changed/);
  });
  it('revokes prior links for a replacement but retains signed PDFs',async()=>{
    const p=await publish();await authorize(p);await publish({version:1});
    for(const action of ['requestCode','view','download'])
      await expect(w.clientRequest(token(p),{action})).rejects.toThrow(/withdrawn/);
    expect(w.download(p?.proposal.id,w.state.proposals[0].signatures[0].id)).toBe('blob:local-test');
    expect(w.state.proposals).toHaveLength(2);
  });
  it('restores signing, confirmations and handoff from serialized local state',async()=>{
    const p=await publish(),t=await authorize(p);await confirm(p);await bind();
    w=createLocalWorkflow(env,JSON.parse(JSON.stringify(w.state)));
    expect((await w.clientRequest(t,{action:'view'})).proposal.signatures).toHaveLength(2);
    expect((await w.operation('policyHandoffs',{accountId:'a'}))?.handoffs).toHaveLength(1);
    expect(w.download(p?.proposal.id,w.state.proposals[0].signatures[1].id)).toBe('blob:local-test');
  });
  it('enforces task prerequisites and retains commission follow-up outside payroll',async()=>{
    const p=await publish();await authorize(p);await confirm(p);await bind();const h=w.state.handoffs[0];
    const task=(taskId:string,status='DONE')=>w.operation('updatePolicyHandoff',{accountId:'a',policyId:h.policyId,version:h.version,action:'TASK',taskId,status,evidence:'LOCAL evidence'});
    await expect(task('policyDelivery')).rejects.toThrow(/preceding/);await expect(task('commissionSetup')).rejects.toThrow(/HR/);
    await task('policyCollection');await task('policyReview');await task('policyDelivery');await task('policyCollection','OPEN');
    expect(h.tasks.find(t=>t.id==='policyDelivery')?.status).toBe('OPEN');expect(h.tasks.find(t=>t.id==='commissionSetup')?.status).toBe('OPEN');
  });
  it('retains a timely carrier confirmation after expiry but blocks new requests and link access',async()=>{
    const p=await publish({optionalQuoteIds:['extra']});
    const t=await authorize(p,decision('SELECT'));await confirm(p,'extra');
    vi.setSystemTime(new Date('2027-01-20T15:00:00Z'));
    await expect(w.clientRequest(t,{action:'download'})).rejects.toThrow(/expired/i);
    await expect(confirm(p)).rejects.toThrow(/authorization/);
    expect((await w.operation('packageProgress',{accountId:'a',optionId:'package'}))?.items.map((i:any)=>i.stage)).toEqual(['AUTHORIZATION','POLICY']);
    await bind('extra');
    expect(rows.Policy.map(p=>p.quoteId)).toEqual(['extra']);
  });
  it('rejects a duplicate policy number before recording or approving it, retaining the pending request',async()=>{
    const p=await publish({optionalQuoteIds:['extra']});await authorize(p,decision('SELECT'));
    await confirm(p);await bind();await confirm(p,'extra');
    await expect(w.bindPolicy({quoteId:'extra',terms:packageTerms(rows.Quote[1]),premium:'1234',agencyRate:'',billType:'AGENCY',policyNumber:' local-Q '})).rejects.toThrow(/duplicate/);
    expect(w.state.handoffs).toHaveLength(1);
    await bind('extra');const h=w.state.handoffs[1];
    await w.operation('updatePolicyHandoff',{accountId:'a',policyId:h.policyId,version:h.version,action:'PROPOSE_POLICY_NUMBER',policyNumber:'local-Q',evidence:'Issued policy'});
    await expect(w.reviewNumber({accountId:'a',policyId:h.policyId,version:h.version,requestId:h.policyNumberChange!.id,decision:'APPROVE',evidence:'Verified'})).rejects.toThrow(/duplicate/);
    expect(h.policyNumberChange?.status).toBe('PENDING');
    expect(rows.Policy[1].policyNumber).toBe('LOCAL-extra');
  });
  it('applies reviewed policy numbers to the actual same policy row',async()=>{
    const p=await publish();await authorize(p);await confirm(p);await bind();const h=w.state.handoffs[0];
    await w.operation('updatePolicyHandoff',{accountId:'a',policyId:h.policyId,version:h.version,action:'PROPOSE_POLICY_NUMBER',policyNumber:'FINAL-77',evidence:'Issued policy'});
    await w.reviewNumber({accountId:'a',policyId:h.policyId,version:h.version,requestId:h.policyNumberChange!.id,decision:'APPROVE',evidence:'Verified issued policy'});
    expect(rows.Policy[0].policyNumber).toBe('FINAL-77');
  });
  it('uses configured billing and commission owners and backup teammates',async()=>{
    const settings=structuredClone(DEFAULT_SALES_WORKFLOW_SETTINGS);settings.owners.billing={primaryUserId:'manager',backupUserIds:['finance']};settings.owners.commission={primaryUserId:'hr',backupUserIds:['manager']};env.settings=async()=>settings;
    const p=await publish();await authorize(p);await confirm(p);await bind();
    expect(w.state.handoffs[0].tasks.find(t=>t.id==='invoicePreparation')).toMatchObject({ownerId:'manager',backupIds:['finance']});
    expect(w.state.handoffs[0].tasks.find(t=>t.id==='commissionSetup')).toMatchObject({ownerId:'hr',backupIds:['manager']});
  });
  it('rejects incomplete, expired and wrong-account proposals',async()=>{
    env.plans.get('a')!.requiredLines.push('General Liability');await expect(publish()).rejects.toThrow(/Missing/);env.plans.get('a')!.requiredLines=['Property'];
    rows.Quote[0].offerExpiresAt='2026-12-01';await expect(publish()).rejects.toThrow(/expired/);
    await expect(w.operation('bindingWorkflow',{accountId:'b',quoteId:'q'})).rejects.toThrow(/mismatch/);
  });
  it('rejects attempts to send invitations or bypass a signature and evidence step',async()=>{
    const p=await publish();await expect(w.operation('sendProposalInvitation',{})).rejects.toThrow(/no email/);
    await expect(sign(token(p))).rejects.toThrow(/Verify/);await authorize(p);
    await expect(w.operation('recordCarrierConfirmation',{accountId:'a',quoteId:'q',proposalId:p?.proposal.id,version:0,requirementsReviewed:true,evidence:'LOCAL'})).rejects.toThrow(/request/);
  });
});

it('publishes three alternatives in one proposal and binds only the selected option and additions',async()=>{
 const plan=env.plans.get('a')!;
 for(let n=2;n<=3;n++){const q={...rows.Quote[0],id:`q${n}`,premium:40000+n*100};rows.Quote.push(q);plan.options.push({id:`alternative-${n}`,name:`Alternative ${n}`,quoteIds:[q.id],reviewed:{at:new Date().toISOString(),by:'rep',terms:{[q.id]:packageTerms(q)}}});}
 const p=await publish({alternativeOptionIds:['package','alternative-2','alternative-3'],optionalQuoteIds:['extra']});
 expect(p!.links).toHaveLength(1);expect(w.state.proposals).toHaveLength(1);expect(w.state.proposals[0].snapshot.packageIds).toHaveLength(3);
 expect(render.original).toHaveBeenLastCalledWith(expect.objectContaining({alternatives:expect.arrayContaining([expect.objectContaining({id:'alternative-2',quoteIds:['q2']})]),quotes:expect.arrayContaining([expect.objectContaining({id:'q3'})])}));
 const t=token(p);await verify(t);await expect(sign(t,'ACKNOWLEDGMENT',{...decision('SELECT'),packageId:''})).rejects.toThrow(/Choose/);
 const selected={...decision('SELECT'),packageId:'alternative-2'};
 await sign(t,'ACKNOWLEDGMENT',selected);await sign(t,'BINDING_AUTHORIZATION',selected);
 expect(plan.selectedOptionId).toBe('alternative-2');expect(Object.keys(plan.selectedTerms!)).toEqual(['q2','extra']);
 await expect(confirm(p,'q')).rejects.toThrow(/authorization/);await expect(confirm(p,'q3')).rejects.toThrow(/authorization/);
 await confirm(p,'q2');await bind('q2');await confirm(p,'extra');await bind('extra');
 expect(rows.Policy.map(p=>p.quoteId)).toEqual(['q2','extra']);expect(w.state.handoffs.map(h=>h.quoteId)).toEqual(['q2','extra']);
});
it('rejects incomplete alternatives and optional duplicates in combined proposals',async()=>{
 const plan=env.plans.get('a')!;plan.options.push({id:'incomplete',name:'Incomplete',quoteIds:[]});
 await expect(publish({alternativeOptionIds:['package','incomplete']})).rejects.toThrow();
 await expect(publish({alternativeOptionIds:['package','package']})).rejects.toThrow(/distinct/);
 await expect(publish({alternativeOptionIds:['package'],optionalQuoteIds:['q']})).rejects.toThrow(/distinct/);
});

it('blocks binding when required signers choose different alternatives in the same proposal',async()=>{
 const q={...rows.Quote[0],id:'different',premium:40000};rows.Quote.push(q);env.plans.get('a')!.options.push({id:'second',name:'Second',quoteIds:[q.id],reviewed:{at:new Date().toISOString(),by:'rep',terms:{[q.id]:packageTerms(q)}}});
 const p=await publish({alternativeOptionIds:['package','second'],signers:[{name:'Test Signer',email:'one@example.invalid',authorityBasis:'President'},{name:'Test Signer',email:'two@example.invalid',authorityBasis:'Secretary'}]});
 await authorize(p);const t=token(p,1);await verify(t);const other={...decision(),packageId:'second'};await sign(t,'ACKNOWLEDGMENT',other);await sign(t,'BINDING_AUTHORIZATION',other);
 await expect(confirm(p)).rejects.toThrow(/authorization/);await expect(confirm(p,'different')).rejects.toThrow(/authorization/);expect(rows.Policy).toHaveLength(0);
});

it('freezes reviewed buildings and timezone through signing after CRM settings and buildings change',async()=>{
 const {defaultProposalPreparation}=await import('../../../shared/proposalPreparation');
 rows.Building=[{id:'building',accountId:'a',updatedAt:'v1',streetAddress:'1 Maple Road',individualBuildingValue:900000}];
 const prep={...defaultProposalPreparation(),comparisonOnly:true,mailing:{mode:'PROPERTY' as const},omittedQuoteIds:['extra'],buildingSchedule:[{id:'building',updatedAt:'v1'}]};
 const design=await env.design({});env.design=async()=>({...design,customization:{...design.customization,preparation:prep}});
 env.settings=async()=>({...structuredClone(DEFAULT_SALES_WORKFLOW_SETTINGS),timezone:'America/Los_Angeles'});
 expect(await w.operation('proposalAcceptance',{accountId:'a',optionId:'package'})).toMatchObject({timezone:'America/Los_Angeles'});
 await expect(publish()).rejects.toThrow('timezone changed');
 const p=await publish({reviewedTimezone:'America/Los_Angeles'}),t=token(p);
 expect(w.state.proposals[0].snapshot.requestedEffectiveAt).toBe('2027-02-01T08:01:00.000Z');
 rows.Building[0].individualBuildingValue=2000000;rows.Building[0].updatedAt='v2';
 env.settings=async()=>structuredClone(DEFAULT_SALES_WORKFLOW_SETTINGS);
 await verify(t);const view=await w.clientRequest(t,{action:'view'});
 expect(view.proposal).toMatchObject({requestedTimezone:'America/Los_Angeles',requestedEffectiveAt:'2027-02-01T08:01:00.000Z'});
 const d={packageId:'package',elections:w.state.proposals[0].snapshot.options.map(o=>({optionId:o.id,choice:'DECLINE'})),questions:''};
 await sign(t,'ACKNOWLEDGMENT',d as any);
 expect(render.signed.mock.calls.at(-1)?.[0]).toMatchObject({information:{buildings:[{individualBuildingValue:900000}]}});
 expect(w.state.proposals[0].snapshot.requestedTimezone).toBe('America/Los_Angeles');
});

it('freezes reviewed building terms through signing and binding without changing shared limits or premiums',async()=>{
 rows.Building=[{id:'b1',accountId:'a',updatedAt:'v1',label:'Building A',streetAddress:'125 Maple Drive'}];
 const schedule={reviewed:true,source:'INTERNAL ONLY',page:4,blankets:[{id:'blanket',label:'Property blanket',limit:'$24,000,000',deductible:'$10,000 per occurrence',windHail:'2% of TIV; $25,000 minimum'}],buildings:[{buildingId:'b1',buildingVersion:'v1',label:'Building A',address:'125 Maple Drive',blanketId:'blanket',limit:'',deductible:'$5,000 per occurrence',windHail:''}]};
 rows.Quote[0].coverageDetails={propertySchedule:schedule};
 env.plans.get('a')!.options[0].reviewed!.terms.q=packageTerms(rows.Quote[0]);
 const p=await publish();
 expect(((render.original.mock.calls[0] as unknown[])[0] as any).quotes[0].coverageDetails.propertySchedule).toMatchObject({source:'',page:null,buildings:schedule.buildings});
 rows.Building[0]={...rows.Building[0],updatedAt:'v2',streetAddress:'Changed inventory address'};
 const t=await authorize(p);await confirm(p);const result=await bind();
 expect(result.policy).toMatchObject({premium:43210,coverageDetails:{propertySchedule:{blankets:[expect.objectContaining({limit:'$24,000,000'})]}}});
 const signed=(render.signed.mock.calls[0] as unknown[])[0] as any;
 expect(signed.quotes[0].coverageDetails.propertySchedule.buildings[0]).toMatchObject({address:'125 Maple Drive',buildingVersion:'v1',deductible:'$5,000 per occurrence'});
 expect(JSON.stringify(signed.quotes)).not.toContain('INTERNAL ONLY');
 expect((await w.clientRequest(t,{action:'view'})).proposal.authorizedToRequestBinding).toBe(true);
});

it('requires a fresh code after five errors, expiry or reuse and throttles repeated requests',async()=>{
 const t=token(await publish()),request=()=>w.clientRequest(t,{action:'requestCode'}),submit=(code='123456')=>w.clientRequest(t,{action:'verifyCode',code});
 await request();
 await expect(request()).rejects.toThrow(/wait/);
 for(let i=0;i<5;i++)await expect(submit('123457')).rejects.toThrow(/123456/);
 await expect(submit()).rejects.toThrow(/fresh/);
 vi.advanceTimersByTime(60000);await request();
 vi.advanceTimersByTime(600000);await expect(submit()).rejects.toThrow(/fresh/);
 await request();await submit();await expect(submit()).rejects.toThrow(/fresh/);
 for(let i=0;i<2;i++){vi.advanceTimersByTime(60000);await request();}
 vi.advanceTimersByTime(60000);await expect(request()).rejects.toThrow(/five codes/);
 expect(w.state.proposals[0].signatures).toHaveLength(0);
});
it('requires fresh verification and consent after expiry and keeps the acknowledgment on withdrawal',async()=>{
 const p=await publish(),t=token(p);
 await verify(t);await sign(t);
 vi.advanceTimersByTime(3600000);
 expect(await w.clientRequest(t,{action:'view'})).toMatchObject({verified:false});
 await expect(sign(t,'BINDING_AUTHORIZATION')).rejects.toThrow(/Verify/);
 await w.clientRequest(t,{action:'requestCode'});
 await w.clientRequest(t,{action:'verifyCode',code:'123456'});
 await w.clientRequest(t,{action:'download',recordId:w.state.proposals[0].signatures[0].id});
 await expect(w.clientRequest(t,{action:'sign',intent:'BINDING_AUTHORIZATION',authority:true,consent:false,adoptSignature:true,title:'President'})).rejects.toThrow(/required signing/);
 await w.clientRequest(t,{action:'withdrawConsent'});
 await expect(w.clientRequest(t,{action:'view'})).rejects.toThrow(/withdrawn/);
 await expect(confirm(p)).rejects.toThrow(/authorization/);
 expect(w.state.proposals[0].signatures.map(s=>s.intent)).toEqual(['ACKNOWLEDGMENT']);
});

it('retains separate matching paper returns through reload, binding and handoff on the same account',async()=>{
 rows.Document=[];
 const base=await PDFDocument.create();base.addPage();
 render.original.mockResolvedValueOnce({bytes:new Uint8Array(await base.save()),filename:'fixture.pdf'});
 const actual=await vi.importActual<typeof import('../../amplify/functions/proposal-client/renderRecordPdf')>('../../amplify/functions/proposal-client/renderRecordPdf');
 const renderPaper=async(...args:unknown[])=>new Uint8Array(await actual.renderSignedRecordPdf(...args as Parameters<typeof actual.renderSignedRecordPdf>));
 render.signed.mockImplementationOnce(renderPaper).mockImplementationOnce(renderPaper);
 const publication=await publish({optionalQuoteIds:['extra']});
 const proposal=w.state.proposals[0];
 const chosen=decision('DECLINE');
 const common={accountId:'a',proposalId:proposal.snapshot.id,signerId:proposal.snapshot.signers[0].id,decision:chosen};
 const prepare=(intent:string)=>w.operation('preparePaperProposal',{...common,intent,blankDecisions:intent==='ACKNOWLEDGMENT'});
 await expect(prepare('BINDING_AUTHORIZATION')).rejects.toThrow(/matching/);
 let prior='';
 for(const intent of ['ACKNOWLEDGMENT','BINDING_AUTHORIZATION']){
   const packet=await prepare(intent);
   const packetId=packet!.packetId,documentId='sample-return-'+packetId;
   const ctx=await w.operation('paperProposalContext',common);
   expect(ctx!.packets.at(-1).id).toBe(packetId);
   const archived=await w.operation('proposalAcceptanceDocument',{...common,optionId:'package',paperPacketId:packetId});
   expect(archived!.url).toBe('blob:local-test');
   const info={...common,packetId,documentId,documentVersion:new Date().toISOString(),signedAt:new Date().toISOString(),
     name:'Test Signer',title:'President',evidence:'Fictional example',exactVersionReviewed:true,signatureReviewed:true,authorityReviewed:true,decisionsReviewed:true};
   const verifyReturn=(patch={})=>w.operation('verifyPaperProposal',{...info,...patch});
   await expect(verifyReturn({documentVersion:'old'})).rejects.toThrow(/current returned/);
   await expect(verifyReturn({authorityReviewed:false})).rejects.toThrow(/review item/);
   await expect(verifyReturn({name:'Other Person'})).rejects.toThrow(/designated signer/);
   if(prior){
     await expect(verifyReturn({documentId:prior})).rejects.toThrow(/exact packet/);
     expect(ctx!.acknowledgments).toEqual([{signerId:common.signerId,decision:chosen,authorized:false}]);
     rows.Document.push({...rows.Document.find(d=>d.id===prior),id:'copied-scan',s3Key:'copy'});
     env.readLocalUpload=async()=>Uint8Array.from(atob(w.state.proposals[0].files[prior]),c=>c.charCodeAt(0));
     await expect(verifyReturn({documentId:'copied-scan'})).rejects.toThrow(/already verified/);
     expect(w.state.proposals[0].signatures).toHaveLength(1);
   }
   const result=await verifyReturn();
   expect(await verifyReturn()).toEqual(result);
   await expect(verifyReturn({title:'Changed'})).rejects.toThrow(/cannot be replaced/);
   const bytes=Uint8Array.from(atob(w.state.proposals[0].files[result!.recordId]),c=>c.charCodeAt(0));
   expect((await PDFDocument.load(bytes)).getPageCount()).toBeGreaterThan(2);
   w=createLocalWorkflow(env,JSON.parse(JSON.stringify(w.state)));
   if(!prior)await expect(confirm(publication)).rejects.toThrow(/authorization/);
   prior=documentId;
 }
 expect(w.state.proposals[0].signatures.map(r=>r.method)).toEqual(['PAPER_VERIFIED','PAPER_VERIFIED']);
 await expect(confirm(publication,'extra')).rejects.toThrow(/authorization/);
 await confirm(publication);await bind();
 expect(w.state.handoffs.map(h=>h.quoteId)).toEqual(['q']);
 expect(rows.Policy).toHaveLength(1);
},20000);

it('keeps the simulated invoice linked to a newly bound policy through retry and handoff',async()=>{
  const { paymentExample }=await import('../../scripts/integrated-preview/paymentExample');
  const p=await publish();
  await authorize(p);
  await confirm(p);
  const {policy}=await bind();
  const invoices=rows.Invoice=[{id:'unrelated',accountId:'b',policyId:policy.id,status:'PAID'}] as any[];
  const lines=rows.InvoiceLine=[] as any[];
  const step=(status:string)=>paymentExample(invoices,lines,status,undefined,policy);
  const linked=async()=> (await w.operation('handoffResources',{accountId:'a'}))!.policies[0].invoices;
  const billing=async()=> (await w.operation('policyHandoffs',{accountId:'a'}))!.handoffs[0].tasks.find((t:any)=>t.id==='invoicePreparation').status;
  expect(await linked()).toEqual([]);
  for(const status of ['DRAFT','SENT','PROCESSING','PAYMENT_FAILED','PROCESSING','PAID']){
    step(status);
    expect(await linked()).toEqual([expect.objectContaining({status,id:invoices[1].id})]);
      expect(await billing()).toBe(status==='PAID'?'DONE':'OPEN');
  }
  expect(invoices).toHaveLength(2);
  expect(lines).toEqual([expect.objectContaining({accountId:'a',policyId:policy.id,retailAmount:43210})]);
  expect(w.state.handoffs[0].tasks.find(t=>t.id==='invoicePreparation')?.status).toBe('OPEN');
  step('RESET');
  expect(await billing()).toBe('OPEN');
  expect(await linked()).toEqual([]);
  expect(invoices.map(i=>i.id)).toEqual(['unrelated']);
  expect(rows.Policy).toHaveLength(1);
});

describe('private invitation previews and proposal revisions',()=>{
  const first={name:'Test Signer',email:'signer@example.invalid',authorityBasis:'President'};
  const second={name:'Other Signer',email:'second@example.invalid',authorityBasis:'Treasurer'};
  const assigned={name:'Taylor Brooks',email:'taylor@example.invalid',phone:'555-0101',source:'ASSIGNED_REP' as const};
  const contact={...assigned,source:'OVERRIDE' as const,email:'cover@example.invalid',name:'Cover Rep'};
  async function setup(){
    const design={...await env.design({}),contact,defaultContact:assigned,customization:{personalMessage:'',sections:[]}};
    env.design=async()=>structuredClone(design);
    const doc=await PDFDocument.create();doc.addPage();
    render.original.mockResolvedValueOnce({bytes:new Uint8Array(await doc.save()),filename:'frozen.pdf'});
    const published=await publish({signers:[first,second],reviewedContact:assigned});
    if(!published)throw new Error('Missing published proposal');
    const request=(index:number)=>({accountId:'a',optionId:'package',proposalId:published.proposal.id,...published.links[index]});
    return {published,request,design};
  }

  it('previews only the named recipient and reuses their exact blank attachment without signing or sending',async()=>{
    const {published,request,design}=await setup();
    design.contact={...design.contact,email:'changed@example.invalid'};
    const a=await w.previewInvitation(request(0));
    const b=await w.previewInvitation(request(1));
    expect(a).toMatchObject({to:first.email,replyTo:contact.email,link:request(0).url});
    expect(b).toMatchObject({to:second.email,replyTo:contact.email,link:request(1).url});
    expect(a.text).toContain(request(0).url);
    expect(a.text).not.toContain(request(1).url);
    expect(a.text).not.toContain(second.email);
    expect(b.text).not.toContain(first.email);
    expect(a.packetId).not.toBe(b.packetId);
    expect((await w.previewInvitation(request(0))).packetId).toBe(a.packetId);
    expect(w.state.proposals[0].packets).toHaveLength(2);
    expect(w.state.proposals[0].packets?.every(p=>p.blankDecisions&&p.intent==='ACKNOWLEDGMENT')).toBe(true);
    expect(w.state.proposals[0].signatures).toHaveLength(0);
    expect(w.list()[0].readiness.authorizedToRequestBinding).toBe(false);
    await expect(w.operation('sendProposalInvitation',request(0))).rejects.toThrow(/no email/);
    await expect(w.previewInvitation({...request(0),url:request(1).url})).rejects.toThrow(/private link/);
    await authorize(published);
    await expect(w.previewInvitation(request(0))).rejects.toThrow(/already signed/);
    expect((await w.previewInvitation(request(1))).packetId).toBe(b.packetId);
    const firstView=(await w.clientRequest(token(published),{action:'view'})).proposal;
    expect(firstView.signatures).toHaveLength(2);
    expect(JSON.stringify(firstView)).not.toContain(second.name);
    expect(JSON.stringify(firstView)).not.toContain(second.email);
    expect(firstView.authorizedToRequestBinding).toBe(false);
    expect(w.list()[0].readiness.authorizedToRequestBinding).toBe(false);
    w.state.proposals[0].files[b.packetId]='YWJj';
    await expect(w.previewInvitation(request(1))).rejects.toThrow(/attachment/);
  });
  it('restricts verification and replacement after signing starts and drops superseded links',async()=>{
    const {published,request}=await setup();
    await authorize(published);
    env.isAdministrator=async()=>false;
    expect((await w.operation('paperProposalContext',request(0)))?.canVerify).toBe(false);
    await expect(w.operation('verifyPaperProposal',request(0))).rejects.toThrow(/administrator/);
    await expect(w.operation('revokeProposalAcceptance',{...request(0),version:1})).rejects.toThrow(/administrator/);
    await expect(publish({version:1})).rejects.toThrow(/administrator/);
    env.isAdministrator=async()=>true;
    await publish({version:1});
    await expect(w.previewInvitation(request(1))).rejects.toThrow(/current proposal/);
    await expect(w.clientRequest(token(published,1),{action:'requestCode'})).rejects.toThrow();
    expect(w.state.proposals[0].signatures).toHaveLength(2);
  });
  it.each(['contact','template','draft'])('fails closed on a changed %s during rendering',async field=>{
    const original={...await env.design({}),contact:assigned,defaultContact:assigned};
    const after={...original,defaultContact:field==='contact'?contact:assigned,version:field==='draft'?1:0,templateVersion:field==='template'?1:0};
    env.design=vi.fn().mockResolvedValueOnce(original).mockResolvedValue(after);
    await expect(publish({reviewedContact:assigned})).rejects.toThrow(/changed/);
    expect(w.list()).toHaveLength(0);
  });
  it('requires distinct individual email addresses before preparing any PDF',async()=>{
    await expect(publish({signers:[first,{...second,email:first.email.toUpperCase()}]})).rejects.toThrow(/different email/);
    expect(render.original).not.toHaveBeenCalled();
  });
});

it('shows mismatched selections to staff and signers without exposing another signer’s records',async()=>{
 const p=await publish({optionalQuoteIds:['extra'],signers:[
   {name:'Test Signer',email:'first@example.invalid',authorityBasis:'President'},
   {name:'Test Signer',email:'second@example.invalid',authorityBasis:'Treasurer'}]});
 await authorize(p,decision('SELECT'));
 const second=token(p,1);await verify(second);
 await sign(second,'ACKNOWLEDGMENT',decision('DECLINE'));
 await sign(second,'BINDING_AUTHORIZATION',decision('DECLINE'));
 const result=await w.clientRequest(second,{action:'view'});
 expect(result.proposal).toMatchObject({choicesDiffer:true,authorizedToRequestBinding:false});
 expect(result.proposal.signatures).toHaveLength(2);
 expect((await w.operation('proposalAcceptance',{accountId:'a',optionId:'package'}))?.proposal.choicesDiffer).toBe(true);
 expect(env.plans.get('a')?.selectedOptionId).toBeNull();
});

it.each(['electronic first','paper first','disagree'])('protects shared property across three standalone GL offers with mixed signatures (%s)',async order=>{
  rows.Document=[];
  const plan=env.plans.get('a')!, property=rows.Quote[0];
  property.premium=16000;
  plan.requiredLines=['Property','General Liability'];
  const ids=['package','second','third'];
  plan.options=ids.map((id,i)=>{
    const gl={...property,id:'gl'+i,lines:['General Liability'],glEachOccurrence:(i+1)*1000000,premium:[2200,3100,3800][i]};
    rows.Quote.push(gl);
    return {id,name:'Property and GL '+(i+1),quoteIds:[property.id,gl.id],reviewed:{at:new Date().toISOString(),by:'rep',
      terms:{q:packageTerms(property),[gl.id]:packageTerms(gl)}}};
  });
  const base=await PDFDocument.create();base.addPage();
  render.original.mockResolvedValueOnce({bytes:new Uint8Array(await base.save()),filename:'fixture.pdf'});
  const published=await publish({alternativeOptionIds:ids,signers:[
    {name:'Test Signer',email:'one@example.invalid',authorityBasis:'President'},
    {name:'Paper Signer',email:'two@example.invalid',authorityBasis:'Treasurer'}]});
  const proposal=w.state.proposals[0];
  expect(proposal.quotes.map(q=>q.id).sort()).toEqual(['gl0','gl1','gl2','q']);
  const chosen={...decision(),packageId:'second'};
  const electronic=()=>authorize(published,chosen);
  const paper=async()=>{
    const common={accountId:'a',proposalId:proposal.snapshot.id,signerId:proposal.snapshot.signers[1].id,
      decision:{...chosen,packageId:order==='disagree'?'third':'second'}};
    for(const intent of ['ACKNOWLEDGMENT','BINDING_AUTHORIZATION']){
      const packet=await w.operation('preparePaperProposal',{...common,intent,blankDecisions:intent==='ACKNOWLEDGMENT'});
      const packetId=packet!.packetId;
      await w.operation('verifyPaperProposal',{...common,packetId,documentId:'sample-return-'+packetId,documentVersion:new Date().toISOString(),
        signedAt:new Date().toISOString(),name:'Paper Signer',title:'Treasurer',evidence:'Fictional return',
        exactVersionReviewed:true,signatureReviewed:true,authorityReviewed:true,decisionsReviewed:true});
      if(intent==='ACKNOWLEDGMENT')await expect(confirm(published)).rejects.toThrow(/authorization/);
    }
  };
  if(order==='paper first')await paper();else await electronic();
  expect(plan.selectedOptionId).toBeNull();
  await expect(confirm(published)).rejects.toThrow(/authorization/);
  w=createLocalWorkflow(env,JSON.parse(JSON.stringify(w.state)));
  if(order==='paper first')await electronic();else await paper();
  expect(w.state.proposals[0].signatures.map(s=>s.method).sort()).toEqual(['EMAIL_CODE','EMAIL_CODE','PAPER_VERIFIED','PAPER_VERIFIED']);
  if(order==='disagree'){
    expect(plan.selectedOptionId).toBeNull();
    for(const id of ['q','gl0','gl1','gl2'])await expect(confirm(published,id)).rejects.toThrow(/authorization/);
    return;
  }
  expect(plan.selectedOptionId).toBe('second');
  expect(Object.keys(plan.selectedTerms!).sort()).toEqual(['gl1','q']);
  for(const id of ['gl0','gl2'])await expect(confirm(published,id)).rejects.toThrow(/authorization/);
  await confirm(published);await bind();
  // The first bound policy creates a client. The open GL keeps it on the lead list.
  const selection=dashboardLeadSelection(plan)!;
  expect(rows.Account[0].stage).toBe('CLIENT');
  expect(unfinishedSelectedPackage(selection,rows.Quote)).toBe(true);
  const progress=await w.operation('packageProgress',{accountId:'a',optionId:'second'});
  expect(progress?.items.map((i:any)=>i.stage).sort()).toEqual(['HANDOFF','REQUEST']);
  await confirm(published,'gl1');await bind('gl1');
  expect(unfinishedSelectedPackage(selection,rows.Quote)).toBe(false);
  expect(rows.Policy.map(p=>p.quoteId)).toEqual(['q','gl1']);
  expect(w.state.handoffs.map(h=>h.quoteId)).toEqual(['q','gl1']);
},25000);

it('rejects overlooked additions or mailing, including a quote added after the rep reviewed a saved draft',async()=>{
 const {defaultProposalPreparation}=await import('../../../shared/proposalPreparation');
 const prep={...defaultProposalPreparation(),comparisonOnly:true};
 const design=await env.design({});env.design=async()=>({...design,customization:{...design.customization,preparation:prep}});
 await expect(publish()).rejects.toThrow(/proposal use/);
 prep.omittedQuoteIds=['extra'];await expect(publish()).rejects.toThrow(/mailing address/);
 prep.mailing.mode='PROPERTY';rows.Quote.push({...rows.Quote[1],id:'new-alternative'});
 await expect(publish()).rejects.toThrow(/proposal use/);
 prep.omittedQuoteIds.push('new-alternative');await publish();
 expect(w.state.proposals[0].optionalQuotes).toHaveLength(0);
});

it('reflects reviewed terms without allowing a stale or duplicate review or changing the original quote',async()=>{
  const p=await publish();await authorize(p);await confirm(p);
  const {policy}=await bind();
  const [row]=w.pendingSetups();expect(row.id).toBe(policy.id);
  const payload={...row,policyId:row.id,premium:(row.premiumCents/100).toFixed(2),agencyRate:'10',evidence:'Reviewed original binding'};
  const state=async()=> (await w.operation('policyHandoffs',{accountId:'a'}))!.handoffs[0].tasks.find((t:any)=>t.id==='commissionSetup');
  for(const invalid of [{producerId:'different'},{agencyRate:''},{agencyRate:'101'},{premium:'1.00'}]){
    await expect(w.adoptPolicy({...payload,...invalid})).rejects.toThrow();
    expect((await state()).status).toBe('OPEN');
  }
  await w.adoptPolicy(payload);expect((await state()).status).toBe('DONE');
  expect(w.pendingSetups()).toEqual([]);expect(rows.Quote[0].commissionPct==null).toBe(true);
  await expect(w.adoptPolicy(payload)).rejects.toThrow();
});

it('records separate drawn applications for selected quotes with a fresh review and signature for each',async()=>{
  const published=await publish({optionalQuoteIds:['extra']});
  const proposal=w.state.proposals[0],t=await authorize(published,decision('SELECT'));
  const firstTwo=structuredClone(proposal.signatures);
  const fields=[{kind:'SIGNATURE' as const,page:1,x:.22,y:.6,width:.34,height:.05}];
  const pdf=await PDFDocument.create();pdf.addPage([612,792]);
  const source=await pdf.save();
  const sha256=Buffer.from(await webcrypto.subtle.digest('SHA-256',new Uint8Array(source))).toString('hex');
  proposal.applications=['q','extra'].map(id=>({quoteId:id,documentId:'blank-'+id,pdfKey:'form-'+id,sha256,electronic:{fields,signerId:'signer-1'}}));
  for(const form of proposal.applications)proposal.files[form.pdfKey]=Buffer.from(source).toString('base64');
  const signInput={action:'signApplication',proposalId:proposal.snapshot.id,authorizationId:firstTwo[1].id,sourceSha256:sha256,
    signature:{kind:'DRAWN',strokes:[[{x:10,y:18},{x:39,y:45},{x:130,y:49}]]},adoptSignature:true,confirmed:true};
  const request={accountId:'a',quoteId:'q',proposalId:proposal.snapshot.id,version:0,requirementsReviewed:true};
  await expect(w.operation('recordBindingRequest',request)).rejects.toThrow();
  await w.clientRequest(t,{action:'reviewApplication',quoteId:'q',sourceSha256:sha256});
  await expect(w.clientRequest(t,{...signInput,quoteId:'extra'})).rejects.toThrow('Review');
  const result=await w.clientRequest(t,{...signInput,quoteId:'q'});
  expect(result).toMatchObject({delivery:'preview',preview:{attachmentId:result.recordId}});
  expect(proposal.signatures).toEqual(firstTwo);
  expect(proposal.applicationAudit![0].signature).toEqual(signInput.signature);
  expect(w.list()[0].pendingApplications).toHaveLength(1);
  await expect(w.operation('recordBindingRequest',{...request,applicationRecordId:result.recordId})).rejects.toThrow('Review');
  await w.operation('recordBindingRequest',{...request,applicationRecordId:result.recordId,applicationVerified:true});
  expect(w.state.bindings.q.binding.signedApplication?.archive.sha256).toBe(proposal.applications[0].signed!.pdfSha256);
  await expect(w.operation('recordBindingRequest',{...request,quoteId:'extra',applicationRecordId:result.recordId,applicationVerified:true})).rejects.toThrow();
  await w.clientRequest(t,{action:'reviewApplication',quoteId:'extra',sourceSha256:sha256});
  const second=await w.clientRequest(t,{...signInput,quoteId:'extra'});
  expect(second.recordId).not.toBe(result.recordId);
  expect(w.list()[0].pendingApplications).toHaveLength(0);
  expect(w.list()[0].applicationRecords).toHaveLength(2);
  expect(proposal.files['form-q']).toEqual(Buffer.from(source).toString('base64'));
});
