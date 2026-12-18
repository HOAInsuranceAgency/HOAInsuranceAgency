import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
import {fileURLToPath} from 'node:url';
import {resolve,dirname,normalize} from 'node:path';
const root=fileURLToPath(new URL('.',import.meta.url));
const fixture=resolve(root,'api-fixtures.ts');
const services=new Set(['client','auth','commissions','communications','commissionStatementAttachment','commissionSourceFile'].map(name=>normalize(resolve(root,'../../src/lib',name))));
export default defineConfig({
  root,publicDir:resolve(root,'../../public'),
  plugins:[{name:'local-only-commission-boundary',enforce:'pre',resolveId(source,importer){
    if(source==='aws-amplify/auth')return fixture;
    if(importer&&source.startsWith('.')&&services.has(normalize(resolve(dirname(importer),source)).replace(/\.tsx?$/,'')))return fixture;
    if(/^(?:aws-amplify|@aws-sdk\/|@aws-amplify\/|@frontapp\/|@sentry\/)/.test(source)||/amplify_outputs/.test(source))throw Error('Connected local preview cannot import a live service: '+source);
  }},react()],
  build:{outDir:'dist',emptyOutDir:true,rollupOptions:{input:{main:resolve(root,'index.html'),api:resolve(root,'api.html')}}},
  server:{host:'127.0.0.1',port:8925,strictPort:true},
  preview:{host:'127.0.0.1',port:8925,strictPort:true}
});
