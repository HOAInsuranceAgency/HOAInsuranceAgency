import { requestPublicApi, type PublicApiOptions, type PublicRequest } from '../../../shared/webLeadApi';
import { assertWebsiteActionsEnabled } from './migrationPreview';

/** All public website requests, including lead intake, honor the preview lock. */
export const sendWebsiteRequest: PublicRequest = (url, init) => {
  assertWebsiteActionsEnabled();
  return fetch(url, init);
};

export function publicApi(query: string, variables: Record<string, unknown>, field: string, options: PublicApiOptions) {
  return requestPublicApi(sendWebsiteRequest, query, variables, field, options);
}
