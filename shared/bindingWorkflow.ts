import type {AttachedEvidence} from './documentEvidence';
export interface BindingRecord {
  accountId: string; quoteId: string; proposalId: string; proposalVersion: number; sourceFingerprint: string;
  state: 'REQUESTED' | 'CONFIRMED'; requestedAt: string; requestedBy: string; requestEvidence: string;
  signedApplication?:AttachedEvidence;
  requestDocument?:AttachedEvidence;confirmationDocument?:AttachedEvidence;
  carrierDeadlineAt?: string;
  followUpAt: string; requirementsReviewed: true;
  confirmedAt?: string; confirmedBy?: string; confirmationEvidence?: string; effectiveAt?: string;
}
export interface BindingContext {
  version: number; binding: BindingRecord | null;
  history?: { version:number; replacedAt:string; proposalVersion:number; requestPdf:boolean; confirmationPdf:boolean }[];
  timing?: {withinHours:boolean;beforeCutoff:boolean;cutoff:string;provisional:boolean;nextStaffedAt:string;urgentReview:boolean;staffedAfterHours:false;timezone:string};
  proposals: { applicationRequired?:boolean; applicationRecordId?:string; applicationSignedAt?:string; applicationSigner?:string; id: string; reference: string; version: number; ready: boolean; problems: string[]; effectiveAt: string; requestedTimezone?: string }[];
}

/** Link an attested send to its exact signed terms without inventing a carrier reference. */
export function sentRequestReference(reference:string, version:number, quoteId:string, at:string) {
  return `Sent request recorded · ${reference} v${version} · Quote ${quoteId} · ${at}`;
}

/** A verified return must be a separate inbound PDF for this policy, never an
 * outbound form, carrier quote, broker agreement or another quote's evidence.
 * Staff must still check the signatures and terms inside the document. */
export function eligibleApplicationReturn(d:{
  category?:string|null; brokerFeeAgreementId?:string|null; quoteId?:string|null;
  quoteIds?:readonly (string|null)[]|null; policyId?:string|null; policyIds?:readonly (string|null)[]|null;
}, quoteId:string){
  const ids=[d.quoteId,...(d.quoteIds??[])].filter(Boolean);
  return (!d.category||d.category==='OTHER') && !d.brokerFeeAgreementId && !d.policyId && !d.policyIds?.some(Boolean) &&
    ids.every(id=>id===quoteId);
}
export function distinctApplicationReturn(forms:readonly {documentId:string;sha256:string}[],documentId:string,sha256:string){
  return !forms.some(f=>f.documentId===documentId || f.sha256===sha256);
}
