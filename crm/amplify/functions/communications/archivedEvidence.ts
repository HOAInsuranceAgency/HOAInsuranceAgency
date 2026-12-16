import { MAX_EVIDENCE_PDF_BYTES } from '../../../../shared/documentEvidence';
import {createHash} from 'node:crypto';
import {GetObjectCommand,PutObjectCommand,S3Client} from '@aws-sdk/client-s3';
import {getSignedUrl} from '@aws-sdk/s3-request-presigner';
const s3=new S3Client();
import type {ArchivedEvidence} from '../../../../shared/documentEvidence';
export type {ArchivedEvidence} from '../../../../shared/documentEvidence';
export async function readEvidencePdf(key:string){
 if(!process.env.DOCUMENT_BUCKET)throw new Error('Document storage is unavailable.');
 const result=await s3.send(new GetObjectCommand({Bucket:process.env.DOCUMENT_BUCKET,Key:key}));
 if(!result.Body||!result.ContentLength||result.ContentLength>MAX_EVIDENCE_PDF_BYTES||!result.ETag)throw new Error('Choose a complete PDF no larger than 20 MB.');
 const bytes=await result.Body.transformToByteArray();
 if(bytes.length!==result.ContentLength||!Buffer.from(bytes.subarray(0,1024)).includes(Buffer.from('%PDF-')))throw new Error('The source is not a complete PDF.');
 return {bytes,sha256:createHash('sha256').update(bytes).digest('hex'),etag:result.ETag,versionId:result.VersionId};
}
export async function archiveEvidence(accountId:string,purpose:'quote'|'carrier'|'paper',sourceKey:string,source:Awaited<ReturnType<typeof readEvidencePdf>>):Promise<ArchivedEvidence>{
 if(!/^[a-zA-Z0-9_-]{1,100}$/.test(accountId))throw new Error('Choose an account.');
 const key=`private-evidence/${accountId}/${purpose}/${source.sha256}.pdf`;
 try{await s3.send(new PutObjectCommand({Bucket:process.env.DOCUMENT_BUCKET,Key:key,Body:source.bytes,ContentType:'application/pdf',IfNoneMatch:'*'}));}
 catch(error){if((error as {$metadata?:{httpStatusCode?:number}}).$metadata?.httpStatusCode!==412)throw error;const existing=await readEvidencePdf(key);if(existing.sha256!==source.sha256)throw new Error('The retained evidence could not be verified.');}
 return {key,sha256:source.sha256,sizeBytes:source.bytes.length,sourceKey,sourceETag:source.etag,...(source.versionId?{sourceVersionId:source.versionId}:{}),archivedAt:new Date().toISOString()};
}
export async function archivedEvidenceDownload(accountId:string,evidence:ArchivedEvidence){
 if(!new RegExp(`^private-evidence/${accountId}/(quote|paper|carrier)/[a-f0-9]{64}\\.pdf$`).test(evidence.key))throw new Error('The retained evidence is unavailable.');
 return getSignedUrl(s3,new GetObjectCommand({Bucket:process.env.DOCUMENT_BUCKET,Key:evidence.key,ResponseContentDisposition:'attachment'}),{expiresIn:120});
}
