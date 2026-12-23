import {PDFArray,PDFName,PDFNumber,rgb,type PDFPage,type PDFFont} from 'pdf-lib';
import {clientChargeTotals,clientChargeBreakdown} from '../../../../shared/clientCharges';
import {formatUsdCents as money} from '../../../../shared/money';
import type {PublicProposalQuote as Quote} from '../../../../shared/frontBusinessDelivery';
import type {ProgramSummary} from '../../../../shared/proposalProgram';
import {programSections,coverageName,programBreakdown} from '../../../../shared/proposalProgramLayout';
import {programHighlights,recommendationDeductibles} from '../../../../shared/proposalRecommendation';
import {proposalKicker} from './proposalPageStyle';
const light=rgb(.82,.87,.94);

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

export function displayDate(day:string) {
  return new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'}).format(new Date(day+'T12:00:00Z'));
}

export function programBanner(s:Sheet,quotes:Quote[],rationale:string,annual:boolean,hasElections=false) {
  const total=clientChargeTotals(quotes);
  const cost=money(total.clientTotalCents);
  const lines=programHighlights(s.text(rationale,'Program highlights',800));
  for(const point of lines){
    // Omit only the unedited auto-draft sentence duplicated by the cost panel.
    if(point==='Total for the policy term: '+cost+' including recorded fees.')continue;
    const content=s.wrap(point,s.regular,10.5,width-18);
    s.room(15*content.length+4);
    s.page.drawCircle({x:left+3,y:s.y+3,size:1.9,color:gold});
    for(const row of content){
      draw(s,row,left+14,s.y,10.5,false,muted);s.y-=15;
    }
    s.y-=1;
  }
  s.y-=7;
  const tiles=quotes.map(q=>({
    name:programBreakdown([q])[0][0].toUpperCase(),
    carrier:s.text(q.carrierName),
    cost:money(clientChargeBreakdown(q).clientTotalCents),
  }));
  const columns=tiles.length===4?2:Math.min(3,tiles.length);
  const w=width/columns;
  s.room(168);
  s.page.drawRectangle({x:left,y:s.y-88,width,height:88,color:navy});
  draw(s,hasElections?'PROPOSED COST BEFORE DECLINES':annual?'TOTAL ANNUAL COST':'TOTAL POLICY TERM COST',left+16,s.y-18,8,true,gold);
  draw(s,cost,left+15,s.y-54,Math.min(34,266/s.bold.widthOfTextAtSize(cost,1)),true,white);
  draw(s,'POLICY TERM',left+306,s.y-18,8,true,gold);
  draw(s,displayDate(quotes[0].effectiveDate)+' to '+displayDate(quotes[0].expirationDate),left+306,s.y-41,12,true,white);
  const breakdown='Premium '+money(total.premiumCents)+'    ·    Supplier fees and taxes '+money(total.passThroughCents)+'    ·    HOA fees '+money(total.brokerFeeCents);
  draw(s,breakdown,left+16,s.y-73,Math.min(9,490/s.regular.widthOfTextAtSize(breakdown,1)),false,light);
  s.y-=88;
  for(let i=0;i<tiles.length;i+=columns){
    const row=tiles.slice(i,i+columns);
    const colWidth=row.length===columns?w:width/row.length;
    const carriers=row.map(t=>s.wrap(t.carrier,s.regular,9,colWidth-26));
    // Full carrier names also appear in the consolidated table.
    const h=48+Math.min(3,Math.max(...carriers.map(c=>c.length)))*11;
    s.room(h);
    s.page.drawRectangle({x:left,y:s.y-h,width,height:h,color:deep});
    row.forEach((tile,j)=>{
      const x=left+j*colWidth;
      if(j)s.page.drawLine({start:{x,y:s.y-8},end:{x,y:s.y-h+8},color:rgb(.24,.33,.47),thickness:.8});
      draw(s,tile.name,x+14,s.y-15,7.6,true,light);
      draw(s,tile.cost,x+14,s.y-33,Math.min(14,(colWidth-28)/s.bold.widthOfTextAtSize(tile.cost,1)),true,white);
      carriers[j].slice(0,3).forEach((part,n)=>{
        if(n===2 && carriers[j].length>3)part=part.slice(0,-3)+'...';
        draw(s,part,x+14,s.y-47-n*11,9,false,light);
      });
    });
    s.y-=h;
  }
  s.y-=21;
}

type Row=[string,string];
function termTable(s:Sheet,heading:string,rows:Row[],reference:string,spacious=false){
  const pad=spacious?10:6;
  const title=s.wrap(s.text(heading),s.bold,12.5,width);
  const subtitle=reference?s.wrap(s.text(reference),s.regular,9,width):[];
  const start=(again=false)=>{
    if(again){
      s.newPage();
      draw(s,'COVERAGE TERMS    /    CONTINUED',left,s.y,8,true,muted);s.y-=21;
    }
    if(heading)for(const t of title){draw(s,t,left,s.y,12.5,true);s.y-=17;}
    if(!again)for(const t of subtitle){draw(s,t,left,s.y,9,false,muted);s.y-=13;}
    s.y-=3;
    s.page.drawRectangle({x:left,y:s.y-20,width,height:20,color:pale});
    draw(s,'COVERAGE',left+7,s.y-13,7.6,true,muted);
    draw(s,'LIMIT OR TERMS',right-7,s.y-13,7.6,true,muted,true);
    s.y-=20;rule(s);
  };
  const wrapped=rows.map(([label,value])=>[s.wrap(s.text(label),s.regular,9.2,221),s.wrap(s.text(value,'Coverage terms',64000),s.bold,9.2,269)]);
  const firstHeight=(heading?title.length*17:0)+subtitle.length*13+23;
  const height=firstHeight+wrapped.reduce((v,[a,b])=>v+Math.max(a.length,b.length)*12+pad,0);
  s.room(height<245?height+3:firstHeight+48);
  start();
  for(const [labels,terms] of wrapped){
    const needed=Math.max(labels.length,terms.length)*12+pad;
    if(s.y-bottom<Math.min(needed,490))start(true);
    let n=Math.max(labels.length,terms.length);
    while(n){
      if(s.y-bottom<12+pad)start(true);
      const count=Math.min(n,Math.floor((s.y-bottom-pad)/12));
      labels.splice(0,count).forEach((l,i)=>draw(s,l,left+7,s.y-9-pad/2-12*i,9.2));
      terms.splice(0,count).forEach((l,i)=>draw(s,l,right-7,s.y-9-pad/2-12*i,9.2,true,navy,true));
      n-=count;s.y-=pad+12*count;rule(s);
    }
  }
  s.y-=21;
}
export function programTerms(s:Sheet,quotes:Quote[],summaryContinues=false) {
  // A short continuation of marketing quotes can share the property page.
  if(summaryContinues && s.y>465)s.y-=20;
  else s.newPage();
  proposalKicker(s.page,s.bold,s.y,'02   ·   COVERAGE DETAILS');s.y-=34;
  const referenced=new Set<string>();
  for(const section of programSections(quotes)){
    const first=section.tables[0];
    const property=section.heading==='Property coverage and deductibles';
    const isOptional=section.heading==='Optional coverages';
    const spacious=property || isOptional;
    const estimate=first.rows.reduce((h,[name,value])=>h+(spacious?10:6)+12*Math.max(s.wrap(name,s.regular,9.2,221).length,s.wrap(value,s.bold,9.2,269).length),0);
    const oldPage=s.page;
    s.room(99+Math.min(estimate,217));
    const top=s.page!==oldPage || property;
    if(s.page!==oldPage){
      proposalKicker(s.page,s.bold,s.y,'02   ·   COVERAGE DETAILS');s.y-=34;
    }
    draw(s,section.heading,left,s.y,isOptional?15:top?24:18,true);
    s.y-=isOptional?19:top?31:25;
    if(isOptional){
      draw(s,'Only the recorded terms below apply. Contact your representative about missing or unquoted coverage.',left,s.y,9,false,muted);
      s.y-=12;
    }
    for(const t of section.tables){
      const q=t.quote, d=q?.coverageDetails;
      const reference=q?[
        d?.quoteReference&&'Quote '+d.quoteReference,d?.program,d?.revisionDate&&'Revised '+d.revisionDate,
        q.lines.length>1?'Included in package':''
      ].filter(Boolean).join('   ·   '):'';
      if(q)referenced.add(q.id);
      termTable(s,t.heading,t.rows,reference,spacious);
    }
    if(isOptional && s.y-bottom>83 && quotes.some(q=>q.lines.some(l=>/property/i.test(l)))){
      s.y-=4;
      s.page.drawRectangle({x:left,y:s.y-52,width,height:59,color:pale});
      s.page.drawRectangle({x:left,y:s.y-52,width:2,height:59,color:gold});
      draw(s,'PROPERTY REVIEW',left+13,s.y-10,8,true,rgb(.68,.42,.06));
      draw(s,'Verify rebuilding costs and unit improvements with your representative. Confirm how the deductibles',left+13,s.y-27,10);
      draw(s,'apply to your property, including any separate wind or hail terms.',left+13,s.y-41,10);
      s.y-=78;
    }
  }
  drawMissingTermsReminder(s);
  return referenced;
}
function drawMissingTermsReminder(s:Sheet){
  if(s.y-bottom<30)return; // The representative's contact details follow on the disclosure page.
  s.page.drawRectangle({x:left,y:s.y-17,width,height:32,color:pale});
  s.page.drawRectangle({x:left,y:s.y-17,width:2,height:32,color:gold});
  draw(s,'For any missing limits, pricing or terms, please contact your representative before signing.',left+12,s.y-4,9,false,muted);
  s.y-=37;
}

// Keep print boxes flat. The saved original stays unmarked. The signed derivative
// uses its own page coordinates, so long coverage names and page breaks are safe.
const checksKey=PDFName.of('HOAProgramChecks');
const bannerKey=PDFName.of('HOAProgramBanner');
const totalKey=PDFName.of('HOAProgramTotal');
const writableKey=PDFName.of('HOAProgramWriteIn');
const declineOffset=94;
function choices(s:Sheet,x:number,y:number,policyIndex?:number){
  const context=s.page.doc.context;
  const checks=s.page.node.lookupMaybe(checksKey,PDFArray)??context.obj([]);
  // Presentation order may differ from the frozen quote ID order.
  checks.push(context.obj(policyIndex===undefined?[x,y]:[x,y,policyIndex]));
  s.page.node.set(checksKey,checks);
  for(const [offset,label] of [[0,'Request to bind'],[declineOffset,'Decline']] as const){
    s.page.drawRectangle({x:x+offset,y:y-1,width:10,height:10,borderColor:navy,borderWidth:.8});
    draw(s,label,x+offset+15,y,9);
  }
}
export function markSignedProgram(pages:PDFPage[],expected:number,selection?:{declined:boolean[];total:number;font:PDFFont}) {
  let marked=0, totals=0;
  const seen=new Set<number>();
  for(const page of pages){
    if(selection && expected){
      const {font,total}=selection;
      const banner=page.node.lookupMaybe(bannerKey,PDFNumber);
      if(banner){
        const y=banner.asNumber();
        page.drawText('SELECTED COST',{x:left+304,y:y-19,size:8,font,color:gold});
        const amount=money(total);
        page.drawText(amount,{x:left+303,y:y-57,size:Math.min(25,195/font.widthOfTextAtSize(amount,1)),font,color:white});
      }
      const baseline=page.node.lookupMaybe(totalKey,PDFNumber);
      if(baseline){
        const amount='Selected: '+money(total);
        page.drawText(amount,{x:left+365,y:baseline.asNumber(),size:Math.min(10,145/font.widthOfTextAtSize(amount,1)),font,color:page.node.has(writableKey)?navy:white});
        totals++;
      }
    }
    const checks=page.node.lookupMaybe(checksKey,PDFArray);
    if(!checks)continue;
    for(let i=0;i<checks.size();i++){
      const point=checks.lookup(i,PDFArray);
      const index=selection?point.lookup(2,PDFNumber).asNumber():marked;
      if(!Number.isInteger(index)||index<0||index>=expected||seen.has(index))
        throw new Error('The original proposal has different premium lines. Check the signing version.');
      seen.add(index);
      const x=point.lookup(0,PDFNumber).asNumber()+(selection?.declined[index]?declineOffset:0);
      const y=point.lookup(1,PDFNumber).asNumber();
      page.drawLine({start:{x:x+1.6,y:y+4},end:{x:x+4,y:y+1.4},thickness:1.35,color:navy});
      page.drawLine({start:{x:x+4,y:y+1.4},end:{x:x+8.8,y:y+7.6},thickness:1.35,color:navy});
      marked++;
    }
  }
  if(marked!==expected||(selection && expected>0 && totals!==1))throw new Error('The original proposal has different premium lines. Check the signing version.');
}

// Small, rule-separated tables share wrapping and repeated headers. Each
// response belongs to its quote, even across page breaks or long carrier names.
function programGrid(s:Sheet,labels:string[],widths:number[],rows:string[][],decision?:(i:number,y:number)=>void,reserve=0) {
  function header(){
    s.page.drawRectangle({x:left,y:s.y-19,width,height:19,color:pale});
    let x=left;
    labels.forEach((title,i)=>{draw(s,title,x+6,s.y-13,7.6,true,muted);x+=widths[i];});
    s.y-=19;rule(s);
  }
  const marketing=labels[0]==='CARRIER';
  const pad=marketing ? (rows.length>1?6:9) : 7;
  header();
  rows.forEach((row,index)=>{
    const parts=row.map((value,j)=>s.wrap(value,j===0?s.bold:s.regular,9.2,widths[j]-13));
    let nameLines=s.wrap(row[0].split('\n')[0],s.bold,9.2,widths[0]-13).length;
    let first=true;
    while(parts.some(c=>c.length)){
      const length=Math.max(...parts.map(c=>c.length));
      const tail=index===rows.length-1?reserve:0;
      if(s.y-bottom<Math.min(length*12+pad+tail,500)){
        s.newPage();
        draw(s,marketing?'Alternative Marketing (continued)':'Program details (continued)',left,s.y,14,true);
        s.y-=16;
        if(marketing){
          draw(s,'For reference only. These quotes are excluded from the program and binding request.',left,s.y,9,false,muted);
          s.y-=12;
        }
        header();
      }
      const count=Math.min(length,Math.floor((s.y-bottom-pad-tail)/12));
      const height=count*12+pad;
      let x=left;
      parts.forEach((c,j)=>{
        c.splice(0,count).forEach((t,n)=>{
          const title=j===0&&(marketing || n<nameLines);
          draw(s,t,x+6,s.y-9-pad/2-12*n,9.2,title,title?navy:muted);
        });
        x+=widths[j];
      });
      nameLines-=count;
      if(first)decision?.(index,s.y-height/2-3);
      s.y-=height;rule(s);first=false;
    }
  });
}

export function programDetails(s:Sheet,quotes:Quote[],program:ProgramSummary){
  const start=s.page;
  const marked=program.removableQuoteIds;
  const elections=program.choiceMode==='POLICY_ELECTIONS' && marked.length>0;
  const sameDate=new Set(quotes.map(q=>q.offerExpiresAt)).size===1;
  const offer=(q:Quote)=>q.offerExpiresAt?displayDate(q.offerExpiresAt):'Confirm with your representative';
  const note=elections
    ? 'Mark one box per available policy. Declining excludes only that policy and its charges. Binding requires a separate signature.'
    : 'Mark one box per available policy. Declining any line declines the entire proposal for everyone.';
  s.room(144);
  draw(s,'Program details',left,s.y,14,true);
  s.y-=marked.length?17:10;
  if(marked.length){
    for(const row of s.wrap(note,s.regular,9,width)){draw(s,row,left,s.y,9,false,muted);s.y-=13;}
    s.y-=3;
  }
  const rows=quotes.map(q=>{
    const name=s.text(coverageName(q));
    const terms=recommendationDeductibles(q).map(value=>{
      let v=value.replace('see the covered-building comparison','see property coverage').replace(/^Liability retention \/ deductible: /,'Liability: ');
      if(/^D&O$/i.test(name))v=v.replace(/^D&O retention: /i,'');
      if(/^Crime\s*\/\s*Fidelity$/i.test(name))v=v.replace(/^Crime \/ fidelity deductible: /i,'');
      return s.text(v);
    });
    if(!sameDate)terms.push('Offer valid through '+offer(q));
    const carrier=s.text(q.carrierName);
    return [name+'\n'+carrier,terms.join('\n')];
  });
  const columns=['COVERAGE AND CARRIER','DEDUCTIBLE OR RETENTION'];
  if(marked.length)columns.push('YOUR RESPONSE');
  programGrid(s,columns,marked.length?[148,211,163]:[225,297],rows,marked.length?(i,y)=>{
    const idx=marked.indexOf(quotes[i].id);
    if(idx>=0)choices(s,left+365,y,elections?idx:undefined);
    else draw(s,'Included',left+365,y,9,true,muted);
  }:undefined,(elections?29:0)+(sameDate?16:0));
  if(elections){
    s.room(29);
    s.page.drawRectangle({x:left,y:s.y-27,width,height:27,color:navy});
    draw(s,'Total after your selections',left+7,s.y-17,10,true,white);
    s.page.node.set(totalKey,PDFNumber.of(s.y-17));
    s.page.node.set(writableKey,PDFName.of('Total'));
    s.page.drawRectangle({x:left+359,y:s.y-24,width:159,height:21,color:white});
    s.y-=27;
  }
  if(sameDate){
    s.room(16);
    draw(s,quotes[0].offerExpiresAt?'Offer valid through '+offer(quotes[0]):'Offer expiration: '+offer(quotes[0]),left,s.y-13,9,true,muted);
    s.y-=15;
  }
  if(program.marketing.length){
    s.room(107);s.y-=19;
    draw(s,'Alternative Marketing',left,s.y,14,true);s.y-=16;
    draw(s,'Other quotes for reference only. They are excluded from your program, total and binding authorization.',left,s.y,9,false,muted);
    s.y-=10;
    programGrid(s,['CARRIER','COVERAGE','QUOTED COST','KEY DIFFERENCES'],[116,126,88,192],
      program.marketing.map(m=>[s.text(m.carrier),s.text(m.coverage),s.text(m.price),s.text(m.highlights)]));
  }
  s.y-=15;
  return start!==s.page;
}
