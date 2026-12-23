import {AGENCY,AGENCY_FMT} from '../../../../shared/agency';
import {PDFName, rgb, type PDFImage} from 'pdf-lib';
import {clientChargeTotals} from '../../../../shared/clientCharges';
import {formatUsdCents as money} from '../../../../shared/money';
import type {ProposalContact} from '../../../../shared/proposalDesign';
import type {PublicProposalQuote as Quote} from '../../../../shared/frontBusinessDelivery';
import {displayDate,type Sheet} from './programPages';
import {PROPOSAL_PAGE, proposalKicker, printSheetKey, paperSignatureLines} from './proposalPageStyle';

const {navy,deep,gold,border,pale}=PROPOSAL_PAGE;
const white=rgb(1,1,1),light=rgb(.83,.88,.95),ink=rgb(.19,.26,.36),muted=rgb(.31,.39,.5);
const left=45, width=522, right=left+width;
type Contact=Pick<ProposalContact,'name'|'email'|'phone'>;

function draw(s:Sheet,label:string,x:number,y:number,size:number,strong=false,color=ink,end=false){
  const font=strong?s.bold:s.regular;
  s.page.drawText(label,{x:end?x-font.widthOfTextAtSize(label,size):x,y,size,font,color});
}
function line(s:Sheet,y:number,color=border){
  s.page.drawLine({start:{x:left,y},end:{x:right,y},thickness:.7,color});
}
function paragraph(s:Sheet,content:string,size=9.2,leading=11.8,color=ink){
  const rows=s.wrap(content,s.regular,size,width);
  if(rows.length*leading<190)s.room(rows.length*leading);
  for(const t of rows){
    s.room(leading);
    draw(s,t,left,s.y,size,false,color);s.y-=t?leading:4;
  }
  s.y-=5;
}

export function programCover(s:Sheet,logo:PDFImage,info:{
  title:string;name:string;location:string;mailing:string;prepared:string;reference:string;
  quote:Quote;contact:Contact;about:string;introduction:string;message:string;
}) {
  const {page,regular,bold,wrap}=s;
  const {contact,quote}=info;
  const title=info.title==='Insurance proposal'?'Association\nInsurance Proposal':info.title;
  const headings=wrap(title,bold,39,520);
  const insured=wrap(info.name,bold,18,515);
  const address=wrap(info.location,regular,11,510);
  const mailing=info.location===info.mailing && info.location!=='Not recorded'?'Same as property location':info.mailing;
  const mail=wrap('Mailing address   ·   '+mailing,regular,9.5,515);
  const presenter=wrap(contact.name,bold,11,165);
  const details=wrap(contact.email+'   ·   '+contact.phone,regular,10,506);
  const copy=[info.about,info.introduction].filter(Boolean).flatMap(t=>wrap(t,regular,9.2,513));
  const note=info.message?wrap(info.message,regular,9.2,513):[];
  // Let the flowing cover handle unusually large rep notes and long addresses.
  if(headings.length>3 || presenter.length>2 || bold.widthOfTextAtSize(info.reference,8)>145 ||
     headings.length*44+insured.length*22+address.length*15+mail.length*13+(copy.length+note.length)*12+details.length*16+(note.length?23:0)>288)return false;
  page.drawRectangle({x:0,y:0,width:612,height:792,color:navy});
  for(let i=0;i<24;i++)page.drawRectangle({x:0,y:i*24,width:612,height:24,color:deep,opacity:(24-i)/32});
  // The sunburst is made of vector paths so it stays sharp on a printed cover.
  const cx=486,cy=120;
  for(const r of [89,117,191])page.drawCircle({x:cx,y:cy,size:r,borderColor:gold,borderWidth:.85,borderOpacity:r===191 ? .13 : .27});
  for(let i=0;i<=22;i++){
    const angle=i*Math.PI/22;
    const point=(r:number)=>({x:cx+Math.cos(angle)*r,y:cy+Math.sin(angle)*r});
    page.drawLine({start:point(117),end:point(590),thickness:.65,color:gold,opacity:.125});
  }
  page.drawImage(logo,{x:51,y:677,width:226,height:226*logo.height/logo.width});
  const x=51;
  let y=555+Math.max(0,headings.length-2)*23;
  page.drawRectangle({x,y,width:42,height:2,color:gold});
  draw(s,'I N S U R A N C E    B U I L T    F O R    A S S O C I A T I O N S',x,y-23,8,true,gold);
  y-=71;
  for(const row of headings){draw(s,row,x,y,39,true,white);y-=44;}
  y-=5;draw(s,'First named insured',x,y,10,true,gold);y-=25;
  for(const row of insured){draw(s,row,x,y,18,true,white);y-=22;}
  y-=4;
  for(const row of address){draw(s,row,x,y,11,false,light);y-=15;}
  for(const row of mail){draw(s,row,x,y,9.5,false,light);y-=13;}
  y-=21;
  const divider=rgb(.29,.395,.54);
  line(s,y,divider);
  const dates=displayDate(quote.effectiveDate)+' to '+displayDate(quote.expirationDate);
  draw(s,'Policy term',x,y-19,9,true,gold);
  draw(s,'Prepared on',x+188,y-19,9,true,gold);
  draw(s,'Presented by',x+346,y-19,9,true,gold);
  draw(s,dates,x,y-38,11,true,white);
  draw(s,info.prepared,x+188,y-38,11,true,white);
  draw(s,info.reference,x+188,y-53,8,true,light);
  presenter.forEach((t,i)=>draw(s,t,x+346,y-38-i*14,11,true,white));
  y-=78;
  draw(s,info.about?'Your association insurance team':'Your HOA representative',x,y,11,true,gold);
  for(const t of details){y-=16;draw(s,t,x,y,10,false,white);}
  y-=8;
  for(const t of copy){y-=12;draw(s,t,x,y,9.2,false,light);}
  if(note.length){
    y-=21;draw(s,'A note from your representative',x,y,10,true,gold);
    for(const t of note){y-=12;draw(s,t,x,y,9.2,false,white);}
  }
  draw(s,[AGENCY.siteLabel,AGENCY.email,AGENCY.phone].join('      ·      '),x,35,8,false,light);
  return true;
}

export function sectionTitle(s:Sheet,label:string,title:string){
  s.room(90);
  proposalKicker(s.page,s.bold,s.y,label);
  draw(s,title,left,s.y-33,25,true,navy);
  s.y-=58;
}

export function nextSteps(s:Sheet,custom:string){
  if(custom){
    s.room(80);draw(s,'Next steps',left,s.y,14,true,navy);s.y-=18;paragraph(s,custom);return;
  }
  s.room(160);
  draw(s,'Before coverage takes effect',left,s.y,14,true,navy);s.y-=10;
  const steps=[
    ['Confirm the property details','Check locations, values, improvements and any changes with your representative.','Association'],
    ['Sign the required forms','Sign the acknowledgment first. Authorize binding separately and return any carrier forms.','Association'],
    ['Confirm coverage in writing','We will verify the insurer, terms, payment and effective date with the carrier.','HOA Insurance'],
  ];
  steps.forEach(([title,note,owner],i)=>{
    line(s,s.y);
    draw(s,'0'+(i+1),left,s.y-24,21,true,gold);
    draw(s,title,left+35,s.y-14,10.5,true,navy);
    draw(s,note,left+35,s.y-27,8.7,false,ink);
    draw(s,'RESPONSIBLE',right,s.y-13,6.7,true,muted,true);
    draw(s,owner,right,s.y-27,10,true,navy,true);
    s.y-=34;
  });
  line(s,s.y);
  draw(s,'Keep current coverage in force until you receive written confirmation of replacement coverage.',left,s.y-13,9,false,muted);
  s.y-=31;
}

function subheading(s:Sheet,title:string){
  s.room(69);
  draw(s,title,left,s.y,13,true,navy);s.y-=18;
}

export function disclosures(s:Sheet,quotes:Quote[],contact:Contact,required:string,carrierTerms:()=>void){
  // Only the agency disclaimer is shared. Carrier, minimum-earned, payment,
  // cancellation and fee terms must come from this reviewed proposal.
  s.room(452);
  sectionTitle(s,'03   ·   IMPORTANT INFORMATION','Proposal terms and disclosures');
  subheading(s,'HOA Insurance Agency disclaimer');
  paragraph(s,'This proposal is based on the exposures to loss made known to HOA Insurance Agency. Promptly report changes in operations, property, ownership, locations, hiring or other exposures so that appropriate coverage can be evaluated.');
  paragraph(s,'This proposal provides a general description of offered coverage and does not constitute an insurance policy or contract. The abbreviated descriptions are intended only to aid understanding and do not express a legal opinion. Review the actual policies, endorsements, exclusions, limitations and conditions for complete coverage information. Exclusions mentioned here are not an exhaustive list.');
  paragraph(s,'Higher property and liability limits may be available upon request. Policy issuance may depend on completed applications and insurer terms and conditions. Changes to application information may affect an insurer’s ability to issue coverage or the terms offered. Some policies may be subject to audit.');
  s.y-=2;
  subheading(s,'Carrier terms that apply to this quote');
  paragraph(s,'Quote references identify the proposed terms. Each carrier must confirm coverage in writing.');
  carrierTerms();
  s.y-=4;
  // Keep the financial summary with the contact panel on typical continuations.
  const details=[contact.name,contact.phone,contact.email].flatMap(t=>s.wrap(t,s.bold,10,245));
  const height=Math.max(80,details.length*14+34);
  const lines=s.wrap(required,s.regular,9,width);
  s.room(Math.min(300,107+height+lines.length*12));
  subheading(s,'Compensation and fees');
  paragraph(s,'HOA Insurance Agency may earn a commission and additional compensation based on underwriting results. Any HOA broker fee is itemized separately. Contact the agency for additional compensation information. Confirm the carrier’s refund and minimum earned premium terms before canceling.');
  const totals=clientChargeTotals(quotes);
  s.room(54);
  for(const [label,value] of [
    ['Separate agency or broker fee',totals.brokerFeeCents?money(totals.brokerFeeCents):'None shown'],
    ['Supplier fees and taxes included in the proposed total',money(totals.passThroughCents)]
  ]){
    draw(s,label,left+4,s.y-9,9.5);
    draw(s,value,right-5,s.y-9,10,true,navy,true);
    line(s,s.y-16);s.y-=21;
  }
  s.y-=7;
  if(height+lines.length*12+22<=625)s.room(height+lines.length*12+22);
  paragraph(s,required,9,12,muted);
  s.y-=4;
  s.room(height);
  s.page.drawRectangle({x:left,y:s.y-height,width,height,color:navy});
  draw(s,'H O A   I N S U R A N C E   A G E N C Y',left+16,s.y-19,7.2,true,gold);
  draw(s,'Questions about',left+16,s.y-40,16,true,white);
  draw(s,'your coverage?',left+16,s.y-58,16,true,white);
  draw(s,AGENCY.addressLine1+', '+AGENCY_FMT.addressLine2,left+16,s.y-72,8.5,false,light);
  draw(s,'Y O U R   C O N T A C T',left+261,s.y-19,7.2,true,gold);
  details.forEach((t,i)=>draw(s,t,left+261,s.y-39-i*14,10,true,white));
  s.y-=height+16;
}

// Standalone proposal downloads need a usable ink form too. A signer-specific
// packet or electronic record supplies its own form for exactly one intent.
export function printAcknowledgment(s:Sheet,quotes:Quote[],wording:string,hasElections:boolean){
  s.newPage();
  const first=s.page.doc.getPageCount()-1;
  sectionTitle(s,'04   ·   PAPER SIGNING','Proposal acknowledgment');
  const intro=hasElections
    ? 'Mark each response in Program details. Declining a policy removes only that policy and its charges. Review your selections before signing.'
    : 'Review the program and its total before signing. Contact your representative if any details need to change.';
  paragraph(s,intro,10.5,14);
  s.y-=11;
  subheading(s,'Authorized acknowledgment');
  paragraph(s,wording,10,14);
  s.room(325);
  s.page.drawRectangle({x:left,y:s.y-39,width,height:45,color:pale});
  s.page.drawRectangle({x:left,y:s.y-39,width:2,height:45,color:gold});
  draw(s,hasElections?'Proposed cost before declines':'Total program cost',left+14,s.y-12,10,true,navy);
  draw(s,displayDate(quotes[0].effectiveDate)+' to '+displayDate(quotes[0].expirationDate),left+14,s.y-28,9,false,muted);
  draw(s,money(clientChargeTotals(quotes).clientTotalCents),right-15,s.y-22,16,true,navy,true);
  s.y-=61;
  draw(s,'WRITTEN SIGNATURE',left,s.y-15,9,true,muted);
  paperSignatureLines(s.page,s.bold,s.y);
  s.y-=190;
  draw(s,'Return all pages to your HOA representative for verification.',left,s.y,10,true,navy);
  s.y-=16;
  paragraph(s,'Acknowledgment and binding authorization require separate signatures. Your representative will provide the separate authorization after acknowledgment. Coverage requires carrier confirmation.',9.5,13,muted);
  for(const page of s.page.doc.getPages().slice(first))page.node.set(printSheetKey,PDFName.of('Worksheet'));
}
