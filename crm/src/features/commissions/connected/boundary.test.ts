import {describe,it,expect} from 'vitest';
import {readFileSync,readdirSync} from 'node:fs';
import {resolve} from 'node:path';
describe('local preview service boundary',()=>{
  it('has no service SDK imports, live endpoints or mail actions in its implementation',()=>{
    const folder=resolve('scripts/connected-commissions-preview/workflow');
    for(const file of readdirSync(folder).filter(f=>/\.(tsx?|css)$/.test(f)&&!f.includes('.test.'))){const source=readFileSync(resolve(folder,file),'utf8');expect(source).not.toMatch(/from\s+['"](?:aws-amplify|@aws-sdk|@frontapp|@sentry)/);expect(source).not.toMatch(/https:\/\/(?:app\.protectmyhoa|.*amazonaws|.*amplifyapp)/);expect(source).not.toMatch(/\b(?:fetch|XMLHttpRequest|WebSocket)\s*\(/);}
  });
  it('blocks outbound connections and exposes a build-time SDK rejection guard',()=>{const html=readFileSync(resolve('scripts/connected-commissions-preview/index.html'),'utf8');expect(html).toContain("connect-src 'none'");expect(html).toContain("form-action 'none'");const config=readFileSync(resolve('scripts/connected-commissions-preview/vite.config.ts'),'utf8');expect(config).toContain('cannot import a live service');expect(config).toContain("host:'127.0.0.1'");});
  it('uses the lead workspace styles and universal fonts',()=>{const source=readFileSync(resolve('scripts/connected-commissions-preview/workflow/Workspace.tsx'),'utf8');expect(source).toContain('LeadWorkspaceHeader.css');expect(source).toContain('LeadRecordBrief.css');expect(source).toContain('RecordWorkspace.css');expect(readFileSync(resolve('src/styles.css'),'utf8')).toContain('"Segoe UI", system-ui');});
});
