import {assembleProposalInformation} from '../../../shared/proposalPreparation';
import {recommendationReviewInput,recommendationReviewKey} from '../../../shared/proposalRecommendation';
import {paperPacketPdf} from '../../amplify/functions/proposal-client/paperPdf';
// @vitest-environment node
import {it,expect,vi} from 'vitest';
import {PDFName,PDFArray,PDFDocument,PDFRawStream,decodePDFRawStream} from 'pdf-lib';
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

it('keeps the printable acknowledgment, elections and selected cost in the matching proposal version',async()=>{
 const {proposal,record}=await scenario();
 const alternatives=[{id:'pkg',name:'Property package',quoteIds:['q']}];
 const recommendation={optionId:'pkg',optionalQuoteIds:['crime'],rationale:'Review the quoted limits and deductibles.'};
 const other={...proposal.quotes[0],id:'other',premium:9000,carrierName:'Second carrier'};
 const information=assembleProposalInformation({name:'Maple Grove'},proposal.quotes[0],{
   program:{removableQuoteIds:['crime']},recommendation,optionalQuoteIds:['crime'],mailing:{mode:'PROPERTY'},expiring:[],coverageRequests:[]
 },[],['pkg'],[],[other]);
 information.recommendation!.reviewKey=await recommendationReviewKey(recommendationReviewInput(recommendation,alternatives,proposal.quotes,proposal.optionalQuotes,information.program));
 Object.assign(proposal,{alternatives,information,optionId:'pkg',wording:acceptanceWording({singleProgram:true,declinableQuoteIds:['crime'],association:'Maple Grove',reference:'HOA-TEST',version:1,date:'December 2',agency:'HOA Insurance Agency'})});
 Object.assign(proposal.snapshot,{singleProgram:true,declinableQuoteIds:['crime'],signers:[{id:'s',name:'Jordan Ellis',email:'jordan@example.invalid',required:true,authorityBasis:'President'}]});
 const original=await createBusinessProposalPdf({account:{name:'Maple Grove'},packageName:proposal.packageName,quotes:proposal.quotes,optionalQuotes:proposal.optionalQuotes,requiredLines:['Property'],reference:'HOA-TEST',paperAcknowledgment:proposal.wording.acknowledgment,preparedAt:'2026-12-02T15:00:00Z',information,alternatives});
 const originalPages=contents(await PDFDocument.load(original.bytes));h.original.mockResolvedValue(original.bytes);
 // Only the standalone ink form is exchanged for the versioned form.
 const base=originalPages.slice(0,-1),body=base.join(' ');
 const worksheet=originalPages[originalPages.length-1];
 for(const field of ['Proposal acknowledgment','WRITTEN SIGNATURE','Printed full name','Title / authority','Date and time signed','Time zone','HOA-TEST','separate signatures'])expect(worksheet).toContain(field);
 expect(body).not.toContain('WRITTEN SIGNATURE');
 for(const term of ['Alternative Marketing','Second carrier','$9,000.00','$11,250.00','Ordinance & Law','Cyber','Sewer or Drain'])expect(body).toContain(term);
 expect(body).not.toMatch(/Compare alternatives|Your options in detail|No change|Request a quote|recommended|\boption\b|Policy #?\d+\b/i);
 expect(base[0]).toContain('Policy term');
 expect(base[0]).toContain('First named insured');
 expect(base[0]).toContain('Your association insurance team');
 expect(base.slice(1).join(' ')).not.toContain('Your association insurance team');
 expect(base[1]).toContain('Your program at a glance');
 for(const label of ['Program details','POLICY TERM','COVERAGE AND CARRIER','DEDUCTIBLE OR RETENTION','Alternative Marketing','Second carrier','YOUR RESPONSE'])expect(base[1]).toContain(label);
 expect(body).not.toMatch(/Premium and binding|Cost including fees|PROPOSAL AT A GLANCE/);
 for(const label of ['Confirm the property details','Sign the required forms','Confirm coverage in writing','HOA Insurance Agency disclaimer','Carrier terms that apply to this quote','Compensation and fees','Separate agency or broker fee'])expect(body).toContain(label);
 expect(body).not.toMatch(/Honeycomb|Quincy|50 Highland|Specialty Builders/);
 expect(body).toContain('Declining excludes only that policy');
 expect(body).not.toMatch(/declines the entire proposal/);
 expect(body.match(/Request to bind/g)).toHaveLength(1);
 expect(body.match(/Decline\b/g)).toHaveLength(1);
 expect(body.indexOf('Property coverage and deductibles')).toBeLessThan(body.indexOf('Crime and board liability'));
 const paper=await paperPacketPdf(proposal,{id:'packet',proposalId:'p',signerId:'s',intent:'ACKNOWLEDGMENT',decision:record.decision,blankDecisions:false,createdAt:'2026-12-02T15:00:00Z',createdBy:'rep',pdfKey:'key',documentSha256:'sha',pdfSha256:'sha'},original.bytes);
 const signed=await signedRecordPdf(proposal,record);
 for(const [bytes,mark] of [[paper,'WRITTEN SIGNATURE'],[signed,'ELECTRONIC SIGNATURE']] as const){
   const pages=contents(await PDFDocument.load(bytes));
 expect(pages.join(' ').match(/WRITTEN SIGNATURE|ELECTRONIC SIGNATURE/g)).toEqual([mark]);
 if(mark==='WRITTEN SIGNATURE')expect(pages.slice(0,base.length)).toEqual(base);
   else {
    // Preserve every original stream, add the chosen price and check the marked line.
     base.forEach((stream,i)=>expect(pages[i]).toContain(stream));
     const modified=base.filter((stream,i)=>pages[i]!==stream);
    expect(modified).toHaveLength(1);
    expect(modified.join(' ')).toContain('Request to bind');
    expect(pages[1]).toContain('Selected: $11,250.00');
     expect(pages.slice(0,base.length).join(' ').match(/\nS\n/g)?.length).toBe((body.match(/\nS\n/g)?.length??0)+2);
   }
   const appendix=pages.slice(base.length).join(' ');
   expect(appendix).toContain(mark);
  expect(appendix).toContain(mark==='WRITTEN SIGNATURE'?'Proposed cost before declines: $11,250.00':'Total program cost: $11,250.00');
   if(mark==='WRITTEN SIGNATURE'){
    expect(appendix).toContain('Declining removes only that policy');
    expect(appendix).not.toContain('Leave the signature blank');
     expect(appendix).not.toContain('Request to bind');
   }else expect(appendix).toContain('Request to bind');
   expect(appendix).not.toMatch(/Second carrier|Mark one box|Your confirmed choices|Choose your coverage/);
 }
 record.decision.elections[0].choice='DECLINE';
 const authorization=await paperPacketPdf(proposal,{id:'authorize',proposalId:'p',signerId:'s',intent:'BINDING_AUTHORIZATION',
   decision:record.decision,createdAt:'2026-12-02T15:00:00Z',createdBy:'rep',pdfKey:'key',documentSha256:'sha',pdfSha256:'sha'},original.bytes);
 for(const bytes of [authorization,await signedRecordPdf(proposal,record),await signedRecordPdf(proposal,{...record,intent:'ACKNOWLEDGMENT'})]){
    const pages=contents(await PDFDocument.load(bytes));
    const table=pages.find(p=>p.includes('Total after your selections'))!;
    expect(pages.join(' ').match(/WRITTEN SIGNATURE|ELECTRONIC SIGNATURE/g)).toHaveLength(1);
    expect(table).toContain('Selected: $10,000.00');
    expect(table).toMatch(/505\.6 [\d.]+ m/);
    const appendix=pages.slice(base.length).join(' ');
    expect(appendix).toContain('Total program cost: $10,000.00');
    expect(appendix).toContain('Declined (excluded from total)');
    expect(appendix).not.toContain('Request to bind');
 }
});

it('prints an all-in program for paper review without extra decisions or example carrier terms',async()=>{
 const {proposal}=await scenario();
 const quote=proposal.quotes[0];
 Object.assign(quote,{
   billType:'AGENCY',brokerFee:400,minimumEarnedPremiumPct:15,
   passThroughCharges:[{id:'tax',kind:'SURPLUS_LINES',description:'Surplus lines tax',amountCents:12040}],
   clientConditions:'Confirm the property valuation before binding.',
 });
 const alternatives=[{id:'pkg',name:'Property package',quoteIds:[quote.id]}];
 const recommendation={optionId:'pkg',optionalQuoteIds:[] as string[],rationale:'Review the terms for Maple Grove.'};
 const account={name:'Maple Grove'};
 const information=assembleProposalInformation(account,quote,{
   program:{removableQuoteIds:[]},recommendation,optionalQuoteIds:[],mailing:{mode:'PROPERTY'},expiring:[],coverageRequests:[],
 },[],['pkg'],[],[]);
 information.recommendation!.reviewKey=await recommendationReviewKey(recommendationReviewInput(recommendation,alternatives,[quote],[],information.program));
 const result=await createBusinessProposalPdf({account,packageName:proposal.packageName,quotes:[quote],requiredLines:['Property'],reference:'HOA-SAMPLE',information,alternatives});
 const pages=contents(await PDFDocument.load(result.bytes));
 const body=pages.join(' ');
 expect(pages[1]).toContain('$10,520.40');
 for(const label of ['Minimum earned premium 15%','Confirm the property valuation','Surplus lines tax: $120.40','HOA broker fee: $400.00','Compensation and fees'])expect(body).toContain(label);
 expect(body).not.toMatch(/Honeycomb|Quincy|Request to bind|Decline\b|YOUR RESPONSE|Alternative Marketing|Total after your selections/);
 expect(body.match(/WRITTEN SIGNATURE/g)).toHaveLength(1);
 const form=pages[pages.length-1];
 expect(form).toContain('Printed full name');
 expect(form).toContain('HOA-SAMPLE');
 expect(form).toContain('Total program cost');
 expect(form).toContain('does not authorize a binding request');
});

it('keeps alternative quotes together with their reference note and carries coverage forward after a long list',async()=>{
 const {proposal}=await scenario();
 const account={name:'Maple Grove'};
 const quote=proposal.quotes[0];
 const alternatives=[{id:'pkg',name:'Property package',quoteIds:[quote.id]}];
 const recommendation={optionId:'pkg',optionalQuoteIds:[] as string[],rationale:'Review this property program.'};
 const others=Array.from({length:18},(_,i)=>({...quote,id:'alt-'+i,carrierName:'Other carrier '+(i+1),premium:9000+i}));
 const information=assembleProposalInformation(account,quote,{
   program:{removableQuoteIds:[]},recommendation,optionalQuoteIds:[],mailing:{mode:'PROPERTY'},expiring:[],coverageRequests:[],
 },[],['pkg'],[],others);
 information.recommendation!.reviewKey=await recommendationReviewKey(recommendationReviewInput(recommendation,alternatives,[quote],[],information.program));
 const pdf=await createBusinessProposalPdf({account,packageName:proposal.packageName,requiredLines:['Property'],quotes:[quote],alternatives,information});
 const pages=contents(await PDFDocument.load(pdf.bytes));
 expect(pages[1]).toContain('Alternative Marketing');
 expect(pages[1]).toContain('$10,000.00');
 const continued=pages.find(page=>page.includes('Alternative Marketing (continued)'));
 expect(continued).toContain('For reference only');
 expect(continued).toContain('Property coverage and deductibles');
 expect(pages.join(' ').match(/Other carrier \d+/g)).toHaveLength(others.length);
 expect(pages.join(' ').match(/WRITTEN SIGNATURE/g)).toHaveLength(1);
});

it.each(['TYPED', 'DRAWN'] as const)('embeds the actual Unicode signer identity on %s forms and the audit trail', async kind => {
  const {proposal,record}=await scenario();
  record.name='Nguy\u1ec5n Mai';
  record.title='Ch\u1ee7 t\u1ecbch';
  record.signature=kind==='TYPED' ? {kind,text:record.name} : {kind,strokes:[[{x:10,y:30},{x:70,y:5},{x:100,y:40}]]};
  const document = await PDFDocument.load(await signedRecordPdf(proposal,record));
  const maps = document.context.enumerateIndirectObjects().flatMap(([, stream]) => {
    if (!(stream instanceof PDFRawStream) || stream.dict.has(PDFName.of('Subtype'))) return [];
    const content = Buffer.from(decodePDFRawStream(stream).decode()).toString('latin1');
    return content.includes('begincmap') ? [content.toUpperCase()] : [];
  });
  expect(maps.join('')).toContain('<1EC5>');
  expect(maps.join('')).toContain('<1EE7>');
});
