import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { authorizedQuoteTerms } from '../../../../shared/quoteAuthorization';
import type { PublishedProposal } from '../../../../shared/proposalClient';
import { db, get, hash, type Write, type Row } from '../communications/store';
export const proposalKey = (id: string) => `proposal:${id}`;
const s3 = new S3Client();
export function materialQuote(q: Record<string, unknown>) { return JSON.stringify({ terms: authorizedQuoteTerms(q), offerExpiresAt: q.offerExpiresAt ?? null }); }
export function materialFingerprint(terms: Record<string, string>) { return hash(JSON.stringify(Object.entries(terms).sort(([a], [b]) => a.localeCompare(b)))); }
export async function currentProposal(proposal: Row<PublishedProposal>, observeQuote?: (id: string, quote: Record<string, unknown>) => void) {
  const p = proposal.data, checks: Write[] = [], terms: Record<string, string> = {};
  if (await get(`deleted-account:${p.snapshot.accountId}`)) throw new Error('This proposal is no longer available.');
  if (!process.env.QUOTE_TABLE) throw new Error('Proposal verification is unavailable.');
  for (const id of Object.keys(p.materialTerms)) {
    const q = (await db.send(new GetCommand({ TableName: process.env.QUOTE_TABLE, Key: { id }, ConsistentRead: true }))).Item;
    if (!q || q.accountId !== p.snapshot.accountId || !['QUOTED','PRESENTED','BOUND'].includes(String(q.status)) || q.coverageReviewRequired) throw new Error('The carrier terms changed. Request an updated proposal.');
    observeQuote?.(id, q);
    terms[id] = materialQuote(q);
    checks.push({ ConditionCheck: { TableName: process.env.QUOTE_TABLE, Key: { id }, ConditionExpression: 'updatedAt = :at', ExpressionAttributeValues: { ':at': q.updatedAt } } });
  }
  return { fingerprint: materialFingerprint(terms), checks };
}
export async function writeProposalPdf(key: string, bytes: Uint8Array) {
  if (!key.startsWith('proposals/') || !process.env.DOCUMENT_BUCKET) throw new Error('Proposal document storage is unavailable.');
  await s3.send(new PutObjectCommand({ Bucket: process.env.DOCUMENT_BUCKET, Key: key, Body: bytes, ContentType: 'application/pdf', IfNoneMatch: '*' }));
}
export async function proposalDownload(key: string,inline=false) {
  if (!key.startsWith('proposals/') || !process.env.DOCUMENT_BUCKET) throw new Error('Proposal document storage is unavailable.');
  return getSignedUrl(s3, new GetObjectCommand({ Bucket: process.env.DOCUMENT_BUCKET, Key: key, ResponseContentDisposition: inline?'inline':'attachment' }), { expiresIn: 120 });
}
export async function proposalPdfBytes(key: string) {
  if (!key.startsWith('proposals/') || !process.env.DOCUMENT_BUCKET) throw new Error('Proposal document storage is unavailable.');
  const result = await s3.send(new GetObjectCommand({ Bucket: process.env.DOCUMENT_BUCKET, Key: key }));
  if (!result.Body) throw new Error('The frozen proposal document is unavailable.');
  return result.Body.transformToByteArray();
}
