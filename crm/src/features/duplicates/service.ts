import { isDuplicateLookup } from '../../../../shared/apiOperations';
import { communicationRequest } from '../../lib/communications';
import type { Call, Request } from './model';
import { createWarningFlow } from './warningFlow';
export type { Pending } from './warningFlow';
export const changedEvent = 'crm-duplicate-change';
export const call: Call = async <T>(req: Request) => {
  const { result } = await communicationRequest('duplicateReview', req, true);
  if (!isDuplicateLookup(req.op)) window.dispatchEvent(new Event(changedEvent));
  return result as T;
};
export const { buildDraft, attachGate, prepare } = createWarningFlow(call);
