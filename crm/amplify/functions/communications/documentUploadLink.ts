import { randomBytes, randomUUID } from 'node:crypto';
import { PORTAL_MAX_FILES, PORTAL_TTL_DAYS } from '../../../../shared/leadDocuments';
import { QueryCommand } from '@aws-sdk/lib-dynamodb';
import { collectCompletePages } from '../storage/pages';
import type { DocumentUploadLink } from '../../../../shared/documentUploadLink';
import { dataClient } from './data';
import { audit, commit, db, get, put, row, type Write } from './store';
import { modelPut } from '../lead-intake/handler';

type Portal = { id: string; accountId: string; token: string; expiresAt: string; revokedAt?: string | null; uploadCount?: number | null };

export async function documentUploadLinkOperation(operation: string, input: Record<string, unknown>, actor: string): Promise<DocumentUploadLink> {
  const accountId = input.accountId;
  if (typeof accountId !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(accountId)) throw new Error('Choose a valid account.');
  const client = await dataClient();
  const account = await client.models.Account.get({ id: accountId });
  if (account.errors?.length || !account.data) throw new Error('Could not load this account.');
  const site = process.env.SITE_BASE_URL;
  if (!site || new URL(site).protocol !== 'https:') throw new Error('The public document portal needs configuration.');
  const table = process.env.UPLOAD_PORTAL_TABLE, index = process.env.UPLOAD_PORTAL_ACCOUNT_INDEX;
  if (!table || !index) throw new Error('The public document portal needs configuration.');
  // Reuse the existing account-access index; never scan every agency portal.
  const portals = await collectCompletePages<Portal>(async cursor => {
    const result = await db.send(new QueryCommand({ TableName: table, IndexName: index,
      KeyConditionExpression: 'accountId = :account', ExpressionAttributeValues: { ':account': accountId },
      ExclusiveStartKey: cursor, Limit: 100 }));
    return { items: (result.Items ?? []) as Portal[], next: result.LastEvaluatedKey };
  }, { maxPages: 20, maxRows: 2000, error: () => new Error('Could not load all document links. Try again before renewing.') });
  const fence = await get(`upload-link-control:${accountId}`);
  const now = new Date().toISOString();
  const sorted = portals.filter(p => p.accountId === accountId).sort((a, b) => Number(!!a.revokedAt) - Number(!!b.revokedAt) || b.expiresAt.localeCompare(a.expiresAt) || a.id.localeCompare(b.id));
  const current = sorted[0];
  const snapshot = (p: { id: string; token: string; expiresAt: string; revokedAt?: string | null; uploadCount?: number | null }, version: number): DocumentUploadLink => ({ version, portal: {
    id: p.id, url: p.revokedAt ? null : `${site.replace(/\/$/, '')}/documents/?t=${encodeURIComponent(p.token)}`,
    expiresAt: p.expiresAt, expired: p.expiresAt <= now, revoked: !!p.revokedAt, full: (p.uploadCount ?? 0) >= PORTAL_MAX_FILES,
  } });
  if (operation === 'documentUploadLink') return current ? snapshot(current, fence?.version ?? 0) : { portal: null, version: fence?.version ?? 0 };
  if (operation !== 'renewDocumentUploadLink') throw new Error('Unknown upload link action.');
  if (!Number.isInteger(input.version) || input.version !== (fence?.version ?? 0) || (input.portalId ?? null) !== (current?.id ?? null)) throw new Error('The document link changed. Refresh before renewing.');
  if (current && !current.revokedAt && (current.uploadCount ?? 0) >= PORTAL_MAX_FILES) throw new Error('This link has reached its upload limit. Review the collected documents before arranging more uploads.');
  const expiresAt = new Date(Date.now() + PORTAL_TTL_DAYS * 86400000).toISOString();
  const control = row('UPLOAD_LINK_CONTROL', `upload-link-control:${accountId}`, { updatedBy: actor }, { previous: fence, accountId });
  const writes: Write[] = [put(control, fence)];
  if (current && !current.revokedAt) {
    const renewed = { ...current, expiresAt: current.expiresAt > expiresAt ? current.expiresAt : expiresAt };
    // Update only expiry metadata: concurrent uploads retain their counters.
    writes.push({ Update: { TableName: table, Key: { id: current.id }, UpdateExpression: 'SET expiresAt = :next, updatedAt = :now, updatedBy = :actor',
      ConditionExpression: 'accountId = :account AND expiresAt = :previous AND (attribute_not_exists(revokedAt) OR attribute_type(revokedAt, :nullType))',
      ExpressionAttributeValues: { ':next': renewed.expiresAt, ':now': now, ':actor': actor, ':account': accountId, ':previous': current.expiresAt, ':nullType': 'NULL' } } });
    writes.push(audit(accountId, actor, 'Document upload link renewed', { portalId: current.id, expiresAt: renewed.expiresAt }));
    await commit(writes);
    return snapshot(renewed, control.version);
  }
  const created = { id: randomUUID(), accountId, token: randomBytes(16).toString('base64url'), expiresAt, uploadCount: 0, updatedBy: actor };
  writes.push(modelPut('UploadPortal', created.id, created), audit(accountId, actor, 'Document upload link created', { portalId: created.id, expiresAt }));
  await commit(writes);
  return snapshot(created, control.version);
}
