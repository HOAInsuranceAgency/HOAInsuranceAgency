import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
import {fileURLToPath} from 'node:url';
export default defineConfig({root:fileURLToPath(new URL('.',import.meta.url)),publicDir:fileURLToPath(new URL('../../public',import.meta.url)),plugins:[{name:'local-only-commission-boundary',enforce:'pre',resolveId(source){if(/^(?:aws-amplify|@aws-sdk\/|@aws-amplify\/|@frontapp\/|@sentry\/)/.test(source)||/amplify_outputs|\/lib\/(client|commissions|communications)$/.test(source))throw Error('Connected local preview cannot import a live service: '+source);}},react()],build:{outDir:'dist',emptyOutDir:true},server:{host:'127.0.0.1',port:8925,strictPort:true},preview:{host:'127.0.0.1',port:8925,strictPort:true}});
