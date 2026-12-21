// The retained staging API has a different ID from the AppSync URL hostname.
export const stagingApi = 'sia4nrstvrarlosh3oki3kka2m';
export const stagingAccounts = 'Account-' + stagingApi + '-NONE';

export function duplicateStage(env: NodeJS.ProcessEnv = process.env) {
  return (
    env.ACCESS_API_ID === stagingApi &&
    env.HOA_MIGRATION_PREVIEW === 'false' &&
    !!env.COMMUNICATION_TABLE?.startsWith('amplify-d1nuh9rw1hcuxo-staging-branch-3787a09124-')
  );
}
