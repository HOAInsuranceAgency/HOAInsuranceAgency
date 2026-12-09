import {readFileSync} from 'node:fs';

// One reviewed commission release only. This does not release the unrelated
// commits retained on the staging Git branch, or permit production deployment.
export const approvedCommissionSource = {
  commit: '9e61a1fa702f036daf5ec615c46187d66fef4c98',
  tree: '412ea83958380c8c21e38e2e711cf39bd73b403e',
  parent: '5fd92c8cc94fa5ded8267153b231a04cfd319903',
  backend: '82d49ab356c81e451936a1ffd302d5191f993d88',
};
const ledger='amplify-d1nuh9rw1hcuxo-staging-branch-3787a09124-ProducerCommissions626EB94C-11WAD4LDZ8OF6-CommissionLedger3E87F8E3-MFM0A71RMA81';
const schedule='commission-payroll-ifyd1nuh9rw1hcuxostagingbranch3787a09124';
const commission='amplify-d1nuh9rw1hcuxo-st-commissionslambda77608C3-BSBs98c9ZeU5';
const worker='amplify-d1nuh9rw1hcuxo-st-commissionpayrollworkerl-KdTZcFKkPQu4';
const need=(ok,message)=>{if(!ok)throw Error('Scoped commission release: '+message);};

export function buildScopedCommissionRelease({env,run,log,now,read=path=>JSON.parse(readFileSync(path,'utf8'))}) {
  need(!Object.hasOwn(env,'HOA_CRM_FRONTEND_ONLY_RELEASE'),'conflicting release overrides');
  let pin;
  try{pin=JSON.parse(env.HOA_CRM_SCOPED_RELEASE);}catch{throw Error('Scoped commission release: invalid manifest');}
  need(pin&&Object.keys(pin).sort().join(',')==='expiresAt,nativeCommit,schema,sourceCommit,sourceTree'&&pin.schema===1
    &&/^[a-f0-9]{40}$/.test(pin.nativeCommit)&&pin.sourceCommit===approvedCommissionSource.commit&&pin.sourceTree===approvedCommissionSource.tree,'unreviewed source');
  const expiry=Date.parse(pin.expiresAt);
  need(Number.isFinite(expiry)&&expiry>now()&&expiry-now()<=2*60*60_000,'expired or excessive window');
  need(env.AWS_APP_ID==='d1nuh9rw1hcuxo'&&env.AWS_BRANCH==='codex-hoa-staging-migration'
    &&env.HOA_DEPLOY_ACCOUNT_ID==='917680434255'&&env.HOA_DEPLOYMENT_MODE==='steady-state'
    &&env.HOA_MIGRATION_AUTH==='true'&&env.HOA_MIGRATION_PREVIEW==='false'
    &&env.VITE_HOA_MIGRATION_AUTH==='true'&&env.VITE_HOA_MIGRATION_PREVIEW==='false'
    &&env.SENTRY_ENVIRONMENT==='staging'&&env.VITE_SENTRY_ENVIRONMENT==='staging'
    &&/^\d+$/.test(env.AWS_JOB_ID??''),'only the retained CRM staging hosted job is allowed');
  const git=(...args)=>String(run('git',args,true)).trim();
  const aws=(service,...args)=>JSON.parse(run('aws',[service,...args,'--region','us-east-1','--output','json'],true));
  need(git('rev-parse','HEAD')===pin.nativeCommit&&env.AWS_COMMIT_ID===pin.nativeCommit&&!git('status','--porcelain','--untracked-files=no'),'native checkout differs');
  need(aws('sts','get-caller-identity').Account==='917680434255','wrong account');
  for(const commit of [pin.sourceCommit,approvedCommissionSource.parent]){
    try{git('cat-file','-e',commit+'^{commit}');}catch{
      try{run('git',['fetch','--no-tags','origin',commit],true);}catch{throw Error('Scoped commission release: pinned source unavailable');}
    }
  }
  need(git('rev-parse',pin.sourceCommit+'^{tree}')===pin.sourceTree,'source tree differs');
  need(git('rev-list','--parents','-n','1',pin.sourceCommit)===pin.sourceCommit+' '+approvedCommissionSource.parent,'source parent differs');
  const safeguard=(expectedRelease)=>{
    for(const name of [commission,worker]){
      const config=aws('lambda','get-function-configuration','--function-name',name,'--query','{release:Environment.Variables.SENTRY_RELEASE,status:LastUpdateStatus}');
      need(config.release===expectedRelease&&config.status==='Successful','retained commission backend differs');
    }
    const setting=aws('dynamodb','get-item','--table-name',ledger,'--key',JSON.stringify({kind:{S:'PAYROLL_SETTINGS'},id:{S:'payroll'}}),'--consistent-read');
    need(setting.Item?.enabled?.BOOL===false,'payroll report emails must stay disabled');
    need(aws('scheduler','get-schedule','--name',schedule).State==='DISABLED','payroll report schedule must stay disabled');
  };
  safeguard(approvedCommissionSource.backend);
  run('node',['scripts/assert-migration-destination.mjs','--staging-only']);
  run('git',['checkout','--detach',pin.sourceCommit]);
  // Only the disposable, explicitly bound Amplify job clone above.
  run('git',['clean','-fdx']);
  env.AWS_COMMIT_ID=pin.sourceCommit;env.SENTRY_RELEASE=pin.sourceCommit;env.VITE_SENTRY_RELEASE=pin.sourceCommit;
  run('npm',['ci','--cache','.npm','--prefer-offline']);
  run('node',['scripts/check-staging-commission-ui.mjs','check']);
  run('npm',['run','typecheck:backend']);
  run('npm',['run','synth:check']);
  run('node',['scripts/deploy-migration-backend.mjs']);
  run('node',['scripts/assert-migration-destination.mjs','--staging-only']);
  safeguard(pin.sourceCommit);
  const contract=read('amplify/steady-state-staging.json'),outputs=read('amplify_outputs.json');
  need(outputs.auth?.user_pool_id===contract.pool&&outputs.auth?.user_pool_client_id===contract.client&&outputs.data?.url===contract.graphqlUrl,'retained outputs differ');
  need(git('rev-parse','HEAD')===pin.sourceCommit&&git('rev-parse','HEAD^{tree}')===pin.sourceTree&&!git('status','--porcelain','--untracked-files=no'),'source drifted');
  log({hoaCommissionScopedRelease:true,nativeCommit:pin.nativeCommit,sourceCommit:pin.sourceCommit,backendDeployed:true,emailsEnabled:false});
}
