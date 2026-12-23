import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Stack, Stage, Token } from 'aws-cdk-lib';
import { CfnFunction, Code, LayerVersion, type Function as LambdaFunction, type IFunction } from 'aws-cdk-lib/aws-lambda';

// Only deployment-time, non-secret literals belong in the layer. Leave credentials,
// dynamic references, release controls and Amplify's own settings with Lambda.
const staticKeys = [
  'ACCESS_INDEXES',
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

// installAccountAccess verifies every generated table name at synth time.
// Reconstruct only these redundant per-model aliases, before any handler imports.
// Retain ACCESS_API_ID, private tables, credentials and release gates on the function.
export function communicationTableAliases(variables: Record<string, unknown>) {
  const aliases: Record<string, string> = {};
  if (!variables.ACCESS_API_ID) return aliases;
  for (const model of ['Account', 'Activity', 'Carrier', 'Certificate', 'Document', 'Quote', 'UploadPortal']) {
    const key = model.replace(/([a-z])([A-Z])/g, '$1_$2').toUpperCase() + '_TABLE';
    if (variables[key] !== undefined) aliases[key] = model;
  }
  return aliases;
}

export function installCommunicationSettings(fn: IFunction) {
  const stack = Stack.of(fn);
  const resource = fn.node.defaultChild as CfnFunction;
  const { variables } = stack.resolve(resource.environment);
  const settings = staticSettings(variables);
  const aliases = communicationTableAliases(variables);
  const options = variables.NODE_OPTIONS ?? '';
  if (typeof options !== 'string' || Token.isUnresolved(options))
    throw new Error('Expected literal Node options on the communications function');

  // Stage under the CDK assembly, never in the source tree. Code.fromAsset
  // fingerprints both files so a changed value publishes a new layer version.
  const outdir = Stage.of(stack)!.outdir;
  mkdirSync(outdir, { recursive: true });
  const path = mkdtempSync(join(outdir, 'communications-'));
  writeFileSync(join(path, 'hoa.json'), JSON.stringify(settings));
  writeFileSync(join(path, 'hoa.cjs'), [
    "Object.assign(process.env, require('./hoa.json'));",
    "const aliases = " + JSON.stringify(aliases) + ";",
    "for (const [key, model] of Object.entries(aliases)) {",
    "  if (!process.env.ACCESS_API_ID) throw new Error('Missing communications API ID');",
    "  process.env[key] = model + '-' + process.env.ACCESS_API_ID + '-NONE';",
    "}", "",
  ].join('\n'));
  const layer = new LayerVersion(stack, 'CommunicationsSettings', {
    description: 'Static CRM communications settings for this deployment',
    code: Code.fromAsset(path),
  });
  (fn as LambdaFunction).addLayers(layer);

  // The layer, preload and variable removals travel together in one Lambda
  // configuration update. Both the previous and new code see the same keys
  // before any imports, including during an update or a rollback.
  for (const key of [...Object.keys(settings), ...Object.keys(aliases)]) resource.addPropertyDeletionOverride('Environment.Variables.' + key);
  resource.addPropertyOverride('Environment.Variables.NODE_OPTIONS', [preload, options].filter(Boolean).join(' '));
}
