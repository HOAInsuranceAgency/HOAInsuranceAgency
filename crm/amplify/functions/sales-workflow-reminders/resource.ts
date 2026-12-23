import {defineFunction} from '@aws-amplify/backend';
export const salesWorkflowReminders=defineFunction({name:'sales-workflow-reminders',entry:'./handler.sentry.ts',resourceGroupName:'sales-workflow-reminders',timeoutSeconds:180,memoryMB:512});
