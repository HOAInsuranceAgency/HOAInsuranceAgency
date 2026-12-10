// @vitest-environment node
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { load } from 'js-yaml';
import { expect, it } from 'vitest';

it('verifies retained backend resources after deployment before the frontend can fail', () => {
  const spec = load(readFileSync(new URL('../../../amplify.yml', import.meta.url), 'utf8')) as {
    applications: { appRoot: string; backend?: { phases: { build: { commands: string[] } } } }[];
  };
  const commands = spec.applications.find(app => app.appRoot === 'crm')!.backend!.phases.build.commands;
  // The builtins-only driver preserves the ordinary pre/post guards and makes
  // the exceptional frontend-only path fail closed. Its command paths are
  // exercised with fake ports in scripts/crm-hosting-release.test.mjs.
  expect(commands.at(-1)).toBe('node scripts/build-crm-hosting.mjs');
  expect(commands.indexOf('nvm use 22')).toBeLessThan(commands.length - 1);
  const driver = readFileSync(new URL('../../scripts/build-crm-hosting.mjs', import.meta.url), 'utf8');
  const ordinary = driver.slice(driver.indexOf('if (!Object.hasOwn'), driver.indexOf('let pin;'));
  const deploy = ordinary.indexOf('scripts/deploy-migration-backend.mjs');
  expect(deploy).toBeGreaterThan(ordinary.indexOf('scripts/assert-migration-destination.mjs'));
  expect(ordinary.lastIndexOf('scripts/assert-migration-destination.mjs')).toBeGreaterThan(deploy);
});

it('runs the frontend release fail-closed command contracts in repository CI', () => {
  expect(() => execFileSync(process.execPath, ['--test', fileURLToPath(new URL('../../../scripts/crm-hosting-release.test.mjs', import.meta.url))],
    { encoding: 'utf8', stdio: 'pipe' })).not.toThrow();
});

it('runs the staging-only commission source and email safeguard contracts', () => {
  expect(() => execFileSync(process.execPath, ['--test', fileURLToPath(new URL('../../../scripts/commission-scoped-release.test.mjs', import.meta.url))],
    { encoding: 'utf8', stdio: 'pipe' })).not.toThrow();
});

it('publishes a real commission entry only for the retained staging CRM', () => {
  const spec = load(readFileSync(new URL('../../../amplify.yml', import.meta.url), 'utf8')) as {
    applications: {appRoot:string;frontend:{phases:{build:{commands:string[]}}}}[];
  };
  const command = spec.applications.find(app => app.appRoot === 'crm')!.frontend.phases.build.commands
    .find(command => command.includes("copyFileSync('dist/index.html', 'dist/commissions/index.html')"))!;
  expect(command).toBeTruthy();
  const script = command.slice(command.indexOf("\n") + 1).replace(/\nNODE\s*$/, '');
  const shell = '<!doctype html><div id="root"></div><script type="module" src="/assets/index-verified.js"></script>';
  const binding = {AWS_APP_ID:'d1nuh9rw1hcuxo',AWS_BRANCH:'codex-hoa-staging-migration',
    HOA_DEPLOY_ACCOUNT_ID:'917680434255',HOA_DEPLOYMENT_MODE:'steady-state',HOA_MIGRATION_PREVIEW:'false'};
  for (const scenario of [
    {env:binding,created:true},
    {env:{...binding,AWS_BRANCH:'main'},created:false},
    {env:{...binding,AWS_APP_ID:'d1x0kxb71w6nvt'},created:false},
    {env:{...binding,AWS_BRANCH:'another-preview'},created:false},
    {env:{...binding,HOA_DEPLOY_ACCOUNT_ID:'000000000000'},created:false,rejected:true},
  ]) {
    const directory = mkdtempSync(join(tmpdir(), 'hoa-staging-entry-'));
    try {
      mkdirSync(join(directory,'dist'));
      writeFileSync(join(directory,'dist/index.html'),shell);
      const run = () => execFileSync(process.execPath,['--input-type=module','-e',script],
        {cwd:directory,env:{...process.env,...scenario.env},stdio:'pipe'});
      if (scenario.rejected) expect(run).toThrow(); else expect(run).not.toThrow();
      expect(readFileSync(join(directory,'dist/index.html'),'utf8')).toBe(shell);
      expect(existsSync(join(directory,'dist/commissions/index.html'))).toBe(scenario.created);
      if (scenario.created) expect(readFileSync(join(directory,'dist/commissions/index.html'),'utf8')).toBe(shell);
    } finally {
      if (!resolve(directory).startsWith(resolve(tmpdir())+sep)) throw Error('Unexpected temporary test path.');
      rmSync(directory,{recursive:true,force:true});
    }
  }
});
