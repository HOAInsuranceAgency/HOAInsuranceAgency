// @vitest-environment node
import {beforeEach,afterEach,it,expect,vi} from 'vitest';
import {PDFDocument,PDFName} from 'pdf-lib';
import {acceptanceReadiness,acceptanceWording} from '../../../shared/proposalAcceptance';
const h=vi.hoisted(()=>({rows:new Map<string,any>(),files:new Map<string,Uint8Array>(),commit:vi.fn(),current:vi.fn(),read:vi.fn(),archive:vi.fn(),pdf:vi.fn(),write:vi.fn(),document:vi.fn(),mail:vi.fn()}));
vi.mock('../../amplify/functions/communications/store',async original=>({...await original<typeof import('../../amplify/functions/communications/store')>(),get:async(id:string)=>h.rows.get(id),commit:h.commit}));
vi.mock('../../amplify/functions/communications/workflow',()=>({accountRows:async(accountId:string,kind:string)=>[...h.rows.values()].filter(r=>r.accountId===accountId&&r.kind===kind)}));
vi.mock('../../amplify/functions/proposal-client/store',()=>({proposalKey:(id:string)=>`proposal:${id}`,currentProposal:h.current,proposalPdfBytes:h.pdf,writeProposalPdf:h.write,proposalDownload:async(key:string)=>`https://example.invalid/${key}`}));
vi.mock('../../amplify/functions/communications/archivedEvidence',()=>({readEvidencePdf:h.read,archiveEvidence:h.archive}));
vi.mock('../../amplify/functions/communications/data',()=>({dataClient:async()=>({models:{Document:{get:h.document}}})}));
vi.mock('../../amplify/functions/transactional-mail/client',()=>({TransactionalMailClient:class {send=h.mail}}));
import {sendProposalInvitation} from '../../amplify/functions/communications/proposalInvitation';
import {hash} from '../../amplify/functions/communications/store';
import {row} from '../../amplify/functions/communications/store';
import {paperProposalOperation as action} from '../../amplify/functions/communications/paperProposal';
const decision={packageId:'pkg',elections:[],questions:''},input={accountId:'a',proposalId:'p',signerId:'s',intent:'ACKNOWLEDGMENT',decision};
beforeEach(async()=>{vi.clearAllMocks();h.rows.clear();h.files.clear();vi.useFakeTimers();vi.setSystemTime(new Date('2026-12-02T15:00:00Z'));process.env.COMMUNICATION_TABLE='Communications';process.env.ACTIVITY_TABLE='Activity';process.env.DOCUMENT_TABLE='Document';
 const pdf=await PDFDocument.create();pdf.addPage();const bytes=await pdf.save();h.pdf.mockImplementation(async (key:string)=>h.files.get(key)??bytes);h.read.mockResolvedValue({bytes,sha256:'scan-sha',etag:'etag'});h.archive.mockResolvedValue({key:'archive',sha256:'scan-sha'});h.write.mockImplementation(async (key:string,value:Uint8Array)=>{h.files.set(key,value);});
 h.rows.set('proposal:p',row('PROPOSAL_ACCEPTANCE','proposal:p',{snapshot:{id:'p',accountId:'a',reference:'HOA-TEST',version:1,sourceFingerprint:'terms',createdAt:'2026-12-01T15:00:00Z',expiresAt:'2026-12-08T15:00:00Z',offerExpiresAt:'2026-12-20T15:00:00Z',wordingVersion:'v1',packageIds:['pkg'],options:[],signers:[{id:'s',name:'Jordan Ellis',email:'jordan@example.invalid',authorityBasis:'President',required:true}],requestedEffectiveAt:'2027-01-01T05:01:00Z'},accountName:'Maple Grove (fictional)',packageName:'Property',optionId:'pkg',quotes:[{id:'q',premium:1000}],optionalQuotes:[],wording:acceptanceWording({association:'Maple Grove',reference:'HOA-TEST',version:1,date:'2026-12-01',agency:'HOA Insurance Agency'}),pdfKey:'proposals/a/p/original.pdf',signatures:[],withdrawnSignerIds:[]},{accountId:'a'}));
 h.rows.set('proposal-current:a:pkg',row('POINTER','proposal-current:a:pkg',{proposalId:'p'}));h.current.mockResolvedValue({fingerprint:'terms',checks:[]});
 h.document.mockResolvedValue({data:{id:'d',entityId:'a',entityType:'ACCOUNT',contentType:'application/pdf',name:'Returned.pdf',s3Key:'documents/ACCOUNT/a/d/returned.pdf',updatedAt:'v1'}});
 h.commit.mockImplementation(async(writes:any[])=>{for(const w of writes)if(w.Put?.TableName==='Communications')h.rows.set(w.Put.Item.id,w.Put.Item);});
});
afterEach(()=>vi.useRealTimers());
async function prepared(){const result=await action('preparePaperProposal',input,'rep',false) as any;vi.setSystemTime(new Date('2026-12-02T16:00:00Z'));return {...input,packetId:result.packetId,documentId:'d',documentVersion:'v1',name:'Jordan Ellis',title:'President',signedAt:'2026-12-02T15:30:00Z',evidence:'Returned through designated contact; board authority confirmed',exactVersionReviewed:true,signatureReviewed:true,authorityReviewed:true,decisionsReviewed:true};}
it('prepares an immutable exact-version packet without recording a signature',async()=>{const result=await prepared();expect(h.rows.get('proposal:p').data.signatures).toEqual([]);expect(h.rows.get(`paper-packet:${result.packetId}`).data).toMatchObject({intent:'ACKNOWLEDGMENT',decision,documentSha256:expect.stringMatching(/^[a-f0-9]{64}$/)});const context=await action('paperProposalContext',input,'rep',false) as any;expect(context.canVerify).toBe(false);expect(context.packets[0]).not.toHaveProperty('pdfKey');});
it('requires administrator review and every attestation before storing paper consent',async()=>{const v=await prepared();h.commit.mockClear();await expect(action('verifyPaperProposal',v,'rep',false)).rejects.toThrow('administrator');await expect(action('verifyPaperProposal',{...v,signatureReviewed:false},'admin',true)).rejects.toThrow('written signature');expect(h.commit).not.toHaveBeenCalled();});
it.each(['signer','future','stale document','changed terms'])('rejects invalid %s evidence',async reason=>{const v=await prepared();if(reason==='signer')v.name='Other Person';if(reason==='future')v.signedAt='2026-12-03T15:30:00Z';if(reason==='stale document')v.documentVersion='old';if(reason==='changed terms')h.current.mockResolvedValue({fingerprint:'different',checks:[]});h.commit.mockClear();await expect(action('verifyPaperProposal',v,'admin',true)).rejects.toThrow();expect(h.commit).not.toHaveBeenCalled();});
it('retains the scan and verification separately and acknowledgment alone never permits binding',async()=>{const v=await prepared();const result=await action('verifyPaperProposal',v,'admin',true) as any;const p=h.rows.get('proposal:p').data;expect(p.signatures[0]).toMatchObject({method:'PAPER_VERIFIED',paperEvidence:{packetId:v.packetId,verifiedBy:'admin',sourceSha256:'scan-sha'}});expect(p.signatures[0].electronicConsentAt).toBeUndefined();expect(h.rows.get(`paper-evidence:${result.recordId}`).data.archive).toBeTruthy();expect(acceptanceReadiness(p.snapshot,p.signatures,'terms',new Date().toISOString()).authorizedToRequestBinding).toBe(false);const calls=h.commit.mock.calls.length;await action('verifyPaperProposal',v,'admin',true);expect(h.commit.mock.calls).toHaveLength(calls);});
it('requires matching verified acknowledgment before a separate binding packet',async()=>{await expect(action('preparePaperProposal',{...input,intent:'BINDING_AUTHORIZATION'},'rep',false)).rejects.toThrow('Verify acknowledgment');const v=await prepared();await action('verifyPaperProposal',v,'admin',true);const packet=await action('preparePaperProposal',{...input,intent:'BINDING_AUTHORIZATION'},'rep',false) as any;expect(h.rows.get(`paper-packet:${packet.packetId}`).data.intent).toBe('BINDING_AUTHORIZATION');});
it('retains timely paper signatures when agency verification occurs after link expiry',async()=>{const v=await prepared();vi.setSystemTime(new Date('2026-12-10T16:00:00Z'));await expect(action('verifyPaperProposal',v,'admin',true)).resolves.toHaveProperty('recordId');});

it('requires explicit staff transcription of every blank-form decision and retains the signed scan',async()=>{
 const p=h.rows.get('proposal:p').data;p.snapshot.options=[{id:'crime-choice',quoteId:'crime',label:'Crime',quoted:true}];p.optionalQuotes=[{id:'crime',premium:250}];
 const blankDecision={...decision,elections:[{optionId:'crime-choice',choice:'UNDECIDED'}]};
 const result=await action('preparePaperProposal',{...input,decision:blankDecision,blankDecisions:true},'rep',false) as any;
 vi.setSystemTime(new Date('2026-12-02T16:00:00Z'));
 const v={...input,packetId:result.packetId,documentId:'d',documentVersion:'v1',name:'Jordan Ellis',title:'President',signedAt:'2026-12-02T15:30:00Z',evidence:'Verified all marked choices against the complete signed scan',exactVersionReviewed:true,signatureReviewed:true,authorityReviewed:true,decisionsReviewed:true};
 await expect(action('verifyPaperProposal',{...v,decision:undefined},'admin',true)).rejects.toThrow('Review the proposal decisions');
 await expect(action('verifyPaperProposal',{...v,decision:{...decision,elections:[]}},'admin',true)).rejects.toThrow('every optional coverage');
 await action('verifyPaperProposal',{...v,decision:{...decision,elections:[{optionId:'crime-choice',choice:'SELECT'}],questions:'Confirm deductible'}},'admin',true);
 expect((await action('paperProposalContext',input,'rep',false) as any).acknowledgments).toEqual([{signerId:'s',decision:null,authorized:false}]);
 expect(h.rows.get('proposal:p').data.signatures[0]).toMatchObject({decision:{elections:[{optionId:'crime-choice',choice:'SELECT'}],questions:'Confirm deductible'},method:'PAPER_VERIFIED'});
 await expect(action('verifyPaperProposal',{...v,decision:{...decision,elections:[{optionId:'crime-choice',choice:'DECLINE'}]}},'admin',true)).rejects.toThrow('cannot be replaced');
 expect(h.archive).toHaveBeenCalledTimes(1);
 await expect(action('preparePaperProposal',{...input,intent:'BINDING_AUTHORIZATION',decision:blankDecision,blankDecisions:true},'rep',false)).rejects.toThrow('only available for proposal acknowledgment');
});
it('rejects the unmodified proposal and unmarked packet before retaining evidence',async()=>{
 const v=await prepared(),packet=h.rows.get('paper-packet:'+v.packetId).data;
 for(const sha256 of [packet.documentSha256,packet.pdfSha256]){
  h.read.mockResolvedValueOnce({sha256});
  await expect(action('verifyPaperProposal',v,'admin',true)).rejects.toThrow('returned signed scan');
 }
 expect(h.archive).not.toHaveBeenCalled();
 expect(h.rows.get('proposal:p').data.signatures).toEqual([]);
});
it('retains a separate signed authorization only after the matching paper acknowledgment',async()=>{
 const v=await prepared();
 await action('verifyPaperProposal',v,'admin',true);
 const saved=h.rows.get('proposal:p').data.signatures[0];
 saved.decision={questions:decision.questions,elections:decision.elections,packageId:decision.packageId};
 await action('verifyPaperProposal',v,'admin',true);
 await expect(action('verifyPaperProposal',{...v,title:'Treasurer'},'admin',true)).rejects.toThrow('cannot be replaced');
 const packet=await action('preparePaperProposal',{...input,intent:'BINDING_AUTHORIZATION'},'rep',false) as any;
 const binding={...v,packetId:packet.packetId,signedAt:'2026-12-02T16:15:00Z'};
 await expect(action('verifyPaperProposal',binding,'admin',true)).rejects.toThrow('actual signing time');
 vi.setSystemTime(new Date('2026-12-02T16:30:00Z'));
 const context=await action('paperProposalContext',input,'rep',false) as any;
 expect(context.acknowledgments).toEqual([{signerId:'s',decision,authorized:false}]);
 await expect(action('verifyPaperProposal',binding,'admin',true)).rejects.toThrow('already verified');
 expect(h.archive).toHaveBeenCalledTimes(1);
 expect(h.rows.get('proposal:p').data.signatures).toHaveLength(1);
 h.read.mockResolvedValueOnce({...await h.read(),sha256:'authorization-scan'});
 await action('verifyPaperProposal',binding,'admin',true);
 const p=h.rows.get('proposal:p').data;
 expect(p.signatures.map((r:any)=>r.intent)).toEqual(['ACKNOWLEDGMENT','BINDING_AUTHORIZATION']);
 expect(acceptanceReadiness(p.snapshot,p.signatures,'terms',new Date().toISOString()).authorizedToRequestBinding).toBe(true);
 expect(h.archive).toHaveBeenCalledTimes(2);
});
function invitation(){
 const p=h.rows.get('proposal:p').data;p.design={contact:{name:'Alex Sales',email:'alex@example.invalid',phone:'555-0100'}};
 const token='a'.repeat(43);process.env.SITE_BASE_URL='https://example.invalid';
 h.rows.set(`proposal-token:${hash(token)}`,row('PROPOSAL_TOKEN',`proposal-token:${hash(token)}`,{proposalId:'p',signerId:'s'},{accountId:'a'}));
 h.mail.mockResolvedValue({MessageId:'mail-123'});
 return {accountId:'a',optionId:'pkg',proposalId:'p',signerId:'s',url:`https://example.invalid/proposal/#token=${token}`};
}
it('attaches the frozen blank paper form to the designated signer invitation and reuses it on retries',async()=>{
 const i=invitation();await sendProposalInvitation(i,'rep',false);
 const [command,options]=h.mail.mock.calls[0];expect(command.input.Destination.ToAddresses).toEqual(['jordan@example.invalid']);expect(command.input.ReplyToAddresses).toEqual(['alex@example.invalid']);expect(command.input.Content.Simple.Body.Text.Data).toContain('Mark one checkbox per optional coverage');
 expect(options.idempotencyKey).toBe('proposal-invitation:p:s');expect(options.attachments[0].content).toBeInstanceOf(Uint8Array);
 const saved=h.rows.get('proposal-invitation:p:s').data,packet=h.rows.get(`paper-packet:${saved.packetId}`).data;expect(packet.blankDecisions).toBe(true);expect(packet.proposalId).toBe('p');
 const writes=h.write.mock.calls.length;await sendProposalInvitation(i,'rep',false);expect(h.write).toHaveBeenCalledTimes(writes);expect(h.mail.mock.calls[1][1].idempotencyKey).toBe(options.idempotencyKey);expect(h.rows.get('proposal:p').data.signatures).toEqual([]);
});
it.each(['wrong account','wrong signer link','wrong origin','stale proposal','withdrawn signer','missing attachment'])('does not send an invitation with %s',async reason=>{
 const i=invitation();if(reason==='wrong account')i.accountId='other';if(reason==='wrong origin')i.url=i.url.replace('example.invalid','other.invalid');if(reason==='wrong signer link')h.rows.get(`proposal-token:${hash('a'.repeat(43))}`).data.signerId='other';if(reason==='stale proposal')h.current.mockResolvedValue({fingerprint:'changed',checks:[]});if(reason==='withdrawn signer')h.rows.get('proposal:p').data.withdrawnSignerIds=['s'];if(reason==='missing attachment')h.pdf.mockRejectedValue(new Error('Missing file'));
 await expect(sendProposalInvitation(i,'rep',false)).rejects.toThrow();expect(h.mail).not.toHaveBeenCalled();
});

it('refuses to send when the retained paper attachment no longer matches its digest',async()=>{
 const i=invitation();await sendProposalInvitation(i,'rep',false);h.mail.mockClear();const saved=h.rows.get('proposal-invitation:p:s').data;h.files.set(saved.pdfKey,new Uint8Array([1,2,3]));
 await expect(sendProposalInvitation(i,'rep',false)).rejects.toThrow('integrity check');expect(h.mail).not.toHaveBeenCalled();
});

it('addresses each invitation to one signer, without forwarding another link or an internal override reason',async()=>{
 const first=invitation();
 const p=h.rows.get('proposal:p').data,token='b'.repeat(43);
 p.snapshot.signers.push({...p.snapshot.signers[0],id:'s2',name:'Other Signer',email:'other@example.invalid'});
 p.design.contact={name:'Cover Rep',email:'cover@example.invalid',phone:'555-0102',source:'OVERRIDE'};
 p.design.customization={contactOverride:{...p.design.contact,reason:'Internal staffing note'}};
 h.rows.set(`proposal-token:${hash(token)}`,row('PROPOSAL_TOKEN',`proposal-token:${hash(token)}`,{proposalId:'p',signerId:'s2'},{accountId:'a'}));
 const second={...first,signerId:'s2',url:`https://example.invalid/proposal/#token=${token}`};
 await sendProposalInvitation(first,'rep',false);
 await sendProposalInvitation(second,'rep',false);
 const [command,options]=h.mail.mock.calls[1];
 expect(command.input.Destination.ToAddresses).toEqual(['other@example.invalid']);
 expect(command.input.ReplyToAddresses).toEqual(['cover@example.invalid']);
 const body=command.input.Content.Simple.Body.Text.Data;
 expect(body).toContain(second.url);expect(body).not.toContain(first.url);
 expect(body).not.toContain('Internal staffing note');expect(body).not.toContain('jordan@example.invalid');
 expect(options.idempotencyKey).toBe('proposal-invitation:p:s2');
 expect(h.rows.get('proposal-invitation:p:s').data.packetId).not.toBe(h.rows.get('proposal-invitation:p:s2').data.packetId);
 const packet=h.rows.get('paper-packet:'+h.rows.get('proposal-invitation:p:s2').data.packetId).data;
 packet.intent='BINDING_AUTHORIZATION';
 await expect(sendProposalInvitation(second,'rep',false)).rejects.toThrow(/attachment/);
 expect(h.mail).toHaveBeenCalledTimes(2);
});

it('stops new paper packets and previously prepared returns on a version with a removal request',async()=>{
  const p=h.rows.get('proposal:p').data;
  p.snapshot.singleProgram=true;
  p.information={program:{marketing:[],removableQuoteIds:[]}};
  Object.assign(p.quotes[0],{carrierName:'Fictional',lines:['Property']});
  await expect(action('preparePaperProposal',{...input,blankDecisions:true},'rep',false)).rejects.toThrow(/complete proposed program/);
  const submitted=await prepared();
  p.snapshot.removalRequest={signerId:'s',quoteIds:['crime'],labels:['Crime'],requestedAt:'2026-12-02T15:40:00Z'};
  await expect(action('preparePaperProposal',input,'rep',false)).rejects.toThrow(/paused/);
  await expect(action('verifyPaperProposal',submitted,'admin',true)).rejects.toThrow(/paused/);
  expect(h.archive).not.toHaveBeenCalled();
});

it('requires the paper marks and archives a verified decline without creating a signed acceptance',async()=>{
  const p=h.rows.get('proposal:p').data;
  p.snapshot.singleProgram=true;
  p.snapshot.options=[{id:'extra',quoteId:'extra',label:'Crime',quoted:true}];
  p.information={program:{choiceMode:'BIND_OR_DECLINE',removableQuoteIds:['extra'],marketing:[]}};
  Object.assign(p.quotes[0],{lines:['Property'],carrierName:'A'});
  p.optionalQuotes=[{id:'extra',carrierName:'B',lines:['Crime'],premium:250}];
  const v=await action('preparePaperProposal',{...input,decision:{...decision,elections:[{optionId:'extra',choice:'SELECT'}]}},'rep',false) as any;
  vi.setSystemTime(new Date('2026-12-02T16:00:00Z'));
  const verify={...input,packetId:v.packetId,documentId:'d',documentVersion:'v1',name:'Jordan Ellis',title:'President',signedAt:'2026-12-02T15:30:00Z',evidence:'Reviewed complete packet',exactVersionReviewed:true,signatureReviewed:true,authorityReviewed:true,decisionsReviewed:true};
  await expect(action('verifyPaperProposal',verify,'admin',true)).rejects.toThrow(/Request to bind/);
  const decline={...verify,signatureReviewed:false,declinedQuoteId:'extra',confirmEntireProposal:true};
  await expect(action('verifyPaperProposal',decline,'admin',true)).rejects.toThrow(/directly with the designated signer/);
  await expect(action('verifyPaperProposal',{...decline,declineReviewed:true,requestedQuoteIds:['extra']},'admin',true)).rejects.toThrow(/conflicting/);
  await expect(action('verifyPaperProposal',{...decline,declineReviewed:true},'admin',true)).resolves.toEqual({declined:true});
  const stored=h.rows.get('proposal:p').data;
  expect(stored.snapshot.programDecline).toMatchObject({quoteId:'extra',method:'PAPER_VERIFIED'});
  expect(stored.signatures).toEqual([]);
  expect(h.rows.get('proposal:p:declined').data.archive).toBeTruthy();
  await expect(action('preparePaperProposal',input,'rep',false)).rejects.toThrow(/declined/);
});

it('retains a signed paper acknowledgment after a line decline and premarks the separate authorization',async()=>{
  const p=h.rows.get('proposal:p').data;
  p.snapshot.singleProgram=true;
  p.snapshot.declinableQuoteIds=['extra'];
  p.snapshot.options=[{id:'extra',quoteId:'extra',label:'Crime',quoted:true}];
  p.information={program:{choiceMode:'POLICY_ELECTIONS',removableQuoteIds:['extra'],marketing:[]}};
  Object.assign(p.quotes[0],{lines:['Property'],carrierName:'A'});
  p.optionalQuotes=[{id:'extra',carrierName:'B',lines:['Crime'],premium:250}];
  const pdf=await PDFDocument.create(),page=pdf.addPage();
  page.node.set(PDFName.of('HOAProgramChecks'),pdf.context.obj([[410,515,0]]));
  page.node.set(PDFName.of('HOAProgramTotal'),pdf.context.obj(480));
  h.files.set(p.pdfKey,await pdf.save());
  const v=await action('preparePaperProposal',{...input,decision:{...decision,elections:[{optionId:'extra',choice:'SELECT'}]}},'rep',false) as any;
  vi.setSystemTime(new Date('2026-12-02T16:00:00Z'));
  const verify={...input,packetId:v.packetId,documentId:'d',documentVersion:'v1',name:'Jordan Ellis',title:'President',signedAt:'2026-12-02T15:30:00Z',evidence:'Reviewed complete packet',exactVersionReviewed:true,signatureReviewed:true,authorityReviewed:true,decisionsReviewed:true};
  const returned={...verify,requestedQuoteIds:[],declinedQuoteIds:['extra']};
  await expect(action('verifyPaperProposal',verify,'admin',true)).rejects.toThrow(/each marked policy/);
  await expect(action('verifyPaperProposal',{...returned,signatureReviewed:false},'admin',true)).rejects.toThrow(/written signature/);
  await action('verifyPaperProposal',returned,'admin',true);
  const stored=h.rows.get('proposal:p').data;
  const selected={...decision,elections:[{optionId:'extra',choice:'DECLINE'}]};
  expect(stored.signatures[0]).toMatchObject({decision:selected,method:'PAPER_VERIFIED'});
  expect(stored.snapshot.programDecline).toBeUndefined();
  expect(h.rows.has('proposal:p:declined')).toBe(false);
  const auth={...input,intent:'BINDING_AUTHORIZATION',decision:selected};
  await expect(action('preparePaperProposal',auth,'rep',false)).resolves.toHaveProperty('packetId');
});
