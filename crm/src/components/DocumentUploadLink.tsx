import "./DocumentUploadLink.css";
import { useEffect, useRef, useState } from 'react';
import { communicationRequest as request } from '../lib/communications';
import { useAsyncResource } from '../lib/useAsyncResource';
import { useAccountPermissions } from './AccountPermissions';
import { SaveStatus, useSaveStatus } from './SaveStatus';
import { Button } from './ui/Button';
import { Input } from './ui/Input';
import { useLiveUpdateBlock } from '../lib/useLiveUpdates';

export default function DocumentUploadLink({ accountId }: { accountId: string }) {
  const resource = useAsyncResource(() => request('documentUploadLink', { accountId }), [accountId], { initialData: null, errorMessage: 'Could not load the document upload link.', clearDataOnError: () => true, live: true });
  const status = useSaveStatus(), permissions = useAccountPermissions(), pending = useRef(false);
  const [copyMessage, setCopyMessage] = useState(''), [copyError, setCopyError] = useState('');
  useLiveUpdateBlock(status.busy);
  const portal = resource.data?.portal;
  const [now, setNow] = useState(Date.now);
  const expiresAt = portal ? Date.parse(portal.expiresAt) : NaN;
  useEffect(() => {
    const remaining = expiresAt - Date.now();
    if (!Number.isFinite(remaining) || remaining <= 0) return;
    // Long-lived links exceed the browser timer limit; recheck without a network read.
    const timer = window.setTimeout(() => { setNow(Date.now()); setCopyMessage(''); }, Math.min(remaining, 2_147_483_647));
    return () => window.clearTimeout(timer);
  }, [expiresAt, now]);
  useEffect(() => { setCopyMessage(''); setCopyError(''); }, [accountId, portal?.url, portal?.expiresAt]);
  const usable = portal?.url && !portal.revoked && !portal.full && expiresAt > Date.now() && !resource.loading && !resource.error && !resource.refreshError;
  async function renew() {
    if (pending.current || !permissions.edit || !resource.data || resource.loading || resource.error || resource.refreshError) return;
    pending.current = true; setCopyMessage(''); setCopyError('');
    try { await status.run(async () => {
      const result = await request('renewDocumentUploadLink', { accountId, portalId: portal?.id ?? null, version: resource.data!.version }, true);
      resource.setData(result);
    }, { savedMessage: 'Upload link is ready. No email was sent.', errorMessage: 'Could not renew the upload link. Refresh and try again.' }); }
    finally { pending.current = false; }
  }
  async function copy() {
    if (!usable || !portal?.url) return;
    setCopyMessage(''); setCopyError('');
    if (expiresAt <= Date.now()) { setNow(Date.now()); setCopyError('This link has expired. Renew it before copying.'); return; }
    try { await navigator.clipboard.writeText(portal.url); setCopyMessage('Document upload link copied.'); }
    catch { setCopyError('Copy is unavailable. Select and copy the link below.'); }
  }
  return <section className="card document-upload-link" aria-label="Client document upload link"><h3>Client document upload link</h3>
    {!resource.loaded && <p role="status">Loading upload link…</p>}
    {resource.error && <p role="alert">{resource.error} <Button variant="link" onClick={() => void resource.refetch()}>Retry upload link</Button></p>}
    {resource.refreshError && <p role="alert">Upload link details could not refresh. <Button variant="link" disabled={resource.loading || resource.refreshing} onClick={() => void resource.refetch()}>Retry upload link</Button></p>}
    {resource.data && <>
      <p className="muted small document-upload-expiry">{portal ? `${portal.revoked ? 'Revoked' : expiresAt <= Date.now() ? 'Expired' : portal.full ? 'Upload limit reached; expires' : 'Expires'}: ${new Date(portal.expiresAt).toLocaleString()}` : 'No document upload link has been created.'}</p>
      <div className="inline-actions"><Button variant="secondary" disabled={!usable || status.busy} onClick={() => void copy()}>Copy document upload link</Button>
        {permissions.edit && <Button variant="secondary" disabled={status.busy || resource.loading || !!resource.error || !!resource.refreshError || (!!portal?.full && !portal.revoked)} onClick={() => void renew()}>{!portal || portal.revoked ? 'Create upload link' : 'Renew for 60 days'}</Button>}
        {(resource.error || status.status.state === 'error') && <Button variant="link" onClick={() => void resource.refetch()}>Refresh link details</Button>}
      </div>
      <details className="document-upload-help"><summary>About link renewal</summary><p className="muted small">Renewing keeps the existing link and documents. It does not send a message. A revoked link is replaced with a new one.</p></details>
    </>}
    <SaveStatus {...status.status} />
    {copyMessage && <p role="status">{copyMessage}</p>}
    {copyError && <><p role="alert">{copyError}</p><label className="field">Document upload URL<Input readOnly value={usable ? portal?.url ?? '' : ''} onFocus={e => e.target.select()} /></label></>}
  </section>;
}
