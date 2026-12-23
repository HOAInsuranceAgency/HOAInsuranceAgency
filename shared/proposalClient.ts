import type { ProposalAcceptanceSnapshot, ProposalSignedRecord, acceptanceWording } from './proposalAcceptance';
import type { PublicProposalQuote } from './frontBusinessDelivery';
import type { ProposalDesign } from './proposalDesign';
export interface ProposalAlternative { id: string; name: string; quoteIds: string[] }
export interface PublishedProposal {
  applications?: import('./carrierApplication').FrozenApplication[];
  information?: import('./proposalPreparation').ProposalInformationSnapshot;
  alternatives?: ProposalAlternative[];
  snapshot: ProposalAcceptanceSnapshot;
  accountName: string; packageName: string; optionId: string;
  quotes: PublicProposalQuote[]; optionalQuotes: PublicProposalQuote[]; design: ProposalDesign;
  wording: ReturnType<typeof acceptanceWording>; pdfKey: string;
  materialTerms: Record<string, string>;
  signatures: (ProposalSignedRecord & { id: string; pdfKey: string;pdfSha256?:string })[];
  withdrawnSignerIds: string[];
}
export interface ClientProposalView {
  reference: string; expiresAt: string; maskedEmail: string; verified: boolean;
  proposal?: { id: string; version: number; accountName: string; packageName: string; packageId: string;
    program?: import('./proposalProgram').ProgramSummary & {contact:ProposalDesign['contact'];requestedRemovals?:string[];declined?:boolean};
    upcomingApplicationCount?:number;
    applicationQuoteIds?:string[];
    applicationForms?:ReturnType<typeof import('./carrierApplication').clientApplications>['applicationForms'];
    declines?:{carrier:string;reason:string}[];
    recommendation?: import('./proposalPreparation').ProposalRecommendation;
    alternatives?: ProposalAlternative[]; quotes: PublicProposalQuote[]; optionalQuotes: PublicProposalQuote[]; options: ProposalAcceptanceSnapshot['options']; requestedEffectiveAt: string; requestedTimezone?: string;
    wording: PublishedProposal['wording']; signerName: string; requiredSigners: number;
    signatures: { id: string; intent: ProposalSignedRecord['intent']; signedAt: string; decision: ProposalSignedRecord['decision'] }[];
    acknowledged: boolean; choicesDiffer?: boolean; authorizedToRequestBinding: boolean; problems: string[]; };
}
export interface ProgramStatus {
  optionId:string;
  reference:string;
  createdAt:string;
  programDecline?:import('./proposalProgram').ProgramDecline;removalRequest?:import('./proposalProgram').RemovalRequest;
}
export interface ProposalAcceptanceContext {
  programs?:ProgramStatus[];
  timezone?: string;
  version:number;
  proposal:null|{programDecline?:import('./proposalProgram').ProgramDecline;removalRequest?:import('./proposalProgram').RemovalRequest;pendingApplications?:{signerId:string;label:string}[];applicationRecords?:ReturnType<typeof import('./carrierApplication').applicationHistory>;id:string;choicesDiffer?:boolean;reference:string;version:number;expiresAt:string;revokedAt?:string;signers:ProposalAcceptanceSnapshot['signers'];signatures:{id?:string;signerId:string;intent:ProposalSignedRecord['intent'];signedAt:string}[]};
  links?:{signerId:string;name:string;url:string}[];
}

export interface PaperProposalPacket {
 id:string;proposalId:string;signerId:string;intent:ProposalSignedRecord['intent'];decision:ProposalSignedRecord['decision'];
 createdAt:string;createdBy:string;pdfKey:string;documentSha256:string;pdfSha256:string;blankDecisions?:boolean;
}
/** Expose only the choices needed to prepare this version's second packet. */
export function paperAcknowledgments(records: PublishedProposal['signatures']) {
 return records.filter(r=>r.intent==='ACKNOWLEDGMENT').map(({signerId,decision})=>({
   signerId,
   decision: decision.questions || decision.elections.some(e=>e.choice==='UNDECIDED'||e.choice==='REQUEST_QUOTE') ? null : decision,
   authorized: records.some(r=>r.signerId===signerId && r.intent==='BINDING_AUTHORIZATION'),
 }));
}

export function assertSeparatePaperReturn(records: PublishedProposal['signatures'], sourceSha256:string) {
 if(records.some(r=>r.paperEvidence?.sourceSha256===sourceSha256))
   throw new Error('This PDF was already verified for a different signature. Upload the separately signed packet.');
}

export interface PaperProposalContext {
 singleProgram?:boolean;
 policyElections?:boolean;
  decisionLines?:{id:string;label:string}[];
 proposalId:string;reference:string;version:number;packageId:string;alternatives?:ProposalAlternative[];options:ProposalAcceptanceSnapshot['options'];signers:ProposalAcceptanceSnapshot['signers'];
 acknowledgments?: {signerId:string;decision:ProposalSignedRecord['decision'] | null;authorized:boolean}[];
 packets:Omit<PaperProposalPacket,'pdfKey'>[];canVerify:boolean;
}

import {selectedProposalQuotes} from './proposalComparison';
/** Only a verified signer who authorized the chosen policy can retrieve its separate application. */
export function signerApplications(p:PublishedProposal,signerId:string) {
  const auth=p.signatures.find(r=>r.signerId===signerId&&r.intent==='BINDING_AUTHORIZATION');
  if(!auth||!p.applications?.length)return [];
  const selected=new Set(selectedProposalQuotes(p,auth.decision).map(q=>q.id));
  return p.applications.filter(f=>selected.has(f.quoteId)&&(!f.electronic||f.electronic.signerId===signerId));
}
