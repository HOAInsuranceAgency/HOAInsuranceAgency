import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Stack, Stage, Token } from 'aws-cdk-lib';
import { CfnFunction, Code, LayerVersion, type Function as LambdaFunction } from 'aws-cdk-lib/aws-lambda';
import type { backend as Backend } from './backend';

// Only deployment-time, non-secret literals belong in the layer. Leave credentials,
// dynamic references, release controls and Amplify's own settings with Lambda.
const staticKeys = [
  'ACCESS_INDEXES', 'FRONT_CONTACT_ACCOUNT_INDEX', 'FRONT_QUOTE_ACCOUNT_INDEX',
  'HOA_TRANSACTIONAL_MAIL_TABLE', 'HOA_TRANSACTIONAL_MAIL_BUCKET', 'HOA_TRANSACTIONAL_MAIL_PROVIDER',
  'HOA_SES_IDENTITY_ARN', 'HOA_SES_CONFIGURATION_SET',
  'DASHBOARD_PAYMENT_INDEX', 'DASHBOARD_POLICY_DATE_INDEX', 'DASHBOARD_QUOTE_STATUS_INDEX',
  'DASHBOARD_QUOTE_ACCOUNT_INDEX', 'DASHBOARD_INVOICE_LINE_INDEX',
  'LEAD_DELETION_POLICY_INDEX', 'LEAD_DELETION_INVOICE_INDEX',
  'CARRIER_LOSS_ACCOUNT_INDEX', 'UPLOAD_PORTAL_ACCOUNT_INDEX',
  'CRM_BASE_URL', 'SITE_URL', 'SITE_BASE_URL', 'AGENCY_MAILBOX', 'COMMUNICATION_ENV',
] as const;

export const preload = '--require=/opt/hoa.cjs';

export function staticSettings(variables: Record<string, unknown>) {
  const values: Record<string, string> = {};
  for (const key of staticKeys) {
    const value = variables[key];
    if (value === undefined) continue;
    if (typeof value !== 'string' || Token.isUnresolved(value) || value.includes('{{resolve:') || value.includes('\0'))
      throw new Error(`Communications setting ${key} must be a literal string`);
    values[key] = value;
  }
  return values;
}

export function installCommunicationSettings(backend: typeof Backend) {
  const fn = backend.communications.resources.lambda as LambdaFunction;
  const stack = Stack.of(fn);
  const resource = fn.node.defaultChild as CfnFunction;
  const { variables } = stack.resolve(resource.environment);
  const settings = staticSettings(variables);
  const options = variables.NODE_OPTIONS ?? '';
  if (typeof options !== 'string' || Token.isUnresolved(options))
    throw new Error('Expected literal Node options on the communications function');

  // Stage under the CDK assembly, never in the source tree. Code.fromAsset
  // fingerprints both files so a changed value publishes a new layer version.
  const outdir = Stage.of(stack)!.outdir;
  mkdirSync(outdir, { recursive: true });
  const path = mkdtempSync(join(outdir, 'communications-'));
  writeFileSync(join(path, 'hoa.json'), JSON.stringify(settings));
  writeFileSync(join(path, 'hoa.cjs'), "Object.assign(process.env, require('./hoa.json'));\n");
  const layer = new LayerVersion(stack, 'CommunicationsSettings', {
    description: 'Static CRM communications settings for this deployment',
    code: Code.fromAsset(path),
  });
  fn.addLayers(layer);

  // The layer, preload and variable removals travel together in one Lambda
  // configuration update. Both the previous and new code see the same keys
  // before any imports, including during an update or a rollback.
  for (const key of Object.keys(settings)) resource.addPropertyDeletionOverride('Environment.Variables.' + key);
  resource.addPropertyOverride('Environment.Variables.NODE_OPTIONS', [preload, options].filter(Boolean).join(' '));
}
