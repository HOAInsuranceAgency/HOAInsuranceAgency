// @vitest-environment node
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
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
