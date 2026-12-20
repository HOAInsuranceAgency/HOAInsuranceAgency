import type { ApplicationConversation, ApplicationMessage, ApplicationMessageList } from '@frontapp/plugin-sdk';
import type { Communication, WorkflowContext } from '../../../shared/leadWorkflow';
import { isIndividualThread } from '../../../shared/frontLead';
import { currentMessage } from './frontSales';

export type ReadIndividualMail = () => Promise<ApplicationMessageList>;

/** Keep shared conversations on the existing server-verified path. Only the
 * selected teammate's own Front email channel can enter individual mode. */
export function individualChannel(thread: ApplicationConversation, teammate?: string) {
  if (thread.type !== 'email' || !teammate || !/^tea_[a-z0-9]+$/.test(teammate) ||
      !/^cnv_[a-z0-9]+$/.test(thread.id) || !thread.channels?.length || !thread.inboxes?.length) return;
  if (!thread.inboxes.every(inbox => inbox.ownerId === teammate)) return;
  if (!thread.channels.every(channel =>
    channel.type === 'email' && /^cha_[a-z0-9]+$/.test(channel.id) &&
    channel.inbox?.ownerId === teammate && thread.inboxes.some(i => i.id === channel.inbox.id) &&
    /^[a-z0-9_.+'-]+@protectmyhoa\.com$/i.test(channel.address))) return;
  return thread.channels[0];
}

// There is no Front API call for an individual bookmark. The server additionally
// namespaces the opaque reference by the authenticated CRM user.
export async function individualReference(teammate: string, conversationId: string) {
  const data = new TextEncoder().encode(teammate + ':' + conversationId);
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return 'pvt_' + Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

function messageText(content: ApplicationMessage['content']) {
  if (!content) return '';
  if (content.type === 'text') return currentMessage(content.body);
  // A detached template keeps remote images inert. Never render incoming HTML.
  const template = document.createElement('template');
  template.innerHTML = content.body.slice(0, 150_000);
  template.content.querySelectorAll('script,style,blockquote,.gmail_quote,#divRplyFwdMsg,head').forEach(el => el.remove());
  template.content.querySelectorAll('br,p,div,li,tr').forEach(el => el.after('\n'));
  return currentMessage(template.content.textContent || '');
}

/** These previews stay in memory, separate from the persisted CRM timeline. */
export async function individualActivity(context: WorkflowContext, read?: ReadIndividualMail): Promise<Communication[]> {
  const thread = context.frontContext;
  const accountId = context.workflow?.accountId;
  if (!read || !accountId || !thread || !isIndividualThread(thread.conversationId) || thread.purpose !== 'PROSPECT') return [];
  const { results } = await read();
  const recent: Communication[] = [];
  for (const m of results) {
    const date = m.date && new Date(m.date);
    if (!date || !Number.isFinite(date.getTime()) || !/^msg_[a-z0-9]+$/.test(m.id) ||
        !['inbound', 'outbound'].includes(m.status) ||
        /^(automatic reply|auto.?reply|out of office|delivery status notification|undeliverable)/i.test(m.subject || '')) continue;
    const incoming = m.status === 'inbound';
    const from = m.from?.handle;
    if (incoming && (!from || !/^[^\s@]+@[^\s@]+$/.test(from) || /@protectmyhoa\.com$/i.test(from))) continue;
    recent.push({
      accountId, conversationId: thread.conversationId, id: m.id, providerId: m.id, provider: 'front',
      channel: 'EMAIL', at: date.toISOString(), from, text: messageText(m.content),
      direction: incoming ? 'INBOUND' : 'OUTBOUND', status: incoming ? 'RECEIVED' : 'SENT', version: 1,
    });
  }
  return recent;
}
