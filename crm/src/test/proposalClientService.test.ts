// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const h=vi.hoisted(()=>({readPdf:vi.fn(),rows:new Map<string,any>(),commit:vi.fn(),mail:vi.fn(),writePdf:vi.fn(),current:vi.fn()}));
vi.mock('../../amplify/functions/communications/store',async original=>({...await original<typeof import('../../amplify/functions/communications/store')>(),get:async(id:string)=>h.rows.get(id),commit:h.commit}));
vi.mock('../../amplify/functions/transactional-mail/client',()=>({TransactionalMailClient:class{send=h.mail;}}));
vi.mock('../../amplify/functions/proposal-client/store',()=>({currentProposal:h.current,proposalKey:(id:string)=>`proposal:${id}`,proposalDownload:async()=> 'https://example.invalid/signed.pdf',writeProposalPdf:h.writePdf,proposalPdfBytes:h.readPdf}));
vi.mock('../../amplify/functions/proposal-client/recordPdf',()=>({signedRecordPdf:async()=>new Uint8Array([1,2])}));
import { proposalClientAction as action } from '../../amplify/functions/proposal-client/service';
import { hash, row } from '../../amplify/functions/communications/store';
import { acceptanceWording, ACCEPTANCE_WORDING_VERSION } from '../../../shared/proposalAcceptance';
import { DEFAULT_PROPOSAL_TEMPLATE } from '../../../shared/proposalDesign';
const token='a'.repeat(43),now='2026-12-02T15:00:00.000Z',decision={packageId:'option',elections:[],questions:''};
beforeEach(()=>{
  vi.clearAllMocks();h.rows.clear();vi.useFakeTimers();vi.setSystemTime(new Date(now));process.env.COMMUNICATION_TABLE='Communications';
  h.current.mockResolvedValue({fingerprint:'current',checks:[]});h.mail.mockResolvedValue({});h.writePdf.mockResolvedValue(undefined);
  h.commit.mockImplementation(async(writes:any[])=>{for(const w of writes)if(w.Put){const old=h.rows.get(w.Put.Item.id);if(w.Put.ExpressionAttributeValues?.[':v']!=null&&old?.version!==w.Put.ExpressionAttributeValues[':v'])throw new Error('Version conflict');if(w.Put.ConditionExpression==='attribute_not_exists(id)'&&old)throw new Error('Already exists');}for(const w of writes)if(w.Put)h.rows.set(w.Put.Item.id,structuredClone(w.Put.Item));});
  const snapshot={id:'p',reference:'HOA-TEST',version:1,accountId:'a',sourceFingerprint:'current',createdAt:'2026-12-01T15:00:00Z',expiresAt:'2026-12-08T15:00:00Z',offerExpiresAt:'2026-12-20T05:00:00Z',wordingVersion:ACCEPTANCE_WORDING_VERSION,packageIds:['option'],options:[],signers:[{id:'signer-1',name:'Test Signer',email:'signer@example.invalid',authorityBasis:'Board president',required:true}],requestedEffectiveAt:'2027-01-01T05:01:00Z'};
  h.rows.set('proposal:p',row('PROPOSAL_ACCEPTANCE','proposal:p',{snapshot,accountName:'PRIVATE ASSOCIATION',packageName:'Package',optionId:'option',quotes:[],optionalQuotes:[],materialTerms:{q:'private terms'},design:{template:DEFAULT_PROPOSAL_TEMPLATE},wording:acceptanceWording({association:'PRIVATE ASSOCIATION',reference:'HOA-TEST',version:1,date:'December 1',agency:'HOA Insurance Agency'}),pdfKey:'proposals/a/p/proposal.pdf',signatures:[],withdrawnSignerIds:[]},{accountId:'a'}));
  h.rows.set(`proposal-token:${hash(token)}`,row('PROPOSAL_TOKEN',`proposal-token:${hash(token)}`,{proposalId:'p',signerId:'signer-1'}));
});
afterEach(()=>vi.useRealTimers());
async function verify(){await action({action:'requestCode',token,email:'attacker@example.invalid'});const code=h.mail.mock.calls.at(-1)![0].input.Content.Simple.Body.Text.Data.match(/code is (\d{6})/)[1];const result=await action({action:'verifyCode',token,code});if(!('session' in result))throw new Error('Missing session');return String(result.session);}
const sign=(session:string,intent='ACKNOWLEDGMENT',patch={})=>action({action:'sign',token,session,intent,decision,name:'Test Signer',title:'President',authority:true,consent:true,accessConfirmed:true,adoptSignature:true,signature:{kind:'TYPED',text:'Test Signer'},...patch});
it('reveals only reference and masked email until the designated signer verifies',async()=>{const result=await action({action:'view',token});expect(result).toMatchObject({verified:false,maskedEmail:'s***@example.invalid'});expect(JSON.stringify(result)).not.toContain('PRIVATE ASSOCIATION');expect(result).not.toHaveProperty('proposal');});
it('sends codes only to the stored signer and persists neither codes nor raw tokens',async()=>{const session=await verify();expect(h.mail.mock.calls[0][0].input.Destination).toEqual({ToAddresses:['signer@example.invalid']});expect(JSON.stringify([...h.rows.values()])).not.toContain(token);expect(JSON.stringify([...h.rows.values()])).not.toContain(session);expect(await action({action:'view',token,session})).toMatchObject({verified:true,proposal:{accountName:'PRIVATE ASSOCIATION'}});});
it('enforces resend cooldown, attempt limits and single-use codes',async()=>{await action({action:'requestCode',token});await expect(action({action:'requestCode',token})).rejects.toThrow('wait');const code=h.mail.mock.calls[0][0].input.Content.Simple.Body.Text.Data.match(/code is (\d{6})/)[1];const wrong=code==='000000'?'000001':'000000';for(let i=0;i<5;i++)await expect(action({action:'verifyCode',token,code:wrong})).rejects.toThrow('did not match');await expect(action({action:'verifyCode',token,code})).rejects.toThrow('fresh');});
it('cannot reuse an accepted code or use an expired session',async()=>{const session=await verify();const code=h.mail.mock.calls[0][0].input.Content.Simple.Body.Text.Data.match(/code is (\d{6})/)[1];await expect(action({action:'verifyCode',token,code})).rejects.toThrow('fresh');vi.advanceTimersByTime(3600001);await expect(action({action:'view',token,session})).rejects.toThrow('Verify your email');});
it('allows the emailed proposal with explicit consent and records the two intents separately',async()=>{const session=await verify();await expect(sign(session,'ACKNOWLEDGMENT',{authority:false})).rejects.toThrow('explicitly');await expect(sign(session,'ACKNOWLEDGMENT',{consent:false})).rejects.toThrow('explicitly');await expect(sign(session,'BINDING_AUTHORIZATION')).rejects.toThrow('Complete acknowledgment');await sign(session);expect(h.rows.get('proposal:p').data.signatures).toHaveLength(1);await sign(session);expect(h.rows.get('proposal:p').data.signatures).toHaveLength(1);await sign(session,'BINDING_AUTHORIZATION');expect(h.rows.get('proposal:p').data.signatures.map((r:any)=>r.intent)).toEqual(['ACKNOWLEDGMENT','BINDING_AUTHORIZATION']);expect(h.writePdf).toHaveBeenCalledTimes(2);});
it('rejects changed terms, revoked proposals and attempts to rewrite a signature',async()=>{const session=await verify();await action({action:'download',token,session});await sign(session);await expect(sign(session,'ACKNOWLEDGMENT',{name:'Different signer'})).rejects.toThrow('already signed');h.current.mockResolvedValue({fingerprint:'changed',checks:[]});await expect(sign(session,'BINDING_AUTHORIZATION')).rejects.toThrow('changed');h.current.mockResolvedValue({fingerprint:'current',checks:[]});h.rows.get('proposal:p').data.snapshot.revokedAt=now;await expect(action({action:'view',token,session})).rejects.toThrow('withdrawn');});
it('withdraws future electronic access without deleting prior signatures',async()=>{const session=await verify();await action({action:'download',token,session});await sign(session);await action({action:'withdrawConsent',token,session});expect(h.rows.get('proposal:p').data.signatures).toHaveLength(1);await expect(action({action:'view',token,session})).rejects.toThrow('withdrawn');});
it('never makes a failed email delivery verifiable',async()=>{h.mail.mockRejectedValue(new Error('Delivery unavailable'));await expect(action({action:'requestCode',token})).rejects.toThrow('Delivery unavailable');const code=h.mail.mock.calls[0][0].input.Content.Simple.Body.Text.Data.match(/code is (\d{6})/)[1];await expect(action({action:'verifyCode',token,code})).rejects.toThrow('fresh');});

it('rejects missing, mismatched and unadopted signatures before any PDF is stored',async()=>{
 const session=await verify();await action({action:'download',token,session});
 await expect(sign(session,'ACKNOWLEDGMENT',{signature:undefined})).rejects.toThrow('Type or draw');
 await expect(sign(session,'ACKNOWLEDGMENT',{signature:{kind:'TYPED',text:'Other person'}})).rejects.toThrow('full name');
 await expect(sign(session,'ACKNOWLEDGMENT',{adoptSignature:false})).rejects.toThrow('adopt');expect(h.writePdf).not.toHaveBeenCalled();
});
it('retains visible ink and audit evidence separately for each signing intent',async()=>{
 const session=await verify();await action({action:'download',token,session});await sign(session);
 await sign(session,'BINDING_AUTHORIZATION',{signature:{kind:'DRAWN',strokes:[[{x:10,y:20},{x:60,y:10},{x:90,y:80}]]}});
 const [ack,auth]=h.rows.get('proposal:p').data.signatures;
 expect(ack.signature).toEqual({kind:'TYPED',text:'Test Signer'});expect(auth.signature.kind).toBe('DRAWN');expect(auth.audit.previousRecordId).toBe(ack.id);expect(auth.audit.documentAccessedAt).toBe(now);expect(auth.pdfSha256).toMatch(/^[a-f0-9]{64}$/);
});

it.each([true,false])('requires matching coverage choices from two separately verified signers (agree=%s)',async(agree)=>{
 const secondToken='b'.repeat(43),p=h.rows.get('proposal:p').data;
 p.snapshot.signers.push({id:'signer-2',name:'Second Signer',email:'second@example.invalid',authorityBasis:'Treasurer',required:true});
 p.snapshot.options=[{id:'crime',quoteId:'crime-quote',label:'Crime',quoted:true}];
 h.rows.set('proposal-token:'+hash(secondToken),row('PROPOSAL_TOKEN','proposal-token:'+hash(secondToken),{proposalId:'p',signerId:'signer-2'}));
 const chosen={...decision,elections:[{optionId:'crime',choice:'SELECT'}]};
 const first=await verify();await action({action:'download',token,session:first});
 await sign(first,'ACKNOWLEDGMENT',{decision:chosen});await sign(first,'BINDING_AUTHORIZATION',{decision:chosen});
 expect(await action({action:'view',token,session:first})).toMatchObject({proposal:{authorizedToRequestBinding:false}});
 await action({action:'requestCode',token:secondToken});
 const code=h.mail.mock.calls.at(-1)![0].input.Content.Simple.Body.Text.Data.match(/code is (\d{6})/)[1];
 const verified=await action({action:'verifyCode',token:secondToken,code});
 const session=String((verified as any).session);
 await expect(action({action:'view',token:secondToken,session:first})).rejects.toThrow();
 await action({action:'download',token:secondToken,session});
 const choice={...chosen,elections:[{optionId:'crime',choice:agree?'SELECT':'DECLINE'}]};
 const patch={token:secondToken,name:'Second Signer',signature:{kind:'TYPED',text:'Second Signer'},decision:choice};
 await sign(session,'ACKNOWLEDGMENT',patch);await sign(session,'BINDING_AUTHORIZATION',patch);
 expect(await action({action:'view',token:secondToken,session})).toMatchObject({proposal:{authorizedToRequestBinding:agree}});
 expect(h.rows.get('proposal:p').data.signatures).toHaveLength(4);
});

it('rejects a substituted name even when the typed or drawn mark is otherwise valid',async()=>{
 const session=await verify();await action({action:'download',token,session});
 for(const signature of [{kind:'TYPED',text:'Another Person'},{kind:'DRAWN',strokes:[[{x:10,y:20},{x:60,y:10},{x:90,y:80}]]}])
  await expect(sign(session,'ACKNOWLEDGMENT',{name:'Another Person',signature})).rejects.toThrow('designated signer');
 expect(h.writePdf).not.toHaveBeenCalled();
 await sign(session,'ACKNOWLEDGMENT',{name:'TEST  Signer'});
 expect(h.rows.get('proposal:p').data.signatures).toHaveLength(1);
});
it('does not treat a paper record as a successful electronic retry',async()=>{
 const session=await verify();await action({action:'download',token,session});await sign(session);
 const record=h.rows.get('proposal:p').data.signatures[0];
 record.method='PAPER_VERIFIED';delete record.signature;
 await expect(sign(session)).rejects.toThrow('already signed');
 expect(h.writePdf).toHaveBeenCalledTimes(1);
});

it('sends the retained signed PDFs once to the verified signer without inventing document access',async()=>{
 const session=await verify();
 const a=await sign(session,'ACKNOWLEDGMENT',{accessConfirmed:undefined,email:'other@example.invalid'});
 expect(a).toMatchObject({delivery:'accepted'});
 await sign(session);
 await sign(session,'BINDING_AUTHORIZATION',{accessConfirmed:undefined});
 expect(h.mail).toHaveBeenCalledTimes(3);
 const records=h.rows.get('proposal:p').data.signatures;
 for(const [i,r] of records.entries()){
   expect(r.audit.documentAccessedAt).toBeUndefined();
   const [cmd,details]=h.mail.mock.calls[i+1];
   expect(cmd.input.Destination.ToAddresses).toEqual(['signer@example.invalid']);
   expect(details.idempotencyKey).toBe('proposal-signed:'+r.id);
   expect(details.attachments[0].content).toEqual(h.writePdf.mock.calls[i][1]);
   expect(cmd.input.Content.Simple.Attachments[0].RawContent).toEqual(details.attachments[0].content);
 }
});
it('preserves the signature if signed copy delivery cannot be confirmed',async()=>{
 const session=await verify();h.mail.mockRejectedValueOnce(new Error('Offline'));
 const receipt=await sign(session);
 expect(receipt).toMatchObject({delivery:'unconfirmed'});
 expect(h.rows.get('proposal:p').data.signatures).toHaveLength(1);
 await sign(session);expect(h.mail).toHaveBeenCalledTimes(2);
});

import {PDFDocument} from 'pdf-lib';
import {createHash} from 'node:crypto';
it('requires a new review and signature for the exact application, stores a separate record and only emails the assigned signer once',async()=>{
  const p=h.rows.get('proposal:p').data,session=await verify();
  const pdf=await PDFDocument.create();pdf.addPage([612,792]);const source=await pdf.save();
  const sha256=createHash('sha256').update(source).digest('hex');
  h.readPdf.mockResolvedValue(source);
  const fields=[{page:1,kind:'SIGNATURE',x:.22,y:.4,width:.32,height:.04}];
  p.applications=[{documentId:'form',quoteId:'q',pdfKey:'proposals/a/p/form.pdf',sha256,electronic:{signerId:'signer-1',fields}}];
  p.quotes=[{id:'q',carrierName:'Example',lines:['Property']}];
  const review={token,session,action:'reviewApplication',quoteId:'q',sourceSha256:sha256};
  await sign(session);
  await expect(action(review)).rejects.toThrow('unavailable');
  const before=await action({action:'view',token,session});
  expect(before).toMatchObject({proposal:{upcomingApplicationCount:1,applicationForms:[]}});
  await sign(session,'BINDING_AUTHORIZATION');
  const current=()=>h.rows.get('proposal:p').data;
  const prior=structuredClone(current().signatures);
  const input={...review,action:'signApplication',proposalId:'p',authorizationId:prior[1].id,
    signature:{kind:'TYPED',text:'Test Signer'},adoptSignature:true,confirmed:true};
  await expect(action(input)).rejects.toThrow('Review');
  await expect(action({...review,sourceSha256:'other'})).rejects.toThrow('Refresh');
  await action(review);
  await expect(action({...input,adoptSignature:false})).rejects.toThrow('Review');
  await expect(action({...input,signature:{kind:'TYPED',text:'Wrong'}})).rejects.toThrow('full name');
  await expect(action({...input,authorizationId:prior[0].id})).rejects.toThrow('authorization');
  h.readPdf.mockResolvedValueOnce(new Uint8Array([1,2,3]));
  await expect(action(input)).rejects.toThrow('changed');
  const saved=await action(input);
  const signed=current().applications[0].signed;
  expect(saved).toMatchObject({recordId:signed.id,delivery:'accepted'});
  expect(current().signatures).toEqual(prior);
  expect(signed).toMatchObject({documentId:'form',sourceSha256:sha256,quoteId:'q',authorizationId:prior[1].id});
  expect(h.rows.get('proposal:p:application-signature:'+signed.id).data.record.signature).toEqual(input.signature);
  const attachment=h.writePdf.mock.calls.at(-1)![1];
  expect((await PDFDocument.load(attachment)).getPageCount()).toBe(2);
  const sent=h.mail.mock.calls.at(-1)![0].input;
  expect(sent.Destination.ToAddresses).toEqual(['signer@example.invalid']);
  expect(sent.Content.Simple.Attachments[0].RawContent).toEqual(attachment);
  expect(sent.Content.Simple.Attachments[0].FileName).toMatch(/signed application/);
  await action(input);
  expect(h.writePdf).toHaveBeenCalledTimes(3);
  expect(h.mail).toHaveBeenCalledTimes(4);
  const download={action:'downloadApplication',token,session,quoteId:'q',recordId:signed.id};
  await expect(action(download)).resolves.toMatchObject({url:expect.any(String)});
  await expect(action({...download,recordId:prior[0].id})).rejects.toThrow('unavailable');
  await expect(action({...download,quoteId:'different'})).rejects.toThrow('unavailable');
  await expect(action({...download,session:undefined})).rejects.toThrow('unavailable');
  const v=await action({action:'view',token,session});
  expect(JSON.stringify(v)).not.toContain('pdfKey');
  expect(JSON.stringify(v)).not.toContain('documentId');
  current().snapshot.revokedAt=now;
  await expect(action(download)).rejects.toThrow();
});

it('compares saved decision and signature fields after storage reorders maps, without accepting changed choices',async()=>{
 const session=await verify();
 const proposal=()=>h.rows.get('proposal:p').data;
 proposal().snapshot.options=[{id:'crime',quoteId:'crime-quote',label:'Crime',quoted:true},
   {id:'cyber',label:'Cyber',quoted:false}];
 const chosen={...decision,elections:[{optionId:'crime',choice:'SELECT'},{optionId:'cyber',choice:'DECLINE'}]};
 await sign(session,'ACKNOWLEDGMENT',{decision:chosen});
 const ack=proposal().signatures[0];
 // DynamoDB maps have no key order, including the nested elections and typed signature.
 ack.decision={questions:'',packageId:'option',elections:chosen.elections.map(({optionId,choice})=>({choice,optionId}))};
 ack.signature={text:'Test Signer',kind:'TYPED'};
 await expect(sign(session,'BINDING_AUTHORIZATION',{decision:{...chosen,elections:[{optionId:'crime',choice:'DECLINE'},chosen.elections[1]]}})).rejects.toThrow(/acknowledgment/);
 await expect(sign(session,'BINDING_AUTHORIZATION',{decision:{...chosen,questions:'Change the limit'}})).rejects.toThrow(/acknowledgment/);
 await sign(session,'ACKNOWLEDGMENT',{decision:chosen});
 expect(h.writePdf).toHaveBeenCalledTimes(1);
 await sign(session,'BINDING_AUTHORIZATION',{decision:chosen});
 expect(proposal().signatures.map((s:{intent:string})=>s.intent)).toEqual(['ACKNOWLEDGMENT','BINDING_AUTHORIZATION']);
 expect(h.writePdf).toHaveBeenCalledTimes(2);
});

it('records a verified removal against the full program and pauses every signer, including an open session',async()=>{
  const p=h.rows.get('proposal:p').data, secondToken='b'.repeat(43);
  p.snapshot.singleProgram=true;
  p.snapshot.signers.push({id:'signer-2',name:'Second Signer',email:'second@example.invalid',authorityBasis:'Treasurer',required:true});
  p.snapshot.options=[{id:'crime',quoteId:'crime',label:'Crime',quoted:true}];
  p.information={program:{removableQuoteIds:['crime'],marketing:[]}};
  p.quotes=[{id:'base',carrierName:'A',lines:['Property'],premium:42000}];
  p.optionalQuotes=[{id:'crime',carrierName:'B',lines:['Crime'],premium:1250}];
  h.rows.set('proposal-token:'+hash(secondToken),row('PROPOSAL_TOKEN','proposal-token:'+hash(secondToken),{proposalId:'p',signerId:'signer-2'}));
  const session=await verify(), selection={...decision,elections:[{optionId:'crime',choice:'SELECT'}]};
  const request={action:'requestRemoval',token,quoteIds:['crime']};
  await expect(action({...request,session:'x'.repeat(43)})).rejects.toThrow(/Verify/);
  await expect(action({...request,session,quoteIds:['base']})).rejects.toThrow(/marked removable/);
  await expect(action({...request,session,quoteIds:['crime','crime']})).rejects.toThrow(/once/);
  await expect(sign(session,'ACKNOWLEDGMENT',{decision:{...decision,elections:[{optionId:'crime',choice:'DECLINE'}]}})).rejects.toThrow(/full program/);
  await sign(session,'ACKNOWLEDGMENT',{decision:selection});
  await action({action:'requestCode',token:secondToken});
  const code=h.mail.mock.calls.at(-1)![0].input.Content.Simple.Body.Text.Data.match(/code is (\d{6})/)[1];
  const other=await action({action:'verifyCode',token:secondToken,code}) as {session:string};
  const submitted=await action({...request,session});
  expect(submitted).toMatchObject({proposal:{program:{requestedRemovals:['Crime with B']},authorizedToRequestBinding:false}});
  expect(h.rows.get('proposal:p:removal').data).toMatchObject({proposalId:'p',version:1,signerId:'signer-1',quoteIds:['crime'],verifiedAt:now});
  expect(h.rows.get('proposal:p').data.optionalQuotes).toEqual(p.optionalQuotes);
  expect(h.rows.get('proposal:p').data.signatures).toHaveLength(1);
  await expect(sign(session,'BINDING_AUTHORIZATION',{decision:selection})).rejects.toThrow(/paused/);
  await expect(sign(other.session,'ACKNOWLEDGMENT',{token:secondToken,decision:selection})).rejects.toThrow(/paused/);
  await expect(action({...request,session})).rejects.toThrow(/paused/);
  expect(await action({action:'view',token:secondToken,session:other.session})).toMatchObject({proposal:{program:{requestedRemovals:['Crime with B']}}});
  expect(h.writePdf).toHaveBeenCalledTimes(1);
});

it('records a terminal program decline only for a marked line and closes concurrent verified sessions',async()=>{
  const p=h.rows.get('proposal:p').data, secondToken='b'.repeat(43);
  p.snapshot.singleProgram=true;
  p.snapshot.signers.push({id:'signer-2',name:'Second Signer',email:'second@example.invalid',authorityBasis:'Treasurer',required:true});
  p.snapshot.options=[{id:'crime',quoteId:'crime',label:'Crime',quoted:true}];
  p.information={program:{choiceMode:'BIND_OR_DECLINE',removableQuoteIds:['crime'],marketing:[]}};
  p.quotes=[{id:'base',carrierName:'A',lines:['Property'],premium:42000}];
  p.optionalQuotes=[{id:'crime',carrierName:'B',lines:['Crime'],premium:1250}];
  h.rows.set('proposal-token:'+hash(secondToken),row('PROPOSAL_TOKEN','proposal-token:'+hash(secondToken),{proposalId:'p',signerId:'signer-2'}));
  const session=await verify(), selection={...decision,elections:[{optionId:'crime',choice:'SELECT'}]};
  const request={action:'declineProgram',token,session,quoteId:'crime',confirmEntireProposal:true};
  await expect(action({...request,quoteId:'base'})).rejects.toThrow(/marked removable/);
  await expect(action({...request,confirmEntireProposal:false})).rejects.toThrow(/entire proposal/);
  await expect(action({action:'requestRemoval',token,session,quoteIds:['crime']})).rejects.toThrow(/closes/);
  await expect(sign(session,'ACKNOWLEDGMENT',{decision:selection})).rejects.toThrow(/Request to bind/);
  await sign(session,'ACKNOWLEDGMENT',{decision:selection,requestedQuoteIds:['crime']});
  await action({action:'requestCode',token:secondToken});
  const code=h.mail.mock.calls.at(-1)![0].input.Content.Simple.Body.Text.Data.match(/code is (\d{6})/)[1];
  const other=await action({action:'verifyCode',token:secondToken,code}) as {session:string};
  const closed=await action({...request,token:secondToken,session:other.session});
  expect(closed).toMatchObject({proposal:{program:{declined:true},authorizedToRequestBinding:false}});
  expect(h.rows.get('proposal:p:declined').data).toMatchObject({proposalId:'p',quoteId:'crime',signerId:'signer-2',method:'EMAIL_CODE'});
  expect(h.rows.get('proposal:p').data.signatures).toHaveLength(1);
  await expect(sign(session,'BINDING_AUTHORIZATION',{decision:selection})).rejects.toThrow(/declined/);
  expect(await action({action:'view',token,session})).toMatchObject({proposal:{program:{declined:true}}});
  expect(h.rows.get('proposal:p').data.optionalQuotes[0].premium).toBe(1250);
});

it('records a single declined policy and authorizes only the remainder of one program',async()=>{
  const p=h.rows.get('proposal:p').data;
  p.snapshot.singleProgram=true;
  p.snapshot.declinableQuoteIds=['crime','board'];
  p.information={program:{choiceMode:'POLICY_ELECTIONS',removableQuoteIds:['board','crime'],marketing:[]}};
  p.quotes=[{id:'base',carrierName:'A',lines:['Property','General Liability'],premium:42000}];
  p.optionalQuotes=[{id:'crime',carrierName:'B',lines:['Crime/Fidelity'],premium:1250},{id:'board',carrierName:'C',lines:['D&O'],premium:2400}];
  p.snapshot.options=p.optionalQuotes.map((q:{id:string})=>({id:q.id,quoteId:q.id,label:q.id,quoted:true}));
  const session=await verify();
  const selection={...decision,elections:[{optionId:'board',choice:'SELECT'},{optionId:'crime',choice:'DECLINE'}]};
  const answers={decision:selection,requestedQuoteIds:['board'],declinedQuoteIds:['crime']};
  await expect(action({action:'declineProgram',token,session,quoteId:'crime',confirmEntireProposal:true})).rejects.toThrow(/individual policies/);
  for(const invalid of [{declinedQuoteIds:[]},{declinedQuoteIds:['board']},{declinedQuoteIds:['base']},
    {declinedQuoteIds:['board'],requestedQuoteIds:['crime']}]){
    await expect(sign(session,'ACKNOWLEDGMENT',{...answers,...invalid})).rejects.toThrow(/marked/);
  }
  await sign(session,'ACKNOWLEDGMENT',answers);
  const changed={...selection,elections:selection.elections.map(e=>({...e,choice:'SELECT'}))};
  await expect(sign(session,'BINDING_AUTHORIZATION',{decision:changed})).rejects.toThrow(/acknowledgment/);
  await sign(session,'BINDING_AUTHORIZATION',{decision:selection});
  const stored=h.rows.get('proposal:p').data;
  expect(stored.signatures.map((r:{decision:unknown})=>r.decision)).toEqual([selection,selection]);
  expect(h.rows.has('proposal:p:declined')).toBe(false);
  expect(stored.snapshot.programDecline).toBeUndefined();
  expect(stored.snapshot.removalRequest).toBeUndefined();
  expect(await action({action:'view',token,session})).toMatchObject({proposal:{authorizedToRequestBinding:true}});
  const {selectedProposalQuotes}=await import('../../../shared/proposalComparison');
  const {clientChargeTotals}=await import('../../../shared/clientCharges');
  const selected=selectedProposalQuotes(stored,stored.signatures[1].decision);
  expect(selected.map(q=>q.id)).toEqual(['base','board']);
  expect(clientChargeTotals(selected).clientTotalCents).toBe(4440000);
});
