import { object } from '../api-input';
import { assertPreviewRead } from '../migration-readonly';
import { proposalClientAction } from './service';
export async function handler(event: { arguments?: { input?: unknown }; request?: {headers?:Record<string,string>} }, context?: {awsRequestId?:string}) {
  const input = object(event.arguments?.input);
  try {
    assertPreviewRead(input.action === 'view');
    return await proposalClientAction(input,{...(context?.awsRequestId?{requestId:context.awsRequestId}:{}),...(event.request?.headers?.['user-agent']?{clientUserAgent:event.request.headers['user-agent'].replace(/[\x00-\x1f]/g,' ').slice(0,500)}:{})});
  } catch(error) {
    // Never log tokens, email codes, sessions or signed content.
    return {ok:false,error:error instanceof Error && error.name==='Error'?error.message:'This request could not be completed. Refresh and try again.'};
  }
}
