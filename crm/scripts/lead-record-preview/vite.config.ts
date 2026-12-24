import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { pdfStandardFonts } from '../pdfStandardFonts';
import { fileURLToPath } from 'node:url';
import { previewResolver } from '../preview-support/config';
const resolvePreview = previewResolver(import.meta.url, {
  port: 8915, modules: ['communications', 'scopedStorage'],
  replacements: {
    'src/lib/client': new URL('../../src/lib/client.ts', import.meta.url),
    'src/lib/auth': new URL('../../src/lib/auth.ts', import.meta.url),
    'src/lib/googlePlaces': new URL('../overview-preview/AddressAutocomplete.tsx', import.meta.url),
  },
});
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  publicDir: fileURLToPath(new URL('../../public', import.meta.url)),
  cacheDir: fileURLToPath(new URL('../../node_modules/.vite-lead-record', import.meta.url)),
  plugins: [{ name: 'local-record-review', enforce: 'pre', resolveId(source, importer) {
    // Only local adapters resolve these SDK names. Other providers fail closed.
    if (['aws-amplify/auth', 'aws-amplify/data', 'aws-amplify/utils'].includes(source)) return fileURLToPath(new URL('./session.ts', import.meta.url));
    return resolvePreview(source.replace(/^\/@fs\/(?=[A-Za-z]:)/, ''), importer);
  } }, react(), pdfStandardFonts()],
  server: { host: '127.0.0.1', port: 8915, strictPort: true, fs: { allow: [fileURLToPath(new URL('../../..', import.meta.url))] } },
});
