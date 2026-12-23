import {PAUSED_MESSAGE, DECLINED_MESSAGE, type ProgramDecline, type RemovalRequest} from './proposalProgram';
import type {ProposalSignature} from './proposalSignature';
import { agencyInstant } from './salesWorkflowCalendar';
import { DEFAULT_SALES_WORKFLOW_SETTINGS } from './salesWorkflowSettings';
import { validCalendarDate } from './renewalPolicy';

/** Agency-approved wording. These are separate documents and separate signature intents. */
export const ACCEPTANCE_WORDING_VERSION = '2026-12-01';
export const PROGRAM_WORDING_VERSION = '2026-12-22-program';
export const POLICY_ELECTION_WORDING_VERSION = '2026-12-23-policy-elections';

/** Freeze the rep's selection rules alongside the exact wording used for both signatures. */
export function proposalSigningRules(program?: {removableQuoteIds: string[]}) {
  if (!program) return {wordingVersion: ACCEPTANCE_WORDING_VERSION};
  return {
    singleProgram: true,
    declinableQuoteIds: [...program.removableQuoteIds].sort(),
    wordingVersion: program.removableQuoteIds.length ? POLICY_ELECTION_WORDING_VERSION : PROGRAM_WORDING_VERSION,
  };
}
export function proposalAcknowledgmentText(input:{association:string;singleProgram?:boolean;declinableQuoteIds?:string[]},description:string) {
  return `I am authorized to act for ${input.association} in reviewing this insurance proposal.

I have reviewed ${description}, and ${input.singleProgram && input.declinableQuoteIds?.length ? `the proposed program. My responses accurately identify the policies I am requesting and any I have declined. The total for my selections excludes declined policies. I understand that other changes require a revised proposal and fresh signatures.` : input.singleProgram ? `the complete program and total shown below. I understand that changes require a revised proposal and fresh signatures. I am acknowledging this version as presented.` : `the decision summary shown below. The summary accurately records my package selection, optional coverage selections and declinations, and any questions or requested changes.

An unanswered coverage option remains undecided. A request for additional coverage does not mean that coverage has been quoted or secured.`}

I understand that this proposal summarizes quoted terms. The applicable policies, endorsements, exclusions, and conditions determine coverage.

My signature acknowledges this proposal and the decisions recorded here. It does not authorize a binding request or establish insurance coverage.`;
}

export function acceptanceWording(input: { singleProgram?: boolean; declinableQuoteIds?: string[]; association: string; reference: string; version: number; date: string; agency: string }) {
  const proposal = `proposal ${input.reference}, version ${input.version}`;
  return {
    acknowledgment: proposalAcknowledgmentText(input, `${proposal}, dated ${input.date}`),
    electronicConsent: `I choose to review and sign the proposal acknowledgment and, if I separately authorize it, the binding request electronically. This consent applies to these documents and their signed copies for proposal ${input.reference}.

I can access the documents displayed here and download or print PDF copies. I understand that entering my name and selecting a clearly labeled signing button expresses my intent to sign that document electronically. Verifying my email address alone does not sign a document.

I may request paper copies, update my email address, or withdraw consent for future electronic records by contacting insurance@ProtectMyHOA.com or 508-233-2261. Withdrawal does not undo documents already signed or cancel insurance coverage.

Paper copies are free. To sign on paper, contact the agency for the same proposal version and signing documents. Return the signed documents for agency verification under the same signer rules. Withdrawal applies to future electronic records; contact the agency to arrange paper delivery and signing.

To use this service, I need access to my email, an internet-connected device with a supported browser, and the ability to open and retain PDF documents.

I consent to electronic records and signatures for the documents described above.`,
    bindingAuthorization: `I am authorized to request insurance coverage for ${input.association}.

I authorize ${input.agency} to request binding of the specific coverage and terms shown in the binding summary for ${proposal}, with the requested effective date and time shown there.

This authorization applies only to those terms. It does not authorize materially different coverage, pricing, deductibles, or effective dates without further approval from an authorized association representative.

I understand that this request does not itself establish coverage or guarantee the requested effective date. Coverage remains subject to applicable carrier requirements and confirmation of binding.

I intend my electronic signature to authorize the agency to request binding on the terms shown.`,
  };
}
export type CoverageElection = 'SELECT' | 'DECLINE' | 'UNDECIDED' | 'REQUEST_QUOTE';
export interface AcceptanceOption { id: string; label: string; details?: string; quoted: boolean; quoteId?: string }
export interface ProposalDecision { packageId: string; elections: { optionId: string; choice: CoverageElection }[]; questions: string }
export interface ProposalSigner { id: string; name: string; email: string; authorityBasis: string; required: boolean }
export interface ProposalAcceptanceSnapshot {
  singleProgram?: boolean;
  /** Absent on issued versions that required the full program. */
  declinableQuoteIds?: string[];
  removalRequest?: RemovalRequest;
  programDecline?: ProgramDecline;
  id: string; reference: string; version: number; accountId: string; sourceFingerprint: string;
  createdAt: string; expiresAt: string; offerExpiresAt: string; wordingVersion: string; revokedAt?: string; packageIds: string[];
  options: AcceptanceOption[]; signers: ProposalSigner[]; requestedEffectiveAt: string; requestedTimezone?: string;
}
export interface ProposalSignedRecord {
  proposalId: string; proposalVersion: number; sourceFingerprint: string; signerId: string;
  intent: 'ACKNOWLEDGMENT' | 'BINDING_AUTHORIZATION'; decision: ProposalDecision;
  signedAt: string; name: string; title: string; authorityConfirmed: boolean;
  signature?: ProposalSignature;
  audit?: {schemaVersion:'1';recordId:string;documentSha256:string;recordSha256:string;documentAccessedAt?:string;signatureAdoptedAt:string;requestId?:string;clientUserAgent?:string;previousRecordId?:string};
  paperEvidence?: {packetId:string;sourceDocumentId:string;sourceSha256:string;verifiedBy:string;verificationEvidence:string};
  method: 'EMAIL_CODE' | 'PAPER_VERIFIED'; verifiedAt: string; electronicConsentAt?: string; wordingVersion: string;
}
/** A seven-day maximum, capped by the earliest quoted offer's end-of-day in the reviewed agency timezone. */
export function acceptanceExpiry(createdAt: string, offerDates: readonly string[], timezone = DEFAULT_SALES_WORKFLOW_SETTINGS.timezone): string {
  const start = Date.parse(createdAt);
  if (!Number.isFinite(start)) throw new Error('Choose a valid proposal creation time.');
  let end = start + 7 * 86400000;
  for (const date of offerDates) {
    if (!validCalendarDate(date)) throw new Error('Review the offer expiration dates.');
    const tomorrow = new Date(Date.parse(`${date}T12:00:00Z`) + 86400000).toISOString().slice(0, 10);
    end = Math.min(end, Date.parse(agencyInstant(tomorrow, '00:00', {...DEFAULT_SALES_WORKFLOW_SETTINGS,timezone})));
  }
  if (end <= start) throw new Error('Obtain current carrier terms before requesting client acceptance.');
  return new Date(end).toISOString();
}
export function parseProposalDecision(value: unknown, snapshot: Pick<ProposalAcceptanceSnapshot, 'packageIds' | 'options' | 'singleProgram' | 'declinableQuoteIds' | 'removalRequest'>): ProposalDecision {
  if (!value || typeof value !== 'object') throw new Error('Review the proposal decisions.');
  const raw = value as Record<string, unknown>;
  if (typeof raw.packageId !== 'string' || !snapshot.packageIds.includes(raw.packageId)) throw new Error('Choose a proposal package.');
  if (typeof raw.questions !== 'string' || raw.questions.length > 4000) throw new Error('Use up to 4,000 characters for questions or changes.');
  if (!Array.isArray(raw.elections) || raw.elections.length !== snapshot.options.length) throw new Error('Record every optional coverage decision, including undecided items.');
  const seen = new Set<string>();
  const elections = raw.elections.map(value => {
    if (!value || typeof value !== 'object') throw new Error('Review each coverage decision.');
    const r = value as Record<string, unknown>, option = snapshot.options.find(o => o.id === r.optionId);
    if (!option || typeof r.choice !== 'string' || seen.has(option.id) || !['SELECT','DECLINE','UNDECIDED','REQUEST_QUOTE'].includes(String(r.choice))) throw new Error('Review each coverage decision.');
    if (r.choice === 'SELECT' && !option.quoted) throw new Error('Unquoted coverage can be requested, but cannot be selected as quoted coverage.');
    seen.add(option.id); return { optionId: option.id, choice: r.choice as CoverageElection };
  }).sort((a, b) => a.optionId.localeCompare(b.optionId));
  if(snapshot.removalRequest)throw new Error(PAUSED_MESSAGE);
  if (snapshot.singleProgram && (snapshot.packageIds.length !== 1 || raw.questions.trim() || elections.some(e => {
    if (e.choice === 'SELECT') return false;
    const option = snapshot.options.find(o => o.id === e.optionId)!;
    return e.choice !== 'DECLINE' || !option.quoted || !snapshot.declinableQuoteIds?.includes(option.quoteId ?? option.id);
  }))) throw new Error(snapshot.declinableQuoteIds
    ? 'Only marked policies can be declined. Review each response before signing.'
    : 'Sign the full program as presented or request a revised proposal before signing.');
  return { packageId: raw.packageId, elections, questions: raw.questions.trim() };
}
/** Domain validation only. Public endpoints must separately authenticate the signer and persist atomically. */
export function assertAcceptanceCurrent(snapshot: ProposalAcceptanceSnapshot, sourceFingerprint: string, now: string, allowPausedRead=false) {
  if(snapshot.programDecline&&!allowPausedRead)throw new Error(DECLINED_MESSAGE);
  if(snapshot.removalRequest&&!allowPausedRead)throw new Error(PAUSED_MESSAGE);
  if (snapshot.revokedAt || snapshot.sourceFingerprint !== sourceFingerprint) throw new Error('The proposal changed or was withdrawn. Request the current version.');
  const instant = Date.parse(now), expiry = Date.parse(snapshot.expiresAt), created = Date.parse(snapshot.createdAt);
  if (![instant, expiry, created].every(Number.isFinite) || instant < created || instant >= expiry) throw new Error('The proposal link has expired or is not yet valid. Request a reviewed renewal.');
}
/** Acknowledgment is never treated as authorization, and authorization never means coverage is bound. */
/** Compare completed authorizations without exposing individual elections to the other signers. */
export function signerChoicesDiffer(snapshot:ProposalAcceptanceSnapshot, records:readonly ProposalSignedRecord[]) {
  const votes=records.filter(r=>r.intent==='BINDING_AUTHORIZATION'&&r.proposalId===snapshot.id&&
    r.proposalVersion===snapshot.version&&snapshot.signers.some(s=>s.required&&s.id===r.signerId));
  if(votes.length<2)return false;
  try{return new Set(votes.map(v=>JSON.stringify(parseProposalDecision(v.decision,snapshot)))).size>1;}
  catch{return true;}
}

export function acceptanceReadiness(snapshot: ProposalAcceptanceSnapshot, records: readonly ProposalSignedRecord[], currentFingerprint: string, now: string, audience:'STAFF'|'SIGNER'='STAFF') {
  const problems: string[] = [];
  if(snapshot.programDecline)problems.push(DECLINED_MESSAGE);
  if(snapshot.removalRequest)problems.push(PAUSED_MESSAGE);
  // Link expiry prevents new signatures; it does not undo existing signatures.
  // Carrier offer validity and material terms still govern the binding request.
  if (snapshot.revokedAt || snapshot.sourceFingerprint !== currentFingerprint) problems.push('The proposal changed or was withdrawn. Request the current version.');
  if (!Number.isFinite(Date.parse(snapshot.offerExpiresAt)) || !Number.isFinite(Date.parse(now)) || Date.parse(now) >= Date.parse(snapshot.offerExpiresAt)) problems.push('Obtain current carrier terms before requesting binding.');
  const required = snapshot.signers.filter(s => s.required);
  if (!required.length || new Set(snapshot.signers.map(s => s.id)).size !== snapshot.signers.length) problems.push('Confirm the required signers.');
  const current = records.filter(r => r.proposalId === snapshot.id && r.proposalVersion === snapshot.version && r.sourceFingerprint === snapshot.sourceFingerprint && r.authorityConfirmed && r.name.trim() && r.title.trim() && r.wordingVersion === snapshot.wordingVersion && Number.isFinite(Date.parse(r.verifiedAt)) && Date.parse(r.verifiedAt) <= Date.parse(now) && (r.method === 'PAPER_VERIFIED' || r.method === 'EMAIL_CODE' && Date.parse(r.verifiedAt) <= Date.parse(r.signedAt) && !!r.electronicConsentAt && Date.parse(r.electronicConsentAt) <= Date.parse(r.signedAt)) && Date.parse(r.signedAt) >= Date.parse(snapshot.createdAt) && Date.parse(r.signedAt) < Date.parse(snapshot.expiresAt) && Date.parse(r.signedAt) <= Date.parse(now));
  const acknowledged = required.length > 0 && required.every(s => current.some(r => r.signerId === s.id && r.intent === 'ACKNOWLEDGMENT'));
  let decisions: string | undefined;
  for (const signer of required) {
    const acks = current.filter(r => r.signerId === signer.id && r.intent === 'ACKNOWLEDGMENT');
    const authorizations = current.filter(r => r.signerId === signer.id && r.intent === 'BINDING_AUTHORIZATION');
    if (acks.length !== 1 || authorizations.length !== 1) { problems.push(audience==='SIGNER'?'Each required signer must acknowledge and authorize separately.':`${signer.name}: separate acknowledgment and binding authorization required.`); continue; }
    try {
      const ack = parseProposalDecision(acks[0].decision, snapshot), authorization = parseProposalDecision(authorizations[0].decision, snapshot);
      const key = JSON.stringify(authorization);
      if (key !== JSON.stringify(ack) || (decisions && decisions !== key)) problems.push('Signer decisions differ. Resolve the changes and obtain approval on one version.');
      decisions = key;
      if (authorization.questions || authorization.elections.some(e => ['UNDECIDED', 'REQUEST_QUOTE'].includes(e.choice))) problems.push('Resolve questions and undecided or requested coverages before requesting binding.');
      if (Date.parse(authorizations[0].signedAt) < Date.parse(acks[0].signedAt)) problems.push('Binding authorization must follow acknowledgment.');
    } catch (error) { problems.push((error as Error).message); }
  }
  if (!Number.isFinite(Date.parse(snapshot.requestedEffectiveAt)) || !/(Z|[+-]\d{2}:\d{2})$/.test(snapshot.requestedEffectiveAt)) problems.push('Record the requested effective date, time and timezone.');
  return { acknowledged, authorizedToRequestBinding: problems.length === 0, coverageBound: false as const, problems: [...new Set(problems)] };
}
