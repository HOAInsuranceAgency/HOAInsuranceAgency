import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
const root = fileURLToPath(new URL('../',import.meta.url));
const mock = resolve(root,'scripts/front-sidebar-preview/fixtures.ts');
const result = await build({
  entryPoints: [resolve(root, 'scripts/front-sidebar-preview/main.tsx')],
  bundle: true, write: false, outdir: resolve(root, 'dist/front-preview'), format: 'iife',
  minify: true, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
  loader: { '.woff2': 'dataurl' },
  plugins: [{ name: 'fictional-workspace', setup(b) {
    b.onResolve({ filter: /^\/fonts\/[\w.-]+\.woff2$/ }, args => ({ path: resolve(root, 'public', args.path.slice(1)) }));
    b.onResolve({ filter: /^\.\.\/lib\/auth$/ }, () => ({ path: resolve(root, 'scripts/preview-support/auth.ts') }));
    // The duplicate review service imports the same client from one level deeper.
    b.onResolve({ filter: /^(?:@frontapp\/plugin-sdk|(?:\.\.\/)+lib\/(?:communications|client)|\.\/client)$/ }, () => ({ path: mock }));
  } }],
});
const css=result.outputFiles.find(f=>f.path.endsWith('.css'))?.text??'';
const js=result.outputFiles.find(f=>f.path.endsWith('.js'))?.text??'';
if(!js)throw new Error('Preview did not compile');
const target = process.argv[2] ? resolve(process.argv[2]) : resolve(root,'../docs/WORKFLOW-UX-TEST-WORKSPACE.html');
await mkdir(dirname(target),{recursive:true});
await writeFile(target,`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>CRM workflow — fictional UX workspace</title><style>${css.replace(/<\/style/gi,'<\\/style')}</style></head><body><div id="root"></div><script>${js.replace(/<\/script/gi,'<\\/script')}</script></body></html>`);
console.log(`Created ${target}`);
