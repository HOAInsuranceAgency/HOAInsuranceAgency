import { defineFunction } from '@aws-amplify/backend';
export const proposalClient = defineFunction({ name: 'proposal-client', entry: './handler.sentry.ts', timeoutSeconds: 30, memoryMB: 512, resourceGroupName: 'data' });
