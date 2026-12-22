import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { previewResolver } from '../preview-support/config';

const offline = new URL('./offline.ts', import.meta.url);
const resolvePreview = previewResolver(import.meta.url, {
  port: 8806,
  modules: ['communications', 'scopedStorage'],
  replacements: {
    'src/lib/client': new URL('../../src/lib/client.ts', import.meta.url),
    'src/lib/auth': new URL('../../src/lib/auth.ts', import.meta.url),
    'src/lib/googlePlaces': new URL('../overview-preview/AddressAutocomplete.tsx', import.meta.url),
    'src/components/MagicLinkSignIn': offline,
    'src/pages/FrontSidebar': offline,
    'src/pages/Onboarding': offline,
    'src/pages/Commissions': offline,
    'src/pages/OwnerProfitability': offline,
    'src/pages/Dashboard': offline,
  },
});
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  publicDir: fileURLToPath(new URL('../../public', import.meta.url)),
  plugins: [
    {
      name: 'offline-crm',
      enforce: 'pre',
      resolveId(source, importer) {
        if (
          ['aws-amplify/auth', 'aws-amplify/data', 'aws-amplify/utils', '@aws-amplify/ui-react'].includes(
            source,
          )
        )
          return fileURLToPath(offline);
        return resolvePreview(source.replace(/^\/@fs\/(?=[A-Za-z]:)/, ''), importer);
      },
    },
    react(),
  ],
  build: { chunkSizeWarningLimit: 5000 },
});
