import { createServer, type ServerResponse } from 'node:http';
import { readFileSync, mkdirSync, copyFileSync, existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { DatabaseSync, backup } from 'node:sqlite';
import { ReviewStore, InputError } from './store';
import { workingCopy } from '../duplicate-snapshot/workingCopy';
import { access } from '../duplicate-snapshot/access';
import type { User } from '../../src/features/duplicates/model';

const root = fileURLToPath(new URL('../../', import.meta.url));
const testing = process.argv.includes('--test-data');
const privateMode = process.argv.includes('--snapshot');
const integrated = privateMode || process.argv.includes('--crm');
const port = (privateMode ? 8816 : integrated ? 8806 : 8796) + Number(testing);
const dir = join(
  root,
  privateMode
    ? testing
      ? '.snapshot-test.local'
      : '.snapshot-app.local'
    : testing
      ? '.duplicate-tests.local'
      : '.duplicate-review.local',
);
const out = join(dir, integrated ? 'crm-dist' : 'dist');
const dbPath = join(dir, 'review.sqlite');
const host = '127.0.0.1:' + port;
const origin = 'http://' + host;
const auth = privateMode ? access(testing, host, dir) : undefined;
mkdirSync(dir, { recursive: true });
await build({
  configFile: join(
    root,
    integrated ? 'scripts/duplicate-crm/vite.config.ts' : 'scripts/duplicate-preview/vite.config.ts',
  ),
  logLevel: 'warn',
  cacheDir: join(dir, integrated ? 'crm-cache' : 'cache'),
  build: { outDir: out, emptyOutDir: true, copyPublicDir: false },
});
copyFileSync(join(root, 'public/favicon.png'), join(out, 'favicon.png'));
mkdirSync(join(out, 'fonts'), { recursive: true });
copyFileSync(
  join(root, 'public/fonts/google-sans-medium-latin.woff2'),
  join(out, 'fonts/google-sans-medium-latin.woff2'),
);
copyFileSync(join(root, 'public/logo.png'), join(out, 'logo.png'));
if (!privateMode && existsSync(dbPath)) {
  const source = new DatabaseSync(dbPath, { readOnly: true });
  try {
    await backup(source, join(dir, 'before-start-' + Date.now() + '.sqlite'));
  } finally {
    source.close();
  }
}
const privateData = privateMode ? workingCopy(testing) : undefined;
const store = new ReviewStore(privateMode ? ':memory:' : dbPath, privateData?.copy);
function reply(res: ServerResponse, status: number, value: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(value));
}
const types: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  css: 'text/css',
  js: 'text/javascript',
  png: 'image/png',
  woff2: 'font/woff2',
};
const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
  );
  if (req.headers.host !== host) return reply(res, 403, { error: 'Loopback only' });
  const requested = req.url?.split('?')[0] ?? '';
  const path =
    integrated &&
    /^\/(?:leads(?:\/new)?|clients|accounts\/[\w-]+|settings|duplicate-review|search)\/?$/.test(requested)
      ? '/'
      : requested;
  if (auth && path === '/api/private-crm/unlock' && req.method === 'POST' && req.headers.origin === origin) {
    const cookie = auth.unlock(String(req.headers['x-local-access'] ?? ''));
    if (cookie) res.setHeader('Set-Cookie', cookie);
    return reply(res, 200, { allowed: !!cookie || auth.allowed(req.headers.cookie) });
  }
  if (path === (auth ? '/api/private-crm/review' : '/api/review') && req.method === 'POST') {
    if (auth && !auth.allowed(req.headers.cookie))
      return reply(res, 403, { error: 'Reopen the local snapshot from your private launcher.' });
    if (req.headers.origin !== origin || req.headers['content-type'] !== 'application/json')
      return reply(res, 403, { error: 'Local preview only.' });
    try {
      let body = '';
      for await (const chunk of req.setEncoding('utf8')) {
        body += chunk;
        if (body.length > 85000) throw new InputError('Request too large.');
      }
      const role = req.headers['x-preview-user'] as User;
      const request = JSON.parse(body);
      if (privateData && role === 'owner' && request.op === 'analysis')
        return reply(res, 200, privateData.report);
      return reply(res, 200, store.run(role, request));
    } catch (err) {
      if (err instanceof InputError) return reply(res, 400, { error: err.message });
      return reply(res, 500, {
        error: 'Unable to verify this request. Nothing was confirmed. Refresh to check the saved record.',
      });
    }
  }
  if (
    req.method === 'GET' &&
    /^\/(?:assets\/[\w.-]+\.(?:js|css)|fonts\/[\w-]+\.woff2|(?:logo|favicon)\.png|index\.html)?$/.test(path)
  ) {
    const name = path === '/' ? 'index.html' : path.slice(1);
    try {
      const data =
        auth && name === 'index.html'
          ? readFileSync(resolve(out, name), 'utf8').replace(
              '<head>',
              '<head><meta name="private-crm" content="1">',
            )
          : readFileSync(resolve(out, name));
      res.writeHead(200, { 'Content-Type': types[name.split('.').at(-1)!] }).end(data);
      return;
    } catch {
      /* missing static asset */
    }
  }
  reply(res, 404, { error: 'Unavailable' });
});
server.listen(port, '127.0.0.1', () => {
  auth?.publish();
  console.log(
    'Duplicate review ready at ' +
      origin +
      (privateMode && !testing ? ' · Windows user launcher required' : ' · fictional records only'),
  );
});
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.on(signal, () => server.close(() => store.close()));
