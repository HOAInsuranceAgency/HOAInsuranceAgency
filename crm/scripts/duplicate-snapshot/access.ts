import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { directory } from './private';

// An unguessable capability lives only in the Windows user's private directory.
// The fragment is stripped before the router starts. No secret enters a URL sent to the server.
export function access(testing: boolean, host: string, working: string) {
  const opener = randomBytes(32).toString('hex'),
    session = randomBytes(32).toString('hex');
  const cookie = 'crmSnapshot' + (testing ? 'QA' : '') + '=' + session;
  const origin = 'http://' + host;
  return {
    publish() {
      const html =
        '<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer"><title>Open local CRM</title>' +
        '<p>Opening your local CRM snapshot…</p><script>location.replace("' +
        origin +
        '/duplicate-review#access=' +
        opener +
        '")</script>';
      writeFileSync(join(testing ? working : directory, 'Open CRM.html'), html, {
        encoding: 'utf8',
        flush: true,
      });
    },
    allowed(header?: string) {
      return !!header?.split(';').some((k) => k.trim() === cookie);
    },
    unlock(key?: string) {
      return key === opener ? cookie + '; HttpOnly; SameSite=Strict; Path=/api/private-crm/' : null;
    },
  };
}
