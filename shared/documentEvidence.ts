export const MAX_EVIDENCE_PDF_BYTES = 20 * 1024 * 1024;
/** Private, account-scoped evidence. Downloads require a fresh authorization check. */
export interface ArchivedEvidence {
 key:string;sha256:string;sizeBytes:number;sourceKey:string;sourceETag:string;sourceVersionId?:string;archivedAt:string;
}
export interface AttachedEvidence {documentId:string;documentName:string;documentVersion:string;archive:ArchivedEvidence;}
