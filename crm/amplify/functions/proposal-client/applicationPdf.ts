import { signingText } from "./signingText";
import {PDFDocument,PDFName,PDFDict,PDFSignature,StandardFonts,concatTransformationMatrix,
  pushGraphicsState,popGraphicsState,type PDFPage,type PDFFont} from 'pdf-lib';
import {applicationLabel,applicationLayout,type ApplicationLayout,type ApplicationRecord,type SignedApplication}
  from '../../../../shared/carrierApplication';
import type {PublishedProposal} from '../../../../shared/proposalClient';
import {HOA_PROPOSAL_DARK_LOGO} from '../communications/proposalBrandAssets';
import {PROPOSAL_PAGE,proposalCard,proposalPageHeader,proposalPageFooter} from '../communications/proposalPageStyle';

const {navy,ink,muted,gold}=PROPOSAL_PAGE;
async function sha(bytes:Uint8Array){
  const digest=await crypto.subtle.digest('SHA-256',new Uint8Array(bytes).buffer);
  return Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
}

// Match PDF.js's visible crop and orientation, including forms scanned sideways.
function geometry(page:PDFPage) {
  const box=page.getCropBox(),media=page.getMediaBox();
  const x=Math.max(box.x,media.x),y=Math.max(box.y,media.y);
  const w=Math.min(box.x+box.width,media.x+media.width)-x,h=Math.min(box.y+box.height,media.y+media.height)-y;
  const turn=((page.getRotation().angle%360)+360)%360;
  if(w<100||h<100||turn%90)throw new Error('Use a standard PDF page for signature placement.');
  const matrix:Parameters<typeof concatTransformationMatrix>=turn===90?[0,1,-1,0,x+w,y]:
    turn===180?[-1,0,0,-1,x+w,y+h]:turn===270?[0,-1,1,0,x,y+h]:[1,0,0,1,x,y];
  return {width:turn%180?h:w,height:turn%180?w:h,matrix};
}
export async function checkApplicationPdf(bytes:Uint8Array,layout:ApplicationLayout){
  const {fields,sha256}=applicationLayout(layout);
  if(await sha(bytes)!==sha256)throw new Error('The carrier PDF changed. Recheck the signature locations.');
  let pdf:PDFDocument;
  try {pdf=await PDFDocument.load(bytes,{updateMetadata:false});}
  catch {throw new Error('Choose an unlocked carrier PDF, or arrange a paper return.');}
  const unsupported='Use an unsigned, static application PDF or arrange a paper return.';
  const form=pdf.catalog.lookupMaybe(PDFName.of('AcroForm'),PDFDict);
  if(form?.has(PDFName.of('XFA'))||pdf.catalog.has(PDFName.of('Perms'))||
    pdf.context.enumerateIndirectObjects().some(([,o])=>o instanceof PDFDict&&
      (o.has(PDFName.of('ByteRange'))||o.has(PDFName.of('JS'))||o.has(PDFName.of('EmbeddedFiles')))))
    throw new Error(unsupported);
  if(form){
    const acro=pdf.getForm();
    if(acro.getFields().some(f=>f instanceof PDFSignature&&f.acroField.dict.has(PDFName.of('V'))))throw new Error(unsupported);
    try{acro.flatten({updateFieldAppearances:false});}catch{throw new Error(unsupported);}
  }
  for(const f of fields){
    if(f.page>pdf.getPageCount())throw new Error('Choose signature locations on existing carrier pages.');
    const {width,height}=geometry(pdf.getPage(f.page-1));
    if(width*f.width<(f.kind==='DATE'?44:68)||height*f.height<9)throw new Error('Make the carrier signature or date area larger.');
  }
  return pdf;
}
function printSignature(labelsPdf:Awaited<ReturnType<typeof signingText>>,page:PDFPage,record:ApplicationRecord,font:PDFFont,x:number,y:number,w:number,h:number){
  const s=record.signature;
  if(s.kind==='TYPED'){
    const size=Math.min(25,h*.78,w/Math.max(1,labelsPdf.width(font, s.text,1)));
    labelsPdf.draw(page,s.text,{x,y:y+(h-size)/2+.16*size,font,size,color:navy});
    return;
  }
  const dots=s.strokes.flat(),xs=dots.map(p=>p.x),ys=dots.map(p=>p.y);
  const left=Math.min(...xs),top=Math.min(...ys),height=Math.max(...ys)-top;
  const scale=Math.min((w-2)/Math.max(1,Math.max(...xs)-left),(h-2)/Math.max(1,height));
  const point=(p:typeof dots[number])=>({x:x+1+(p.x-left)*scale,y:y+(h+height*scale)/2-(p.y-top)*scale});
  for(const stroke of s.strokes)for(let i=1;i<stroke.length;i++)
    page.drawLine({start:point(stroke[i-1]),end:point(stroke[i]),color:navy,thickness:Math.min(1.55,h/16)});
}

/** The only input pages are from the immutable carrier file. The proposal and authorization stay untouched. */
export async function signCarrierPdf(p:PublishedProposal,record:ApplicationRecord,source:Uint8Array,pdfKey:string){
  const pdf=await checkApplicationPdf(source,{sha256:record.sourceSha256,fields:record.fields});
  const regular=await pdf.embedFont(StandardFonts.Helvetica),bold=await pdf.embedFont(StandardFonts.HelveticaBold);
  const script=await pdf.embedFont(StandardFonts.TimesRomanItalic);
  const labelsPdf = await signingText(pdf, bold, [record]);
  const zone=p.snapshot.requestedTimezone||'America/New_York';
  const date=new Intl.DateTimeFormat('en-US',{timeZone:zone,month:'2-digit',day:'2-digit',year:'numeric'}).format(new Date(record.signedAt));
  for(const f of record.fields){
    const page=pdf.getPage(f.page-1),g=geometry(page);
    const x=f.x*g.width,y=(1-f.y-f.height)*g.height,w=f.width*g.width,h=f.height*g.height;
    page.pushOperators(pushGraphicsState(),concatTransformationMatrix(...g.matrix));
    if(f.kind==='SIGNATURE')printSignature(labelsPdf,page,record,script,x,y,w,h);
    else page.drawText(date,{x,y:y+h*.21,font:regular,size:Math.min(h*.73,11,w/regular.widthOfTextAtSize(date,1)),color:ink});
    page.pushOperators(popGraphicsState());
  }
  const recordSha256=await sha(new TextEncoder().encode(JSON.stringify(record)));
  const page=pdf.addPage([612,792]);
  const text=(s:string,x:number,y:number,size=10,font=regular,color=ink,width=503)=>{
    const str=s.replace(/[\r\n]+/g,' ');
    labelsPdf.draw(page,str,{x,y,font,size:Math.min(size,width/Math.max(1,labelsPdf.width(font, str,1))),color});
  };
  proposalPageHeader(page,await pdf.embedPng(HOA_PROPOSAL_DARK_LOGO),bold,p.accountName);
  text('ELECTRONIC SIGNATURE RECORD',45,703,9,bold,muted);
  text('Carrier application',45,671,24,bold,navy);
  text(applicationLabel(p,record.quoteId),45,649,12,bold,navy);
  text(p.accountName,45,629,11);
  proposalCard(page,610,125);
  text('APPLICANT SIGNATURE',60,588,8,bold,muted);
  printSignature(labelsPdf,page,record,script,60,532,473,44);
  page.drawLine({start:{x:60,y:528},end:{x:550,y:528},thickness:.7,color:gold});
  text(record.name+'  |  '+record.title,60,506,11,bold,navy,480);
  const consent=record.consent.split(' I consent');
  text(consent[0],45,460,10);
  text('I consent'+consent[1],45,444,10);
  text('Signing this application does not establish coverage. Carrier confirmation is required.',45,419,9,regular,muted);
  text('Verification and document history',45,382,14,bold,navy);
  const stamp=(instant:string)=>new Intl.DateTimeFormat('en-US',{timeZone:zone,month:'short',day:'numeric',year:'numeric',
    hour:'numeric',minute:'2-digit',second:'2-digit',timeZoneName:'short'}).format(new Date(instant));
  const rows=[
    ['Proposal',p.snapshot.reference+'  /  Version '+record.proposalVersion],
    ['Verified by email code',stamp(record.verifiedAt)],
    ['Application accessed',stamp(record.reviewedAt)],
    ['Signed electronically',stamp(record.signedAt)+'  /  '+record.signature.kind.toLowerCase()+' signature'],
    ['Placement',record.fields.map(f=>(f.kind==='DATE'?'Date':'Signature')+' on p. '+f.page).join(', ')],
    ['Authorization record',record.authorizationId],
    ['Signature record',record.id]
  ];
  rows.forEach(([k,v],i)=>{text(k,45,354-i*24,9,bold,muted,140);text(v,193,354-i*24,9.5,regular,ink,369);});
  proposalCard(page,183,111);
  text('ORIGINAL CARRIER PDF  /  SHA-256',60,160,8,bold,muted);
  text(record.sourceSha256,60,143,10);
  text('SIGNATURE RECORD  /  SHA-256',60,114,8,bold,muted);
  text(recordSha256,60,97,10);
  proposalPageFooter(page,regular,bold,p.snapshot.reference+'   |   CARRIER APPLICATION','SIGNATURE RECORD');
  const bytes=await pdf.save({updateFieldAppearances:false});
  const {signature,fields,...metadata}=record;
  const signed:SignedApplication={...metadata,pdfKey,pdfSha256:await sha(bytes),recordSha256};
  return {bytes,signed,record};
}
