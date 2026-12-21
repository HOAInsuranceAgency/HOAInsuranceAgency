/** Hosted verification only. No deployment command, credentials, or live API calls. */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { devNull } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const crm = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const commands = [
  ['--import', 'tsx', '--test', 'scripts/duplicate-preview/review.test.ts', 'scripts/duplicate-preview/staging.test.ts'],
  ['node_modules/vitest/vitest.mjs', 'run', '--maxWorkers=2', '--testTimeout=15000'],
  ['--test', 'scripts/check-commission-payroll.mjs'],
  ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.json', '--noEmit'],
  ['node_modules/typescript/bin/tsc', '-p', 'amplify/tsconfig.json', '--noEmit'],
  ['node_modules/vite/bin/vite.js', 'build'],
  ['scripts/build-front-sidebar.mjs'],
  ['node_modules/vite/bin/vite.js', 'build', '--config', 'scripts/lead-list-preview/vite.config.ts', '--outDir', '../../.staging-list-preview'],
  ['node_modules/vite/bin/vite.js', 'build', '--config', 'scripts/lead-record-preview/vite.config.ts', '--outDir', '../../.staging-record-preview'],
  ['node_modules/vite/bin/vite.js', 'build', '--config', 'scripts/quotes-preview/vite.config.ts', '--outDir', '../../.staging-quotes-preview'],
  ['--import', 'tsx', 'scripts/synth-check.ts'],
];
if (process.argv.slice(2).length) throw new Error('Unexpected verification argument.');
if (process.env.GITHUB_ACTIONS !== 'true' || process.env.GITHUB_EVENT_NAME !== 'pull_request')
  throw new Error('This verifier runs only in a disposable GitHub pull-request checkout.');
const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
if (event.pull_request?.base?.ref !== 'codex-hoa-staging-migration')
  throw new Error('This verifier is scoped to the staging integration target.');
const output = join(crm, 'amplify_outputs.json');
if (existsSync(output) || existsSync(join(crm, 'dist')))
  throw new Error('Verification requires a fresh checkout without configuration or build output.');
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  !/^(?:AWS_|CDK_|HOA_|VITE_HOA_|PUBLIC_HOA_|SENTRY_|VITE_SENTRY_|PUBLIC_SENTRY_|PUBLIC_CRM_|AMPLIFY_|GOOGLE_|OPENAI_|ANTHROPIC_|GH_|GITHUB_TOKEN$)/.test(key)));
Object.assign(env, {
  AWS_REGION: 'us-east-1', AWS_DEFAULT_REGION: 'us-east-1', AWS_EC2_METADATA_DISABLED: 'true',
  AWS_CONFIG_FILE: devNull, AWS_SHARED_CREDENTIALS_FILE: devNull,
  ASTRO_TELEMETRY_DISABLED: '1', PUBLIC_ANALYTICS_DISABLED: 'true', NODE_OPTIONS: '--max-old-space-size=6144',
});
const contract = JSON.parse(readFileSync(join(crm, 'amplify/steady-state-staging.json'), 'utf8'));
const synth = {
  AWS_REGION: contract.region, AWS_DEFAULT_REGION: contract.region, AWS_APP_ID: contract.crmApp,
  AWS_BRANCH: contract.branch, HOA_DEPLOY_ACCOUNT_ID: contract.account,
  HOA_DEPLOYMENT_MODE: 'steady-state', HOA_MIGRATION_AUTH: 'true', HOA_MIGRATION_PREVIEW: 'false',
  HOA_MIGRATION_STREAM_PHASE: 'armed', HOA_MIGRATION_WORKERS_ENABLED: 'true',
  HOA_MIGRATION_STREAM_PROBE_ENABLED: 'false', HOA_MIGRATION_SCHEDULES_ENABLED: 'true',
  HOA_TRANSACTIONAL_MAIL_RELEASE: 'true', HOA_TRANSACTIONAL_MAIL_RECOVERY_ENABLED: 'false',
  HOA_PREVIEW_ADMIN_LOGIN: 'false', HOA_RESEND_PREVIEW_ENABLED: 'false',
  HOA_MIGRATION_PENDING_CUTOFF: contract.pendingCutoff, HOA_MIGRATION_PENDING_ACCOUNT: contract.account,
  HOA_PREVIEW_ADMIN_USER_POOL_ID: contract.pool, HOA_PREVIEW_ADMIN_CLIENT_ID: contract.client,
  VITE_HOA_MIGRATION_PREVIEW: 'false', VITE_HOA_MIGRATION_AUTH: 'true', VITE_HOA_PREVIEW_ADMIN_LOGIN: 'false',
};
// These flags model the retained template offline. They never reach deployment tooling.
const fixture = JSON.stringify({ version: '1.3', _comment: 'Offline CI fixture; not deployment configuration.' }) + '\n';
writeFileSync(output, fixture, { flag: 'wx', mode: 0o600 });
try {
  for (const args of commands) {
    console.log(`\nVerification: node ${args.join(' ')}`);
    const result = spawnSync(process.execPath, args, {
      cwd: crm, env: args.includes('scripts/synth-check.ts') ? { ...env, ...synth } : env, stdio: 'inherit',
    });
    if (result.error) throw result.error;
    if (result.status !== 0) { process.exitCode = result.status ?? 1; break; }
  }
} finally {
  if (existsSync(output) && readFileSync(output, 'utf8') === fixture) unlinkSync(output);
}
