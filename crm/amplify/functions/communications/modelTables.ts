// installAccountAccess checks the physical name of every generated model
// against this convention during synthesis. Only the interactive Lambda
// needs these aliases. Workers and dedicated storage keep their own bindings.
export const communicationModels = [
  'Account', 'Contact', 'PriorCarrier', 'LeadReply', 'Party', 'PartyAffiliation',
  'AccountRelationship', 'UploadPortal', 'Quote', 'Certificate', 'Document',
  'Activity', 'Carrier', 'UserProfile', 'Building', 'Policy',
] as const;

export const modelVariable = (model: string) =>
  model.replace(/([a-z])([A-Z])/g, '$1_$2').toUpperCase() + '_TABLE';

export function configureCommunicationTables(env: NodeJS.ProcessEnv) {
  const apiId = env.ACCESS_API_ID;
  if (!apiId) throw new Error('Communication model API is not configured.');
  for (const model of communicationModels) {
    env[modelVariable(model)] ??= `${model}-${apiId}-NONE`;
  }
  // Broker fee and proposal links point to the same branch-specific site.
  if (env.SITE_URL) env.SITE_BASE_URL ??= env.SITE_URL;
}
