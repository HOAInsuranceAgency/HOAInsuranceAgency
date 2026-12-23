// @vitest-environment node
import { expect, it } from 'vitest';
import { App, Stack } from 'aws-cdk-lib';
import { Code, Function as Lambda, Runtime, type CfnFunction } from 'aws-cdk-lib/aws-lambda';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installCommunicationSettings, preload, staticSettings } from '../../amplify/communication-settings';
import { checkCommunicationReserve, verifyCommunicationLayer } from '../../scripts/check-communications-layer';

it('enforces a 1 KiB reserve, including JSON escaping and multibyte strings', () => {
  const sample = { VALUE: 'é"\\' };
  const exact = sample.VALUE + 'a'.repeat(3072 - Buffer.byteLength(JSON.stringify(sample)));
  expect(checkCommunicationReserve({ VALUE: exact })).toEqual({ bytes: 3072, remaining: 1024 });
  expect(() => checkCommunicationReserve({ VALUE: exact + 'a' })).toThrow('1023 free');
});

it('moves only allowlisted literals and refuses unresolved settings without logging values', () => {
  const keys = { HOA_TRANSACTIONAL_MAIL_PROVIDER: 'ses', HOA_SES_CONFIGURATION_SET: 'test', ACCESS_INDEXES: '{"Quote.accountId":"index"}', AGENCY_MAILBOX: 'service@example.test' };
  expect(staticSettings({ ...keys, AMPLIFY_SSM_ENV_CONFIG: '{}', COMMUNICATION_SECRET: 'private',
    SENTRY_DSN: 'private', HOA_TRANSACTIONAL_MAIL_RELEASE: 'false', HOA_MIGRATION_PREVIEW: 'true',
    ACCESS_API_ID: 'id', OTHER_INDEX: 'private' })).toEqual(keys);
  for (const value of [{ Ref: 'private' }, '{{resolve:ssm:private}}', 'private\0']) {
    expect(() => staticSettings({ SITE_URL: value })).toThrow(/SITE_URL must be a literal string$/);
  }
});

function build(index: string, options?: string) {
  const outdir = mkdtempSync(join(tmpdir(), 'communications-settings-'));
  try {
    const app = new App({ outdir, context: { 'aws:cdk:bundling-stacks': ['**'] } });
    const stack = new Stack(app, 'Fixture');
    const handler = { runtime: Runtime.NODEJS_22_X, handler: 'index.handler', code: Code.fromInline('exports.handler = async () => true') };
    const fn = new Lambda(stack, 'Communications', { ...handler, environment: {
      ACCESS_API_ID: 'fixture', ACCOUNT_TABLE: 'Account-fixture-NONE', UPLOAD_PORTAL_TABLE: 'UploadPortal-fixture-NONE',
      HOA_TRANSACTIONAL_MAIL_TABLE: 'mail-test', HOA_SES_IDENTITY_ARN: 'test-identity',
      COMMUNICATION_TABLE: 'dedicated-store', HOA_TRANSACTIONAL_MAIL_RELEASE: 'false',
      DASHBOARD_PAYMENT_INDEX: index, SITE_URL: 'https://example.test', ACCESS_INDEXES: '{"a":"b"}',
      AGENCY_MAILBOX: 'quotes+é@example.test', COMMUNICATION_SECRET: 'unchanged',
      HOA_MIGRATION_BUSINESS_HELD: 'true', ...(options && { NODE_OPTIONS: options }),
    } });
    const worker = new Lambda(stack, 'Worker', { ...handler, environment: { SITE_URL: 'https://worker.example.test' } });
    installCommunicationSettings(fn);
    const resources = app.synth().getStackArtifact(stack.artifactId).template.Resources;
    const resource = fn.node.defaultChild as CfnFunction;
    const props = resources[stack.getLogicalId(resource)].Properties;
    const other = resources[stack.getLogicalId(worker.node.defaultChild as CfnFunction)].Properties;
    expect(other.Layers).toBeUndefined();
    expect(other.Environment.Variables.SITE_URL).toBe('https://worker.example.test');
    expect(props.Environment.Variables).toMatchObject({
      COMMUNICATION_SECRET: 'unchanged', HOA_MIGRATION_BUSINESS_HELD: 'true',
      NODE_OPTIONS: [preload, options].filter(Boolean).join(' '),
    });
    verifyCommunicationLayer(resource, resources);
    expect(props.Environment.Variables).toMatchObject({
      ACCESS_API_ID: 'fixture', COMMUNICATION_TABLE: 'dedicated-store', HOA_TRANSACTIONAL_MAIL_RELEASE: 'false',
    });
    for (const key of ['ACCOUNT_TABLE', 'UPLOAD_PORTAL_TABLE', 'ACCESS_INDEXES', 'HOA_TRANSACTIONAL_MAIL_TABLE', 'HOA_SES_IDENTITY_ARN'])
      expect(props.Environment.Variables[key]).toBeUndefined();
    delete props.Environment.Variables.ACCESS_API_ID;
    expect(() => verifyCommunicationLayer(resource, resources)).toThrow('Missing API ID');
    props.Environment.Variables.ACCESS_API_ID = 'fixture';
    const key = resources[props.Layers[0].Ref].Properties.Content.S3Key;
    props.Layers = [];
    expect(() => verifyCommunicationLayer(resource, resources)).toThrow('Missing deployed');
    return key;
  } finally { rmSync(outdir, { recursive: true, force: true }); }
}

it('preloads before the handler with and without source maps, and versions by content', () => {
  const first = build('first', '--enable-source-maps');
  expect(build('first')).toEqual(first);
  expect(build('second')).not.toEqual(first);
}, 30000);
