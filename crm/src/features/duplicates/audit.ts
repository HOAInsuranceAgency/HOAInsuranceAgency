import type { AuditPage, Call } from './model';

// Capture the newest page first. Later inserts have higher sequence numbers
// and won't duplicate or displace events while this export is in progress.
export async function auditFile(call: Call, signal: AbortSignal) {
  const parts: BlobPart[] = ['['];
  let before: number | undefined;
  do {
    signal.throwIfAborted();
    const page: AuditPage = await call<AuditPage>({ op: 'audit', export: true, before });
    signal.throwIfAborted();
    if (page.events.length) {
      if (parts.length > 1) parts.push(',');
      // Let the browser manage each batch without retaining all the parsed rows.
      parts.push(new Blob([JSON.stringify(page.events).slice(1, -1)]));
    }
    before = page.nextBefore;
  } while (before !== undefined);
  parts.push(']');
  return new Blob(parts, { type: 'application/json' });
}
