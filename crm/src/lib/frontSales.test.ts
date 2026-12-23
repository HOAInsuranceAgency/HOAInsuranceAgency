import { expect, it } from 'vitest';
import type { Communication, WorkflowContext } from '../../../shared/leadWorkflow';
import type { AccountCommunicationSummary } from './communicationContracts';
import { blankLead } from './frontLead';
import { customerActivity, emailSuggestions, salesReply, submissionChecklist } from './frontSales';

const account: AccountCommunicationSummary = {
  name: 'Willow Court HOA', currentPolicyExpiration: '2027-05-20', unitCount: 15, notes: 'Internal handoff text',
  contacts: [{ id: 'j', name: 'Jane Smith', email: 'jane@example.test' }], quotes: [], documents: [], more: false, url: '',
};
const inbound: Communication = {
  accountId: 'a', id: 'message', provider: 'front', providerId: 'msg_one', conversationId: 'cnv_a',
  channel: 'EMAIL', direction: 'INBOUND', status: 'RECEIVED', at: '2027-01-01T00:00:00Z',
  from: 'jane@example.test', text: 'We have 16 units.', version: 1,
};
function suggestions(text: string) {
  return emailSuggestions({ ...inbound, text }, account, blankLead);
}
it('shows missing property fields, recognizes categorized evidence and avoids false requests on partial lists', () => {
  const list = submissionChecklist({ ...account, address: '24 River St', city: 'Newport', documents: [
    { id: 'a', name: 'ACORD 25 Certificate.pdf', category: 'ACORD_FORM' },
    { id: 'b', name: 'Carrier file.pdf', category: 'LOSS_RUNS' },
  ] });
  expect(list.find(r => r.label === 'Property address')).toMatchObject({ state: 'missing', request: 'Property address (state, ZIP)' });
  expect(list.find(r => r.label === 'Application')?.state).toBe('missing');
  expect(list.find(r => r.label === 'Loss runs')?.state).toBe('present');
  const partial = submissionChecklist({ ...account, moreDocuments: true, documents: [
    { id: 'a', name: 'ACORD 125.pdf', category: 'ACORD_FORM' },
  ] });
  expect(partial.find(r => r.label === 'Application')?.state).toBe('present');
  expect(partial.find(r => r.label === 'Loss runs')?.state).toBe('verify');
  expect(submissionChecklist({ ...account, type: 'PERSONAL' }).some(r => r.label === 'Unit count')).toBe(false);
});

it.each(['2028-01-15', '01/15/2028', 'January 15, 2028'])('parses an explicit expiration of %s', raw => {
  expect(suggestions('Our current policy expires on ' + raw + '.')).toMatchObject([{ key: 'currentPolicyExpiration', date: '2028-01-15' }]);
});
it('omits invalid, already saved, ambiguous and quoted values', () => {
  expect(suggestions('Expires tomorrow. Policy expires on 02/30/2027. We have 15 units.')).toEqual([]);
  expect(suggestions('Policy expires on May 20, 2027. New contact: Jane Smith <JANE@example.test>')).toEqual([]);
  expect(suggestions('Policy expires on 4/1/2028. Policy expires on 9/2/2028.')).toEqual([]);
  expect(suggestions('Thanks.\nOn Wednesday Jane wrote:\nPolicy expires on 10/1/2028.\n> We have 35 units.')).toEqual([]);
  expect(suggestions('Thanks.\n-----Original Message-----\nNew contact: Taylor Hale <th@example.test>')).toEqual([]);
  expect(suggestions('We have 45 units. New contact: Taylor Hale <th@example.test>.')).toMatchObject([
    { key: 'unitCount', units: 45 }, { key: 'contact', name: 'Taylor Hale', email: 'th@example.test' },
  ]);
});
it('can add the matching Front sender but never substitutes an unrelated contact or guesses from a partial list', () => {
  const sender = { ...blankLead, contactName: 'Morgan Park', contactEmail: 'morgan@example.test' };
  const message = { ...inbound, from: sender.contactEmail, text: 'Please call me.' };
  expect(emailSuggestions(message, account, sender)).toMatchObject([{ key: 'contact', name: 'Morgan Park' }]);
  expect(emailSuggestions({ ...message, from: 'elsewhere@example.test' }, account, sender)).toEqual([]);
  expect(emailSuggestions(message, { ...account, moreContacts: true }, sender)).toEqual([]);
});
it('sorts actual customer activity and limits the reply target to the active prospect conversation', () => {
  const extra = (updates: Partial<Communication>) => ({ ...inbound, at: '2027-03-01T00:00:00Z', ...updates });
  const outreach = extra({ direction: 'OUTBOUND', text: 'Our last message', status: 'SENT' });
  const context: WorkflowContext = { workflow: { accountId: 'a', name: 'HOA', disposition: 'ACTIVE', version: 1, updatedAt: inbound.at },
    frontContext: { conversationId: 'cnv_a', purpose: 'PROSPECT' }, team: [], issues: [], tasks: [],
    communications: [extra({ accountId: 'b' }), extra({ classification: 'AUTOMATIC' }), extra({ domain: 'CARRIER' }),
      extra({ purpose: 'CARRIER' }), extra({ channel: 'NOTE' }), extra({ internalReport: true }), extra({ status: 'DRAFT' }),
      extra({ status: 'FAILED', direction: 'OUTBOUND' }), inbound, outreach] };
  expect(customerActivity(context)).toEqual({ response: inbound, outreach, email: inbound });
  const other = extra({ conversationId: 'cnv_b' });
  expect(customerActivity({ ...context, communications: [other, inbound] })).toMatchObject({ response: other, email: inbound });
  expect(customerActivity({ ...context, frontContext: { conversationId: 'cnv_a', purpose: 'CARRIER' } }).email).toBeUndefined();
});
it('builds all four editable replies from customer-safe fields and the selected request list', () => {
  for (const kind of ['introduction','documents','followup','renewal'] as const) {
    const body = salesReply(kind, account, inbound, ['Loss runs'], 'Alex');
    expect(body).toContain('Hi Jane,');
    expect(body).toContain('Willow Court HOA');
    expect(body).not.toContain('Internal handoff');
    expect(body.includes('Loss runs')).toBe(kind === 'documents');
    expect(body.includes('May 20, 2027')).toBe(kind === 'renewal');
  }
});
