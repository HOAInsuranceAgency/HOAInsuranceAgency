import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { Plugin } from 'vite';

// PDF.js needs its own symbol fonts for form marks such as the ACORD checkboxes.
// Only serve files from the installed package, under their original names.
export function pdfStandardFonts(): Plugin {
  const directory = join(dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json')), 'standard_fonts');
  const assets = new Map<string, string>();
  for (const name of readdirSync(directory)) {
    if (/^(?:Foxit\w+\.pfb|LiberationSans-[A-Za-z]+\.ttf|LICENSE_(?:FOXIT|LIBERATION))$/.test(name)) {
      assets.set('standard_fonts/' + name, join(directory, name));
    }
  }
  return {
    name: 'crm-pdf-standard-fonts',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = req.url?.split('?')[0] ?? '';
        const file = path.startsWith(server.config.base) ? assets.get(path.slice(server.config.base.length)) : undefined;
        if (!file || (req.method !== 'GET' && req.method !== 'HEAD')) return next();
        res.setHeader('Content-Type', file.endsWith('.ttf') ? 'font/ttf' : 'application/octet-stream');
        res.end(req.method === 'HEAD' ? undefined : readFileSync(file));
      });
    },
    generateBundle(_, bundle) {
      if (!Object.values(bundle).some(chunk => chunk.type === 'chunk' &&
          chunk.moduleIds.some(id => id.endsWith('/PdfPreview.tsx')))) return;
      for (const [fileName, file] of assets) {
        this.emitFile({ type: 'asset', fileName, source: readFileSync(file) });
      }
    },
  };
}
