import { publicApi } from './publicApi';
export async function proposalClientRequest(input: Record<string, unknown>): Promise<Record<string, unknown>> {
  return publicApi('mutation ProposalClientAction($input: AWSJSON!) { proposalClientAction(input: $input) }', { input: JSON.stringify(input) }, 'proposalClientAction', {
    url: import.meta.env.PUBLIC_CRM_API_URL, key: import.meta.env.PUBLIC_CRM_API_KEY,
    configurationError: 'Proposal signing is unavailable on this build.', invalid: 'The proposal response could not be read.', refused: 'This proposal request could not be completed.',
    request: { credentials: 'omit', referrerPolicy: 'no-referrer' },
  });
}
