import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { previewResolver } from '../preview-support/config';
const resolvePreview = previewResolver(import.meta.url, { port: 8912, modules: ['client', 'communications'] });
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  publicDir: fileURLToPath(new URL('../../public', import.meta.url)),
  cacheDir: fileURLToPath(new URL('../../node_modules/.vite-lead-header', import.meta.url)),
  plugins: [{ name: 'local-header-review', enforce: 'pre', resolveId(source, importer) {
    // Keep Windows /@fs/C:/ paths native before using the shared provider boundary.
    return resolvePreview(source.replace(/^\/@fs\/(?=[A-Za-z]:)/, ''), importer);
  } }, react()],
  server: { host: '127.0.0.1', port: 8912, strictPort: true, fs: { allow: [fileURLToPath(new URL('../../..', import.meta.url))] } },
});
