import {assembleProposalInformation} from '../../../shared/proposalPreparation';
import {recommendationReviewInput,recommendationReviewKey} from '../../../shared/proposalRecommendation';
import {paperPacketPdf} from '../../amplify/functions/proposal-client/paperPdf';
// @vitest-environment node
import {it,expect,vi} from 'vitest';
import {PDFArray,PDFDocument,PDFRawStream,decodePDFRawStream} from 'pdf-lib';
const h=vi.hoisted(()=>({original:vi.fn()}));
vi.mock('../../amplify/functions/proposal-client/store',()=>({proposalPdfBytes:h.original}));
import {signedRecordPdf} from '../../amplify/functions/proposal-client/recordPdf';
import {createBusinessProposalPdf} from '../../amplify/functions/communications/businessProposalPdf';
import {acceptanceWording,ACCEPTANCE_WORDING_VERSION} from '../../../shared/proposalAcceptance';
import type {PublishedProposal} from '../../../shared/proposalClient';
import type {ProposalSignedRecord} from '../../../shared/proposalAcceptance';
import {proposalPaginationFixture} from './fixtures/proposalPagination';
async function scenario(){
 const quotes=[{id:'q',carrierName:'Harbor Mutual',lines:['Property'],premium:10000,effectiveDate:'2027-01-01',expirationDate:'2028-01-01'}],optionalQuotes=[{...quotes[0],id:'crime',lines:['Crime'],premium:1250}];
 const original=await createBusinessProposalPdf({account:{name:'Maple Grove'},packageName:'Property package',quotes,optionalQuotes,requiredLines:['Property'],reference:'HOA-TEST',preparedAt:'2026-12-02T15:00:00Z'});h.original.mockResolvedValue(original.bytes);
 const proposal={accountName:'Maple Grove',packageName:'Property package',quotes,optionalQuotes,pdfKey:'proposals/a/p/proposal.pdf',snapshot:{id:'p',version:1,reference:'HOA-TEST',requestedEffectiveAt:'2027-01-01T05:01:00Z',options:[{id:'crime',label:'Crime / Fidelity',quoted:true}]},wording:acceptanceWording({association:'Maple Grove',reference:'HOA-TEST',version:1,date:'December 2, 2026',agency:'HOA Insurance Agency'})} as PublishedProposal;
 const record:ProposalSignedRecord={proposalId:'p',proposalVersion:1,sourceFingerprint:'terms',signerId:'s',intent:'BINDING_AUTHORIZATION',decision:{packageId:'pkg',elections:[{optionId:'crime',choice:'SELECT'}],questions:''},signedAt:'2026-12-02T16:00:00Z',name:'Jordan Ellis',title:'Board president',authorityConfirmed:true,method:'EMAIL_CODE',verifiedAt:'2026-12-02T15:50:00Z',electronicConsentAt:'2026-12-02T16:00:00Z',wordingVersion:ACCEPTANCE_WORDING_VERSION,signature:{kind:'TYPED',text:'Jordan Ellis'},audit:{schemaVersion:'1',recordId:'record-123',documentSha256:'',recordSha256:'',documentAccessedAt:'2026-12-02T15:55:00Z',signatureAdoptedAt:'2026-12-02T16:00:00Z'}};
 return {original,proposal,record};
}
function contents(pdf:PDFDocument){return pdf.getPages().map(page=>{const c=page.node.Contents();return !c?'':(c instanceof PDFArray?c.asArray():[c]).map(p=>{const s=pdf.context.lookup(p);return s instanceof PDFRawStream?Buffer.from(decodePDFRawStream(s).decode()).toString('latin1').replace(/<([0-9A-Fa-f]+)>\s*Tj/g,(_,hex:string)=>Buffer.from(hex,'hex').toString('latin1')):'';}).join('');});}
it('keeps short binding requirements with authorization rather than a separate continuation page',async()=>{
 const {input,proposal,record}=await proposalPaginationFixture();
 const original=await createBusinessProposalPdf(input);h.original.mockResolvedValue(original.bytes);record.intent='BINDING_AUTHORIZATION';
 const result=await PDFDocument.load(await signedRecordPdf(proposal as PublishedProposal,record));
 const base=await PDFDocument.load(original.bytes),pages=contents(result);
 expect(pages.slice(0,base.getPageCount())).toEqual(contents(base));
 expect(pages).toHaveLength(base.getPageCount()+3);
 const authorization=pages.find(p=>p.includes('Signed authorization to request binding'))!;
 for(const text of ['Selected-policy binding requirements','Separate policy. Review the quoted terms before signing.','ELECTRONIC SIGNATURE','Jordan Ellis (fictional)','$46,250.00'])expect(authorization).toContain(text);
 expect(pages.some(p=>p.includes('Signing record & audit trail'))).toBe(true);
});
it('retains long binding requirements and the visible signature across necessary pages',async()=>{
 const {original,proposal,record}=await scenario();
 proposal.quotes[0].clientConditions='A carrier requirement with a meaningful condition. '.repeat(100)+'LAST-CARRIER-CONDITION';
 const result=await PDFDocument.load(await signedRecordPdf(proposal,record));const pages=contents(result);
 const base=await PDFDocument.load(original.bytes);expect(pages.slice(0,base.getPageCount())).toEqual(contents(base));
 const appendix=pages.slice(base.getPageCount()).join(' ');
 for(const value of ['LAST-CARRIER-CONDITION','ELECTRONIC SIGNATURE','Jordan Ellis','Signing record & audit trail'])expect(appendix).toContain(value);
});
it('preserves every original page and appends the exact signed intent, consent, selections and total',async()=>{
 const {original,proposal,record}=await scenario();const base=await PDFDocument.load(original.bytes),result=await PDFDocument.load(await signedRecordPdf(proposal,record));
 const pages=contents(result);expect(pages.slice(0,base.getPageCount())).toEqual(contents(base));expect(result.getPageCount()).toBeGreaterThan(base.getPageCount());
 const appendix=pages.slice(base.getPageCount()).join(' ');for(const value of ['Jordan Ellis','Board president','Individual email code','Crime / Fidelity: Selected','$11,250.00','Signed authorization to request binding','Electronic-signature consent','2027-01-01T05:01:00Z','Coverage is not established','ELECTRONIC SIGNATURE','Signing record & audit trail','record-123','Original proposal SHA-256'])expect(appendix).toContain(value);
 expect(appendix).not.toContain('Signed proposal acknowledgment');
 expect(appendix).toMatch(/04 +[|] +RECORDED DECISIONS/);
 expect(appendix).toMatch(/05 +[|] +BINDING AUTHORIZATION/);
 expect(appendix).toMatch(/06 +[|] +E-SIGNATURE AUDIT TRAIL/);
});
it('records a declination without adding the optional policy cost',async()=>{
 const {proposal,record}=await scenario();record.intent='ACKNOWLEDGMENT';record.decision.elections[0].choice='DECLINE';const text=contents(await PDFDocument.load(await signedRecordPdf(proposal,record))).join(' ');
 expect(text).toContain('Crime / Fidelity: Declined');expect(text).toContain('Selected quoted policy cost: $10,000.00');expect(text).toContain('Signed proposal acknowledgment');
});

it('creates distinct original-document and signing-record digests and renders drawn ink',async()=>{
 const {proposal,record}=await scenario();record.signature={kind:'DRAWN',strokes:[[{x:10,y:30},{x:70,y:5},{x:100,y:40}]]};
 const result=await PDFDocument.load(await signedRecordPdf(proposal,record));expect(record.audit?.documentSha256).toMatch(/^[a-f0-9]{64}$/);expect(record.audit?.recordSha256).toMatch(/^[a-f0-9]{64}$/);expect(record.audit?.recordSha256).not.toEqual(record.audit?.documentSha256);expect(contents(result).join(' ')).toContain('Drawn signature');
});

it('prints a blank selection form and maps a differently keyed electronic selection to its quote',async()=>{
 const {original,proposal,record}=await scenario();proposal.snapshot.signers=[{id:'s',name:'Jordan Ellis',email:'jordan@example.invalid',required:true,authorityBasis:'Board president'}];
 proposal.snapshot.options=[{id:'decision-crime',quoteId:'crime',label:'Crime / Fidelity',quoted:true},{id:'umbrella',label:'Umbrella',quoted:false}];
 const blank={packageId:'pkg',elections:proposal.snapshot.options.map(o=>({optionId:o.id,choice:'UNDECIDED' as const})),questions:''};
 const paper=await PDFDocument.load(await paperPacketPdf(proposal,{id:'packet',proposalId:'p',signerId:'s',intent:'ACKNOWLEDGMENT',decision:blank,blankDecisions:true,createdAt:'2026-12-02T15:00:00Z',createdBy:'rep',pdfKey:'key',documentSha256:'sha',pdfSha256:'sha'},original.bytes));
 const base=await PDFDocument.load(original.bytes),pages=contents(paper);expect(pages.slice(0,base.getPageCount())).toEqual(contents(base));const form=pages.slice(base.getPageCount()).join(' ');
 for(const text of ['Mark one box per optional coverage','Crime / Fidelity','Include','Decline','Request quote / changes','WRITTEN SIGNATURE','Printed full name','Title / authority','Date and time signed'])expect(form).toContain(text);
 expect(form).not.toContain('Decide later');expect(form).not.toContain('Crime / Fidelity: Selected');expect(form).not.toContain('Selected quoted policy cost');
 record.decision={packageId:'pkg',elections:[{optionId:'decision-crime',choice:'SELECT'},{optionId:'umbrella',choice:'DECLINE'}],questions:''};
 const completed=contents(await PDFDocument.load(await signedRecordPdf(proposal,record))).slice(base.getPageCount()).join(' ');expect(completed).toContain('Selected quoted policy cost: $11,250.00');expect(completed).toContain('Umbrella: Declined');
});

it('records the chosen alternative and excludes competing policies from the signed total',async()=>{
 const {proposal,record}=await scenario();proposal.quotes.push({...proposal.quotes[0],id:'other',carrierName:'Second carrier',premium:9000});proposal.alternatives=[{id:'pkg',name:'Harbor option',quoteIds:['q']},{id:'second',name:'Second option',quoteIds:['other']}];record.decision.packageId='second';
 const pdf=await PDFDocument.load(await signedRecordPdf(proposal,record));const text=contents(pdf).join(' ');
 expect(text).toContain('SELECTED OPTION');expect(text).not.toContain('Coverage option - choose one');expect(text).toContain('Second option');expect(text).toContain('Selected quoted policy cost: $10,250.00');expect(text).not.toContain('$20,250.00');
});

it('maps stable coverage-review decisions to a signed record without implying cancellation',async()=>{
 const {defaultProposalPreparation,proposalRequestOptions}=await import('../../../shared/proposalPreparation');
 const {proposal,record}=await scenario();proposal.snapshot.options=proposalRequestOptions(defaultProposalPreparation());
 record.decision.elections=proposal.snapshot.options.map(o=>({optionId:o.id,choice:'DECLINE'}));
 const pdf=await PDFDocument.load(await signedRecordPdf(proposal,record));const text=contents(pdf).join(' ');
 expect(text).toContain('No change / no quote');expect(text).toContain('Cyber');expect(text).toContain('Terrorism');expect(text).toContain('Selected quoted policy cost: $10,000.00');
});

it('limits the binding requirement summary to the selected policies and leaves original pages intact',async()=>{
 const {original,proposal,record}=await scenario();
 proposal.quotes[0].clientConditions='CHOSEN POLICY CONDITION';
 proposal.quotes.push({...proposal.quotes[0],id:'competing',carrierName:'Unselected carrier',clientConditions:'UNSELECTED CONDITION'});
 proposal.alternatives=[{id:'pkg',name:'Chosen option',quoteIds:['q']},{id:'other',name:'Competing option',quoteIds:['competing']}];
 proposal.optionalQuotes[0].clientConditions='DECLINED OPTIONAL CONDITION';record.decision.elections[0].choice='DECLINE';
 const base=await PDFDocument.load(original.bytes),result=await PDFDocument.load(await signedRecordPdf(proposal,record));
 const pages=contents(result),appendix=pages.slice(base.getPageCount()).join(' ');
 expect(pages.slice(0,base.getPageCount())).toEqual(contents(base));
 expect(appendix).toContain('CHOSEN POLICY CONDITION');expect(appendix).not.toContain('UNSELECTED CONDITION');expect(appendix).not.toContain('DECLINED OPTIONAL CONDITION');
 expect(appendix).not.toContain('Coverage option - choose one');expect(appendix).toContain('Selected quoted policy cost: $10,000.00');
});

async function decisionPacket(proposal: PublishedProposal, record: ProposalSignedRecord, original: Uint8Array) {
  return PDFDocument.load(await paperPacketPdf(proposal, {
    id: 'test-packet', proposalId: record.proposalId, signerId: record.signerId, intent: record.intent,
    decision: record.decision, blankDecisions: record.intent === 'ACKNOWLEDGMENT', createdAt: record.signedAt,
    createdBy: 'rep', pdfKey: 'local', documentSha256: 'test', pdfSha256: 'test',
  }, original));
}

it('fits the three alternatives, three add-ons and nine review items on one printable worksheet', async () => {
  const {input,proposal,record}=await proposalPaginationFixture();
  const {bytes}=await createBusinessProposalPdf(input);
  const base=contents(await PDFDocument.load(bytes));
  const packet=contents(await decisionPacket(proposal as PublishedProposal, record, bytes));
  expect(packet.slice(0,base.length)).toEqual(base);
  expect(packet).toHaveLength(base.length+2);
  const [choices,signature]=packet.slice(base.length);
  for (const item of [...proposal.snapshot.options.map(o=>o.label), ...proposal.alternatives!.map(a=>a.name)]) {
    expect(choices).toContain(item);
  }
  expect(choices).toContain('Coverage option - choose one');
  expect(choices).not.toContain('Selected quoted policy cost');
  expect(choices).toContain('Signing form  1 / 2');
  expect(signature).toContain('Questions / requested changes');
  expect(signature).toContain('Time zone');
  expect(signature).toContain('Signing form  2 / 2');
  record.intent='BINDING_AUTHORIZATION';
  const authorization=contents(await decisionPacket(proposal as PublishedProposal, record, bytes));
  expect(authorization).toHaveLength(base.length+2);
  expect(authorization.at(-1)).toContain('WRITTEN SIGNATURE');
  expect(authorization.at(-1)).toContain('Selected-policy binding requirements');
});

it('skips an empty add-on group and repeats the action labels on overflow pages', async () => {
  const {proposal,record,original}=await scenario();
  proposal.snapshot.signers=[{id:'s',name:'Jordan Ellis',email:'test@example.invalid',required:true,authorityBasis:'President'}];
  proposal.optionalQuotes=[];
  proposal.snapshot.options=Array.from({length:43},(_,i)=>({
    id:'review-'+i, label:'Coverage item '+(i+1), quoted:false, details:'Confirm the recorded terms.',
  }));
  record.intent='ACKNOWLEDGMENT';
  const base=await PDFDocument.load(original.bytes);
  const sheets=contents(await decisionPacket(proposal,record,original.bytes)).slice(base.getPageCount(),-1);
  expect(sheets.length).toBeGreaterThan(1);
  for (const sheet of sheets) {
    expect(sheet).toContain('Additional coverage review');
    expect(sheet).toContain('Request quote / changes');
    expect(sheet).not.toContain('Optional quoted policies');
    expect(sheet).not.toContain('Include');
  }
  expect(sheets.at(-1)).toContain('Coverage item 43');
});

it('links the paper signature panel to the actual scan after a continued audit without changing original pages', async () => {
  const {renderSignedRecordPdf}=await import('../../amplify/functions/proposal-client/renderRecordPdf');
  const {original,proposal,record}=await scenario();
  const base=contents(await PDFDocument.load(original.bytes));
  const scan=await PDFDocument.create();
  scan.addPage().drawText('Returned worksheet');
  scan.addPage().drawText('Returned signed form');
  const paper:ProposalSignedRecord={
    ...record, method:'PAPER_VERIFIED',signature:undefined,audit:undefined,electronicConsentAt:undefined,
    paperEvidence:{packetId:'packet',sourceDocumentId:'file',sourceSha256:'test',verifiedBy:'reviewer',verificationEvidence:'Review notes. '.repeat(550)+'End of evidence'},
  };
  const pdf=await PDFDocument.load(await renderSignedRecordPdf(proposal,paper,original.bytes,await scan.save()));
  const pages=contents(pdf),n=pages.length;
  expect(pages.slice(0,base.length)).toEqual(base);
  expect(n).toBeGreaterThan(base.length+5);
  const index=pages.findIndex(p=>p.includes('AGENCY-VERIFIED PAPER SIGNATURE'));
  expect(pages[index]).toContain('View returned scan (PDF pages '+(n-1)+'-'+n+')');
  expect(pages[index]).not.toContain('ELECTRONIC SIGNATURE');
  expect(pdf.getPage(index).node.Annots()?.size()).toBe(1);
  expect(pages[n-3]).toContain('End of evidence');
  expect(pages[n-2]).toContain('Returned worksheet');
  expect(pages[n-1]).toContain('Returned signed form');
  expect(pages[n-1]).not.toContain('Signing record');
});

it('identifies only the intended recipient beside the blank signature line for each signing intent', async()=>{
  const {proposal,record,original}=await scenario();
  proposal.snapshot.signers=[
    {id:record.signerId,name:'Jordan Ellis',email:'jordan@example.invalid',required:true,authorityBasis:'President'},
    {id:'second',name:'Sam Lee',email:'sam@example.invalid',required:true,authorityBasis:'Treasurer'}
  ];
  for(const intent of ['ACKNOWLEDGMENT','BINDING_AUTHORIZATION'] as const){
    for(const signer of proposal.snapshot.signers){
      const pages=contents(await decisionPacket(proposal as PublishedProposal,{...record,intent,signerId:signer.id},original.bytes));
      const signature=pages.find(p=>p.includes('WRITTEN SIGNATURE'))!;
      expect(signature).toContain('Designated signer: '+signer.name);
      expect(signature).toContain('Printed full name');
      expect(signature).not.toContain(signer.id==='second'?'Jordan Ellis':'Sam Lee');
    }
  }
});

it('prints one reviewed program with read-only marketing and identical paper and electronic totals',async()=>{
 const {proposal,record}=await scenario();
 const alternatives=[{id:'pkg',name:'Property package',quoteIds:['q']}];
 const recommendation={optionId:'pkg',optionalQuoteIds:['crime'],rationale:'Review the quoted limits and deductibles.'};
 const other={...proposal.quotes[0],id:'other',premium:9000,carrierName:'Second carrier'};
 const information=assembleProposalInformation({name:'Maple Grove'},proposal.quotes[0],{
   program:{removableQuoteIds:['crime']},recommendation,optionalQuoteIds:['crime'],mailing:{mode:'PROPERTY'},expiring:[],coverageRequests:[]
 },[],['pkg'],[],[other]);
 information.recommendation!.reviewKey=await recommendationReviewKey(recommendationReviewInput(recommendation,alternatives,proposal.quotes,proposal.optionalQuotes,information.program));
 Object.assign(proposal,{alternatives,information,optionId:'pkg',wording:acceptanceWording({singleProgram:true,association:'Maple Grove',reference:'HOA-TEST',version:1,date:'December 2',agency:'HOA Insurance Agency'})});
 Object.assign(proposal.snapshot,{singleProgram:true,signers:[{id:'s',name:'Jordan Ellis',email:'jordan@example.invalid',required:true,authorityBasis:'President'}]});
 const original=await createBusinessProposalPdf({account:{name:'Maple Grove'},packageName:proposal.packageName,quotes:proposal.quotes,optionalQuotes:proposal.optionalQuotes,requiredLines:['Property'],reference:'HOA-TEST',preparedAt:'2026-12-02T15:00:00Z',information,alternatives});
 const base=contents(await PDFDocument.load(original.bytes));h.original.mockResolvedValue(original.bytes);
 const body=base.join(' ');
 for(const term of ['Alternative Marketing','Second carrier','$9,000.00','$11,250.00','Ordinance & Law','Cyber','Sewer or Drain'])expect(body).toContain(term);
 expect(body).not.toMatch(/Compare alternatives|Your options in detail|No change|Request a quote|recommended|\boption\b|Policy #?\d+\b/i);
 expect(base[0].indexOf('Policy term')).toBeLessThan(base[0].indexOf('First named insured'));
 expect(base[0]).toContain('Your association insurance team');
 expect(base.slice(1).join(' ')).not.toContain('Your association insurance team');
 expect(base[1]).toContain('Your program at a glance');
 expect(base[1]).toContain('Included coverage');expect(base[1]).toContain('Program details');
 expect(body.match(/Request to bind/g)).toHaveLength(1);
 expect(body.match(/Decline\b/g)).toHaveLength(1);
 expect(body.indexOf('Property coverage and deductibles')).toBeLessThan(body.indexOf('Crime and board liability'));
 const paper=await paperPacketPdf(proposal,{id:'packet',proposalId:'p',signerId:'s',intent:'ACKNOWLEDGMENT',decision:record.decision,blankDecisions:false,createdAt:'2026-12-02T15:00:00Z',createdBy:'rep',pdfKey:'key',documentSha256:'sha',pdfSha256:'sha'},original.bytes);
 const signed=await signedRecordPdf(proposal,record);
 for(const [bytes,mark] of [[paper,'WRITTEN SIGNATURE'],[signed,'ELECTRONIC SIGNATURE']] as const){
   const pages=contents(await PDFDocument.load(bytes));
   if(mark==='WRITTEN SIGNATURE')expect(pages.slice(0,base.length)).toEqual(base);
   else {
     // Signing appends two vector strokes at each Request to bind box. Original streams stay intact.
     base.forEach((stream,i)=>expect(pages[i]).toContain(stream));
     const modified=base.filter((stream,i)=>pages[i]!==stream);
     expect(modified).toHaveLength(1);
     expect(modified[0]).toContain('Request to bind');
     expect(pages.slice(0,base.length).join(' ').match(/\nS\n/g)?.length).toBe((body.match(/\nS\n/g)?.length??0)+2);
   }
   const appendix=pages.slice(base.length).join(' ');
   expect(appendix).toContain(mark);
   expect(appendix).toContain('Total program cost: $11,250.00');
   if(mark==='WRITTEN SIGNATURE'){
     expect(appendix).toContain('Leave the signature blank');
     expect(appendix).not.toContain('Request to bind');
   }else expect(appendix).toContain('Request to bind');
   expect(appendix).not.toMatch(/Second carrier|Mark one box|Your confirmed choices|Choose your coverage/);
 }
});
