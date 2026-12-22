import {createPreviewConfig} from '../preview-support/config';
import {fileURLToPath} from 'node:url';

const file=new URL('./fixtures.ts',import.meta.url);
// Exercise the real editors and handoff operations against in-memory dependencies.
// The shared resolver also rejects any attempt to import a provider SDK.
const config=createPreviewConfig(import.meta.url,{
  port:18538,modules:['communications','client','commissions'],
  // Route the toolbar and the mock services through one module ID, including on Windows.
  replacements:{'scripts/workflow-preview/fixtures':file,...Object.fromEntries([
    'communications/completeReads','communications/workflowAccess','communications/workflow','communications/data','communications/store',
    'crm-access/user-status','communications/handoffFacts','communications/businessDeliverySources',
    'sales-workflow-reminders/routes',
  ].map(key=>['amplify/functions/'+key,file]))},
});
export default {
  ...config,resolve:{alias:{'node:crypto':fileURLToPath(file)}},
  define:{'process.env.POLICY_TABLE':JSON.stringify('fictional')},
  cacheDir:fileURLToPath(new URL('../../node_modules/.vite-workflow-review',import.meta.url)),
};
