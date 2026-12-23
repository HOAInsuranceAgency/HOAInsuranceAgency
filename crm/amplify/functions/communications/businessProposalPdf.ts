import {programOrder,coverageName} from '../../../../shared/proposalProgramLayout';
import {programBanner,programTerms,programDetails,type Sheet} from './programPages';
import {programCover,sectionTitle,disclosures,nextSteps,printAcknowledgment} from './programPresentation';
import {proposalAcknowledgmentText} from '../../../../shared/proposalAcceptance';
import { carrierFeeOnly } from '../../../../shared/carrierFeeOnly';
import { hasLiabilityTerms, separatePropertyAndGL } from '../../../../shared/proposalComparison';
import { assertRecommendationReviewed, recommendationDeductibles } from '../../../../shared/proposalRecommendation';
import {quotePropertyScheduleFacts,quotePropertyScheduleIssues} from '../../../../shared/quotePropertySchedule';
import { expiringPremiumCents, type ProposalInformationSnapshot } from '../../../../shared/proposalPreparation';
import type {ProposalAlternative} from '../../../../shared/proposalClient';
import {proposalPageHeader,proposalPageFooter} from './proposalPageStyle';
import { DEFAULT_PROPOSAL_TEMPLATE, proposalTemplateContent, type ProposalDesign } from '../../../../shared/proposalDesign';
import { HOA_PROPOSAL_DARK_LOGO, HOA_PROPOSAL_WHITE_LOGO, HOA_PROPOSAL_SUNMARK } from './proposalBrandAssets';
import { usesIpfs } from '../../../../shared/ipfsCollection';
import { quotePaymentInstructions } from '../../../../shared/quotePaymentInstructions';
import { formatUsdDollars as dollars } from '../../../../shared/money';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import type { PublicProposalQuote } from '../../../../shared/frontBusinessDelivery';
import { validCalendarDate } from '../../../../shared/renewalPolicy';
import { clientChargeBreakdown, clientChargeTotals } from '../../../../shared/clientCharges';
import { normalizeClientConditions, normalizePassThroughCharges } from '../../../../shared/passThroughCharges';
import { COVERAGE_FIELDS, publicCoverageDetails, type CoverageGroup } from '../../../../shared/coverageDetails';

export interface BusinessProposalInput {
  information?: ProposalInformationSnapshot;
  timezone?: string;
  account: { name: string; legalName?: string | null; address?: string | null; city?: string | null; state?: string | null; zip?: string | null };
  packageName: string;
  requiredLines: string[];
  quotes: PublicProposalQuote[];
  optionalQuotes?: PublicProposalQuote[];
  alternatives?: ProposalAlternative[];
  hasSourceDocuments?: boolean;
  /** Exact, frozen wording for the issued version. Previews have no version yet. */
  paperAcknowledgment?: string;
  reference?: string;
  preparedAt?: string;
  design?: ProposalDesign;
}
const NAVY = rgb(26/255, 54/255, 93/255), GOLD = rgb(211/255, 172/255, 90/255), INK = rgb(0.16, 0.20, 0.25), MUTED = rgb(0.38, 0.43, 0.48);
const WIDTH = 612, HEIGHT = 792, MARGIN = 45, CONTENT = WIDTH - MARGIN * 2;
const WHITE=rgb(1,1,1), PALE=rgb(248/255,250/255,252/255), BORDER=rgb(226/255,232/255,240/255), DEEP=rgb(19/255,42/255,74/255);

const words = (value: string) => value.toLowerCase().replace(/_/g, ' ').replace(/^\w/, first => first.toUpperCase());

/** A dedicated customer projection: never serialize a Quote, plan, or UI object. */
export async function createBusinessProposalPdf(input: BusinessProposalInput) {
  if(input.design?.contentTemplateUnavailable)throw new Error('The selected content template is no longer available. Review and save a current proposal choice.');
  if (!input.quotes.length || input.quotes.length > 50) throw new Error('Choose a reviewed package with 1 to 50 quotes.');
  const pdf = await PDFDocument.create({ updateMetadata: false });
  const baseTemplate=input.design?.template ?? DEFAULT_PROPOSAL_TEMPLATE;
  const customization=input.design?.customization ?? {personalMessage:'',sections:baseTemplate.optionalSections};
  const template=proposalTemplateContent(baseTemplate,customization);
  const contact=input.design?.contact ?? {name:'HOA Insurance Agency',email:'insurance@ProtectMyHOA.com',phone:'508-233-2261'};
  const logo=await pdf.embedPng(HOA_PROPOSAL_DARK_LOGO), whiteLogo=await pdf.embedPng(HOA_PROPOSAL_WHITE_LOGO), sunmark=await pdf.embedPng(HOA_PROPOSAL_SUNMARK);
  const regular = await pdf.embedFont(StandardFonts.Helvetica), bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const text = (value: string, label = 'Proposal text', maxLength = 4000) => {
    if (typeof value !== 'string' || value.length > maxLength || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)) throw new Error(`${label} needs review before preparing the proposal.`);
    const clean = value.replace(/\r\n?/g, '\n').trim();
    try { regular.encodeText(clean.replace(/\n/g, ' ')); }
    catch { throw new Error(`${label} contains a character this proposal font cannot display. Review it before preparing the draft.`); }
    return clean;
  };
  const accountName = text(input.information?.firstNamedInsured?.trim() || input.account.legalName?.trim() || input.account.name, 'Account name');
  const packageName = text(input.packageName, 'Package name');
  if (!accountName || !packageName) throw new Error('Account and reviewed package names are required.');
  const reference = input.reference ? text(input.reference, 'Proposal reference') : undefined;
  if (input.requiredLines.length > 50) throw new Error('The package has too many coverage lines.');
  const requiredLines = input.requiredLines.map(value => text(value, 'Coverage line'));
  const issueTime = input.preparedAt ? new Date(input.preparedAt) : undefined;
  if (issueTime && !Number.isFinite(issueTime.getTime())) throw new Error('The proposal preparation date is invalid.');
  pdf.setTitle(`Insurance proposal - ${input.information?.program?accountName:packageName}`); pdf.setAuthor('HOA Insurance Agency');
  pdf.setProducer('HOA Insurance Agency CRM'); pdf.setCreator('HOA Insurance Agency CRM');
  if (issueTime) { pdf.setCreationDate(issueTime); pdf.setModificationDate(issueTime); }
  let page!: PDFPage, y = 0;
  function newPage() {
    page = pdf.addPage([WIDTH, HEIGHT]);
    proposalPageHeader(page,logo,bold,accountName,!!input.information?.program);
    y = HEIGHT - 91;
  }
  function room(height: number) { if (y - height < 62) newPage(); }
  function wrap(value: string, font: PDFFont, size: number, width: number) {
    const output: string[] = [];
    for (const paragraph of value.split('\n')) {
      let line = '';
      for (const word of paragraph.split(/\s+/).filter(Boolean)) {
        if (font.widthOfTextAtSize(word, size) > width) {
          if (line) { output.push(line); line = ''; }
          let segment = '';
          for (const character of word) {
            if (font.widthOfTextAtSize(segment + character, size) > width) { output.push(segment); segment = ''; }
            segment += character;
          }
          line = segment;
        } else if (line && font.widthOfTextAtSize(`${line} ${word}`, size) > width) { output.push(line); line = word; }
        else line = line ? `${line} ${word}` : word;
      }
      output.push(line);
    }
    return output;
  }
  function line(value: string, size = 10, strong = false, muted = false) {
    const font = strong ? bold : regular;
    const lines = wrap(value, font, size, CONTENT);
    // Keep a paragraph together when it fits on one page.
    if (lines.length * (size + 5) <= HEIGHT - 140) room(lines.length * (size + 5));
    for (const item of lines) {
      room(size + 5); page.drawText(item, { x: MARGIN, y, font, size, color: muted ? MUTED : strong ? NAVY : INK }); y -= size + 5;
    }
  }
  const lineHeight=(value:string,size=10,strong=false)=>wrap(value,strong?bold:regular,size,CONTENT).length*(size+5);
  function gap(size = 8) { y -= size; }
  function number(value: unknown, label: string, percent = false) {
    if (value == null) return undefined;
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || (percent && value > 100)) throw new Error(`${label} needs review before preparing the proposal.`);
    return percent ? `${value}%` : dollars(value);
  }
  function shorten(value:string,font:PDFFont,size:number,width:number) {
    if(font.widthOfTextAtSize(value,size)<=width)return value;
    let result=value;while(result && font.widthOfTextAtSize(result+'...',size)>width)result=result.slice(0,-1);
    return result+'...';
  }
  function box(x:number,top:number,width:number,height:number,fill=PALE,stroke=BORDER) {
    const r=Math.min(8,height/4,width/4);
    page.drawSvgPath(`M ${r} 0 H ${width-r} Q ${width} 0 ${width} ${r} V ${height-r} Q ${width} ${height} ${width-r} ${height} H ${r} Q 0 ${height} 0 ${height-r} V ${r} Q 0 0 ${r} 0 Z`,{x,y:top,color:fill,borderColor:stroke,borderWidth:0.65});
  }
  function at(value:string,x:number,top:number,width:number,size=10,strong=false,color=INK) {
    const font=strong?bold:regular;
    const lines=wrap(value,font,size,width);
    lines.forEach((value,index)=>page.drawText(value,{x,y:top-index*(size+4),size,font,color}));
    return lines.length*(size+4);
  }
  /** Repeats headers and splits oversized rows without shrinking or losing text. */
  function table(headers:string[],rows:string[][],widths:number[],compact=false) {
    const leading=compact?11:13;
    const head=()=>{
      const height=(compact?11:16)+Math.max(...headers.map((v,i)=>wrap(v,bold,8.5,widths[i]-16).length*12.5));
      room(height+30);let x=MARGIN;
      headers.forEach((v,i)=>{page.drawRectangle({x,y:y-height,width:widths[i],height,color:NAVY});at(v,x+8,y-15,widths[i]-16,8.5,true,WHITE);x+=widths[i];});y-=height;
    };
    head();
    rows.forEach((row,index)=>{
      const pending=row.map((v,i)=>wrap(v,regular,9,widths[i]-16));
      while(pending.some(lines=>lines.length)){
        if(y<(compact?84:105)){newPage();head();}
        const count=Math.max(1,Math.min(Math.max(...pending.map(lines=>lines.length)),Math.floor((y-(compact?69:78))/leading)));
        const height=(compact?7:12)+count*leading;let x=MARGIN;
        pending.forEach((lines,i)=>{page.drawRectangle({x,y:y-height,width:widths[i],height,color:row[0]==='TOTAL BASE COST'?PALE:index%2?PALE:WHITE,borderColor:BORDER,borderWidth:.4});lines.splice(0,count).forEach((value,n)=>page.drawText(value,{x:x+8,y:y-(compact?12.5:16)-n*leading,size:9,font:row[0]==='TOTAL BASE COST'?bold:regular,color:row[0]==='TOTAL BASE COST'?NAVY:INK}));x+=widths[i];});y-=height;
      }
    });gap(12);
  }
  function heading(eyebrow:string,title:string) {
    room(70);line(eyebrow,8,true);gap(17);line(title,25,true);gap(6);
  }
  function callout(title:string,value:string) {
    const lines=wrap(value,regular,9,CONTENT-36);
    let first=true;
    do {
      room(78);
      const count=Math.max(1,Math.floor((y-62-48)/13));
      const chunk=lines.splice(0,count), height=42+chunk.length*13;
      box(MARGIN,y,CONTENT,height);page.drawLine({start:{x:MARGIN,y:y-8},end:{x:MARGIN,y:y-height+8},color:NAVY,thickness:1.5});
      at(first?title:`${title} (continued)`,MARGIN+18,y-20,CONTENT-36,10,true,NAVY);
      chunk.forEach((value,index)=>page.drawText(value,{x:MARGIN+18,y:y-39-index*13,size:9,font:regular,color:INK}));
      y-=height+14;first=false;
      if(lines.length)newPage();
    }while(lines.length);
  }
  function representative() {
    const name=text(contact.name), email=text(contact.email), phone=text(contact.phone);
    const contactWidth=CONTENT-36;
    const height=38+wrap(name,bold,12,contactWidth).length*16+wrap(email,regular,9,contactWidth).length*13+wrap(phone,regular,9,contactWidth).length*13;
    if(height>HEIGHT-150){line('Your HOA representative',10,true);line(name,12,true);line(email,9);line(phone,9);return;}
    room(height);box(MARGIN,y,CONTENT,height);
    let top=y-19;top-=at('YOUR HOA REPRESENTATIVE',MARGIN+18,top,contactWidth,7,true,NAVY);
    top-=at(name,MARGIN+18,top-3,contactWidth,12,true,NAVY)+3;
    top-=at(email,MARGIN+18,top,contactWidth,9,false,MUTED);
    at(phone,MARGIN+18,top,contactWidth,9,false,MUTED);y-=height+12;
  }
  const allQuotes=[...input.quotes,...(input.optionalQuotes??[])];
  if((input.optionalQuotes?.length??0)>20)throw new Error('Use up to 20 optional quotes.');
  if(new Set(allQuotes.map(q=>q.id)).size!==allQuotes.length)throw new Error('Each base or optional quote must appear only once.');
  const numericTerms: [keyof PublicProposalQuote,string,boolean?][]=[
    ['blanketLimit','Property blanket limit'],['perOccurrenceDeductible','Per-occurrence deductible'],['perUnitDeductible','Per-unit deductible'],['coinsurancePct','Coinsurance',true],
    ['glEachOccurrence','GL each occurrence'],['glGeneralAggregate','GL general aggregate'],['glDamageToRentedPremises','GL damage to rented premises'],['glMedicalExpense','GL medical expense'],['glPersonalAdvInjury','GL personal/advertising injury'],['glProductsCompletedOps','GL products/completed operations'],['minimumEarnedPremiumPct','Minimum earned premium',true],
  ];
  const terms=new Map<string,[string,string][]>();
  for(const q of allQuotes){
    if(!validCalendarDate(q.effectiveDate)||!validCalendarDate(q.expirationDate)||q.expirationDate<=q.effectiveDate||(q.offerExpiresAt&&!validCalendarDate(q.offerExpiresAt)))throw new Error('Review the recorded quote dates before preparing the proposal.');
    if(!number(q.premium,'Quoted premium')||q.premium<=0||!Number.isSafeInteger(Math.round(q.premium*100)))throw new Error('Record a valid quoted premium before preparing the proposal.');
    if(!text(q.carrierName,'Carrier name')||!q.lines.length||q.lines.length>50)throw new Error('Record the carrier and quoted coverages before preparing the proposal.');
    q.lines.forEach(v=>text(v,'Quoted coverage'));quotePaymentInstructions(q);
    if(clientChargeBreakdown(q).brokerFeeCents&&q.billType!=='AGENCY'&&!carrierFeeOnly(q))throw new Error('Broker fees require agency billing. Review this quote before preparing its proposal.');
    const values:[string,string][]=[];
    const liability = hasLiabilityTerms(q);
    for(const [key,label,percent] of numericTerms){if(!liability && key.startsWith('gl'))continue;const value=number(q[key],label,percent);if(value!==undefined)values.push([label,value]);}
    if(q.replacementCostType)values.push(['Property valuation',text(words(q.replacementCostType))]);
    if(liability && q.glClaimsMade!=null)values.push(['GL coverage form',q.glClaimsMade?'Claims made':'Occurrence']);
    if(liability && q.glAggregateAppliesTo)values.push(['GL aggregate applies to',text(words(q.glAggregateAppliesTo))]);
    const d=publicCoverageDetails(q.coverageDetails);
    for(const group of Object.keys(d.terms) as CoverageGroup[])for(const [key,label] of Object.entries(COVERAGE_FIELDS[group]))if((liability || group!=='liability') && d.terms[group]?.[key])values.push([label,text(d.terms[group]![key])]);
    const scheduleIssues=quotePropertyScheduleIssues(d.propertySchedule);if(scheduleIssues.length)throw new Error(scheduleIssues.join('. '));
    if(!input.quotes.some(base=>base.id===q.id))values.push(...quotePropertyScheduleFacts(d.propertySchedule).map(([label,value])=>[text(label),text(value)] as [string,string]));
    terms.set(q.id,values);
  }
  const options=input.alternatives?.length?input.alternatives:[{id:'base',name:packageName,quoteIds:input.quotes.map(q=>q.id)}];
  if(options.some(a=>!a.quoteIds.length||new Set(a.quoteIds).size!==a.quoteIds.length||a.quoteIds.some(id=>!input.quotes.some(q=>q.id===id)))||input.quotes.some(q=>!options.some(a=>a.quoteIds.includes(q.id))))throw new Error('Every proposal option must contain its reviewed quotes.');
  const optionQuotes=(a:ProposalAlternative)=>input.quotes.filter(q=>a.quoteIds.includes(q.id));
  const recommendation=input.information?.recommendation;
  const recommendedOption=recommendation?options.find(a=>a.id===recommendation.optionId):undefined;
  if(recommendation&&(!recommendedOption||!recommendation.rationale.trim()||recommendation.rationale.length>800||new Set(recommendation.optionalQuoteIds).size!==recommendation.optionalQuoteIds.length||recommendation.optionalQuoteIds.some(id=>!input.optionalQuotes?.some(q=>q.id===id))))throw new Error('Review the recommended option, rationale and included additions before preparing the proposal.');
  const single=input.information?.program;
  const policyElections=single?.choiceMode==='POLICY_ELECTIONS' && !!single.removableQuoteIds.length;
  const ordered=programOrder(allQuotes);
  const commonPayment=single&&new Set(ordered.map(q=>quotePaymentInstructions(q))).size===1?quotePaymentInstructions(ordered[0]):'';
  const commonExpiry=single&&new Set(ordered.map(q=>q.offerExpiresAt)).size===1;
  const sheet:Sheet={get page(){return page;},get y(){return y;},set y(value){y=value;},regular,bold,wrap,text,newPage,room};
  if(single&&(!recommendation||options.length!==1||recommendation.optionalQuoteIds.length!==(input.optionalQuotes?.length??0)))throw new Error('Review the complete program and included policy total.');
  await assertRecommendationReviewed(recommendation,options,input.quotes,input.optionalQuotes??[],single);
  const annual=(quotes:PublicProposalQuote[])=>quotes.every(q=>{const next=new Date(`${q.effectiveDate}T12:00:00Z`);next.setUTCFullYear(next.getUTCFullYear()+1);return next.toISOString().slice(0,10)===q.expirationDate;});
  const termLabel=(q:PublicProposalQuote)=>`${q.effectiveDate} to ${q.expirationDate}`;
  const address=(a:{address?:string|null;city?:string|null;state?:string|null;zip?:string|null}|null|undefined)=>a?[a.address,a.city,a.state,a.zip].filter(Boolean).map(v=>text(v!,'Address')).join(', ')||'Not recorded':'Not yet confirmed';

  // Shared identity is presented before any carrier; long text flows without clipping.
  const title=text(template.title,'Proposal title',100);
  let size=30;while(size>22&&wrap(title,bold,size,CONTENT).length>2)size--;
  const coverBottom=Math.min(574,661-wrap(title,bold,size,CONTENT).length*(size+4)-30);
  page=pdf.addPage([WIDTH,HEIGHT]);
  const prepared=issueTime?new Intl.DateTimeFormat('en-US',{timeZone:input.timezone??'America/New_York',dateStyle:'long'}).format(issueTime):'Date not recorded';
  const agencyText=customization.sections.includes('aboutAgency')?text(template.aboutAgency,'Agency section',1800):'';
  const agencyHeight=8+lineHeight('Your association insurance team',11,true)+lineHeight(agencyText,9)+5;
  const rep={name:text(contact.name),email:text(contact.email),phone:text(contact.phone)};
  const brandedCover=!!single && programCover(sheet,whiteLogo,{
    title,name:accountName,location:address(input.information?.propertyAddress??input.account),
    mailing:address(input.information?.mailingAddress),prepared,reference:reference??'Proposal preview',
    quote:ordered[0],contact:rep,about:agencyText,introduction:text(template.introduction,'Introduction',1800),
    message:text(customization.personalMessage||'','Personal message',1800),
  });
  let agencyOnCover=brandedCover;
  if(!brandedCover){
    page.drawRectangle({x:0,y:coverBottom,width:WIDTH,height:HEIGHT-coverBottom,color:NAVY});
    page.drawImage(sunmark,{x:342,y:coverBottom,width:270,height:270,opacity:.06});
    page.drawImage(whiteLogo,{x:MARGIN,y:735,width:180,height:180*whiteLogo.height/whiteLogo.width});
    at('INSURANCE BUILT FOR ASSOCIATIONS',MARGIN,698,CONTENT,8,true,GOLD);
    at(title,MARGIN,661,CONTENT,size,true,WHITE);
    at(single?'Your proposed program, complete policy terms and costs':recommendation?'Our recommendation. Your informed decision. Separate authorization.':'Compare the options. Confirm your choices. Authorize separately.',MARGIN,coverBottom+20,CONTENT,10,false,WHITE);
    y=coverBottom-24;line('PREPARED FOR',8,true);gap(8);line(accountName,20,true);gap(10);
    if(single){
      line('Policy term   ·   '+termLabel(ordered[0]),13,true);gap(8);
    }else{line('Information summary',12,true);gap(3);}
    table(['Association information','Recorded details'],[
      ['First named insured',accountName],['Property location',address(input.information?.propertyAddress??input.account)],['Mailing address',address(input.information?.mailingAddress)],
      ...single?[]:[['Proposed policy term',[...new Set(input.quotes.map(termLabel))].join(' / ')]],
      ['Prepared / reference',prepared+' / '+(reference??'Not assigned')],
    ],[154,368]);
    line('Tell your representative about corrections or changed exposures. Policy terms control; the carrier confirms the exact effective date and time.',8,false,true);gap(8);
    if(single){
      const contactName=text(contact.name);
      const direct=text(contact.email)+'\n'+text(contact.phone);
      const note=text(customization.personalMessage||'','Personal message',1800);
      const nameHeight=Math.max(wrap(contactName,bold,12,209).length*16,wrap(direct,regular,9.5,249).length*13.5);
      const aboutHeight=agencyText?wrap(agencyText,regular,9,CONTENT-32).length*13+10:0;
      const noteHeight=note?wrap(note,regular,9.5,CONTENT-32).length*13.5+32:0;
      const cardHeight=45+nameHeight+aboutHeight+noteHeight;
      if(cardHeight<=600){
        room(cardHeight);
        box(MARGIN,y,CONTENT,cardHeight);
        page.drawLine({start:{x:MARGIN,y:y-8},end:{x:MARGIN,y:y-cardHeight+8},thickness:2.4,color:GOLD});
        at(agencyText?'Your association insurance team':'Your HOA representative',MARGIN+16,y-20,CONTENT-32,11,true,NAVY);
        let top=y-42;
        at(contactName,MARGIN+16,top,209,12,true,NAVY);
        at(direct,MARGIN+254,top,249,9.5,false,INK);
        top-=nameHeight;
        if(agencyText){at(agencyText,MARGIN+16,top-2,CONTENT-32,9,false,MUTED);top-=aboutHeight;}
        if(note){
          page.drawLine({start:{x:MARGIN+16,y:top+1},end:{x:WIDTH-MARGIN-16,y:top+1},thickness:.7,color:BORDER});
          at('A note from your representative',MARGIN+16,top-15,CONTENT-32,9.5,true,NAVY);
          at(note,MARGIN+16,top-31,CONTENT-32,9.5);
        }
        y-=cardHeight+15;
      }else{
        room(105);line('Your association insurance team',12,true);line(contactName,11,true);line(direct,9);
        if(agencyText)line(agencyText,9,false,true);
        if(note){gap();callout('A note from your representative',note);}
      }
      agencyOnCover=true;
      line(text(template.introduction,'Introduction',1800),9,false,true);
    }else{
    // Compact contact block retains a fully wrapped fallback for unusually long contact details.
    if(wrap(text(contact.name),bold,11,240).length<=2&&wrap(`${text(contact.email)}\n${text(contact.phone)}`,regular,9,230).length<=3){
      room(80);box(MARGIN,y,CONTENT,68);at('YOUR HOA REPRESENTATIVE',MARGIN+14,y-17,CONTENT-28,7,true,MUTED);at(text(contact.name),MARGIN+14,y-36,240,11,true,NAVY);at(`${text(contact.email)}\n${text(contact.phone)}`,MARGIN+276,y-33,230,9,false,MUTED);y-=82;
    }else representative();

    line(text(template.introduction,'Introduction',1800),9,false,true);
    // Keep a short agency introduction with the representative on the cover instead
    // of leaving it alone after the final disclosure. Long/custom content still flows.
    agencyOnCover=!!agencyText&&!customization.personalMessage&&y-agencyHeight-30>=62;
    if(agencyOnCover){gap(8);line('Your association insurance team',11,true);line(agencyText,9);gap(5);}
    if(!single&&customization.personalMessage){gap(8);callout('A note from your representative',text(customization.personalMessage,'Personal message',1800));}
    if(!single){gap(8);line(recommendation?'Review our recommendation  /  Compare the details  /  Confirm and sign':'Compare options and costs  /  Review terms and additions  /  Choose and sign',8,true);}

    }
  }
  // Building inventory remains on the lead; only carrier-quoted building terms appear later.
  let summaryContinues=false;
  if(recommendation&&recommendedOption){
    const base=optionQuotes(recommendedOption), additions=(input.optionalQuotes??[]).filter(q=>recommendation.optionalQuoteIds.includes(q.id));
    const program=single?ordered:[...base,...additions], charges=clientChargeTotals(program);
    if(program.some(q=>q.effectiveDate!==base[0].effectiveDate||q.expirationDate!==base[0].expirationDate))throw new Error('Recommended policies must have matching terms.');
    newPage();
    if(single){
      sectionTitle(sheet,'01   ·   COST AND TERMS','Your program at a glance');
      programBanner(sheet,program,recommendation.rationale,annual(program),policyElections);
      summaryContinues=programDetails(sheet,program,single);
    }else{
      heading('01  |  PROPOSAL AT A GLANCE','Our recommendation');
      line(text(recommendedOption.name),14,true);gap(5);
      line(text(recommendation.rationale,'Recommendation rationale',800),10,false,true);gap(8);
      room(102);
      page.drawRectangle({x:MARGIN,y:y-90,width:CONTENT,height:90,color:NAVY});
      at(annual(program)?'RECOMMENDED ANNUAL PROGRAM COST':'RECOMMENDED POLICY-TERM COST',MARGIN+18,y-21,CONTENT-36,8,true,GOLD);
      at(dollars(charges.clientTotalCents/100),MARGIN+18,y-53,CONTENT-36,30,true,WHITE);
      at('Includes the policies below, recorded supplier charges and HOA fees.',MARGIN+18,y-76,CONTENT-36,9,false,WHITE);y-=104;
      table(['Recommended policies','Carrier','Policy cost'],program.map(q=>[
        text(q.lines.join(', '))+(additions.some(a=>a.id===q.id)?' (recommended addition)':''),text(q.carrierName),dollars(clientChargeBreakdown(q).clientTotalCents/100)
      ]),[222,188,112]);
      line(`Premium ${dollars(charges.premiumCents/100)}  |  Supplier fees / taxes ${dollars(charges.passThroughCents/100)}  |  HOA fees ${dollars(charges.brokerFeeCents/100)}`,8,false,true);gap(8);
      table(['Program details','Recorded terms'],[
        ['Policy term',termLabel(base[0])],
        ...program.map(q=>[text(q.lines.join(' / '))+' deductible',text(q.carrierName)+': '+recommendationDeductibles(q).map(v=>text(v)).join('; ')]),
        ['Offer valid through',[...new Set(program.map(q=>q.offerExpiresAt??'Not recorded - confirm with the carrier'))].join(' / ')],
        ['Quote references',program.map(q=>`${text(q.carrierName)}: ${text(publicCoverageDetails(q.coverageDetails).quoteReference)||'Not recorded'}`).join('\n')],
      ],[132,390]);
      line('Full comparisons and policy terms follow. Confirm your own choices; this recommendation is not a client selection or authorization to request binding.',9,true);
    }
  }

  // Price, fees and key deductibles are read together. No election controls on this page.
  if(!single)for(let offset=0;offset<options.length;offset+=3){
    const group=options.slice(offset,offset+3),quotes=group.map(optionQuotes);
    newPage();heading(recommendation?'02  |  COMPARE ALTERNATIVES':'01  |  COMPARE',recommendation?'Your options in detail':'Compare & choose one');
    line('Understand your costs. Alternative prices are separate, not added together.',10,false,true);if(requiredLines.length)line(`Coverage needs: ${requiredLines.join(', ')}`,8,false,true);gap(7);
    group.forEach((a,i)=>line(`Option ${offset+i+1}: ${text(a.name)}`,9,true));gap(8);
    const amounts=quotes.map(clientChargeTotals);
    const perQuote=(qs:PublicProposalQuote[],get:(q:PublicProposalQuote)=>string)=>qs.map(q=>`${qs.length>1?`${text(q.carrierName)} - ${q.lines.map(v=>text(v)).join(', ')}: `:''}${get(q)}`).join('\n');
    const pairs = quotes.map(separatePropertyAndGL);
    // Match the exact quoted policy, never the carrier name or the dollar amount.
    const shared = pairs.length > 1 && pairs[0] && pairs.every(p => p?.property.id === pairs[0]?.property.id) ? pairs[0].property : undefined;
    const rows: string[][] = [];
    if (shared) {
      const liability = pairs.map(p => p!.gl);
      line(`Same property policy in every option below: ${text(shared.carrierName)}. Premium ${dollars(shared.premium)}, included once in each total.`, 9, true);
      line(`Property deductible per occurrence: ${number(shared.perOccurrenceDeductible,'Deductible') ?? 'Not recorded'}. Wind / hail: ${text(publicCoverageDetails(shared.coverageDetails).terms.property?.windHail ?? 'Not recorded')}.`, 9, false, true);
      gap(6);
      rows.push(
        ['Liability carrier', ...liability.map(q => text(q.carrierName))],
        ['GL each occurrence', ...liability.map(q => number(q.glEachOccurrence,'GL each occurrence') ?? 'Not recorded')],
        ['GL general aggregate', ...liability.map(q => number(q.glGeneralAggregate,'GL general aggregate') ?? 'Not recorded')],
        ['Liability premium', ...liability.map(q => dollars(q.premium))],
      );
      if (liability.some(q => q.perOccurrenceDeductible != null || publicCoverageDetails(q.coverageDetails).terms.liability?.retention)) {
        rows.push(['Liability deductible / retention', ...liability.map(q => recommendationDeductibles(q).map(v=>text(v)).join(', '))]);
      }
    } else {
      rows.push(['Carrier',...quotes.map(qs=>qs.map(q=>text(q.carrierName)).join(' / '))],['Coverage',...quotes.map(qs=>[...new Set(qs.flatMap(q=>q.lines))].map(v=>text(v)).join(', '))]);
      if(quotes.some(qs=>qs.some(q=>/property/i.test(q.lines.join(' ')))))rows.push(
        ['Per-occurrence deductible',...quotes.map(qs=>perQuote(qs,q=>number(q.perOccurrenceDeductible,'Deductible')??'Not recorded'))],
        ['Wind / hail terms',...quotes.map(qs=>perQuote(qs,q=>text(publicCoverageDetails(q.coverageDetails).terms.property?.windHail??'Not recorded')))]);
    }
    rows.push(['Term premium',...amounts.map(a=>dollars(a.premiumCents/100))],['Supplier fees / taxes',...amounts.map(a=>dollars(a.passThroughCents/100))],['HOA fees',...amounts.map(a=>dollars(a.brokerFeeCents/100))],['TOTAL BASE COST',...amounts.map(a=>dollars(a.clientTotalCents/100))]);
    if(input.information){
      const priors=group.map(a=>expiringPremiumCents(input.information!,a.id));
      rows.push(['Expiring annual premium',...priors.map(v=>v===null?'Not reviewed':dollars(v/100))],['Proposed annual premium',...quotes.map((qs,i)=>annual(qs)?dollars(amounts[i].premiumCents/100):'Nonannual term')],['Premium change',...quotes.map((qs,i)=>priors[i]===null||!annual(qs)?'Not comparable':`${amounts[i].premiumCents>=priors[i]! ? '+':'-'}${dollars(Math.abs(amounts[i].premiumCents-priors[i]!)/100)}`)]);
    }
    table(['Compare',...group.map((_,i)=>`Option ${offset+i+1}`)],rows,[153,...group.map(()=>369/group.length)]);
    const sameTerm=new Set(quotes.flat().map(termLabel)).size===1;
    const sameExpiry=new Set(quotes.flat().map(q=>q.offerExpiresAt??'Not recorded')).size===1;
    if(sameTerm&&sameExpiry)line(`All options above: ${termLabel(quotes[0][0])}. Offer valid through: ${quotes[0][0].offerExpiresAt??'Not recorded - confirm with the carrier'}.`,9,false,true);
    else table(['Option','Policy term / offer expiration'],group.map((_,i)=>[`Option ${offset+i+1}`,perQuote(quotes[i],q=>`${termLabel(q)}; offer valid through ${q.offerExpiresAt??'Not recorded'}`)]),[100,422]);
    if(input.information){gap(5);line('Premium comparisons exclude fees. Only reviewed annual baselines are compared with annual proposed terms. Missing amounts remain unknown.',8,false,true);
      for(const prior of input.information.expiring.filter(e=>e.optionIds.some(id=>group.some(a=>a.id===id))))line(`${text(prior.carrierName??'Prior carrier')} (${prior.effectiveDate??'Unknown'} to ${prior.expirationDate??'Unknown'}): ${dollars(prior.annualPremium)} annual. ${text(prior.scope)}. Matches ${prior.optionIds.filter(id=>group.some(a=>a.id===id)).map(id=>`Option ${options.findIndex(a=>a.id===id)+1}`).join(', ')}.`,8,false,true);
    }
    gap(8);line('Make one base selection and your optional-policy choices in the signing packet or secure portal.',9,true);
  }

  const scheduledBuildings=new Map(input.quotes.flatMap(q=>publicCoverageDetails(q.coverageDetails).propertySchedule?.buildings.map(b=>[b.buildingId,b] as const)??[]));
  if(!single&&scheduledBuildings.size){
    for(let offset=0;offset<options.length;offset+=3){
      const group=options.slice(offset,offset+3);newPage();heading('BUILDING TERMS','Compare covered buildings');
      line(single?'Quoted limits and deductibles apply to the listed buildings. Repeated blanket limits are shared, not added. Confirm unmapped locations with your representative.':'Quoted limits and deductible bases by option. A blanket limit is shared by its linked buildings; repeated references are not added together. Missing mappings do not mean a location is excluded.',9,false,true);gap(10);
      table(['Building / location',...group.map(a=>text(a.name))],[...scheduledBuildings.values()].map(b=>[
        text(`${b.label||'Building'} - ${b.address}`),
        ...group.map(a=>optionQuotes(a).flatMap(q=>{const s=publicCoverageDetails(q.coverageDetails).propertySchedule;if(!s?.buildings.some(row=>row.buildingId===b.buildingId))return [];const facts=quotePropertyScheduleFacts({...s,buildings:s.buildings.filter(row=>row.buildingId===b.buildingId)});return facts.filter(([label])=>!label.endsWith('(shared limit)')).map(([,value])=>`${q.carrierName}\n${value.replace('. Deductible:', '\nDeductible:').replace('. Wind / hail:', '\nWind / hail:')}`);}).map(v=>text(v)).join('\n\n')||'Not mapped - confirm with the carrier')
      ]),[132,...group.map(()=>390/group.length)]);
    }
  }

  // Keep quote identifiers alongside their terms, once. Standalone quotes
  // with no individual terms table still need their references in billing.
  const referenced=single?programTerms(sheet,ordered,summaryContinues):new Set<string>();
  if(!single){
    newPage();heading(recommendation?'03  |  RECORDED TERMS':'02  |  RECORDED TERMS','Know the terms behind the price');
    line('Review material coverage, conditions and payment instructions for the option you select.',9,false,true);gap(12);
  }
  // When each alternative has one policy, align its complete structured terms. Multi-policy
  // alternatives use scoped policy sections so limits never lose their carrier attribution.
  const matrix=options.length<=3&&options.length>1&&options.every(a=>a.quoteIds.length===1);
  if(matrix){
    const quoteColumns=options.map(a=>optionQuotes(a)[0]);
    const labels=[...new Set(quoteColumns.flatMap(q=>terms.get(q.id)!.map(([label])=>label)))];
    if(labels.length)table(['Recorded coverage',...options.map((_,i)=>`Option ${i+1}`)],labels.map(label=>[label,...quoteColumns.map(q=>terms.get(q.id)!.find(([key])=>key===label)?.[1]??'Not recorded')]),[153,...options.map(()=>369/options.length)]);
  }
  function quoteSection(q:PublicProposalQuote,optional:boolean,index:number){
    const d=publicCoverageDetails(q.coverageDetails),amounts=clientChargeBreakdown(q),values=terms.get(q.id)!;
    const carrier=text(q.carrierName),scope=single?'Included in total':optional?'Optional coverage - not included in base cost':options.map((a,i)=>a.quoteIds.includes(q.id)?`Option ${i+1}`:'').filter(Boolean).join(', ');
    const sectionPage=page;
    const conditions=text(normalizeClientConditions(q.clientConditions),'Client conditions',6000);
    const core=[`Carrier: ${carrier}`,`Coverage: ${q.lines.map(v=>text(v)).join(', ')}`,`Policy term: ${termLabel(q)}`,`Offer valid through: ${q.offerExpiresAt??'Not recorded - confirm with the carrier'}`];
    if(optional)core.push(`Additional quoted policy cost: ${dollars(amounts.clientTotalCents/100)}`);
    if(!matrix||optional)for(const [label,value] of values)core.push(`${label}: ${value}`);
    for(const [label,value] of [['Quote reference',d.quoteReference],['Program',d.program],['Revision date',d.revisionDate]])if(value)core.push(`${label}: ${text(value)}`);
    // Matrix options already have carrier, terms and dates above; keep only scoped exceptions here.
    if(single){
      const refs=referenced.has(q.id)?[]:[d.quoteReference&&'Quote '+text(d.quoteReference),d.program&&text(d.program),d.revisionDate&&'Revised '+text(d.revisionDate)];
      const title=text(coverageName(q))+' · '+carrier;
      const meta=[...refs, !commonExpiry&&'Offer valid through '+(q.offerExpiresAt??'date to confirm'),q.minimumEarnedPremiumPct!=null?'Minimum earned premium '+q.minimumEarnedPremiumPct+'%':''].filter(Boolean).join('   |   ');
      if(commonPayment&&!meta&&!conditions&&!d.requirements.length&&!amounts.passThroughCents&&!amounts.brokerFeeCents)return;
      const h=lineHeight(title,11,true)+(meta?lineHeight(meta,8.5):0)+lineHeight(conditions,9)
        +(commonPayment?0:lineHeight(text(quotePaymentInstructions(q)),9))+18;
      room(Math.min(275,h));
      line(title,11,true);if(meta)line(meta,8.5,false,true);
    }else if(matrix&&!optional){
      const references=[['Quote reference',d.quoteReference],['Program',d.program],['Revision date',d.revisionDate]]
        .filter(([,value])=>value).map(([label,value])=>`${label}: ${text(value!)}`).join('   |   ');
      const introHeight=8+lineHeight(`${scope} - ${carrier}`,11,true)+(references?lineHeight(references,9):0);
      const shortSectionHeight=introHeight+(conditions?lineHeight(`Conditions - ${scope} - ${carrier}`,8,true)+lineHeight(conditions,9):0)+Math.max(20,lineHeight(text(quotePaymentInstructions(q)),9)+10);
      // Reserve the measured short section, not a fixed 118 points for every carrier.
      // Rich sections retain normal paragraph/page flow without stranding their title.
      room(!d.endorsements.length&&!d.requirements.length&&!amounts.brokerFeeCents&&!normalizePassThroughCharges(q.passThroughCharges).length&&shortSectionHeight<=639?shortSectionHeight:introHeight+28);
      gap(8);line(`${scope} - ${carrier}`,11,true);
      if(references)line(references,9);
    }else{
      const title=`${optional?'Optional policy':'Policy'} ${index+1} - ${carrier}`;
      const titleHeight=wrap(title,bold,13,CONTENT-28).length*17;
      const body=core.join('\n'),bodyHeight=wrap(body,regular,9,CONTENT-28).length*13;
      const height=titleHeight+bodyHeight+54;
      const follow=conditions&&!d.endorsements.length&&!d.requirements.length?Math.min(170,60+wrap(conditions,regular,9,CONTENT-36).length*13):50;
      room(Math.min(610,height+follow));
      if(height<470){box(MARGIN,y,CONTENT,height,WHITE);let top=y-22;top-=at(title,MARGIN+14,top,CONTENT-28,13,true,NAVY);top-=at(scope,MARGIN+14,top-5,CONTENT-28,8,false,MUTED)+12;at(body,MARGIN+14,top,CONTENT-28,9);y-=height+12;}
      else {line(title,13,true);line(scope,9,false,true);for(const item of core)line(item,9);gap(9);}
    }
    const context=single?text(coverageName(q))+' · '+carrier:`${scope} - ${carrier}`;
    if(!single)for(const e of d.endorsements){room(70);line(`Endorsements & exclusions - ${context}`,9,true);const status={INCLUDED:'Included',OPTIONAL:'Optional - not included',EXCLUDED:'Excluded',CONFIRM:'Needs confirmation - not represented as included'};line(`${text(e.title)} - ${status[e.status]}`,9,true);if(e.form||e.edition)line([e.form,e.edition].filter(Boolean).map(v=>text(v)).join(' | '),9);if(e.explanation)line(text(e.explanation),9);}
    if(d.requirements.length){if(!single||page!==sectionPage){room(70);line(`Carrier requirements - ${context}`,10,true);}for(const r of d.requirements)line([text(r.description),`Status: ${words(r.status)}`,r.dueDate?`Due: ${r.dueDate}`:'',r.responsibleParty?`Responsible: ${text(r.responsibleParty)}`:''].filter(Boolean).join(' | '),9);}
    if(single&&conditions){line(conditions,9);gap(3);}
    else if(conditions){if(matrix&&!optional){
      const height=lineHeight(conditions,9);
      room(height+12<=639?height+12:30);
      line(page===sectionPage&&!d.endorsements.length&&!d.requirements.length?'Conditions':`Conditions - ${context}`,8,true);
      line(conditions,9);
    }else callout(shorten(`Conditions and requirements - ${context}`,bold,10,CONTENT-105),conditions);}
    const paymentHeight=single?(commonPayment&&!amounts.brokerFeeCents&&!amounts.passThroughCents?0:34):matrix&&!optional?20:60;
    const paymentContinued=y-paymentHeight<62;room(paymentHeight);if((!single&&(!matrix||optional))||paymentContinued)line(`Payment & charges - ${carrier}`,10,true);
    if(!single&&!optional&&!matrix)line(`Quoted premium: ${dollars(amounts.premiumCents/100)} | Total quoted policy cost: ${dollars(amounts.clientTotalCents/100)}`,9);
    for(const charge of normalizePassThroughCharges(q.passThroughCharges))line(`${text(charge.description,'Supplier charge')}: ${dollars(charge.amountCents/100)}`,9);
    if(amounts.brokerFeeCents)line(`HOA broker fee: ${dollars(amounts.brokerFeeCents/100)}`,9,true);
    if(!commonPayment)line(text(quotePaymentInstructions(q)),9);
    if(amounts.brokerFeeCents){line(usesIpfs(q)?'HOA broker fees require a separate signed fee agreement.':'HOA broker fees require a separate signed fee agreement and are payable upfront. They are excluded from premium financing.',8,false,true);if(!usesIpfs(q)&&q.billType==='AGENCY')line('Your HOA Insurance Agency invoice identifies the amount due and provides the payment link.',8,false,true);}
    gap(single?8:matrix&&!optional?10:15);
  }
  if(!single)input.quotes.forEach((q,i)=>quoteSection(q,false,i));
  if(single && input.information){
    const prior=expiringPremiumCents(input.information,options[0].id);
    if(prior!==null){
      room(120);line('Premium comparison',13,true);gap(7);
      const current=clientChargeTotals(allQuotes).premiumCents;
      table(['Expiring annual premium','Proposed term premium','Change before fees'],[[
        dollars(prior/100),dollars(current/100),annual(allQuotes)?dollars((current-prior)/100):'Terms differ'
      ]],[174,174,174]);
      for(const e of input.information.expiring)line(text([e.carrierName||'Prior carrier', e.effectiveDate, e.expirationDate, dollars(e.annualPremium),e.scope].filter(Boolean).join(' · ')),9);
      gap(10);
    }
  }
  if(!single&&input.optionalQuotes?.length){

    const count=input.optionalQuotes.length,width=(CONTENT-12*(count-1))/count;
    const cards=input.optionalQuotes.map(q=>{
      const d=publicCoverageDetails(q.coverageDetails),charges=clientChargeBreakdown(q);
      const schedule=[`Term: ${termLabel(q)}`,`Offer valid through: ${q.offerExpiresAt??'Not recorded'}`];
      const coverage=terms.get(q.id)!.map(([label,value])=>`${label}: ${value}`);
      const entries:string[]=[];
      for(const [label,value] of [['Quote reference',d.quoteReference],['Program',d.program],['Revision date',d.revisionDate]])if(value)entries.push(`${label}: ${text(value)}`);
      entries.push(`Premium: ${dollars(charges.premiumCents/100)}`,...normalizePassThroughCharges(q.passThroughCharges).map(c=>`${text(c.description)}: ${dollars(c.amountCents/100)}`));
      if(q.clientConditions)entries.push(`Conditions: ${text(normalizeClientConditions(q.clientConditions),'Client conditions',6000)}`);
      entries.push(text(quotePaymentInstructions(q)));
      const groups=[schedule,coverage,entries].filter(values=>values.length);
      return {q,d,title:q.lines.map(v=>text(v)).join(', '),carrier:text(q.carrierName),cost:dollars(charges.clientTotalCents/100),groups};
    });
    const heights=count<=3?cards.map(c=>74+wrap(c.cost,bold,16,width-24).length*20+wrap(c.title,bold,12,width-24).length*16+wrap(c.carrier,regular,9,width-24).length*13+c.groups.reduce((h,values)=>h+wrap(values.join('\n'),regular,9,width-24).length*13,0)):[999];
    const compactCards=count<=3&&Math.max(...heights)<=500&&cards.every(c=>!c.d.endorsements.length&&!c.d.requirements.length&&!clientChargeBreakdown(c.q).brokerFeeCents);
    // A short carrier continuation can share its remaining page with the additions.
    // Measure the entire heading/card group before deciding to start another page.
    if(compactCards)room(90+Math.max(...heights)+16);else newPage();
    heading(recommendation?'04  |  OPTIONAL POLICIES':'03  |  OPTIONAL POLICIES','Consider the additions');line('Optional coverage - not included in base cost. Review each limit, retention and condition.',9,false,true);gap(10);
    if(compactCards){
      // Spend spare space on grouping terms and separating payment instructions.
      // Use the compact spacing on a shared page so no card is pushed onto a page of its own.
      const required=Math.max(...heights);
      const spacing=Math.max(0,Math.min(14,Math.floor((y-74-required)/2)));
      const height=required+spacing*2;
      room(height+12);
      cards.forEach((c,i)=>{
        const x=MARGIN+i*(width+12);
        box(x,y,width,height,WHITE);
        page.drawLine({start:{x:x+8,y},end:{x:x+width-8,y},color:GOLD,thickness:2});
        let top=y-24;
        top-=at(c.title,x+12,top,width-24,12,true,NAVY)+5;
        top-=at(c.carrier,x+12,top,width-24,9,false,MUTED)+13;
        top-=at(c.cost,x+12,top,width-24,16,true,NAVY)+8;
        c.groups.forEach((group,index)=>{
          if(index){
            if(spacing>=6)page.drawLine({start:{x:x+12,y:top+6-spacing/2},end:{x:x+width-12,y:top+6-spacing/2},color:BORDER,thickness:.8});
            top-=spacing;
          }
          top-=at(group.join('\n'),x+12,top,width-24,9,false,index===0?NAVY:INK);
        });
      });
      y-=height+16;
    }else input.optionalQuotes.forEach((q,i)=>quoteSection(q,true,i));
  }
  if(!single&&input.information?.coverageRequests.length){
    const reviewSection = 3 + Number(!!recommendation) + Number(!!input.optionalQuotes?.length);
    room(550);heading(String(reviewSection).padStart(2,'0')+'  |  COVERAGE REVIEW','Additional coverage review');
    line('Requests for new or changed terms are separate from accepting an optional policy. Record responses in the signing packet or secure portal.',9,false,true);gap(8);
    table(['Coverage','Review / requested change'],input.information.coverageRequests.map(r=>[text(r.label),text(r.details)||'Review with your representative.']),[132,390]);
    line('No change / no quote means no additional request. It does not cancel coverage or confirm that coverage exists. Unanswered choices remain unresolved.',8,false,true);gap(15);
  }
  if(input.information?.declines?.length){
    room(105);line('Carriers that declined to quote',12,true);gap(6);
    table(['Carrier','Reason'],input.information.declines.map(d=>[text(d.carrier),text(d.reason)]),[145,377]);gap(9);
  }
  if(input.information?.applicationQuoteIds?.length){
    room(85);line('Separate carrier applications',11,true);
    for(const q of [...input.quotes,...input.optionalQuotes??[]].filter(q=>input.information?.applicationQuoteIds?.includes(q.id)))
      line(text(q.carrierName+' · '+q.lines.join(', '))+(single&&!single.removableQuoteIds.includes(q.id)?' — Sign':' — If selected, sign')+(input.information?.electronicApplicationIds?.includes(q.id)?' the separate carrier application online after authorization.':' and return the carrier application separately before we request binding.'),9);
    gap(8);
  }
  if(single){
    if(customization.sections.includes('nextSteps')){
      nextSteps(sheet,template.nextSteps===DEFAULT_PROPOSAL_TEMPLATE.nextSteps?'':text(template.nextSteps,'Next steps',1800));
    }
    disclosures(sheet,ordered,rep,text(template.requiredWording,'Required wording',4000),()=>{
      if(commonPayment){line(text(commonPayment),9,false,true);gap(5);}
      ordered.forEach((q,i)=>quoteSection(q,false,i));
      if(input.hasSourceDocuments)line('Wholesaler payment instructions in source documents are for agency remittance.',9,false,true);
    });
    const wording=input.paperAcknowledgment??proposalAcknowledgmentText({
      association:accountName,singleProgram:true,declinableQuoteIds:single.removableQuoteIds,
    },(reference?'proposal '+reference:'this proposal')+(issueTime?', dated '+prepared:''));
    printAcknowledgment(sheet,ordered,text(wording,'Paper acknowledgment',12000),policyElections);
  }else{
    room(180);line('Proposal notes & next steps',14,true);gap(7);
    if(options.length===1)line(`Recorded premium subtotal: ${dollars(clientChargeTotals(input.quotes).premiumCents/100)}`,9);
    if(input.hasSourceDocuments)line('Wholesaler payment instructions in source documents are for agency remittance.',9,false,true);
    line('Agency compensation:',10,true);line('HOA Insurance Agency may receive commissions from insurers for placing and servicing coverage. Any HOA broker fee is itemized separately. Contact the agency for additional compensation information.',8.5,false,true);gap(8);
    if(customization.sections.includes('nextSteps')){line('Next steps',11,true);line(text(template.nextSteps,'Next steps',1800),9);gap(8);}
    callout('Important information',text(template.requiredWording,'Required wording',4000)+'\nThis proposal and its email do not bind insurance. Client authorization and carrier confirmation remain separate steps.');
    if(agencyText&&!agencyOnCover){room(Math.min(639,agencyHeight));line('Your association insurance team',11,true);line(agencyText,9);gap(5);}
  }
  const pages=pdf.getPages();
  if(single){
    pages.forEach((p,i)=>{
      if(i===0 && brandedCover)return;
      const id=shorten(reference??'Proposal preview',bold,6.8,150);
      const version=input.design?.templateVersion;
      proposalPageFooter(p,regular,bold,version?id+'   /   Template version: '+version:id,String(i+1).padStart(2,'0'),true);
    });
  }else pages.forEach((sheet,index)=>{sheet.drawRectangle({x:0,y:0,width:WIDTH,height:39,color:DEEP});sheet.drawText(shorten(`${reference??'Proposal snapshot'} | Review with carrier quotations`,regular,7,CONTENT-55),{x:MARGIN,y:22,font:regular,size:7,color:WHITE});sheet.drawText(`Template version: ${input.design?.templateVersion??0}`,{x:MARGIN,y:10,font:regular,size:6,color:WHITE});const label=`${index+1} / ${pages.length}`;sheet.drawText(label,{x:WIDTH-MARGIN-bold.widthOfTextAtSize(label,8),y:17,font:bold,size:8,color:GOLD});});
  const filename=`Insurance proposal - ${accountName.replace(/[^a-zA-Z0-9 _-]/g,'').slice(0,70).trim()||'account'}.pdf`;
  return {bytes:await pdf.save(),filename,contentType:'application/pdf' as const};
}
