import {PDFArray,PDFName,PDFNumber,rgb,type PDFPage,type PDFFont} from 'pdf-lib';
import {clientChargeTotals,clientChargeBreakdown} from '../../../../shared/clientCharges';
import {formatUsdCents as money} from '../../../../shared/money';
import type {PublicProposalQuote as Quote} from '../../../../shared/frontBusinessDelivery';
import type {ProgramSummary} from '../../../../shared/proposalProgram';
import {programSections,coverageName,programBreakdown} from '../../../../shared/proposalProgramLayout';
import {programHighlights} from '../../../../shared/proposalRecommendation';

const navy=rgb(26/255,54/255,93/255),deep=rgb(19/255,42/255,74/255),gold=rgb(.84,.68,.34);
const pale=rgb(.96,.972,.986),border=rgb(.86,.89,.93),muted=rgb(.305,.39,.49),white=rgb(1,1,1);
const left=45,width=522,right=left+width,bottom=65;
export interface Sheet {
  page:PDFPage;
  y:number;
  regular:PDFFont;
  bold:PDFFont;
  wrap:(value:string,font:PDFFont,size:number,width:number)=>string[];
  text:(value:string,label?:string,maxLength?:number)=>string;
  newPage:()=>void;
  room:(height:number)=>void;
}
function draw(s:Sheet,label:string,x:number,y:number,size:number,strong=false,color=navy,end=false){
  const font=strong?s.bold:s.regular;
  s.page.drawText(label,{x:end?x-font.widthOfTextAtSize(label,size):x,y,font,size,color});
}
function rule(s:Sheet){
  s.page.drawLine({start:{x:left,y:s.y},end:{x:right,y:s.y},color:border,thickness:.65});
}

export function programBanner(s:Sheet,quotes:Quote[],rationale:string,annual:boolean) {
  const groups=programBreakdown(quotes);
  const lines=programHighlights(s.text(rationale,'Program highlights',800));
  for(const point of lines){
    const content=s.wrap(point,s.regular,10,width-18);
    s.room(15*content.length+4);
    s.page.drawCircle({x:left+4,y:s.y+3,size:2.1,color:gold});
    for(const row of content){
      draw(s,row,left+15,s.y,10,false,muted);s.y-=15;
    }
    s.y-=2;
  }
  s.y-=5;
  s.room(157);
  s.page.drawRectangle({x:left,y:s.y-97,width,height:97,color:navy});
  draw(s,annual?'TOTAL ANNUAL COST':'TOTAL POLICY TERM COST',left+17,s.y-19,8,true,gold);
  draw(s,money(clientChargeTotals(quotes).clientTotalCents),left+16,s.y-59,34,true,white);
  draw(s,'Includes all listed coverage, taxes and recorded fees.',left+17,s.y-81,9,false,white);
  s.y-=97;
  const w=width/groups.length;
  groups.forEach(([label,cents],i)=>{
    const x=left+i*w;
    s.page.drawRectangle({x,y:s.y-49,width:w,height:49,color:deep});
    if(i)s.page.drawLine({start:{x,y:s.y-8},end:{x,y:s.y-41},color:rgb(.24,.33,.47),thickness:.8});
    draw(s,label.toUpperCase(),x+16,s.y-16,7.6,true,rgb(.77,.84,.92));
    draw(s,money(cents),x+16,s.y-36,13,true,white);
  });
  s.y-=64;
}

type Row=[string,string];
function termTable(s:Sheet,heading:string,rows:Row[],reference:string){
  const title=s.wrap(s.text(heading),s.bold,11,width);
  const subtitle=reference?s.wrap(s.text(reference),s.regular,8.4,width):[];
  const start=(again=false)=>{
    if(again){
      s.newPage();
      draw(s,'COVERAGE TERMS    /    CONTINUED',left,s.y,8,true,muted);s.y-=21;
    }
    if(heading)for(const t of title){draw(s,t,left,s.y,11,true);s.y-=15;}
    if(!again)for(const t of subtitle){draw(s,t,left,s.y,8.4,false,muted);s.y-=12;}
    s.y-=3;
    s.page.drawRectangle({x:left,y:s.y-20,width,height:20,color:pale});
    draw(s,'COVERAGE',left+7,s.y-13,7.6,true,muted);
    draw(s,'LIMIT OR TERMS',right-7,s.y-13,7.6,true,muted,true);
    s.y-=20;rule(s);
  };
  const wrapped=rows.map(([label,value])=>[s.wrap(s.text(label),s.regular,9.2,221),s.wrap(s.text(value,'Coverage terms',64000),s.bold,9.2,269)]);
  const firstHeight=(heading?title.length*15:0)+subtitle.length*12+23;
  const height=firstHeight+wrapped.reduce((v,[a,b])=>v+Math.max(a.length,b.length)*12+9,0);
  s.room(height<245?height+3:firstHeight+48);
  start();
  for(const [labels,terms] of wrapped){
    const needed=Math.max(labels.length,terms.length)*12+9;
    if(s.y-bottom<Math.min(needed,490))start(true);
    let n=Math.max(labels.length,terms.length);
    while(n){
      if(s.y-bottom<21)start(true);
      const count=Math.min(n,Math.floor((s.y-bottom-9)/12));
      labels.splice(0,count).forEach((l,i)=>draw(s,l,left+7,s.y-14-12*i,9.2));
      terms.splice(0,count).forEach((l,i)=>draw(s,l,right-7,s.y-14-12*i,9.2,true,navy,true));
      n-=count;s.y-=9+12*count;rule(s);
    }
  }
  s.y-=27;
}

export function programTerms(s:Sheet,quotes:Quote[]) {
  s.newPage();
  draw(s,'COVERAGE DETAILS',left,s.y,8,true,muted);s.y-=29;
  const referenced=new Set<string>();
  for(const section of programSections(quotes)){
    const first=section.tables[0];
    const estimate=first.rows.reduce((h,[name,value])=>h+9+12*Math.max(s.wrap(name,s.regular,9.2,221).length,s.wrap(value,s.bold,9.2,269).length),0);
    s.room(95+Math.min(estimate,198));
    const isOptional=section.heading==='Optional coverages';
    draw(s,section.heading,left,s.y,isOptional?15:19,true);
    s.y-=isOptional?19:25;
    if(isOptional){
      draw(s,'Only the recorded terms below apply. Contact your representative about missing or unquoted coverage.',left,s.y,9,false,muted);
      s.y-=12;
    }
    for(const t of section.tables){
      const q=t.quote, d=q?.coverageDetails;
      const reference=q?[
        d?.quoteReference&&'Quote '+d.quoteReference,d?.program,d?.revisionDate&&'Revised '+d.revisionDate,
        q.lines.length===1?'Premium '+money(clientChargeBreakdown(q).premiumCents):'Included in package'
      ].filter(Boolean).join('   ·   '):'';
      if(q)referenced.add(q.id);
      termTable(s,t.heading,t.rows,reference);
    }
  }
  drawMissingTermsReminder(s);
  return referenced;
}
function drawMissingTermsReminder(s:Sheet){
  s.room(20);
  draw(s,'For any missing limits, pricing or terms, please contact your representative before signing.',left,s.y,8.5,false,muted);
  s.y-=22;
}

// Keep print boxes flat. The saved original stays unmarked. The signed derivative
// uses its own page coordinates, so long coverage names and page breaks are safe.
const checksKey=PDFName.of('HOAProgramChecks');
function choices(s:Sheet,x:number,y:number){
  const context=s.page.doc.context;
  const checks=s.page.node.lookupMaybe(checksKey,PDFArray)??context.obj([]);
  checks.push(context.obj([x,y]));
  s.page.node.set(checksKey,checks);
  for(const [offset,label] of [[0,'Request to bind'],[94,'Decline']] as const){
    s.page.drawRectangle({x:x+offset,y:y-1,width:10,height:10,borderColor:navy,borderWidth:.8});
    draw(s,label,x+offset+15,y,9);
  }
}
export function markSignedProgram(pages:PDFPage[],expected:number) {
  let marked=0;
  for(const page of pages){
    const checks=page.node.lookupMaybe(checksKey,PDFArray);
    if(!checks)continue;
    for(let i=0;i<checks.size();i++){
      const point=checks.lookup(i,PDFArray);
      const x=point.lookup(0,PDFNumber).asNumber(),y=point.lookup(1,PDFNumber).asNumber();
      page.drawLine({start:{x:x+1.6,y:y+4},end:{x:x+4,y:y+1.4},thickness:1.35,color:navy});
      page.drawLine({start:{x:x+4,y:y+1.4},end:{x:x+8.8,y:y+7.6},thickness:1.35,color:navy});
      marked++;
    }
  }
  if(marked!==expected)throw new Error('The original proposal has different premium lines. Check the signing version.');
}

export function premiumTable(s:Sheet,quotes:Quote[],program:ProgramSummary,annual:boolean){
  const total=clientChargeTotals(quotes);
  const hasChoices=!!program.removableQuoteIds.length;
  const rows=quotes.map(q=>({
    label:s.wrap(s.text(coverageName(q)+' · '+q.carrierName),s.regular,9.4,232),
    premium:money(clientChargeBreakdown(q).premiumCents),
    choice:program.removableQuoteIds.includes(q.id)
  }));
  const note=hasChoices?'Mark one box on each available line. Declining any line declines the entire proposal for everyone. A separate signed authorization is required to request binding.':'All lines are included. A separate signed authorization is required to request binding.';
  const notes=s.wrap(note,s.regular,9.5,width);
  const charges:Row[]=[];
  if(total.passThroughCents)charges.push(['Supplier charges and taxes',money(total.passThroughCents)]);
  if(total.brokerFeeCents)charges.push(['HOA broker fees',money(total.brokerFeeCents)]);
  const footHeight=charges.length*21+31;
  const height=62+notes.length*13+rows.reduce((v,r)=>v+Math.max(33,12*r.label.length+12),0)+footHeight;
  s.room(height<610?height:191);
  const header=(continuation=false)=>{
    if(continuation)s.newPage();
    draw(s,'Premium and binding'+(continuation?' (continued)':''),left,s.y,19,true);s.y-=21;
    notes.forEach(t=>{draw(s,t,left,s.y,9.5,false,muted);s.y-=13;});
    s.y-=3;
    s.page.drawRectangle({x:left,y:s.y-22,width,height:22,color:pale});
    draw(s,'COVERAGE AND MARKET',left+7,s.y-14,7.5,true,muted);
    draw(s,annual?'ANNUAL PREMIUM':'TERM PREMIUM',left+344,s.y-14,7.5,true,muted,true);
    draw(s,hasChoices?'BINDING REQUEST':'PROGRAM',left+365,s.y-14,7.5,true,muted);
    s.y-=22;rule(s);
  };
  header();
  rows.forEach((row,index)=>{
    const reserve=index===rows.length-1?footHeight:0;
    let first=true;
    while(row.label.length){
      const height=Math.max(33,row.label.length*12+12);
      if(s.y-bottom<Math.min(height+reserve,510))header(true);
      const count=Math.min(row.label.length,Math.floor((s.y-bottom-reserve-12)/12));
      const used=Math.max(33,count*12+12);
      const mid=s.y-used/2-3;
      row.label.splice(0,count).forEach((line,i)=>draw(s,line,left+7,mid+(count-1)*6-i*12,9.4));
      if(first){
        draw(s,row.premium,left+344,mid,9.6,true,navy,true);
        if(row.choice)choices(s,left+365,mid);
        else draw(s,'Included',left+365,mid,9,true,muted);
      }
      first=false;s.y-=used;rule(s);
    }
  });
  for(const [label,value] of charges){
    draw(s,label,left+7,s.y-14,9);draw(s,value,left+344,s.y-14,9,true,navy,true);s.y-=21;rule(s);
  }
  s.page.drawRectangle({x:left,y:s.y-29,width,height:29,color:navy});
  draw(s,'Total program cost',left+7,s.y-19,10.5,true,white);
  draw(s,money(total.clientTotalCents),left+344,s.y-19,11,true,white,true);
  s.y-=50;
}
