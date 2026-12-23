import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { AssetStaging, Stack } from 'aws-cdk-lib';
import type { CfnFunction } from 'aws-cdk-lib/aws-lambda';
import { communicationTableAliases, preload, staticSettings } from '../amplify/communication-settings';
import { checkCommunicationsEnvironment } from './check-communications-environment';

export function checkCommunicationReserve(variables: Record<string, unknown>) {
  const bytes = checkCommunicationsEnvironment(variables);
  const remaining = 4096 - bytes;
  if (remaining < 1024) throw new Error(`Communications Lambda must keep 1024 bytes free (estimated ${remaining} free)`);
  return { bytes, remaining };
}

// Check the emitted configuration, then run the exact packaged preload in a
// clean child process. Compare values in the child so no setting is logged.
export function verifyCommunicationLayer(resource: CfnFunction, resources: Record<string, {
  Type: string;
  Properties: {
    Layers?: { Ref?: string }[];
    Content?: { S3Key?: unknown };
    Environment?: { Variables?: Record<string, unknown> };
  };
}>) {
  const stack = Stack.of(resource);
  const props = resources[stack.getLogicalId(resource)].Properties;
  const variables = props.Environment?.Variables;
  const declared = stack.resolve(resource.environment).variables;
  const expected = staticSettings(declared);
  const aliases = communicationTableAliases(declared);
  if (Object.keys(aliases).length && !variables?.ACCESS_API_ID)
    throw new Error('Missing API ID for communications table aliases');
  for (const [key, model] of Object.entries(aliases)) expected[key] = model + '-fixture-NONE';
  if (!variables || variables.NODE_OPTIONS !== [preload, declared.NODE_OPTIONS].filter(Boolean).join(' ') ||
      !expected.DASHBOARD_PAYMENT_INDEX || Object.keys(expected).some(key => key in variables))
    throw new Error('Missing or conflicting communications layer configuration');
  const key = props.Layers?.map(layer => layer.Ref ? resources[layer.Ref] : undefined)
    .find(layer => layer && layer.Type === 'AWS::Lambda::LayerVersion' && layer.Properties.Content)?.Properties.Content?.S3Key;
  const asset = stack.node.root.node.findAll().find((node): node is AssetStaging =>
    node instanceof AssetStaging && !!key && JSON.stringify(key).includes(node.assetHash));
  if (!asset) throw new Error('Missing deployed communications settings asset');
  const file = join(asset.absoluteStagedPath, 'hoa.cjs').replaceAll('\\', '/');
  const test = spawnSync(process.execPath, ['-e', `
    const expected = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
    if (Object.entries(expected).some(([k,v]) => process.env[k] !== v)) process.exit(1);
  `], {
    env: { ACCESS_API_ID: 'fixture', NODE_OPTIONS: variables.NODE_OPTIONS.replace('/opt/hoa.cjs', '"' + file + '"') },
    input: JSON.stringify(expected), windowsHide: true, timeout: 10000,
  });
  if (test.status !== 0) throw new Error('Communications layer did not restore all static settings at startup');
  const { bytes, remaining } = checkCommunicationReserve(variables);
  console.log(`Communications Lambda environment: estimated ${bytes} / 4096 bytes, ${remaining} free. Verified ${Object.keys(expected).length} settings at startup.`);
}
