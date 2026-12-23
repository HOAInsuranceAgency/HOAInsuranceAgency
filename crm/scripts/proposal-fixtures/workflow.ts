import {declineProgram, policyDecision, requirePolicyResponses, requireBindRequests, decisionLines, checkReplacement, programStatus, clientProgram, currentMarket, includedDecision, requestPolicyRemoval} from '../../../shared/proposalProgram';
import { eligibleApplicationReturn, distinctApplicationReturn } from '../../../shared/bindingWorkflow';
import { simulatedFeeStatus, verifiedFeeInvoice } from './paymentExample';
import {localProposalSources} from './proposalPreparation';
import {checkProposalSources} from '../../../shared/proposalSources';
import {applicationToSign,clientApplications,applicationHistory,pendingApplicationSigners,bindingApplication,checkElectronicReturn,forApplicationSigner,type ApplicationReview,type ApplicationRecord} from '../../../shared/carrierApplication';
import {checkApplicationPdf,signCarrierPdf} from '../../amplify/functions/proposal-client/applicationPdf';
import {signerApplications} from '../../../shared/proposalClient';
import { requireProposalDecisions } from '../../../shared/proposalPreparation';
import { proposalInvitationContent, signedCopyContent,signedApplicationContent } from '../../../shared/proposalInvitation';
import { assertProposalContactCurrent } from '../../../shared/proposalDesign';
import { activityReference, automaticTask, currentHandoff, invoicesForPolicy, type BillingRow, type PolicyKey } from '../../../shared/handoffFacts';
import { invoiceDisplayStatus } from '../../../shared/invoicePaymentStatus';
import { PDFDocument } from 'pdf-lib';
import { paperPacketPdf } from '../../amplify/functions/proposal-client/paperPdf';
import { assertSeparatePaperReturn, paperAcknowledgments, type PaperProposalPacket } from '../../../shared/proposalClient';
import { handoffView } from '../../../shared/handoffEscalation';
import { clientRecommendation } from '../../../shared/proposalRecommendation';
import {normalizeCoverageDetails} from '../../../shared/coverageDetails';
import {assertQuoteBuildingSource,quotePropertyScheduleIssues} from '../../../shared/quotePropertySchedule';
import { proposalEffectiveInstant } from '../../../shared/proposalTime';
import { DEFAULT_SALES_WORKFLOW_SETTINGS } from '../../../shared/salesWorkflowSettings';
import { projectProposalBuildings } from '../../../shared/proposalBuildings';
import { assembleProposalInformation, proposalRequestOptions } from '../../../shared/proposalPreparation';
import { localExpiringCandidates } from './proposalPreparation';
import {packageForTracking} from '../../../shared/quotePackages';
import {selectedProposalQuotes} from '../../../shared/proposalComparison';
/** Local-only workflow adapter. Never imported by a production entry point. */
import { signerChoicesDiffer, acceptanceExpiry, acceptanceReadiness, acceptanceWording, assertAcceptanceCurrent, parseProposalDecision, proposalSigningRules } from '../../../shared/proposalAcceptance';
import type { PublishedProposal, ClientProposalView } from '../../../shared/proposalClient';
import { normalizedSignatureName, parseProposalSignature, signatureRecordEvidence } from '../../../shared/proposalSignature';
import { authorizedQuoteTerms } from '../../../shared/quoteAuthorization';
import { packageAssessment, packageTerms, emptyCommercialPlan, type CommercialPlan } from '../../../shared/quotePackages';
import { publicCoverageDetails } from '../../../shared/coverageDetails';
import type { PendingPolicySetup } from '../../../shared/commissions';
import { agencyDay } from '../../../shared/agencyTime';
import { agencyClock, bindingWindow, internalDeadline, externalDeadline } from '../../../shared/salesWorkflowCalendar';
import { handoffTaskBlocked, type HandoffView } from '../../../shared/policyHandoff';
import { sentRequestReference, type BindingRecord } from '../../../shared/bindingWorkflow';
import type { SalesWorkflowSettings } from '../../../shared/salesWorkflowSettings';
import type { ProposalDesign } from '../../../shared/proposalDesign';
import { createBusinessProposalPdf } from '../../amplify/functions/communications/businessProposalPdf';
import { renderSignedRecordPdf } from '../../amplify/functions/proposal-client/renderRecordPdf';
type Row = Record<string, any>;
type Publication = PublishedProposal & { applicationAudit?:ApplicationRecord[]; invitationPackets?:Record<string,string>; packets?:PaperProposalPacket[]; original: string; files: Record<string,string>; tokens: Record<string,string> };
/** Older fictional sessions predate record versions. Preserve their values without resetting them. */
export function localBuildingCandidates(rows:(name:string)=>Row[],accountId:string){
  return projectProposalBuildings(rows('Building').filter(b=>b.accountId===accountId).map(b=>({...b,updatedAt:b.updatedAt??'local-legacy-building'})),accountId);
}
export function assertLocalQuoteBuildingMappings(rows:(name:string)=>Row[],accountId:string,quotes:Row[]){
 const candidates:Row[]=rows('Building').map(b=>({...b,updatedAt:b.updatedAt??'local-legacy-building'}));
 const seen=new Set<string>();
 for(const q of quotes){const s=normalizeCoverageDetails(q.coverageDetails).propertySchedule;const issues=quotePropertyScheduleIssues(s);if(issues.length)throw new Error(issues.join('. '));for(const b of s?.buildings??[]){assertQuoteBuildingSource(b,candidates.find(v=>v.id===b.buildingId),accountId);seen.add(b.buildingId);}}
 if(seen.size>20)throw new Error('Use up to 20 distinct mapped buildings in one proposal.');
}
export interface WorkflowState {
  proposals: Publication[];
  bindings: Record<string, { version: number; binding: BindingRecord }>;
  handoffs: HandoffView[];
  sessions: Record<string, { applicationReview?:ApplicationReview; sentAt?: number; attempts?: number; sends?: number; windowAt?: number; used?: boolean; verifiedAt?: string; accessedAt?: string }>;
}
export const emptyWorkflow = (): WorkflowState => ({ proposals: [], bindings: {}, handoffs: [], sessions: {} });
export interface WorkflowEnvironment {
  rows: (name: string) => Row[];
  plans: Map<string,CommercialPlan>;
  isAdministrator?: () => Promise<boolean>;
  requireProposalAccess?: (accountId:string) => Promise<void>;
  design: (input: Row) => Promise<ProposalDesign>;
  settings: () => Promise<SalesWorkflowSettings>;
  changed: () => void;
  origin: () => string;
  readLocalUpload?: (path:string)=>Promise<Uint8Array>;
}
const clone = <T,>(value:T):T => structuredClone(value);
const now = () => new Date().toISOString();
const encode = (bytes:Uint8Array) => btoa(Array.from(bytes, b=>String.fromCharCode(b)).join(''));
const decode = (value:string) => Uint8Array.from(atob(value), c=>c.charCodeAt(0));
const pdfUrl = (value:string) => URL.createObjectURL(new Blob([decode(value).buffer], {type:'application/pdf'}));
const digest = async (value:Uint8Array|string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(typeof value==='string'?new TextEncoder().encode(value):value).buffer)), b=>b.toString(16).padStart(2,'0')).join('');
const material = (q:Row) => JSON.stringify({terms:authorizedQuoteTerms(q),offerExpiresAt:q.offerExpiresAt??null});
const describe = (p:Publication) => ({...p.snapshot,pendingApplications:pendingApplicationSigners(p),applicationRecords:applicationHistory(p),choicesDiffer:signerChoicesDiffer(p.snapshot,p.signatures),signatures:p.signatures.map(s=>({id:s.id,signerId:s.signerId,intent:s.intent,signedAt:s.signedAt}))});

export function createLocalWorkflow(env:WorkflowEnvironment, state:WorkflowState = emptyWorkflow()) {
  let tail:Promise<unknown> = Promise.resolve();
  const serial = <T,>(fn:()=>Promise<T>):Promise<T> => {const next=tail.then(fn,fn);tail=next.catch(()=>{});return next;};
  const account = (id:string) => {const a=env.rows('Account').find(a=>a.id===id);if(!a)throw new Error('Choose an existing local lead.');return a;};
  const quote = (id:string) => {const q=env.rows('Quote').find(q=>q.id===id);if(!q)throw new Error('The quote no longer exists.');return q;};
  const current = (accountId:string,optionId:string) => state.proposals.filter(p=>p.snapshot.accountId===accountId&&p.optionId===optionId).at(-1);
  const fingerprint = (terms:Record<string,string>) => JSON.stringify(Object.entries(terms).sort(([a],[b])=>a.localeCompare(b)));
  const currentFingerprint = (p:Publication) => {
    for(const alternative of p.alternatives??[{id:p.optionId,quoteIds:p.quotes.map(q=>q.id)}]){
      const option=env.plans.get(p.snapshot.accountId)?.options.find(o=>o.id===alternative.id);
      if(!option||JSON.stringify([...option.quoteIds].sort())!==JSON.stringify([...alternative.quoteIds].sort()))return 'changed-package';
    }
    const terms:Record<string,string>={};
    for(const id of Object.keys(p.materialTerms)) {
      const q=env.rows('Quote').find(q=>q.id===id&&q.accountId===p.snapshot.accountId);
      if(!q||!['QUOTED','PRESENTED','BOUND'].includes(q.status)||q.coverageReviewRequired)return 'changed-quote';
      terms[id]=material(q);
    }
    return fingerprint(terms);
  };
  const readiness = (p:Publication, at=now()) => acceptanceReadiness(p.snapshot,p.signatures,currentFingerprint(p),at);
  const bindingReady = (p:Publication,b?:BindingRecord) => readiness(p,
    b?.state==='CONFIRMED' && b.proposalId===p.snapshot.id ? b.confirmedAt : undefined);
  function requireUniqueNumber(policy:Row,value:string) {
    const normalized=value.trim().toUpperCase();
    if(normalized&&env.rows('Policy').some(other=>other.id!==policy.id&&other.accountId===policy.accountId&&
      other.carrierId===policy.carrierId&&other.effectiveDate===policy.effectiveDate&&String(other.policyNumber??'').trim().toUpperCase()===normalized))
      throw new Error('Another policy for this carrier and term already uses that number. Review the duplicate first.');
  }
  const selectedIds = (p:Publication) => {
    const record=p.signatures.find(s=>s.intent==='BINDING_AUTHORIZATION');
    return selectedProposalQuotes(p,record?.decision).map(q=>q.id);
  };
  // Restore pre-upgrade preview sessions only from the actual signed choices.
  for (const plan of env.plans.values()) {
    if(!plan.selectedOptionId||plan.selectedOptionalQuoteIds)continue;
    const signed=state.proposals.filter(p=>p.snapshot.accountId===plan.accountId&&
      !p.snapshot.revokedAt&&p.signatures.some(s=>s.intent==='BINDING_AUTHORIZATION'&&s.decision.packageId===plan.selectedOptionId)).at(-1);
    if(signed)plan.selectedOptionalQuoteIds=selectedIds(signed).filter(id=>plan.selectedTerms?.[id]&&signed.optionalQuotes.some(q=>q.id===id));
  }
  const summary = (accountId:string,optionId:string) => {const p=current(accountId,optionId);return {version:p?.snapshot.version??0,proposal:p?describe(p):null};};
  const sourceQuote = (q:Row) => ({...clone(q),coverageDetails:publicCoverageDetails(q.coverageDetails),carrierName:env.rows('Carrier').find(c=>c.id===q.carrierId)?.name??'Carrier'}) as PublishedProposal['quotes'][number];
  const links = (p:Publication) => p.snapshot.signers.map(s=>({signerId:s.id,name:s.name,url:`${env.origin()}/preview/client-signing?token=${p.tokens[s.id]}`}));

  async function publish(input:Row) {
    const a=account(input.accountId),plan=env.plans.get(a.id),option=plan?.options.find(o=>o.id===input.optionId),previous=current(a.id,input.optionId);
    if(!plan||!option)throw new Error('Save a package first.');
    if(input.version!==(previous?.snapshot.version??0)||input.reviewed!==true)throw new Error('Refresh and review the current package.');
    const assessment=packageAssessment(plan,option,env.rows('Quote') as any,agencyDay(now()));
    if(!assessment.complete)throw new Error(assessment.problems.join('. '));
    const design=await env.design(input);
    assertProposalContactCurrent(input.reviewedContact,design);
    if(design.version!==input.designVersion||design.templateVersion!==input.templateVersion)throw new Error('Refresh the proposal design.');
    if(!Array.isArray(input.signers)||input.signers.length<1||input.signers.length>8)throw new Error('Choose one to eight signers.');
    const signers=input.signers.map((s:Row,i:number)=>{
      if(['name','email','authorityBasis'].some(k=>typeof s[k]!=='string'||!s[k].trim()||s[k].length>250)||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.email))throw new Error('Enter each signer’s name, email and authority basis.');
      return {id:`signer-${i+1}`,name:s.name.trim(),email:s.email.trim().toLowerCase(),authorityBasis:s.authorityBasis.trim(),required:true};
    });
    if(new Set(signers.map((s:Row)=>s.email)).size!==signers.length)throw new Error('Use a different email for each signer.');
    const alternativeIds: string[]=input.alternativeOptionIds??[option.id];
    if(!Array.isArray(alternativeIds)||!alternativeIds.length||alternativeIds.length>6||new Set(alternativeIds).size!==alternativeIds.length||alternativeIds[0]!==option.id)throw new Error('Choose one to six distinct comparison options.');
    if(env.isAdministrator&&!await env.isAdministrator()&&(previous?.signatures.length||state.proposals.some(old=>
      old.snapshot.accountId===a.id&&alternativeIds.includes(old.optionId)&&!old.snapshot.revokedAt&&old.signatures.length)))
      throw new Error('An administrator must replace a proposal after signing starts.');
    const alternatives=alternativeIds.map(id=>{const item=plan.options.find(o=>o.id===id);if(!item)throw new Error('Choose an option on this account.');const a=packageAssessment(plan,item,env.rows('Quote') as any,agencyDay(now()));if(!a.complete)throw new Error(a.problems.join('. '));return {id,name:item.name,quoteIds:[...item.quoteIds]};});
    const base=[...new Set(alternatives.flatMap(a=>a.quoteIds))].map(quote),optionalIds:string[]=design.customization.preparation?.optionalQuoteIds??input.optionalQuoteIds??[];
    if(design.customization.preparation)requireProposalDecisions(design.customization.preparation,
      env.rows('Quote').filter(q=>q.accountId===a.id&&!base.some(b=>b.id===q.id)&&['QUOTED','PRESENTED'].includes(q.status)&&!q.ipfsRegisteredPolicyId).map(q=>({id:q.id})),alternativeIds);
    if(base.length>12||base.some(q=>q.effectiveDate!==base[0].effectiveDate||q.expirationDate!==base[0].expirationDate))throw new Error('Use up to 12 comparison quotes with matching policy dates.');
    if(optionalIds.length>12||new Set(optionalIds).size!==optionalIds.length||optionalIds.some(id=>base.some(q=>q.id===id)))throw new Error('Choose distinct optional quotes outside the base package.');
    const optional=optionalIds.map(quote);
    for(const q of optional) {
      const result=packageAssessment({...emptyCommercialPlan(a.id),requiredLines:q.lines},{id:'optional',name:'Optional',quoteIds:[q.id]},[q] as any,agencyDay(now()),false);
      if(!result.complete||q.accountId!==a.id||!['QUOTED','PRESENTED'].includes(q.status)||q.effectiveDate!==base[0].effectiveDate||q.expirationDate!==base[0].expirationDate)throw new Error('Review optional quote costs and matching policy dates.');
    }
    if([...base,...optional].some(q=>q.status==='BOUND'))throw new Error('Use unbound quotes for a new proposal.');
    if(base.some(q=>q.effectiveDate!==input.requestedDate))throw new Error('Requested date must match the package.');
    assertLocalQuoteBuildingMappings(env.rows,a.id,[...base,...optional]);
    const settings=await env.settings(),at=now();
    if((input.reviewedTimezone??DEFAULT_SALES_WORKFLOW_SETTINGS.timezone)!==settings.timezone)throw new Error('The agency timezone changed. Refresh signing status and review the effective time before publishing.');
    const requestedEffectiveAt=proposalEffectiveInstant(input.requestedDate,input.requestedTime,settings.timezone);
    const dates=[...base,...optional].map(q=>q.offerExpiresAt);
    const expiresAt=acceptanceExpiry(at,dates,settings.timezone);
    const unquoted:string[]=design.customization.preparation?[]:input.unquotedOptions??[];
    if(unquoted.length>9||unquoted.some(v=>typeof v!=='string'||!v.trim()||v.length>100))throw new Error('Name up to nine unquoted coverage choices.');
    const id=crypto.randomUUID(),version=(previous?.snapshot.version??0)+1,reference=`HOA-LOCAL-${id.slice(0,8).toUpperCase()}`;
    const terms=Object.fromEntries([...base,...optional].map(q=>[q.id,material(q)]));
    const rules=proposalSigningRules(design.customization.preparation?.program);
    if(previous?.snapshot.singleProgram&&!rules.singleProgram)throw new Error('Review and save one revised program before issuing new links.');
    checkReplacement(previous,[...base,...optional].map(q=>q.id));
    const markets=env.rows('Quote').filter(q=>q.accountId===a.id&&!base.some(b=>b.id===q.id)&&['QUOTED','PRESENTED'].includes(q.status)&&!q.ipfsRegisteredPolicyId&&currentMarket(q,agencyDay(at))).map(sourceQuote);
    const information=design.customization.preparation?assembleProposalInformation(a as any,base[0] as any,design.customization.preparation,localExpiringCandidates(env.rows,a.id),alternativeIds,localBuildingCandidates(env.rows,a.id),markets):undefined;
    const p:Publication={information:clone(information),snapshot:{id,accountId:a.id,reference,version,sourceFingerprint:fingerprint(terms),createdAt:at,expiresAt,offerExpiresAt:dates.map(date=>acceptanceExpiry(new Date(Date.parse(`${date}T12:00:00Z`)-86400000).toISOString(),[date],settings.timezone)).sort()[0],...rules,packageIds:alternatives.map(a=>a.id),requestedEffectiveAt,requestedTimezone:settings.timezone,signers,options:[...optional.map(q=>({id:q.id,quoteId:q.id,label:q.lines.join(', '),quoted:true})),...proposalRequestOptions(design.customization.preparation),...unquoted.map((label,i)=>({id:`unquoted-${i}`,label,quoted:false}))]},accountName:a.legalName||a.name,packageName:alternatives.length>1?'Coverage options for your association':option.name,optionId:option.id,alternatives,quotes:base.map(sourceQuote),optionalQuotes:optional.map(sourceQuote),materialTerms:terms,design:clone(design),wording:acceptanceWording({...rules,association:a.legalName||a.name,reference,version,date:agencyClock(at,settings).date,agency:'HOA Insurance Agency'}),pdfKey:id,signatures:[],withdrawnSignerIds:[],original:'',files:{},tokens:Object.fromEntries(signers.map((s:Row)=>[s.id,crypto.randomUUID()]))};
    const prep=design.customization.preparation;
    const validateSources=()=>{if(prep&&(prep.mailing.mode==='MANAGER'||prep.declines?.length||prep.applications?.length))
      checkProposalSources(prep,localProposalSources(env.rows,a.id),[...base,...optional].map(q=>q.id));};
    validateSources();
    for(const f of prep?.applications??[]){
      const doc=env.rows('Document').find(d=>d.id===f.documentId&&d.entityId===a.id);
      const bytes=doc&&await env.readLocalUpload?.(doc.s3Key);
      if(!bytes||String.fromCharCode(...bytes.slice(0,5))!=='%PDF-')throw new Error('Upload a fictional application PDF in this tab.');
      if(f.layout)await checkApplicationPdf(bytes,f.layout);
      const pdfKey='application-'+f.quoteId;
      (p.applications??=[]).push({...forApplicationSigner(f.layout,f.quoteId,signers,input.applicationSigners),documentId:f.documentId,quoteId:f.quoteId,pdfKey,sha256:await digest(bytes)});
      p.files[pdfKey]=encode(bytes);
    }
    const pdf=await createBusinessProposalPdf({account:clone(a) as any,packageName:p.packageName,requiredLines:plan.requiredLines,quotes:p.quotes,alternatives:p.alternatives,optionalQuotes:p.optionalQuotes,information:p.information,timezone:settings.timezone,reference,paperAcknowledgment:p.wording.acknowledgment,preparedAt:at,design:p.design});
    if((await env.settings()).timezone!==settings.timezone)throw new Error('The agency timezone changed. Review before publishing.');
    const latest=await env.design(input);
    assertProposalContactCurrent(design.defaultContact??design.contact,latest);
    if(latest.version!==design.version||latest.templateVersion!==design.templateVersion)
      throw new Error('The proposal draft or template changed. Review the latest PDF before publishing.');
    if(design.customization.preparation?.buildingSchedule?.length)assembleProposalInformation(a as any,base[0] as any,design.customization.preparation,localExpiringCandidates(env.rows,a.id),alternativeIds,localBuildingCandidates(env.rows,a.id));
    assertLocalQuoteBuildingMappings(env.rows,a.id,[...base,...optional]);
    // No await after this recheck: do not publish stale terms after PDF generation.
    if(currentFingerprint(p)!==p.snapshot.sourceFingerprint)throw new Error('Quotes changed while preparing the PDF. Review and try again.');
    validateSources();
    p.original=encode(pdf.bytes);
    for(const old of state.proposals)if(old.snapshot.accountId===a.id&&alternativeIds.includes(old.optionId)&&!old.snapshot.revokedAt)old.snapshot.revokedAt=at;
    state.proposals.push(p);env.changed();
    return {...summary(a.id,option.id),links:links(p)};
  }
  function findToken(token:string) {
    const p=state.proposals.find(p=>Object.values(p.tokens).includes(token));
    if(!p)throw new Error('Create a signing link from this lead’s package first.');
    const signer=p.snapshot.signers.find(s=>p.tokens[s.id]===token)!;
    return {p,signer,session:state.sessions[token]??(state.sessions[token]={})};
  }
  async function clientRequest(token:string,input:Row):Promise<Row> {
    const {p,signer,session}=findToken(token);
    assertAcceptanceCurrent(p.snapshot,currentFingerprint(p),now(),['view','download','requestCode','verifyCode','withdrawConsent'].includes(input.action));
    if(p.withdrawnSignerIds.includes(signer.id))throw new Error('Electronic consent withdrawn. Arrange a new reviewed version with the agency.');
    const time=Date.now();
    if(session.verifiedAt && time-Date.parse(session.verifiedAt)>=3600000){
      delete session.verifiedAt;
      delete session.accessedAt;
      delete session.applicationReview;
      env.changed();
    }
    const view=():ClientProposalView=>({reference:p.snapshot.reference,expiresAt:p.snapshot.expiresAt,maskedEmail:`${signer.email[0]}***@${signer.email.split('@')[1]}`,verified:!!session.verifiedAt,...(session.verifiedAt?{proposal:{...clientProgram(p),id:p.snapshot.id,version:p.snapshot.version,accountName:p.accountName,packageName:p.packageName,packageId:p.optionId,...(p.information?.declines?.length?{declines:p.information.declines.map(({carrier,reason})=>({carrier,reason}))}:{}),...(p.applications?.length?clientApplications(p,signer.id):{}),recommendation:clientRecommendation(p.information?.recommendation),alternatives:clone(p.alternatives),quotes:clone(p.quotes),optionalQuotes:clone(p.optionalQuotes),options:clone(p.snapshot.options),requestedEffectiveAt:p.snapshot.requestedEffectiveAt,requestedTimezone:p.snapshot.requestedTimezone,wording:p.wording,signerName:signer.name,requiredSigners:p.snapshot.signers.length,signatures:p.signatures.filter(s=>s.signerId===signer.id).map(s=>({id:s.id,intent:s.intent,signedAt:s.signedAt,decision:clone(s.decision)})),choicesDiffer:signerChoicesDiffer(p.snapshot,p.signatures),...acceptanceReadiness(p.snapshot,p.signatures,currentFingerprint(p),now(),'SIGNER')}}:{})});
    if(input.action==='view')return {...view()};
    if((input.action==='downloadApplication'||input.action==='reviewApplication')&&session.verifiedAt){
      const form=signerApplications(p,signer.id).find(f=>f.quoteId===input.quoteId);
      if(!form||!p.files[form.pdfKey])throw new Error('This application is unavailable for the signed selection.');
      if(input.action==='reviewApplication'){
        if(!form.electronic||form.signed||form.sha256!==input.sourceSha256)throw new Error('Refresh your carrier application.');
        session.applicationReview={quoteId:form.quoteId,sha256:form.sha256,at:now()};env.changed();
      }
      if(input.recordId&&input.recordId!==form.signed?.id)throw new Error('Signed application unavailable.');
      return {url:pdfUrl(p.files[input.recordId?form.signed!.pdfKey:form.pdfKey])};
    }
    if(input.action==='download'&&session.verifiedAt) {
      const record=input.recordId?p.signatures.find(s=>s.id===input.recordId&&s.signerId===signer.id):undefined;
      if(input.recordId&&!record)throw new Error('Choose this signer’s retained record.');
      if(!record){session.accessedAt=now();env.changed();}return {url:pdfUrl(record?p.files[record.id]:p.original)};
    }
    if(input.action==='requestCode'){
      const sameWindow=session.windowAt!==undefined && time-session.windowAt<3600000;
      if((session.sentAt!==undefined && time-session.sentAt<60000) || (sameWindow && (session.sends??0)>=5))
        throw new Error('Please wait before requesting another code. You can request up to five codes per hour.');
      if(!sameWindow){session.windowAt=time;session.sends=0;}
      session.sends=(session.sends??0)+1;
      session.sentAt=time;
      session.attempts=0;
      session.used=false;
      env.changed();
      return {ok:true};
    }
    if(input.action==='verifyCode'){
      if(session.sentAt===undefined || session.used || (session.attempts??0)>=5 || time-session.sentAt>=600000)
        throw new Error('Request a fresh verification code.');
      session.attempts=(session.attempts??0)+1;
      if(input.code!=='123456'){env.changed();throw new Error('Use the local verification code 123456.');}
      session.used=true;
      delete session.accessedAt;
      delete session.applicationReview;
      session.verifiedAt=now();env.changed();return {...view(),session:token};
    }
    if(!session.verifiedAt)throw new Error('Verify the local signer first.');
    if(input.action==='declineProgram'){
      p.snapshot.programDecline=declineProgram(p,signer.id,input.quoteId,input.confirmEntireProposal,now(),'EMAIL_CODE');
      env.changed();
      return {...view()};
    }
    if(input.action==='requestRemoval'){
      p.snapshot.removalRequest=requestPolicyRemoval(p,signer.id,input.quoteIds,now());
      env.changed();
      return {...view()};
    }
    if(input.action==='withdrawConsent'){p.withdrawnSignerIds.push(signer.id);env.changed();return {withdrawn:true};}
    if(input.action==='signApplication'){
      const id=crypto.randomUUID();
      const {form,record}=applicationToSign(p,signer.id,input,session.verifiedAt,session.applicationReview,now(),id,{requestId:'LOCAL-PREVIEW-FICTIONAL'});
      if(form.signed)return {ok:true,recordId:form.signed.id};
      const {bytes,signed}=await signCarrierPdf(p,record,decode(p.files[form.pdfKey]),id);
      assertAcceptanceCurrent(p.snapshot,currentFingerprint(p),now());
      const copy=signedApplicationContent(p,{...form,signed});
      p.files[id]=encode(bytes);
      (p.applicationAudit??=[]).push(record);
      form.signed=signed;env.changed();
      return {ok:true,recordId:id,delivery:'preview',preview:{...copy,attachmentId:id}};
    }
    if(input.action!=='sign')throw new Error('Unknown local signing action.');
    if(input.authority!==true||input.consent!==true||input.adoptSignature!==true||!String(input.title??'').trim())throw new Error('Complete every required signing item.');
    if(!['ACKNOWLEDGMENT','BINDING_AUTHORIZATION'].includes(input.intent))throw new Error('Choose a signing intent.');
    const decision=parseProposalDecision(input.decision,p.snapshot),ack=p.signatures.find(s=>s.signerId===signer.id&&s.intent==='ACKNOWLEDGMENT');
    if(input.intent==='ACKNOWLEDGMENT')requirePolicyResponses(p,decision,input.requestedQuoteIds,input.declinedQuoteIds);
    if(input.intent==='BINDING_AUTHORIZATION'&&(!ack||JSON.stringify(ack.decision)!==JSON.stringify(decision)||decision.questions||decision.elections.some(e=>['UNDECIDED','REQUEST_QUOTE'].includes(e.choice))))throw new Error('Resolve decisions and match the signed acknowledgment before authorizing binding.');
    if(normalizedSignatureName(String(input.name))!==normalizedSignatureName(signer.name))throw new Error('Use the designated signer’s full name.');
    const signature=parseProposalSignature(input.signature,String(input.name));
    const existing=p.signatures.find(s=>s.signerId===signer.id&&s.intent===input.intent);
    if(existing){if(JSON.stringify(existing.decision)!==JSON.stringify(decision)||existing.name!==String(input.name).trim()||existing.title!==String(input.title).trim()||JSON.stringify(existing.signature)!==JSON.stringify(signature))throw new Error('Signed decisions cannot be overwritten. Create a reviewed replacement.');return {ok:true};}
    const id=crypto.randomUUID(),signedAt=now();
    const record:Publication['signatures'][number]={id,pdfKey:id,proposalId:p.snapshot.id,proposalVersion:p.snapshot.version,sourceFingerprint:p.snapshot.sourceFingerprint,signerId:signer.id,intent:input.intent,decision,signedAt,name:String(input.name).trim(),title:String(input.title).trim(),authorityConfirmed:true,method:'EMAIL_CODE',verifiedAt:session.verifiedAt,electronicConsentAt:signedAt,wordingVersion:p.snapshot.wordingVersion,signature,audit:{schemaVersion:'1',recordId:id,documentSha256:await digest(decode(p.original)),recordSha256:'',documentAccessedAt:session.accessedAt,signatureAdoptedAt:signedAt,requestId:'LOCAL-PREVIEW-FICTIONAL',...(ack?{previousRecordId:ack.id}:{})}};
    record.audit!.recordSha256=await digest(signatureRecordEvidence(record));
    const bytes=await renderSignedRecordPdf(p,record,decode(p.original));
    assertAcceptanceCurrent(p.snapshot,currentFingerprint(p),now());
    retainSignedRecord(p,record,bytes);
    const copy=signedCopyContent(p,record);
    return {ok:true,recordId:id,delivery:'preview',preview:{...copy,attachmentId:id}};
  }
  function retainSignedRecord(p:Publication,record:Publication['signatures'][number],bytes:Uint8Array) {
    const {id,signedAt,decision}=record;
    p.files[id]=encode(bytes);p.signatures.push(record);
    if(readiness(p).authorizedToRequestBinding) {
      const plan=env.plans.get(p.snapshot.accountId)!;
      plan.selectedOptionId=decision.packageId;
      const ids=selectedIds(p);
      plan.selectedOptionalQuoteIds=p.optionalQuotes.filter(q=>ids.includes(q.id)).map(q=>q.id);
      plan.declinedOptionalQuoteIds=p.optionalQuotes.filter(q=>!ids.includes(q.id)).map(q=>q.id);
      plan.selectedAt=signedAt;plan.selectedTerms=Object.fromEntries(selectedIds(p).map(id=>[id,packageTerms(quote(id) as any)]));plan.version++;
    }
    env.changed();
  }

  async function previewInvitation(input:Row){
    await env.requireProposalAccess?.(input.accountId);
    const p=current(input.accountId,input.optionId);
    if(!p||p.snapshot.id!==input.proposalId)throw new Error('Use the current proposal.');
    const link=links(p).find(l=>l.signerId===input.signerId&&l.url===input.url);
    if(!link)throw new Error('Choose the private link for this signer.');
    assertAcceptanceCurrent(p.snapshot,currentFingerprint(p),now());
    const content=proposalInvitationContent(p,link.signerId,link.url);
    if(!p.invitationPackets?.[link.signerId]){
      await paper('preparePaperProposal',{...input,intent:'ACKNOWLEDGMENT',blankDecisions:!p.snapshot.singleProgram,decision:p.snapshot.singleProgram?includedDecision(p.optionId,p.snapshot.options):{
        packageId:p.optionId,elections:p.snapshot.options.map(o=>({optionId:o.id,choice:'UNDECIDED'})),questions:''
      }},true);
    }
    const packet=p.packets?.find(v=>v.id===p.invitationPackets?.[link.signerId]);
    if(!packet||packet.signerId!==link.signerId||packet.proposalId!==p.snapshot.id||!!packet.blankDecisions===!!p.snapshot.singleProgram||
      packet.intent!=='ACKNOWLEDGMENT'||!p.files[packet.pdfKey]||await digest(decode(p.files[packet.pdfKey]))!==packet.pdfSha256)
      throw new Error('The retained invitation attachment does not match this signer and proposal.');
    assertAcceptanceCurrent(p.snapshot,currentFingerprint(p),now());
    return {...content,attachmentUrl:pdfUrl(p.files[packet.pdfKey]),link:link.url,packetId:packet.id};
  }

  // Exercise both staff intents on the published version, without sending or storing anything remotely.
  async function paper(operation:string,input:Row,invitation=false){
    const p=state.proposals.find(v=>v.snapshot.id===input.proposalId&&v.snapshot.accountId===input.accountId);
    if(!p)throw new Error('Publish this proposal first.');
    const {snapshot:s}=p;
    const canVerify=env.isAdministrator?await env.isAdministrator():true;
    if(operation==='verifyPaperProposal'&&!canVerify)throw new Error('An administrator must verify paper returns.');
    if(operation==='paperProposalContext')return {
      policyElections:p.information?.program?.choiceMode==='POLICY_ELECTIONS',decisionLines:decisionLines(p),singleProgram:s.singleProgram,proposalId:s.id,reference:s.reference,version:s.version,packageId:p.optionId,
      recommendation:clientRecommendation(p.information?.recommendation),alternatives:p.alternatives,
      options:s.options,signers:s.signers,canVerify,acknowledgments:clone(paperAcknowledgments(p.signatures)),packets:(p.packets??[]).map(({pdfKey,...packet})=>clone(packet))
    };
    if(s.singleProgram&&input.blankDecisions)throw new Error('Use the full program for paper signing.');
    const preparing=operation==='preparePaperProposal',at=now();
    const packet=p.packets?.find(v=>v.id===input.packetId);
    if(!preparing&&!packet)throw new Error('Choose the exact paper signing packet.');
    const signer=s.signers.find(v=>v.id===(preparing?input.signerId:packet!.signerId));
    if(!signer)throw new Error('Choose a required signer.');
    const intent=preparing?input.intent:packet!.intent;
    if(intent!=='ACKNOWLEDGMENT'&&intent!=='BINDING_AUTHORIZATION')throw new Error('Choose the signing intent.');
    const signedAt=preparing?at:String(input.signedAt);
    if(!preparing&&(!Number.isFinite(Date.parse(signedAt))||Date.parse(signedAt)>Date.parse(at)||Date.parse(signedAt)<Date.parse(packet!.createdAt)))
      throw new Error('Use the actual signing time after packet preparation and no later than now.');
    const checkVersion=()=>{
      if(current(s.accountId,p.optionId)!==p)throw new Error('Use the current proposal.');
      assertAcceptanceCurrent(s,currentFingerprint(p),signedAt);
    };
    checkVersion();
    const decision=!preparing && intent==='ACKNOWLEDGMENT' && p.information?.program?.choiceMode==='POLICY_ELECTIONS'
      ? policyDecision(p,input.requestedQuoteIds,input.declinedQuoteIds)
      : preparing||packet!.blankDecisions?parseProposalDecision(input.decision,s):packet!.decision;
    const existing=p.signatures.find(r=>r.intent===intent&&r.signerId===signer.id);
    if(intent==='BINDING_AUTHORIZATION'){
      if(preparing&&input.blankDecisions)throw new Error('Only acknowledgments may have blank selections.');
      const ack=p.signatures.find(r=>r.intent==='ACKNOWLEDGMENT'&&r.signerId===signer.id);
      if(!ack||Date.parse(signedAt)<Date.parse(ack.signedAt)||JSON.stringify(ack.decision)!==JSON.stringify(decision)||
        decision.questions||decision.elections.some(e=>e.choice==='UNDECIDED'||e.choice==='REQUEST_QUOTE'))
        throw new Error('Verify the matching acknowledgment and resolve all choices before authorizing binding.');
    }
    const original=decode(p.original),hash=await digest(original),id=crypto.randomUUID();
    if(preparing){
      if(existing)throw new Error('This signer already completed this intent.');
      const created:PaperProposalPacket={id,proposalId:s.id,signerId:signer.id,intent,decision,blankDecisions:input.blankDecisions===true,
        createdAt:at,createdBy:'rep',pdfKey:id,documentSha256:hash,pdfSha256:''};
      const bytes=await paperPacketPdf(p,created,original);
      created.pdfSha256=await digest(bytes);
      if(invitation){
        checkVersion();
        (p.packets??=[]).push(created);
        (p.invitationPackets??={})[signer.id]=id;
        p.files[id]=encode(bytes);
        env.changed();
        return {packetId:id};
      }
      // A labelled stand-in is available even when no fictional scan has been uploaded.
      const demo=await PDFDocument.create(),page=demo.addPage();
      page.drawText('FICTIONAL PAPER RETURN - LOCAL TEST ONLY',{x:45,y:760,size:17});
      page.drawText('Packet '+id+' / '+intent,{x:45,y:726,size:11});
      page.drawText('Simulated evidence only. No client signature or real coverage.',{x:45,y:700,size:12});
      const sample=encode(await demo.save());
      checkVersion();
      const docId='sample-return-'+id;
      (p.packets??=[]).push(created);
      p.files[id]=encode(bytes);p.files[docId]=sample;
      env.rows('Document').push({id:docId,entityType:'ACCOUNT',entityId:s.accountId,contentType:'application/pdf',
        name:'Simulated return - '+(intent==='ACKNOWLEDGMENT'?'Acknowledgment':'Binding authorization')+' - '+id.slice(0,8)+'.pdf',
        s3Key:docId,createdAt:at,updatedAt:at,category:'OTHER'});
      env.changed();
      return {packetId:id,url:pdfUrl(p.files[id])};
    }
    if(!packet||hash!==packet.documentSha256||!p.files[packet.id]||await digest(decode(p.files[packet.id]))!==packet.pdfSha256)
      throw new Error('The retained paper packet does not match this proposal.');
    const declining=input.declinedQuoteId!==undefined;
    if(declining&&(existing||input.requestedQuoteIds!==undefined))throw new Error('Resolve conflicting responses before recording a decline.');
    if(!['exactVersionReviewed',declining?'declineReviewed':'signatureReviewed','authorityReviewed','decisionsReviewed'].every(k=>input[k]===true))
      throw new Error('Confirm every review item.');
    const name=String(input.name??'').trim(),title=String(input.title??'').trim(),verificationEvidence=String(input.evidence??'').trim();
    if(!title||!verificationEvidence||normalizedSignatureName(name)!==normalizedSignatureName(signer.name))
      throw new Error('Verify the designated signer, title and authority.');
    const document=()=>env.rows('Document').find(d=>d.id===input.documentId&&d.entityId===s.accountId&&d.entityType==='ACCOUNT'&&
      d.updatedAt===input.documentVersion&&d.contentType==='application/pdf'&&!d.deletedAt);
    const doc=document();
    if(!doc)throw new Error('Choose the current returned PDF on this account.');
    const sampleId='sample-return-'+packet.id;
    if(doc.id.startsWith('sample-return-')&&doc.id!==sampleId)throw new Error('Choose the simulated return for this exact packet.');
    const scan=doc.id===sampleId?decode(p.files[sampleId]):await env.readLocalUpload?.(doc.s3Key);
    if(!scan)throw new Error('Choose the matching simulated return or upload a fictional signed PDF in this tab.');
    const sourceSha256=await digest(scan);
    if(sourceSha256===hash||p.packets?.some(v=>v.pdfSha256===sourceSha256))throw new Error('Upload the signed scan, not an unchanged packet.');
    if(existing){
      const prior=existing.paperEvidence;
      if(prior?.packetId===packet.id&&prior.sourceDocumentId===doc.id&&prior.sourceSha256===sourceSha256&&
        prior.verificationEvidence===verificationEvidence&&existing.name===name&&existing.title===title&&Date.parse(existing.signedAt)===Date.parse(signedAt)&&
        JSON.stringify(existing.decision)===JSON.stringify(decision))return {recordId:existing.id};
      throw new Error('This intent has already been signed and cannot be replaced.');
    }
    assertSeparatePaperReturn(p.signatures,sourceSha256);
    if(input.declinedQuoteId!==undefined){
      checkVersion();
      s.programDecline=declineProgram(p,signer.id,input.declinedQuoteId,input.confirmEntireProposal,signedAt,'PAPER_VERIFIED');
      env.changed();
      return {declined:true};
    }
    requireBindRequests(p,input.requestedQuoteIds);
    const record:Publication['signatures'][number]={id,pdfKey:id,proposalId:s.id,proposalVersion:s.version,sourceFingerprint:s.sourceFingerprint,
      signerId:signer.id,intent,decision,name,title,signedAt,verifiedAt:at,method:'PAPER_VERIFIED',authorityConfirmed:true,wordingVersion:s.wordingVersion,
      paperEvidence:{packetId:packet.id,sourceDocumentId:doc.id,sourceSha256,verifiedBy:'local-admin',verificationEvidence}};
    const bytes=await renderSignedRecordPdf(p,record,original,scan);
    checkVersion();
    if(!document())throw new Error('Refresh and review the returned PDF again.');
    retainSignedRecord(p,record,bytes);
    return {recordId:id};
  }
  async function bindingContext(input:Row) {
    const q=quote(input.quoteId);if(q.accountId!==input.accountId)throw new Error('Quote account mismatch.');
    const settings=await env.settings(),b=state.bindings[q.id];
    return {version:b?.version??0,binding:clone(b?.binding??null),timing:{...bindingWindow(now(),settings),timezone:settings.timezone},proposals:state.proposals.filter(p=>p.snapshot.accountId===q.accountId&&[...p.quotes,...p.optionalQuotes].some(item=>item.id===q.id)).map(p=>{const r=bindingReady(p,b?.binding),included=selectedIds(p).includes(q.id);const app=bindingApplication(p,q.id);
      const waiting=app.applicationSigner&&!app.applicationRecordId&&included&&r.authorizedToRequestBinding;
      return {...app,id:p.snapshot.id,reference:p.snapshot.reference,version:p.snapshot.version,ready:r.authorizedToRequestBinding&&included&&!waiting,problems:[...r.problems,...(waiting?['Waiting for '+app.applicationSigner+' to sign the separate carrier application using their proposal link.']:[]),...(!included?['This quote was not selected in the signed proposal.']:[])],effectiveAt:p.snapshot.requestedEffectiveAt,requestedTimezone:p.snapshot.requestedTimezone};})};
  }
  async function recordBinding(operation:string,input:Row) {
    const context=await bindingContext(input),proposal=context.proposals.find(p=>p.id===input.proposalId);
    if(!proposal?.ready||context.version!==input.version||input.requirementsReviewed!==true||(operation==='recordCarrierConfirmation'&&!String(input.evidence??'').trim()))throw new Error('Refresh and review current client authorization and carrier evidence.');

    if(context.binding?.state==='CONFIRMED')throw new Error('Carrier confirmation is already retained.');
    const p=state.proposals.find(p=>p.snapshot.id===proposal.id)!,at=now(),settings=await env.settings();
    let binding:BindingRecord,attachment:BindingRecord['requestDocument'];
    const form=p.applications?.find(f=>f.quoteId===input.quoteId);
    let retained:string|undefined;
    if(operation==='recordBindingRequest'&&form?.electronic){
      const signed=checkElectronicReturn(p,form,input);
      retained=p.files[signed.pdfKey];
      if(!retained||await digest(decode(retained))!==signed.pdfSha256)throw new Error('The signed application could not be verified.');
      attachment={documentId:signed.id,documentName:'Electronically signed carrier application.pdf',documentVersion:signed.signedAt,
        archive:{key:signed.pdfKey,sha256:signed.pdfSha256,sizeBytes:decode(retained).length,sourceKey:signed.pdfKey,sourceETag:signed.pdfSha256,archivedAt:at}};
    }else if(input.documentId){
      const doc=env.rows('Document').find(d=>d.id===input.documentId&&d.entityType==='ACCOUNT'&&d.entityId===input.accountId&&d.updatedAt===input.documentVersion&&d.contentType==='application/pdf'&&!d.deletedAt&&!d.brokerFeeAgreementId);
      if(doc && operation==='recordBindingRequest' && form && !eligibleApplicationReturn(doc,input.quoteId))
        throw new Error('Choose the signed return for this policy, or upload it here.');
      const bytes=doc&&await env.readLocalUpload?.(doc.s3Key);
      if(!doc||!bytes||String.fromCharCode(...bytes.slice(0,5))!=='%PDF-')throw new Error('Choose a current fictional carrier PDF uploaded in this tab.');
      const sha256=await digest(bytes);
      attachment={documentId:doc.id,documentName:doc.name,documentVersion:doc.updatedAt,archive:{key:'evidence-'+sha256,sha256,sizeBytes:bytes.length,sourceKey:doc.s3Key,sourceETag:sha256,archivedAt:at}};
      retained=encode(bytes);
    }
    if(operation==='recordBindingRequest'&&form&&(!attachment||input.applicationVerified!==true||!distinctApplicationReturn(p.applications!,attachment.documentId,attachment.archive.sha256)))
      throw new Error('Attach and verify the separately signed carrier application before recording the request.');
    if(operation==='recordCarrierConfirmation'){
      if(context.binding?.state!=='REQUESTED'||context.binding.proposalId!==p.snapshot.id||input.effectiveAt!==p.snapshot.requestedEffectiveAt)throw new Error('Record a request for these exact authorized terms first.');
      binding={...context.binding,state:'CONFIRMED',confirmedAt:at,confirmedBy:'rep',confirmationEvidence:input.evidence,effectiveAt:input.effectiveAt};
    } else {
      const carrierDeadlineAt=input.carrierDeadlineAt?externalDeadline(input.carrierDeadlineAt).dueAt:undefined,internalDue=internalDeadline(at,settings.deadlines.bindingFollowUp,settings).dueAt;
      binding={accountId:input.accountId,quoteId:input.quoteId,proposalId:p.snapshot.id,proposalVersion:p.snapshot.version,sourceFingerprint:p.snapshot.sourceFingerprint,state:'REQUESTED',requestedAt:at,requestedBy:'rep',requestEvidence:String(input.evidence??"").trim() || sentRequestReference(p.snapshot.reference,p.snapshot.version,input.quoteId,at),requirementsReviewed:true,followUpAt:carrierDeadlineAt&&carrierDeadlineAt<internalDue?carrierDeadlineAt:internalDue,...(carrierDeadlineAt?{carrierDeadlineAt}:{})};
    }
    if(state.bindings[input.quoteId]?.version!==undefined&&state.bindings[input.quoteId].version!==context.version||currentFingerprint(p)!==p.snapshot.sourceFingerprint||p.snapshot.revokedAt)throw new Error('Refresh and check the current signed terms.');
    if(attachment&&retained){
      p.files[attachment.archive.key]=retained;
      if(operation==='recordBindingRequest'){binding.requestDocument=attachment;if(form)binding.signedApplication=attachment;}
      else binding.confirmationDocument=attachment;
    }
    state.bindings[input.quoteId]={version:context.version+1,binding};env.changed();return bindingContext(input);
  }
  async function bindPolicy(input:Row) {
    const q=quote(input.quoteId),a=account(q.accountId),context=await bindingContext({accountId:a.id,quoteId:q.id});
    const p=state.proposals.find(p=>p.snapshot.id===context.binding?.proposalId);
    if(!p||context.binding?.state!=='CONFIRMED'||!context.proposals.some(v=>v.id===p.snapshot.id&&v.ready))throw new Error('Complete current signing and carrier confirmation first.');
    const existing=env.rows('Policy').find(v=>v.quoteId===q.id);if(existing)return {policy:clone(existing),account:clone(a)};
    if(input.terms!==packageTerms(q as any)||Number(input.premium)!==q.premium||!['AGENCY','DIRECT'].includes(input.billType)||input.billType!==q.billType)throw new Error('Record the exact reviewed quote premium and billing terms.');
    if(input.issuedRenewalEvidence||q.ipfsQuoteRef||q.ipfsAmountFinanced)throw new Error('The local scenario does not support renewals or financing.');
    const fee=q.brokerFee>0?simulatedFeeStatus(q,env.rows('Invoice'),env.rows('InvoiceLine')):undefined;
    if(q.brokerFee>0 && (!fee?.signedAt || fee.submittedCents!==fee.amountCents || fee.amountCents<=0))
      throw new Error('Use Invoices to simulate the signed disclosure and submit the carrier-billed broker fee before binding.');
    if((q.commissionPct==null&&String(input.agencyRate??'').trim())||(q.commissionPct!=null&&Number(input.agencyRate)!==q.commissionPct))throw new Error('Commission must match the saved quote.');
    const at=now(),settings=await env.settings(),id=crypto.randomUUID();
    const policy={...clone(q),id,quoteId:q.id,policyNumber:String(input.policyNumber??'').trim(),status:'ACTIVE',datePolicyBound:agencyDay(at),createdAt:at,updatedAt:at,commissionSetupPending:true,originalProducer:a.salespersonId||'rep'};
    requireUniqueNumber(policy,policy.policyNumber);
    if(fee){
      const invoice=verifiedFeeInvoice(q,env.rows('Invoice'),env.rows('InvoiceLine'));
      if(!invoice || !['PAID','PROCESSING'].includes(invoice.status))throw new Error('Review the fee payment before binding.');
      invoice.policyId=id;
      for(const line of env.rows('InvoiceLine').filter(l=>l.invoiceId===invoice.id))line.policyId=id;
    }
    for(const d of env.rows('Document')??[])if(d.entityId===a.id&&d.entityType==='ACCOUNT'&&(d.quoteId===q.id||d.quoteIds?.includes(q.id))&&!d.brokerFeeAgreementId){
      d.policyId??=policy.id;if(d.quoteIds?.length)d.policyIds=[...new Set([d.policyId,...d.policyIds??[],policy.id])];d.updatedAt=at;
    }
    env.rows('Policy').push(policy);q.status='BOUND';q.policyId=id;q.updatedAt=at;
    // Client conversion follows the first policy; package progress still retains every unbound item.
    a.stage='CLIENT';a.updatedAt=at;
    const tasks=([['binderDelivery','Deliver binder','rep'],['policyCollection','Obtain issued policy','rep'],['policyReview','Review policy and final number','rep'],['policyDelivery','Deliver reviewed policy','rep'],['invoicePreparation','Review billing and invoice needs','finance'],['commissionSetup','Complete commission setup','hr']] as const).map(([taskId,label,ownerId])=>{const role=ownerId==='finance'?'billing':ownerId==='hr'?'commission':'servicing';return {id:taskId,label,ownerId:role==='servicing'?(a.salespersonId||'rep'):(settings.owners[role].primaryUserId||ownerId),backupIds:[...settings.owners[role].backupUserIds],...internalDeadline(at,settings.deadlines[taskId],settings),status:'OPEN' as const};});
    state.handoffs.push({accountId:a.id,policyId:id,quoteId:q.id,ownerId:'rep',createdAt:at,version:1,escalations:{},tasks});env.changed();return {policy:clone(policy),account:clone(a),commissionSetupPending:true};
  }
  function pendingSetups():PendingPolicySetup[] {
    return state.handoffs.flatMap(h=>{
      const policy=env.rows('Policy').find(v=>v.accountId===h.accountId&&v.id===h.policyId&&v.quoteId===h.quoteId);
      if(!policy||!policy.commissionSetupPending||policy.commissionSnapshotId)return [];
      const producerId=policy.originalProducer||h.ownerId;
      return [{
        id:h.policyId,accountName:account(h.accountId).name,policyNumber:policy.policyNumber||h.policyId,
        producerId,producerName:producerId==='rep'?'Alex Sales (fictional)':producerId,
        effectiveDate:policy.effectiveDate,expirationDate:policy.expirationDate,boundOn:policy.datePolicyBound,
        transaction:policy.renewalPolicyId?'RENEWAL' as const:'NEW' as const,premiumCents:Math.round(policy.premium*100),
        agencyRateUnits:policy.commissionPct==null?undefined:Math.round(policy.commissionPct*10000),
        issues:['Local practice only. Use the sample rate from the walkthrough. No earnings or payments are created.']
      }];
    });
  }
  async function adoptPolicy(input:Row){
    const setup=pendingSetups().find(item=>item.id===input.policyId);
    const rate=String(input.agencyRate??'').trim();
    if(!setup||input.producerId!==setup.producerId||input.transaction!==setup.transaction||
        input.boundOn!==setup.boundOn||input.effectiveDate!==setup.effectiveDate||input.expirationDate!==setup.expirationDate||
        input.premium!==(setup.premiumCents/100).toFixed(2)||!String(input.evidence??'').trim()||
        !/^\d{1,3}(?:\.\d{1,4})?$/.test(rate)||Number(rate)>100||
        (setup.agencyRateUnits!=null&&Math.round(Number(rate)*10000)!==setup.agencyRateUnits))
      throw new Error('Review the current policy, producer, premium and commission rate before saving.');
    const policy=env.rows('Policy').find(p=>p.id===setup.id)!;
    // The isolated session holds only the simulated review, never a payable ledger entry.
    Object.assign(policy,{commissionSnapshotId:policy.id,commissionSetupPending:false,commissionPct:Number(rate),
      localCommissionReview:{...setup,agencyRateUnits:Math.round(Number(rate)*10000),reviewedAt:now(),reviewedBy:'rep'},updatedAt:now()});
    env.changed();return {ok:true};
  }
  function policyFacts(h:HandoffView) {
    const policy=env.rows('Policy').find(p=>p.id===h.policyId&&p.accountId===h.accountId) as PolicyKey|undefined;
    return currentHandoff(h,policy,env.rows('Invoice') as BillingRow[]??[],env.rows('InvoiceLine')??[]);
  }
  async function updateHandoff(input:Row) {
    const h=state.handoffs.find(h=>h.accountId===input.accountId&&h.policyId===input.policyId);
    if(!h||h.version!==input.version)throw new Error('Refresh the current handoff.');
    const task=h.tasks.find(t=>t.id===input.taskId),at=now();
    if(input.action==='PROPOSE_POLICY_NUMBER'){
      if(h.policyNumberChange?.status==='PENDING'||!String(input.policyNumber??'').trim()||!String(input.evidence??'').trim())throw new Error('Review the policy number and evidence.');
      h.policyNumberChange={id:crypto.randomUUID(),previousNumber:env.rows('Policy').find(p=>p.id===h.policyId)?.policyNumber??'',proposedNumber:input.policyNumber.trim(),policyVersion:String(h.version),evidence:input.evidence,requestedBy:'rep',requestedAt:at,status:'PENDING'};
    } else if(input.action==='REQUEST_OWNER'){if(!input.userId)throw new Error('Choose a teammate.');h.requestedOwnerId=input.userId;}
    else if(input.action==='ACCEPT_OWNER'){if(h.requestedOwnerId!=='rep')throw new Error('Only the requested owner can accept.');h.ownerId='rep';delete h.requestedOwnerId;h.acceptedAt=at;}
    else if(input.action==='REPORT_DISCREPANCY'){
      if(!String(input.evidence??'').trim())throw new Error('Describe the discrepancy.');
      h.discrepancy={description:input.evidence,reportedBy:'rep',reportedAt:at};
      const settings=await env.settings();h.tasks=h.tasks.filter(t=>t.id!=='discrepancyTriage');h.tasks.push({id:'discrepancyTriage',label:'Resolve policy discrepancy',ownerId:'rep',backupIds:[],status:'OPEN',...internalDeadline(at,settings.deadlines.discrepancyTriage,settings)});
      h.tasks.filter(t=>['policyReview','policyDelivery'].includes(t.id)).forEach(t=>{t.status='OPEN';delete t.completedAt;delete t.completedBy;});
    } else {
      if(!task)throw new Error('Choose a handoff task.');
      if(input.action==='TASK_RESPONSIBILITY'){if(!input.userId)throw new Error('Choose a teammate.');task.requestedOwnerId=input.userId;task.backupIds=(input.backupIds??[]).filter((id:string)=>id!==task.ownerId);}
      else if(input.action==='ACCEPT_TASK_OWNER'){if(task.requestedOwnerId!=='rep')throw new Error('Only the requested owner can accept.');task.ownerId='rep';delete task.requestedOwnerId;task.acceptedAt=at;}
      else if(input.action==='TASK') {
        if(!['OPEN','WAITING','DONE'].includes(input.status))throw new Error('Choose a task status.');
        if(input.status==='DONE'&&handoffTaskBlocked(h,task))throw new Error(handoffTaskBlocked(h,task));
        if(automaticTask(task.id))throw new Error('Billing and HR tasks update automatically from the linked records.');
        const policy=env.rows('Policy').find(p=>p.accountId===h.accountId&&p.id===h.policyId);
        const evidence=activityReference(task,input.status,policy?.policyNumber||h.policyId,at,String(input.evidence??'').trim());
        if(input.status==='WAITING'&&(!Number.isFinite(Date.parse(input.nextFollowUpAt))||Date.parse(input.nextFollowUpAt)<=Date.now()))throw new Error('Choose a future follow-up.');
        if(input.carrierPromisedAt){if(task.id!=='policyCollection'||input.status!=='WAITING')throw new Error('Carrier promises apply to policy collection.');const due=externalDeadline(input.carrierPromisedAt).dueAt;if(Date.parse(due)<=Date.now())throw new Error('Choose a future carrier promise.');task.carrierPromisedAt=due;task.dueAt=due;task.provisional=false;}
        task.status=input.status;task.evidence=evidence;task.nextFollowUpAt=input.status==='WAITING'?input.nextFollowUpAt:undefined;
        if(input.status==='DONE'){task.completedAt=at;task.completedBy='rep';}else{delete task.completedAt;delete task.completedBy;}
        if(task.id==='discrepancyTriage'&&h.discrepancy){if(input.status==='DONE'){h.discrepancy.resolvedAt=at;h.discrepancy.resolution=input.evidence;}else{delete h.discrepancy.resolvedAt;delete h.discrepancy.resolution;}}
        if(input.status!=='DONE'&&['policyCollection','policyReview','discrepancyTriage'].includes(task.id))h.tasks.filter(t=>t.id==='policyDelivery'||task.id!=='policyReview'&&t.id==='policyReview').forEach(t=>{t.status='OPEN';delete t.completedAt;delete t.completedBy;});
      } else throw new Error('Unsupported handoff action.');
    }
    h.version++;env.changed();return {version:h.version};
  }
  async function reviewNumber(input:Row){
    const h=state.handoffs.find(h=>h.policyId===input.policyId&&h.accountId===input.accountId),r=h?.policyNumberChange;
    if(!h||h.version!==input.version||!r||r.id!==input.requestId||r.status!=='PENDING'||!['APPROVE','REJECT'].includes(input.decision)||!String(input.evidence??'').trim())throw new Error('Review the current policy-number request and evidence.');
    if(input.decision==='APPROVE'){
      const policy=env.rows('Policy').find(p=>p.accountId===input.accountId&&p.id===h.policyId);
      if(!policy||(policy.policyNumber??'')!==r.previousNumber)throw new Error('Refresh the policy and current number before approval.');
      requireUniqueNumber(policy,r.proposedNumber);
    }
    r.status=input.decision==='APPROVE'?'APPLIED':'REJECTED';r.reviewedBy='rep';r.reviewedAt=now();r.reviewEvidence=input.evidence;
    if(r.status==='APPLIED'){const p=env.rows('Policy').find(p=>p.id===h.policyId)!;p.policyNumber=r.proposedNumber;p.updatedAt=now();h.tasks.filter(t=>['policyReview','policyDelivery'].includes(t.id)).forEach(t=>{t.status='OPEN';delete t.completedAt;delete t.completedBy;});}
    h.version++;env.changed();return {version:h.version};
  }
  async function operation(operation:string,input:Row):Promise<Row|undefined> {
    if(operation==='proposalAcceptance'&&input.programStatusOnly===true){
      const programs=(env.plans.get(input.accountId)?.options??[]).flatMap(option=>{
        const p=current(input.accountId,option.id);
        return p?programStatus(p):[];
      });
      return {version:0,proposal:null,programs};
    }
    if(operation==='proposalAcceptance')return {...summary(input.accountId,input.optionId),timezone:(await env.settings()).timezone};
    if(operation==='proposalAcceptanceHistory')return {proposals:state.proposals.filter(p=>p.snapshot.accountId===input.accountId&&p.optionId===input.optionId).map(describe).reverse()};
    if(operation==='publishProposalAcceptance')return publish(input);
    if(operation==='revokeProposalAcceptance'){
      const p=current(input.accountId,input.optionId);
      if(!p||input.version!==p.snapshot.version)throw new Error('Refresh the proposal.');
      if(p.signatures.length&&env.isAdministrator&&!await env.isAdministrator())throw new Error('An administrator must withdraw a proposal after signing starts.');
      p.snapshot.revokedAt=now();env.changed();return summary(input.accountId,input.optionId);
    }
    if(operation==='sendProposalInvitation')throw new Error('Local preview: no email is sent. Use Client experience above to open the saved signer link.');
    if(operation==='proposalAcceptanceDocument'){
      const p=state.proposals.find(p=>p.snapshot.id===input.proposalId&&p.snapshot.accountId===input.accountId&&p.optionId===input.optionId);
      if(!p||input.recordId&&!p.files[input.recordId])throw new Error('Retained proposal not found.');
      if(input.paperPacketId){
        if(!p.packets?.some(v=>v.id===input.paperPacketId)||!p.files[input.paperPacketId])throw new Error('Choose a retained paper packet for this proposal.');
        return {url:pdfUrl(p.files[input.paperPacketId])};
      }
      return {url:pdfUrl(input.recordId?p.files[input.recordId]:p.original)};
    }
    if(['paperProposalContext','preparePaperProposal','verifyPaperProposal'].includes(operation))return paper(operation,input);
    if(operation==='bindingEvidenceDocument'){
      if(input.intent==='APPLICATION'){
        const ctx=await bindingContext(input);
        const app=ctx.proposals.find(v=>v.id===input.proposalId&&v.ready)?.applicationRecordId;
        const file=app&&state.proposals.find(p=>p.snapshot.id===input.proposalId&&p.snapshot.accountId===input.accountId)?.files[app];
        if(!file)throw new Error('Choose a signed application for this policy.');
        return {url:pdfUrl(file)};
      }
      const b=state.bindings[input.quoteId]?.binding;
      const d=input.intent==='REQUEST'?b?.requestDocument:b?.confirmationDocument;
      const file=d&&state.proposals.find(p=>p.snapshot.id===b?.proposalId&&p.snapshot.accountId===input.accountId)?.files[d.archive.key];
      if(!file)throw new Error('Choose retained evidence for this policy.');
      return {url:pdfUrl(file)};
    }
    if(operation==='bindingWorkflow')return bindingContext(input);
    if(['recordBindingRequest','recordCarrierConfirmation'].includes(operation))return recordBinding(operation,input);
    if(operation==='policyHandoffs'){const settings=await env.settings(),at=now();return {handoffs:clone(state.handoffs.filter(h=>h.accountId===input.accountId).map(h=>handoffView(policyFacts(h),h.version,at,settings))),actorId:'rep',administrator:true,canApprovePolicyNumber:true};}
    if(operation==='updatePolicyHandoff')return updateHandoff(input);
    if(operation==='handoffResources')return {
      checkedAt:now(),
      policies:state.handoffs.filter(h=>h.accountId===input.accountId).map(h=>({
        policyId:h.policyId, documents:[],
        invoices:invoicesForPolicy({id:h.policyId,accountId:h.accountId,quoteId:h.quoteId},env.rows('Invoice') as (Row & BillingRow)[]??[],env.rows('InvoiceLine')??[])
          .map(i=>({id:i.id, number:i.number, status:invoiceDisplayStatus(i), dueAt:i.dueAt, shared:false})),
      })),
    };
    if(operation==='packageProgress') {
      const plan=env.plans.get(input.accountId);
      const option=plan?.options.find(o=>o.id===(input.optionId||plan.selectedOptionId));
      if(!plan||!option)throw new Error('Choose a current package on this account.');
      const selected=plan.selectedOptionId===option.id;
      const p=state.proposals.filter(p=>p.snapshot.accountId===input.accountId&&
        (p.optionId===option.id||p.alternatives?.some(a=>a.id===option.id))).at(-1);
      const authorized=p&&selected&&readiness(p).authorizedToRequestBinding;
      const ids=authorized?selectedIds(p):packageForTracking(plan,option).quoteIds;
      return {name:option.name,selected,checkedAt:now(),items:ids.map(id=>{
        const q=env.rows('Quote').find(q=>q.accountId===input.accountId&&q.id===id);
        const policy=env.rows('Policy').find(v=>v.accountId===input.accountId&&v.quoteId===id);
        const h=state.handoffs.find(h=>h.policyId===policy?.id&&h.accountId===input.accountId);
        const b=state.bindings[id]?.binding;
        const item={quoteId:id,carrierName:env.rows('Carrier').find(c=>c.id===q?.carrierId)?.name,lines:q?.lines??[],optional:!option.quoteIds.includes(id)};
        if(policy){
          const outstanding=h && policyFacts(h).tasks.filter(t=>t.status!=='DONE').length;
          const problem=h?.policyNumberChange?.status==='PENDING'?'Final policy number awaiting review.':
            h?.discrepancy&&!h.discrepancy.resolvedAt?'Resolve the open policy discrepancy.':'';
          return {...item,policyId:policy.id,policyNumber:policy.policyNumber,outstanding,
            stage:outstanding===0&&!problem?'COMPLETE':'HANDOFF',
            detail:problem||(h?String(outstanding)+' outstanding handoff task'+(outstanding===1?'':'s')+'.':'Review issuance, delivery and billing.')};
        }
        if(!q||q.status==='BOUND')return {...item,stage:'REVIEW',detail:'Review the quote and matching policy record.'};
        if(!p||!selected||!bindingReady(p,b).authorizedToRequestBinding||!selectedIds(p).includes(id))return {...item,stage:'AUTHORIZATION',detail:'Review the current client selection and authorization.'};
        if(!b||b.proposalId!==p.snapshot.id)return {...item,stage:'REQUEST',detail:'Client authorization complete. Send the carrier request and confirm it was sent.'};
        if(b.state==='CONFIRMED')return {...item,stage:'POLICY',detail:'Carrier confirmation recorded. Continue to the policy record.'};
        return {...item,stage:'CONFIRMATION',detail:'Request recorded. Await carrier confirmation.',followUpAt:b.followUpAt};
      })};
    }
    return undefined;
  }
  return {state,pendingSetups,adoptPolicy:(input:Row)=>serial(()=>adoptPolicy(input)),previewInvitation:(input:Row)=>serial(()=>previewInvitation(input)),operation:(name:string,input:Row={})=>serial(()=>operation(name,input)),clientRequest:(token:string,input:Row)=>serial(()=>clientRequest(token,input)),bindPolicy:(input:Row)=>serial(()=>bindPolicy(input)),reviewNumber:(input:Row)=>serial(()=>reviewNumber(input)),list:()=>state.proposals.map(p=>({...describe(p),accountName:p.accountName,packageName:p.packageName,optionId:p.optionId,links:links(p),readiness:readiness(p),policyCount:env.rows('Policy').filter(q=>q.accountId===p.snapshot.accountId&&selectedIds(p).includes(q.quoteId)).length,selectedCount:selectedIds(p).length,outstanding:state.handoffs.filter(h=>h.accountId===p.snapshot.accountId&&selectedIds(p).includes(h.quoteId)).reduce((n,h)=>n+policyFacts(h).tasks.filter(t=>t.status!=='DONE').length,0)})),download:(id:string,recordId?:string)=>{const p=state.proposals.find(p=>p.snapshot.id===id);if(!p||recordId&&!p.files[recordId])throw new Error('Retained document not found.');return pdfUrl(recordId?p.files[recordId]:p.original);}};
}
