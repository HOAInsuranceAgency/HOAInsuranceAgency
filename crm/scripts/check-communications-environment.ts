import { ACCOUNT_MODELS, SHARED_MODELS } from '../amplify/functions/crm-access/policy';

// Lambda limits the aggregate environment to 4 KiB. Measure the compact UTF-8
// JSON, including escaping inside ACCESS_INDEXES and Amplify's SSM config.
// CloudFormation expressions are replaced at deploy time. Reserve space for
// the generated names on the retained CRM stacks, including their suffixes.
// An unfamiliar expression must be sized explicitly, never silently omitted.
const apiIdLength = 26;
const modelTables = new Map(
  [...ACCOUNT_MODELS, ...SHARED_MODELS].map(
    (model) => [model.replace(/([a-z])([A-Z])/g, '$1_$2').toUpperCase() + '_TABLE', model] as const,
  ),
);

const resolvedBytes: Record<string, [string, number]> = {
  USER_ACCESS_TABLE: ['Ref', 144],
  COMMUNICATION_TABLE: ['Ref', 152],
  // Retained ProducerCommissions stack name (up to 128), CommissionLedger
  // logical ID with CDK hash (24), separators and generated suffix (28).
  // Explicit string values are still measured at their actual UTF-8 length.
  COMMISSION_TABLE: ['Ref', 180],
  COMMUNICATION_SECRET: ['Ref', 112],
  USER_POOL_ID: ['Ref', 32],
  DOCUMENT_BUCKET: ['Ref', 63],
  COMMUNICATION_ALERT_TOPIC: ['Ref', 200],
  BROKER_FEE_TABLE: ['Ref', 72],
  HOA_MIGRATION_PENDING_ACCOUNT: ['Ref', 12],
  COMMUNICATION_WEBHOOK_URL: ['Fn::GetAtt', 80],
  ACCESS_API_ID: ['Fn::GetAtt', apiIdLength],
};

function deployedValue(key: string, value: unknown): string {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object' && Object.keys(value).length === 1) {
    const expression = Object.keys(value)[0];
    const budget = resolvedBytes[key];
    if (budget && expression === budget[0]) return 'x'.repeat(budget[1]);
    // Amplify selects the physical table name from its ARN. The account
    // access synth check verifies <Model>-<26 character API ID>-NONE.
    const model = modelTables.get(key);
    if (expression === 'Fn::Select' && model) return `${model}-${'x'.repeat(apiIdLength)}-NONE`;
  }
  throw new Error(`Unbudgeted communications Lambda environment value for ${key}`);
}

export function checkCommunicationsEnvironment(variables: Record<string, unknown>): number {
  if (!variables || !Object.keys(variables).length)
    throw new Error('Missing communications Lambda environment');
  const expanded = Object.fromEntries(
    Object.entries(variables).map(([key, value]) => [key, deployedValue(key, value)]),
  );
  const bytes = Buffer.byteLength(JSON.stringify(expanded), 'utf8');
  if (bytes > 4096)
    throw new Error(`Communications Lambda environment exceeds 4096 bytes (estimated ${bytes} bytes)`);
  return bytes;
}
