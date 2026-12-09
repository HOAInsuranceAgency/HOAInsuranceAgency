import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildCrmHosting} from '../crm/scripts/build-crm-hosting.mjs';
import {approvedCommissionSource as source} from '../crm/scripts/build-commission-scoped-release.mjs';
const now=Date.parse('2026-12-09T20:00:00Z');
function fixture(){
  const pin={schema:1,nativeCommit:'a'.repeat(40),sourceCommit:source.commit,sourceTree:source.tree,expiresAt:new Date(now+60_000).toISOString(),preflight:{verifiedAt:new Date(now).toISOString(),backendRelease:source.backend,reportEmailsEnabled:false}};
  const env={HOA_CRM_SCOPED_RELEASE:JSON.stringify(pin),AWS_APP_ID:'d1nuh9rw1hcuxo',AWS_BRANCH:'codex-hoa-staging-migration',AWS_COMMIT_ID:pin.nativeCommit,AWS_JOB_ID:'90',
    HOA_DEPLOY_ACCOUNT_ID:'917680434255',HOA_DEPLOYMENT_MODE:'steady-state',HOA_MIGRATION_AUTH:'true',HOA_MIGRATION_PREVIEW:'false',
    VITE_HOA_MIGRATION_AUTH:'true',VITE_HOA_MIGRATION_PREVIEW:'false',SENTRY_ENVIRONMENT:'staging',VITE_SENTRY_ENVIRONMENT:'staging'};
  const calls=[];let head=pin.nativeCommit,release=source.backend;
  const run=(command,args)=>{
    calls.push([command,...args]);
    if(command==='aws'){
      if(args[0]==='sts')return JSON.stringify({Account:'917680434255'});
      if(args[0]==='lambda')return JSON.stringify({release,status:'Successful'});
      if(args[0]==='dynamodb')return JSON.stringify({Item:{enabled:{BOOL:false}}});
      if(args[0]==='scheduler')return JSON.stringify({State:'DISABLED'});
      throw Error('Unexpected AWS fake');
    }
    if(command==='node'&&args[0]==='scripts/deploy-migration-backend.mjs')release=source.commit;
    if(command!=='git')return '';
    if(args[0]==='checkout'){head=args.at(-1);return '';}
    if(['status','cat-file','clean'].includes(args[0]))return '';
    if(args[0]==='rev-list')return source.commit+' '+source.parent;
    if(args[0]==='rev-parse')return args[1]==='HEAD'?head:source.tree;
    throw Error('Unexpected git fake');
  };
  const read=path=>path==='amplify_outputs.json'?{auth:{user_pool_id:'pool',user_pool_client_id:'client'},data:{url:'url'}}:{pool:'pool',client:'client',graphqlUrl:'url'};
  return {pin,env,calls,run,read,now:()=>now,log:()=>{}};
}
test('staging-only source builds and deploys both sides with unchanged report fences',()=>{
  const f=fixture();buildCrmHosting(f);
  const commands=f.calls.map(c=>c.join(' '));
  assert.ok(commands.indexOf('node scripts/check-staging-commission-ui.mjs check')<commands.indexOf('node scripts/deploy-migration-backend.mjs'));
  assert.equal(f.env.SENTRY_RELEASE,source.commit);
  assert.equal(f.env.AWS_COMMIT_ID,source.commit);
  assert.equal(commands.filter(c=>c.includes('get-schedule')).length,2);
});
for(const failure of ['main','wrongApp','unreviewed','expired','conflicting','wrongAccount','wrongTree','wrongParent','dirty','backendChanged','emailsEnabled','scheduleEnabled','checksFailed']){
  test(failure+' prevents backend deployment',()=>{
    const f=fixture(),original=f.run;
    if(failure==='main')f.env.AWS_BRANCH='main';
    if(failure==='wrongApp')f.env.AWS_APP_ID='website';
    if(failure==='unreviewed')f.pin.sourceCommit='b'.repeat(40);
    if(failure==='expired')f.pin.expiresAt=new Date(now-1).toISOString();
    if(failure==='conflicting')f.env.HOA_CRM_FRONTEND_ONLY_RELEASE='{}';
    if(failure==='backendChanged')f.pin.preflight.backendRelease='other';
    if(failure==='emailsEnabled')f.pin.preflight.reportEmailsEnabled=true;
    f.env.HOA_CRM_SCOPED_RELEASE=JSON.stringify(f.pin);
    f.run=(command,args)=>{
      if(command==='aws'&&args[0]==='sts'&&failure==='wrongAccount')return '{"Account":"other"}';
      if(command==='aws'&&args[0]==='lambda'&&failure==='backendChanged')return '{"release":"other","status":"Successful"}';
      if(command==='aws'&&args[0]==='dynamodb'&&failure==='emailsEnabled')return '{"Item":{"enabled":{"BOOL":true}}}';
      if(command==='aws'&&args[0]==='scheduler'&&failure==='scheduleEnabled')return '{"State":"ENABLED"}';
      if(command==='git'&&args[0]==='rev-parse'&&args[1].endsWith('^{tree}')&&failure==='wrongTree')return 'wrong';
      if(command==='git'&&args[0]==='rev-list'&&failure==='wrongParent')return 'wrong';
      if(command==='git'&&args[0]==='status'&&failure==='dirty')return 'dirty';
      if(command==='node'&&args[0]==='scripts/check-staging-commission-ui.mjs'&&failure==='checksFailed')throw Error('Failed checks');
      return original(command,args);
    };
    assert.throws(()=>buildCrmHosting(f));
    assert.equal(f.calls.some(c=>c.includes('scripts/deploy-migration-backend.mjs')),false);
  });
}
