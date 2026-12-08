import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { previewResolver } from '../preview-support/config';
const resolvePreview = previewResolver(import.meta.url, { port: 8913, modules: ['client', 'communications', 'auth'] });
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  publicDir: fileURLToPath(new URL('../../public', import.meta.url)),
  cacheDir: fileURLToPath(new URL('../../node_modules/.vite-lead-list', import.meta.url)),
  plugins: [{ name: 'local-list-review', enforce: 'pre', resolveId(source, importer) {
    // Keep Windows /@fs/C:/ paths native before using the shared provider boundary.
    return resolvePreview(source.replace(/^\/@fs\/(?=[A-Za-z]:)/, ''), importer);
  } }, react()],
  server: { host: '127.0.0.1', port: 8913, strictPort: true, fs: { allow: [fileURLToPath(new URL('../../..', import.meta.url))] } },
});
