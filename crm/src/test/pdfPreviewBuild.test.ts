// @vitest-environment node
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { build } from 'vite';
import certificates from '../../scripts/certificates-preview/vite.config';
import commercial from '../../scripts/commercial-preview/vite.config';
import leadRecord from '../../scripts/lead-record-preview/vite.config';
import quotes from '../../scripts/quotes-preview/vite.config';

it.each([
  ['certificates', certificates], ['commercial', commercial],
  ['lead record', leadRecord], ['quotes', quotes],
] as const)('bundles PDF checkbox symbols in the %s preview', async (_, config) => {
  // Build just the viewer with each preview's plugins, without writing files or bundling the whole CRM.
  const result = await build({
    configFile: false, envFile: false, publicDir: false, logLevel: 'silent',
    plugins: config.plugins,
    build: {
      write: false, minify: false,
      lib: { entry: resolve('src/components/PdfPreview.tsx'), formats: ['es'] },
      rollupOptions: { external: (_, importer) => Boolean(importer) },
    },
  });
  const bundle = Array.isArray(result) ? result[0] : result;
  if (!('output' in bundle)) throw new Error('Expected a PDF preview build');
  expect(bundle.output.map(file => file.fileName)).toEqual(expect.arrayContaining([
    'standard_fonts/FoxitDingbats.pfb', 'standard_fonts/FoxitSymbol.pfb', 'standard_fonts/LICENSE_FOXIT',
  ]));
});