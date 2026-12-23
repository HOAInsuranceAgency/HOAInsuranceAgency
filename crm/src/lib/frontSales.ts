import { REQUESTED_DOCUMENTS } from '../../../shared/leadDocuments';
import type { Communication, WorkflowContext } from '../../../shared/leadWorkflow';
import { validCalendarDate } from '../../../shared/renewalPolicy';
import type { AccountCommunicationSummary as Summary } from './communicationContracts';
import type { LeadDraft } from './frontLead';

export interface ReadinessItem {
  label: string;
  request: string;
  state: 'present' | 'missing' | 'verify';
  evidence?: string;
}

export function submissionChecklist(s: Summary): ReadinessItem[] {
  const rows: ReadinessItem[] = [];
  const partial = s.moreDocuments ?? s.more;
  function document(label: string, request: string, match: (doc: Summary['documents'][number]) => boolean) {
    const found = s.documents.find(match);
    rows.push({ label, request, state: found ? 'present' : partial ? 'verify' : 'missing', evidence: found?.name });
  }
  // A certificate (ACORD 25), an estimate or an arbitrary application-shaped
  // filename alone cannot establish that an application is on file.
  document('Application', 'A copy of your most recent insurance application', d =>
    (d.category === 'ACORD_FORM' && !/\b(?:certificate|acord[ _-]*25)\b/i.test(d.name) &&
      /(?:\bapplication\b|acord[ _-]*(?:125|126|140|810)\b)/i.test(d.name)) ||
    /(?:insurance|signed|completed)[ _-]+application\b/i.test(d.name));
  const association = !s.type || s.type === 'ASSOCIATION';
  for (const item of REQUESTED_DOCUMENTS) {
    if (!['PRIOR_POLICY', 'LOSS_RUNS', 'STATEMENT_OF_VALUES'].includes(item.category)) continue;
    if (!association && item.category === 'STATEMENT_OF_VALUES') continue;
    const request = item.category === 'LOSS_RUNS' ? 'Loss runs for the past five years, if available'
      : item.category === 'PRIOR_POLICY' ? 'Current policies or declaration pages' : item.label;
    document(item.label, request, d => d.category === item.category);
  }
  const address = [s.address, s.city, s.state, s.zip];
  const missing = ['street', 'city', 'state', 'ZIP'].filter((_, i) => !address[i]?.trim());
  rows.push({ label: 'Property address', request: 'Property address (' + missing.join(', ') + ')',
    state: missing.length ? 'missing' : 'present', evidence: address.filter(Boolean).join(', ') });
  if (association) rows.push({ label: 'Unit count', request: 'Number of units in the association',
    state: s.unitCount && s.unitCount > 0 ? 'present' : 'missing', evidence: s.unitCount ? String(s.unitCount) : undefined });
  rows.push({ label: 'Policy expiration', request: 'Expiration date of the current policy',
    state: s.currentPolicyExpiration ? 'present' : 'missing', evidence: s.currentPolicyExpiration });
  return rows;
}

export function customerActivity(context: WorkflowContext) {
  const accountId = context.workflow?.accountId;
  const thread = context.frontContext;
  const recent = context.communications.filter(c =>
    c.accountId === accountId && !!accountId && c.channel !== 'NOTE' && c.direction !== 'INTERNAL' &&
    !c.internalReport && !c.frontDraft && c.purpose !== 'CARRIER' && c.domain !== 'CARRIER' &&
    !(thread?.purpose === 'CARRIER' && c.conversationId === thread.conversationId) &&
    c.classification !== 'AUTOMATIC' && c.classification !== 'REVIEW' &&
    !['DRAFT', 'FAILED', 'PENDING', 'QUEUED', 'CANCELLED', 'SUPPRESSED'].includes(c.status) &&
    Number.isFinite(Date.parse(c.at))
  ).sort((a,b) => Date.parse(b.at) - Date.parse(a.at));
  const email = thread?.purpose === 'PROSPECT' ? recent.find(c =>
    c.conversationId === thread.conversationId && c.provider === 'front' && c.channel === 'EMAIL' &&
    c.direction === 'INBOUND' && c.status === 'RECEIVED' && /^msg_[a-z0-9]+$/.test(c.providerId)
  ) : undefined;
  return {
    response: recent.find(c => c.direction === 'INBOUND'),
    outreach: recent.find(c => c.direction === 'OUTBOUND'),
    email,
  };
}

/** Only the author's new text is eligible. Never evaluate markup or follow links. */
export function currentMessage(text = '') {
  return text.slice(0, 6000).split(/^(?:\s*>|\s*On .{1,400} wrote:\s*$|\s*(?:From|Sent|Subject):\s|\s*-+\s*(?:Original Message|Forwarded message)|\s*Begin forwarded message:)/im)[0]
    .replace(/https?:\/\/\S+|(?:#magic|[?&](?:token|uploadToken|t))=\S+/gi, '[link]').trim();
}

export function activityExcerpt(c: Communication) {
  const content = currentMessage(c.text || c.summary || c.subject).replace(/\s+/g, ' ');
  return content.length > 125 ? content.slice(0, 122) + '…' : content;
}

function dateISO(raw: string) {
  const numeric = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(raw);
  const named = /^([a-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/i.exec(raw);
  const two = (s: string) => s.padStart(2, '0');
  let date = raw;
  if (numeric) date = numeric[3] + '-' + two(numeric[1]) + '-' + two(numeric[2]);
  if (named) {
    const month = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'].indexOf(named[1].toLowerCase().slice(0,3)) + 1;
    date = named[3] + '-' + two(String(month)) + '-' + two(named[2]);
  }
  return validCalendarDate(date) ? date : undefined;
}

export type EmailSuggestion =
  | { key: 'currentPolicyExpiration'; date: string; evidence: string }
  | { key: 'unitCount'; units: number; evidence: string }
  | { key: 'contact'; name: string; email: string; evidence: string };

export function emailSuggestions(email: Communication, summary: Summary, seed: LeadDraft): EmailSuggestion[] {
  const body = currentMessage(email.text);
  const suggestions: EmailSuggestion[] = [];
  const dates = [...body.matchAll(/\b(?:policy\s+expires?|coverage\s+expires?|expir(?:ation|y)(?:\s+date)?|renewal date)\s*(?:(?:is|on|of)\s+|[:–-]\s*)?(\d{4}-\d{2}-\d{2}|\d{1,2}[/-]\d{1,2}[/-]\d{4}|[a-z]{3,9}\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4})\b/gi)];
  if (dates.length === 1) {
    const date = dateISO(dates[0][1]);
    if (date && date !== summary.currentPolicyExpiration) suggestions.push({ key: 'currentPolicyExpiration', date, evidence: dates[0][0] });
  }
  const counts = [...body.matchAll(/\b(?:there are|(?:we|association|property|building|hoa) (?:have|has)|(?:total )?unit count[:\s]+(?:is)?)\s*(\d{1,6})\s*(?:units?\b|(?=[,.\n]|$))/gi)];
  if (counts.length === 1 && (/\bunits?$/i.test(counts[0][0]) || /unit count/i.test(counts[0][0]))) {
    const units = Number(counts[0][1]);
    if (units > 0 && units <= 100000 && units !== summary.unitCount && (!summary.type || summary.type === 'ASSOCIATION'))
      suggestions.push({ key: 'unitCount', units, evidence: counts[0][0] });
  }
  const contacts = [...body.matchAll(/(?:^|[.!?]\s+)(?:new (?:contact|property manager)|(?:please )?contact|our (?:new )?(?:contact|property manager))\s*(?:is\s+|[:–-]\s*)?([\p{L}][\p{L}'’.-]*(?:[ \t]+[\p{L}][\p{L}'’.-]*){0,4}?)\s*(?:<|\(|,| at )\s*([a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})\b/gimu)];
  const contact = contacts[0];
  const sender = email.from?.trim().toLowerCase();
  const address = contact?.[2]?.toLowerCase() || sender;
  const name = contact?.[1] || (sender && sender === seed.contactEmail.trim().toLowerCase() ? seed.contactName : '');
  if (contacts.length <= 1 && name && name.length <= 200 && address && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(address)
      && !(summary.moreContacts ?? summary.more) && !summary.contacts.some(c => c.email?.trim().toLowerCase() === address)) {
    suggestions.push({ key: 'contact', name, email: address, evidence: contact ? 'Named in this email' : 'Sender of this email' });
  }
  return suggestions;
}

export const replyLabels = {
  introduction: 'Introduction',
  documents: 'Document request',
  followup: 'Quote follow-up',
  renewal: 'Renewal check-in',
} as const;
export type ReplyKind = keyof typeof replyLabels;

export function salesReply(kind: ReplyKind, summary: Summary, email: Communication | undefined, requests: string[], rep?: string) {
  const contact = email?.from && summary.contacts.find(c => c.email?.toLowerCase() === email.from?.toLowerCase());
  const firstName = contact && contact.name && contact.name !== summary.name ? contact.name.trim().split(/\s+/)[0] : '';
  const name = summary.name.replace(/\s+/g, ' ').trim();
  const renewalDate = summary.currentPolicyExpiration && validCalendarDate(summary.currentPolicyExpiration)
    ? new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
      .format(new Date(summary.currentPolicyExpiration + 'T12:00:00Z')) : '';
  const paragraphs = {
    introduction: 'Thank you for reaching out about insurance for ' + name + '. I’d like to learn a little more about the property and your coverage needs. When would be a good time for a short call?',
    documents: 'Could you help us complete the insurance submission for ' + name + '?' +
      (requests.length ? '\n\nWe’re looking for the following items.\n\n' + requests.map(r => '• ' + r).join('\n') :
        ' Please let me know if there are any updated documents we should review.') +
      '\n\nIf you’ve already shared anything, please let me know where to find it. I can provide a secure upload link for documents.',
    followup: 'I’m following up on the quote for ' + name + '. What questions do you have about the options or next steps? I’d be happy to walk through them together.',
    renewal: 'I’m checking in about the insurance renewal for ' + name + (renewalDate ? ' on ' + renewalDate : '') +
      '. Have there been any changes to the property or current coverage that we should consider?',
  };
  return [(firstName ? 'Hi ' + firstName : 'Hello') + ',', paragraphs[kind], 'Thank you,' + (rep ? '\n' + rep : '')].join('\n\n');
}
