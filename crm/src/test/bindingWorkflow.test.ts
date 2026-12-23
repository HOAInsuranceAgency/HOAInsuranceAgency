// @vitest-environment node
import {beforeEach,afterEach,it,expect,vi} from 'vitest';
const h=vi.hoisted(()=>({rows:new Map<string,any>(),quote:vi.fn(),current:vi.fn(),commit:vi.fn(),document:vi.fn(),read:vi.fn(),archive:vi.fn(),download:vi.fn()}));
vi.mock('../../amplify/functions/communications/store',async original=>({...await original<typeof import('../../amplify/functions/communications/store')>(),get:async(id:string)=>h.rows.get(id),commit:h.commit}));
vi.mock('../../amplify/functions/proposal-client/store',()=>({proposalKey:(id:string)=>`proposal:${id}`,currentProposal:h.current}));
vi.mock('../../amplify/functions/communications/archivedEvidence',()=>({readEvidencePdf:h.read,archiveEvidence:h.archive,archivedEvidenceDownload:h.download}));
vi.mock('../../amplify/functions/communications/data',()=>({dataClient:async()=>({models:{Quote:{get:h.quote},Document:{get:h.document}}})}));
vi.mock('../../amplify/functions/communications/workflow',()=>({accountRows:async(_:string,kind:string)=>[...h.rows.values()].filter(r=>r.kind===kind)}));
import {verifiedBindingProposal,confirmedBindingChecks,bindingWorkflowOperation} from '../../amplify/functions/communications/bindingWorkflow';
import {row} from '../../amplify/functions/communications/store';
const decision={packageId:'package',elections:[{optionId:'opt',choice:'DECLINE'}],questions:''};
beforeEach(()=>{
  vi.useFakeTimers();vi.setSystemTime(new Date('2026-12-02T15:00:00Z'));vi.clearAllMocks();h.rows.clear();vi.stubEnv('COMMUNICATION_TABLE','Communications');vi.stubEnv('ACTIVITY_TABLE','Activities');
  const s={id:'p',reference:'HOA-T',version:1,accountId:'a',sourceFingerprint:'terms',createdAt:'2026-12-01T15:00:00Z',expiresAt:'2026-12-08T15:00:00Z',offerExpiresAt:'2026-12-09T15:00:00Z',wordingVersion:'v1',packageIds:['package'],signers:[{id:'s',name:'Signer',required:true}],options:[{id:'opt',quoteId:'optional',quoted:true}],requestedEffectiveAt:'2027-01-01T05:01:00Z'};
  const record={proposalId:'p',proposalVersion:1,sourceFingerprint:'terms',signerId:'s',decision,name:'Signer',title:'President',authorityConfirmed:true,method:'EMAIL_CODE',verifiedAt:'2026-12-02T14:00:00Z',electronicConsentAt:'2026-12-02T14:01:00Z',signedAt:'2026-12-02T14:02:00Z',wordingVersion:'v1'};
  h.rows.set('proposal:p',row('PROPOSAL_ACCEPTANCE','proposal:p',{snapshot:s,optionId:'package',quotes:[{id:'q'}],materialTerms:{q:'terms',optional:'terms'},signatures:[{...record,intent:'ACKNOWLEDGMENT'},{...record,intent:'BINDING_AUTHORIZATION'}]}));
  h.rows.set('proposal-current:a:package',row('PROPOSAL_CURRENT','proposal-current:a:package',{proposalId:'p'}));
  h.quote.mockResolvedValue({data:{id:'q',accountId:'a',status:'QUOTED'}});h.current.mockImplementation(async (proposal,observe)=>{
    for(const id of Object.keys(proposal.data.materialTerms))observe?.(id,{id,accountId:'a',premium:1234});
    return {fingerprint:'terms',checks:[]};
  });
  h.commit.mockImplementation(async(writes:any[])=>{for(const w of writes)if(w.Put)h.rows.set(w.Put.Item.id,w.Put.Item);});
});
afterEach(()=>{vi.useRealTimers();vi.unstubAllEnvs();});
it('accepts separate signatures and fences both version and current publication',async()=>{
  const proof=await verifiedBindingProposal('a','q','p');expect(proof.checks).toEqual(expect.arrayContaining([expect.objectContaining({ConditionCheck:expect.objectContaining({Key:{id:'proposal:p'}})}),expect.objectContaining({ConditionCheck:expect.objectContaining({Key:{id:'proposal-current:a:package'}})})]));
});
it.each(['other account','declined option','ack only','changed quote','withdrawn proposal','replaced publication','expired offer'])('refuses %s',async(reason)=>{
  let account='a',quote='q';const p=h.rows.get('proposal:p').data;
  if(reason==='other account')account='b';if(reason==='declined option')quote='optional';if(reason==='ack only')p.signatures.pop();if(reason==='changed quote')h.current.mockResolvedValue({fingerprint:'changed',checks:[]});if(reason==='withdrawn proposal')p.snapshot.revokedAt=new Date().toISOString();if(reason==='replaced publication')h.rows.get('proposal-current:a:package').data.proposalId='new';if(reason==='expired offer')p.snapshot.offerExpiresAt='2026-12-01T15:00:00Z';
  await expect(verifiedBindingProposal(account,quote,'p')).rejects.toThrow();expect(h.commit).not.toHaveBeenCalled();
});
it('requires every signer on the same decisions',async()=>{
  h.rows.get('proposal:p').data.snapshot.signers.push({id:'s2',name:'Second signer',required:true});await expect(verifiedBindingProposal('a','q','p')).rejects.toThrow('Second signer');
});
it('records the carrier request separately from confirmation and rejects a changed effective time',async()=>{
  const input={accountId:'a',quoteId:'q',proposalId:'p',version:0,requirementsReviewed:true,evidence:'Carrier request message 42'};
  await bindingWorkflowOperation('recordBindingRequest',input,'rep');await expect(confirmedBindingChecks('a','q')).rejects.toThrow('carrier confirmation');
  await expect(bindingWorkflowOperation('recordCarrierConfirmation',{...input,version:1,effectiveAt:'2027-01-02T05:01:00Z'},'rep')).rejects.toThrow('different effective');
  await bindingWorkflowOperation('recordCarrierConfirmation',{...input,version:1,evidence:'Binder 123',effectiveAt:'2027-01-01T05:01:00Z'},'rep');
  expect((await confirmedBindingChecks('a','q')).binding).toMatchObject({state:'CONFIRMED',requestEvidence:'Carrier request message 42',confirmationEvidence:'Binder 123'});
});
it.each([false,true])('tracks only the base and accepted addition when the addition binds first (single program %s)',async(single)=>{
  const p=h.rows.get('proposal:p').data;
  if(single){
    p.snapshot.singleProgram=true;
    p.snapshot.declinableQuoteIds=['optional','declined'];
    p.information={program:{choiceMode:'POLICY_ELECTIONS',removableQuoteIds:['optional','declined'],marketing:[]}};
  }
  p.optionalQuotes=[{id:'optional'},{id:'declined'}];
  p.materialTerms.declined='terms';
  p.snapshot.options.push({id:'second',quoteId:'declined',quoted:true});
  const selections={packageId:'package',elections:[{optionId:'opt',choice:'SELECT'},{optionId:'second',choice:'DECLINE'}],questions:''};
  p.signatures=p.signatures.map((s:any)=>({...s,decision:selections}));
  await expect(verifiedBindingProposal('a','declined','p')).rejects.toThrow('did not select');
  h.quote.mockResolvedValue({data:{id:'optional',accountId:'a',status:'QUOTED'}});
  const input={accountId:'a',quoteId:'optional',proposalId:'p',version:0,requirementsReviewed:true,evidence:'Request'};
  await bindingWorkflowOperation('recordBindingRequest',input,'rep');
  await bindingWorkflowOperation('recordCarrierConfirmation',{...input,version:1,effectiveAt:p.snapshot.requestedEffectiveAt,evidence:'Carrier binder'},'rep');
  const {selection}=await confirmedBindingChecks('a','optional');
  expect(selection).toMatchObject({selectedOptionId:'package',selectedOptionalQuoteIds:['optional'],declinedOptionalQuoteIds:['declined']});
  expect(Object.keys(selection.selectedTerms).sort()).toEqual(['optional','q']);
});
it('links an attested send without typing and still requires carrier confirmation evidence',async()=>{
  const input={accountId:'a',quoteId:'q',proposalId:'p',version:1,requirementsReviewed:true,evidence:'request'};
  await expect(bindingWorkflowOperation('recordBindingRequest',input,'rep')).rejects.toThrow('changed');
  expect(h.commit).not.toHaveBeenCalled();
  await bindingWorkflowOperation('recordBindingRequest',{...input,version:0,evidence:''},'rep');
  await expect(bindingWorkflowOperation('recordCarrierConfirmation',{...input,version:1,evidence:'',effectiveAt:'2027-01-01T05:01:00Z'},'rep')).rejects.toThrow('reference');
  await bindingWorkflowOperation('recordCarrierConfirmation',{...input,version:1,evidence:'Binder 123',effectiveAt:'2027-01-01T05:01:00Z'},'rep');
  expect((await confirmedBindingChecks('a','q')).binding).toMatchObject({requestEvidence:expect.stringContaining('HOA-T v1 · Quote q'),requestedBy:'rep'});
});

it('preserves a timely recorded carrier confirmation when policy recording happens after offer expiry',async()=>{
 const input={accountId:'a',quoteId:'q',proposalId:'p',version:0,requirementsReviewed:true,evidence:'Request'};
 await bindingWorkflowOperation('recordBindingRequest',input,'rep');await bindingWorkflowOperation('recordCarrierConfirmation',{...input,version:1,evidence:'Binder confirmed',effectiveAt:'2027-01-01T05:01:00Z'},'rep');
 vi.setSystemTime(new Date('2026-12-15T15:00:00Z'));
 expect((await confirmedBindingChecks('a','q')).binding.state).toBe('CONFIRMED');
 const context=await bindingWorkflowOperation('bindingWorkflow',{accountId:'a',quoteId:'q'},'rep');expect(context.proposals![0].ready).toBe(true);
 h.current.mockResolvedValue({fingerprint:'changed',checks:[]});await expect(confirmedBindingChecks('a','q')).rejects.toThrow('changed');
});

it('retains an immutable carrier PDF with its source version and account boundary',async()=>{
 vi.stubEnv('DOCUMENT_TABLE','Documents');h.document.mockResolvedValue({data:{id:'d',entityId:'a',entityType:'ACCOUNT',name:'Carrier request.pdf',contentType:'application/pdf',s3Key:'documents/ACCOUNT/a/d/carrier.pdf',updatedAt:'v1'}});h.read.mockResolvedValue({sha256:'sha'});h.archive.mockResolvedValue({key:'private-evidence/a/carrier/sha.pdf',sha256:'sha'});h.download.mockResolvedValue('https://example.invalid/retained');
 const input={accountId:'a',quoteId:'q',proposalId:'p',version:0,evidence:'Sent carrier request',requirementsReviewed:true,documentId:'d',documentVersion:'v1'};
 await bindingWorkflowOperation('recordBindingRequest',input,'rep');
 expect(h.archive).toHaveBeenCalledWith('a','carrier','documents/ACCOUNT/a/d/carrier.pdf',{sha256:'sha'});
 expect(h.rows.get('binding:q').data.requestDocument).toMatchObject({documentId:'d',documentVersion:'v1',archive:{sha256:'sha'}});
 expect(h.commit.mock.calls[0][0]).toEqual(expect.arrayContaining([expect.objectContaining({ConditionCheck:expect.objectContaining({TableName:'Documents',Key:{id:'d'}})})]));
 await expect(bindingWorkflowOperation('bindingEvidenceDocument',{accountId:'a',quoteId:'q',intent:'REQUEST'},'rep')).resolves.toEqual({url:'https://example.invalid/retained'});
 await expect(bindingWorkflowOperation('bindingEvidenceDocument',{accountId:'b',quoteId:'q',intent:'REQUEST'},'rep')).rejects.toThrow('this account');
});
it('refuses a changed or unrelated carrier PDF before recording the request',async()=>{
 h.document.mockResolvedValue({data:{id:'d',entityId:'b',entityType:'ACCOUNT',contentType:'application/pdf',s3Key:'documents/ACCOUNT/b/d/carrier.pdf',updatedAt:'v2'}});
 await expect(bindingWorkflowOperation('recordBindingRequest',{accountId:'a',quoteId:'q',proposalId:'p',version:0,evidence:'Carrier email',requirementsReviewed:true,documentId:'d',documentVersion:'v1'},'rep')).rejects.toThrow('current carrier PDF');expect(h.commit).not.toHaveBeenCalled();
});

it('preserves exact earlier carrier deadlines instead of moving them for weekends',async()=>{
 const deadline='2026-12-02T17:00:00Z';
 await bindingWorkflowOperation('recordBindingRequest',{accountId:'a',quoteId:'q',proposalId:'p',version:0,requirementsReviewed:true,evidence:'Carrier requested noon response',carrierDeadlineAt:deadline},'rep');
 expect(h.rows.get('binding:q').data).toMatchObject({carrierDeadlineAt:'2026-12-02T17:00:00.000Z',followUpAt:'2026-12-02T17:00:00.000Z'});
});
it('retains routine follow-up when a carrier deadline is later and rejects timestamps without zones',async()=>{
 const input={accountId:'a',quoteId:'q',proposalId:'p',version:0,requirementsReviewed:true,evidence:'Carrier reference'};
 await expect(bindingWorkflowOperation('recordBindingRequest',{...input,carrierDeadlineAt:'2026-12-07T12:00'},'rep')).rejects.toThrow('timezone');
 await bindingWorkflowOperation('recordBindingRequest',{...input,carrierDeadlineAt:'2026-12-07T12:00:00-05:00'},'rep');
 expect(h.rows.get('binding:q').data).toMatchObject({carrierDeadlineAt:'2026-12-07T17:00:00.000Z',followUpAt:'2026-12-03T22:00:00.000Z'});
});
it('shows after-hours routing without blocking an otherwise authorized request',async()=>{
 vi.setSystemTime(new Date('2026-12-02T23:00:00Z'));
 const result=await bindingWorkflowOperation('bindingWorkflow',{accountId:'a',quoteId:'q'},'rep');
 expect(result).toMatchObject({timing:{withinHours:false,staffedAfterHours:false,nextStaffedAt:'2026-12-03T14:00:00.000Z',timezone:'America/New_York'}});
 await expect(bindingWorkflowOperation('recordBindingRequest',{accountId:'a',quoteId:'q',proposalId:'p',version:0,requirementsReviewed:true,evidence:'Authorized request sent'},'rep')).resolves.toMatchObject({binding:{state:'REQUESTED'}});
});

it('requires independent carrier confirmation throughout a two-policy binding journey',async()=>{
 const proposal=h.rows.get('proposal:p').data;proposal.quotes.push({id:'q2'});proposal.materialTerms.q2='terms';
 h.quote.mockImplementation(async({id})=>({data:{id,accountId:'a',status:'QUOTED'}}));
 const request={accountId:'a',proposalId:'p',version:0,requirementsReviewed:true,evidence:'First carrier request'};
 await bindingWorkflowOperation('recordBindingRequest',{...request,quoteId:'q'},'rep');
 await bindingWorkflowOperation('recordCarrierConfirmation',{...request,quoteId:'q',version:1,evidence:'First carrier binder',effectiveAt:'2027-01-01T05:01:00Z'},'rep');
 expect((await confirmedBindingChecks('a','q')).binding.confirmationEvidence).toBe('First carrier binder');
 await expect(confirmedBindingChecks('a','q2')).rejects.toThrow('carrier confirmation');
 await expect(bindingWorkflowOperation('recordCarrierConfirmation',{...request,quoteId:'q2',effectiveAt:'2027-01-01T05:01:00Z'},'rep')).rejects.toThrow('Record a carrier request');
 await bindingWorkflowOperation('recordBindingRequest',{...request,quoteId:'q2',evidence:'Second carrier request'},'rep');
 await expect(confirmedBindingChecks('a','q2')).rejects.toThrow('carrier confirmation');
 await bindingWorkflowOperation('recordCarrierConfirmation',{...request,quoteId:'q2',version:1,evidence:'Second carrier binder',effectiveAt:'2027-01-01T05:01:00Z'},'rep');
 expect((await confirmedBindingChecks('a','q2')).binding).toMatchObject({quoteId:'q2',requestEvidence:'Second carrier request',confirmationEvidence:'Second carrier binder'});
 expect((await confirmedBindingChecks('a','q')).binding.confirmationEvidence).toBe('First carrier binder');
});
it('retains the first confirmation but rejects a remaining carrier after the reviewed package changes',async()=>{
 const proposal=h.rows.get('proposal:p').data;proposal.quotes.push({id:'q2'});proposal.materialTerms.q2='terms';
 h.quote.mockImplementation(async({id})=>({data:{id,accountId:'a',status:'QUOTED'}}));
 const request={accountId:'a',quoteId:'q',proposalId:'p',version:0,requirementsReviewed:true,evidence:'First request'};
 await bindingWorkflowOperation('recordBindingRequest',request,'rep');
 await bindingWorkflowOperation('recordCarrierConfirmation',{...request,version:1,evidence:'Retained binder',effectiveAt:'2027-01-01T05:01:00Z'},'rep');
 h.current.mockResolvedValue({fingerprint:'revised-package',checks:[]});h.commit.mockClear();
 await expect(bindingWorkflowOperation('recordBindingRequest',{...request,quoteId:'q2'},'rep')).rejects.toThrow('changed');
 expect(h.commit).not.toHaveBeenCalled();expect(h.rows.has('binding:q2')).toBe(false);
 expect(h.rows.get('binding:q').data.confirmationEvidence).toBe('Retained binder');
});

it('never permits a competing quote after the client signs a different alternative',async()=>{
 const p=h.rows.get('proposal:p').data;p.quotes=[{id:'q'},{id:'other'}];p.optionalQuotes=[];p.alternatives=[{id:'package',name:'First',quoteIds:['q']},{id:'second',name:'Second',quoteIds:['other']}];p.snapshot.packageIds=['package','second'];p.materialTerms.other='terms';
 p.signatures=p.signatures.map((s:any)=>({...s,decision:{...s.decision,packageId:'second'}}));
 await expect(verifiedBindingProposal('a','q','p')).rejects.toThrow('did not select');await expect(verifiedBindingProposal('a','other','p')).resolves.toBeDefined();
});

it('returns the timezone frozen in the signed proposal for binding display',async()=>{
 h.rows.get('proposal:p').data.snapshot.requestedTimezone='America/Los_Angeles';
 const result=await bindingWorkflowOperation('bindingWorkflow',{accountId:'a',quoteId:'q'},'rep');
 expect(result.proposals![0]).toMatchObject({effectiveAt:'2027-01-01T05:01:00Z',requestedTimezone:'America/Los_Angeles'});
});

it('holds the requested policy for its application and uses only the signed, verified copy as evidence',async()=>{
  const p=h.rows.get('proposal:p').data;
  p.signatures[1].id='auth';
  const form=p.applications=[{electronic:{signerId:'s'},documentId:'doc',sha256:'original',quoteId:'q'}];
  const input={accountId:'a',quoteId:'q',proposalId:'p',version:0,requirementsReviewed:true,applicationVerified:true,applicationRecordId:'application'};
  const call=(patch={})=>bindingWorkflowOperation('recordBindingRequest',{...input,...patch},'rep');
  const ctx=await bindingWorkflowOperation('bindingWorkflow',input,'rep');
  expect(ctx.proposals![0]).toMatchObject({ready:false,applicationRequired:true,applicationSigner:'Signer'});
  await expect(call()).rejects.toThrow('electronically signed');
  Object.assign(form[0],{signed:{id:'application',authorizationId:'auth',pdfKey:'signed.pdf',pdfSha256:'signed',documentId:'doc',
    signerId:'s',quoteId:'q',sourceSha256:'original',proposalId:'p',proposalVersion:1,sourceFingerprint:'terms'}});
  await expect(call({applicationVerified:false})).rejects.toThrow('electronically signed');
  await expect(call({documentId:'override'})).rejects.toThrow('electronically signed');
  await expect(call({applicationRecordId:'wrong'})).rejects.toThrow('electronically signed');
  h.read.mockResolvedValueOnce({sha256:'tampered'});
  await expect(call()).rejects.toThrow('could not be verified');
  h.read.mockResolvedValueOnce({sha256:'signed'});h.archive.mockResolvedValueOnce({key:'archive',sha256:'signed'});
  await call();
  expect(h.rows.get('binding:q').data.signedApplication).toMatchObject({documentId:'application',archive:{sha256:'signed'}});
});

it('requires explicit review of the old confirmation and preserves it separately when starting over',async()=>{
  const prior={accountId:'a',quoteId:'q',proposalId:'old',proposalVersion:1,state:'CONFIRMED',confirmationEvidence:'Previous binder',confirmationDocument:{archive:{key:'retained'}}};
  h.rows.set('binding:q',row('BINDING_WORKFLOW','binding:q',prior));
  const input={accountId:'a',quoteId:'q',proposalId:'p',version:1,requirementsReviewed:true,evidence:'New carrier request'};
  const request=(ref?:string)=>bindingWorkflowOperation('recordBindingRequest',{...input,replaceConfirmedProposalId:ref},'rep');
  await expect(request()).rejects.toThrow('previous confirmation');
  await expect(request('unrelated')).rejects.toThrow('previous confirmation');
  expect(h.commit).not.toHaveBeenCalled();
  await request('old');
  expect(h.rows.get('binding-history:q:1').data).toMatchObject({previous:prior,replacementProposalId:'p',replacedBy:'rep'});
  expect(h.rows.get('binding:q').data).toMatchObject({proposalId:'p',state:'REQUESTED'});
  expect(h.rows.get('binding:q').data).not.toHaveProperty('confirmationEvidence');
  const context=await bindingWorkflowOperation('bindingWorkflow',{accountId:'a',quoteId:'q'},'rep');
  expect(context.history).toMatchObject([{version:1,confirmationPdf:true,requestPdf:false}]);
  h.download.mockResolvedValueOnce('https://example.invalid/prior');
  const archived=()=>bindingWorkflowOperation('bindingEvidenceDocument',{accountId:'a',quoteId:'q',historyVersion:1,intent:'CONFIRMATION'},'rep');
  await expect(archived()).resolves.toEqual({url:'https://example.invalid/prior'});
  expect(h.download).toHaveBeenCalledWith('a',{key:'retained'});
  h.rows.get('binding-history:q:1').accountId='other';
  await expect(archived()).rejects.toThrow('on this quote');
  await expect(confirmedBindingChecks('a','q')).rejects.toThrow('carrier confirmation');
  await bindingWorkflowOperation('recordCarrierConfirmation',{...input,version:2,effectiveAt:'2027-01-01T05:01:00Z',evidence:'Updated binder'},'rep');
  await expect(bindingWorkflowOperation('recordBindingRequest',{...input,version:3,replaceConfirmedProposalId:'p'},'rep')).rejects.toThrow('already recorded');
});
