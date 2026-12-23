import { monitorHandler } from '../monitoring';
import { handler as originalHandler } from './handler';

// The shared wrapper reports failure categories only, never signer inputs or returned documents.
export const handler = monitorHandler(originalHandler, 'proposal-client.handler');
