import assert from 'node:assert/strict';
import test from 'node:test';
import { verificationEnvironment, synthEnvironment, verificationPlan } from './verify.mjs';
import { assertSteadyState } from '../crm/amplify/steady-state.mjs';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(new URL('../crm/package.json', import.meta.url));
const { load } = require('js-yaml');

test('verification does not inherit credentials, monitoring uploads or deployment controls', () => {
  const env = verificationEnvironment({ PATH: '/bin', AWS_ACCESS_KEY_ID: 'private', AWS_PROFILE: 'production', SENTRY_AUTH_TOKEN: 'private', HOA_MIGRATION_AUTH: 'true', PUBLIC_CRM_API_KEY: 'private', PUBLIC_ALLOW_INDEXING: 'true', PUBLIC_OWNER_INTAKE: 'true', VITE_HOA_MIGRATION_PREVIEW: 'true' });
  assert.equal(env.PATH, '/bin');
  for (const key of ['AWS_ACCESS_KEY_ID', 'AWS_PROFILE', 'SENTRY_AUTH_TOKEN', 'HOA_MIGRATION_AUTH', 'PUBLIC_CRM_API_KEY', 'PUBLIC_ALLOW_INDEXING', 'PUBLIC_OWNER_INTAKE', 'VITE_HOA_MIGRATION_PREVIEW']) assert.equal(env[key], undefined);
  assert.equal(env.AWS_EC2_METADATA_DISABLED, 'true');
});

test('both offline synth environments match the retained deployment contracts', () => {
  for (const target of ['main', 'staging']) {
    const contract = JSON.parse(readFileSync(new URL(`../crm/amplify/steady-state-${target}.json`, import.meta.url), 'utf8'));
    assert.doesNotThrow(() => assertSteadyState(synthEnvironment(target), contract));
  }
  assert.throws(() => synthEnvironment('foreign'), /Unknown synth target/);
});

test('all verification includes all three apps and scopes cannot silently skip their checks', () => {
  const all = verificationPlan().map(task => task.name);
  assert.ok(all.includes('crm: preview:check'));
  assert.deepEqual(verificationPlan('crm').find(task => task.name === 'crm: test:run').args.slice(-3), ['--', '--pool=forks', '--maxWorkers=2']);
  assert.ok(verificationPlan().find(task => task.name === 'verification tooling tests').args.includes('--experimental-test-isolation=none'));
  const crm = JSON.parse(readFileSync(new URL('../crm/package.json', import.meta.url), 'utf8'));
  assert.equal(crm.scripts['verify:offline'], 'node ../scripts/verify.mjs --scope=crm');
  for (const required of ['module boundaries', 'crm: test:run', 'crm: build', 'crm: typecheck:backend', 'backend synth: main', 'backend synth: staging', 'web: typecheck', 'web: articles:test', 'web: articles:build-test', 'web: test:sentry', 'web: build', 'web: seo:check', 'condo: test', 'condo: typecheck', 'condo: build', 'condo: check:dist']) assert.ok(all.includes(required), required);
  assert.ok(verificationPlan('web').every(task => !task.name.startsWith('crm:') && !task.name.startsWith('backend synth:')));
  assert.ok(verificationPlan('backend').some(task => task.name === 'backend synth: staging'));
  assert.throws(() => verificationPlan('typo'), /Unknown verification scope/);
});

test('ordinary app PRs run the standard verifier without credentials or write permissions', () => {
  const workflow = load(readFileSync(new URL('../.github/workflows/verify.yml', import.meta.url), 'utf8'));
  assert.deepEqual(workflow.on.pull_request, { branches: ['main', 'staging'] });
  assert.deepEqual(workflow.permissions, { contents: 'read' });
  assert.equal(JSON.stringify(workflow).includes('secrets.'), false);
  assert.deepEqual(workflow.jobs.verify.strategy.matrix.node, ['22', '24']);
  const steps = workflow.jobs.verify.steps;
  assert.ok(steps.some(step => step.run?.trim() === 'npm run verify'));
  const checkout = steps.find(step => step.uses?.startsWith('actions/checkout@'));
  assert.equal(checkout.with['persist-credentials'], false);
  assert.ok(steps.some(step => step.uses?.startsWith('actions/setup-node@') && step.with['node-version'] === '${{ matrix.node }}'));
});
