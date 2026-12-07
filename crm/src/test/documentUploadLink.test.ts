// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({ account: vi.fn(), list: vi.fn(), get: vi.fn(), commit: vi.fn(), put: vi.fn((record, previous) => ({ record, previous })), row: vi.fn((kind, id, data, options = {}) => ({ kind, id, data, version: ((options as { previous?: { version: number } }).previous?.version ?? 0) + 1 })), audit: vi.fn((accountId, actor, action, details) => ({ accountId, actor, action, details })), modelPut: vi.fn((model, id, fields) => ({ model, id, fields })) }));
vi.mock('../../amplify/functions/communications/store', () => h);
vi.mock('../../amplify/functions/communications/data', () => ({ dataClient: async () => ({ models: { Account: { get: h.account }, UploadPortal: { list: h.list } } }) }));
vi.mock('../../amplify/functions/lead-intake/handler', () => ({ modelPut: h.modelPut }));
import { documentUploadLinkOperation } from '../../amplify/functions/communications/documentUploadLink';
afterEach(() => { vi.useRealTimers(); });
const portal = { id: 'portal-1', accountId: 'a', token: 'private-upload-token', expiresAt: '2027-01-01T00:00:00.000Z', uploadCount: 6 };
beforeEach(() => {
  vi.clearAllMocks(); vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-01T15:00:00Z'));
  process.env.SITE_BASE_URL = 'https://example.test'; process.env.UPLOAD_PORTAL_TABLE = 'portals';
  h.account.mockResolvedValue({ data: { id: 'a' } }); h.get.mockResolvedValue(undefined); h.list.mockResolvedValue({ data: [portal] }); h.commit.mockResolvedValue(undefined);
});
it('returns the exact existing link and expiration without a write', async () => {
  const result = await documentUploadLinkOperation('documentUploadLink', { accountId: 'a' }, 'rep');
  expect(result).toEqual({ version: 0, portal: { id: 'portal-1', url: 'https://example.test/documents/?t=private-upload-token', expiresAt: portal.expiresAt, expired: false, revoked: false, full: false } });
  expect(h.commit).not.toHaveBeenCalled();
});
it('reads all pages before choosing the newest nonrevoked link', async () => {
  h.list.mockResolvedValueOnce({ data: [{ ...portal, revokedAt: '2026-11-01T00:00:00Z' }], nextToken: 'page2' }).mockResolvedValueOnce({ data: [{ ...portal, id: 'portal-2' }] });
  expect((await documentUploadLinkOperation('documentUploadLink', { accountId: 'a' }, 'rep')).portal?.id).toBe('portal-2');
  expect(h.list).toHaveBeenCalledTimes(2);
});
it('extends expiration atomically without resetting counters or recording bearer tokens in audit', async () => {
  const result = await documentUploadLinkOperation('renewDocumentUploadLink', { accountId: 'a', portalId: 'portal-1', version: 0 }, 'rep');
  expect(result.version).toBe(1);
  expect(result.portal?.expiresAt).toBe('2027-01-30T15:00:00.000Z');
  const update = h.commit.mock.calls[0][0][1].Update;
  expect(update.UpdateExpression).not.toContain('uploadCount');
  expect(update.ConditionExpression).toContain('expiresAt = :previous');
  expect(update.ConditionExpression).toContain('revokedAt');
  expect(JSON.stringify(h.audit.mock.calls)).not.toContain(portal.token);
});
it('creates an upload-only link for an account without one', async () => {
  h.list.mockResolvedValue({ data: [] });
  const result = await documentUploadLinkOperation('renewDocumentUploadLink', { accountId: 'a', portalId: null, version: 0 }, 'rep');
  expect(result.portal?.url).toMatch(/^https:\/\/example.test\/documents\/\?t=[\w-]{22}$/);
  expect(h.modelPut.mock.calls[0][2]).toMatchObject({ accountId: 'a', uploadCount: 0, updatedBy: 'rep' });
});
it('does not resurrect revoked tokens', async () => {
  h.list.mockResolvedValue({ data: [{ ...portal, revokedAt: '2026-11-01T00:00:00Z' }] });
  expect((await documentUploadLinkOperation('documentUploadLink', { accountId: 'a' }, 'rep')).portal?.url).toBeNull();
  const result = await documentUploadLinkOperation('renewDocumentUploadLink', { accountId: 'a', portalId: 'portal-1', version: 0 }, 'rep');
  expect(result.portal?.url).not.toContain(portal.token);
});
it('rejects stale versions, unavailable account reads and failed portal pages', async () => {
  await expect(documentUploadLinkOperation('renewDocumentUploadLink', { accountId: 'a', portalId: 'portal-1', version: 1 }, 'rep')).rejects.toThrow('changed');
  h.list.mockResolvedValue({ data: [], errors: [{ message: 'Portal read failed' }] });
  await expect(documentUploadLinkOperation('documentUploadLink', { accountId: 'a' }, 'rep')).rejects.toThrow();
  h.account.mockResolvedValue({ data: null });
  await expect(documentUploadLinkOperation('documentUploadLink', { accountId: 'a' }, 'rep')).rejects.toThrow('account');
  expect(h.commit).not.toHaveBeenCalled();
});
