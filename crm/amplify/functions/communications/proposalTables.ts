import { resolveModelTable, type StoredModel } from '../storage/models';

// The interactive CRM resolves names from its verified API ID. Keep explicit
// model bindings for workers and test environments without adding Lambda settings.
export function proposalTable(model: StoredModel, environment: NodeJS.ProcessEnv = process.env) {
  const key = model.replace(/([a-z])([A-Z])/g, '$1_$2').toUpperCase() + '_TABLE';
  return resolveModelTable(model, {
    envNames: [key], environment, error: () => new Error('Proposal source storage is unavailable.'),
  });
}
