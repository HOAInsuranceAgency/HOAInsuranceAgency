import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { HostedDuplicates } from '../features/duplicates/HostedDuplicates';
import { blank } from '../features/duplicates/model';
import { emptyLeadSnooze } from '../../../shared/leadSnooze';
import { addCalendarDays } from '../../../shared/renewalPolicy';
import { agencyDay } from '../../../shared/agencyTime';

const h = vi.hoisted(() => ({
  request: vi.fn(), check: vi.fn(), accounts: vi.fn(), contacts: vi.fn(), account: vi.fn(), carriers: vi.fn(),
  select: undefined as undefined | ((event: unknown) => void),
}));
vi.mock('../lib/communications', () => ({ communicationRequest: h.request }));
vi.mock('../lib/client', async original => ({
  ...await original<typeof import('../lib/client')>(),
  client: { models: { Account: { list: h.accounts, get: h.account }, Contact: { list: h.contacts }, PriorCarrier: { list: h.carriers }, Policy: { list: async () => ({ data: [] }) } } },
}));
vi.mock('@frontapp/plugin-sdk', () => ({ default: {
  contextUpdates: { subscribe: (callback: typeof h.select) => { h.select = callback; return { unsubscribe: vi.fn() }; } },
} }));
import FrontSidebar from './FrontSidebar';

let linked = false;
const today = agencyDay(new Date().toISOString());
const lead = { id: 'a1', name: 'Oak Lane HOA', updatedAt: '2026-01-01T00:00:00Z', stage: 'LEAD', unitCount: 28 };
const select = (id: string, recipient = { name: 'Pat Lee', handle: 'pat@example.test', type: 'email' }) =>
  act(() => h.select?.({ conversation: { id, recipient, subject: 'Re: Insurance quote for Oak Lane HOA' } }));
const click = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }));
const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
  vi.resetAllMocks();
  linked = false;
  h.check.mockResolvedValue({ matches: [], invalid: false, proof: 'approved-check' });
  h.accounts.mockResolvedValue({ data: [] });
  h.contacts.mockResolvedValue({ data: [] });
  h.carriers.mockResolvedValue({ data: [] });
  h.account.mockResolvedValue({ data: lead });
  h.request.mockImplementation(async (op, input) => {
    if (op === 'duplicateReview' && input.op === 'check') return { result: await h.check(input) };
    if (op === 'duplicateReview' && input.op === 'summary') return {
      result: { accounts: [{ ...blank(), id: lead.id, name: lead.name, version: Date.parse(lead.updatedAt) }] },
    };
    if (op === 'context') return {
      workflow: linked ? { accountId: 'a1', name: lead.name, disposition: 'ACTIVE', salespersonId: 'rep', version: 1 } : null,
      snooze: linked ? emptyLeadSnooze('a1') : undefined, communications: [], issues: [], tasks: [],
      actorId: 'rep', team: [{ userId: 'rep', name: 'Test Rep', enabled: true, salesperson: true, available: true }],
    };
    if (op === 'accountSummary') return { summary: { name: lead.name, contacts: [], quotes: [], documents: [] } };
    if (op === 'createLead' || op === 'linkConversation') { linked = true; return { id: 'a1' }; }
    if (op === 'saveLeadSnooze') return { snooze: { ...input, version: input.version + 1 } };
    if (op === 'work') return { items: [] };
    return {};
  });
  render(<MemoryRouter initialEntries={['/front-sidebar/']}>
    <HostedDuplicates><FrontSidebar /></HostedDuplicates>
  </MemoryRouter>);
});

// The read-only duplicate index uses the communicationWrite transport.
const hasWrites = () => h.request.mock.calls.some(([op, input, write]) =>
  write && !(op === 'duplicateReview' && input.op === 'check'));

it('links an indexed match and checks additional contacts only on request without listing accounts', async () => {
  const existing = { id: 'existing', name: 'The Oak Lane Homeowners Association, Inc.', state: 'MA' };
  h.check.mockResolvedValueOnce({ matches: [{ record: existing, reason: 'name' }, { reason: 'address', token: 'restricted' }] });
  h.contacts.mockResolvedValueOnce({ data: [], nextToken: 'second' })
    .mockResolvedValueOnce({ data: [{ accountId: 'existing', email: 'PAT@example.test' }] });
  select('cnv_1');
  await click('Create lead');
  expect(screen.getByLabelText('Association or client')).toHaveValue('Oak Lane HOA');
  expect(screen.getByLabelText('Contact name')).toHaveValue('Pat Lee');
  expect(screen.getByLabelText('Contact email')).toHaveValue('pat@example.test');
  expect(screen.getByLabelText('Lead source')).toHaveValue('EMAIL');
  await click('Check for duplicates');
  await screen.findByText('Similar name');
  expect(h.check).toHaveBeenCalledWith(expect.objectContaining({
    draft: expect.objectContaining({ name: 'Oak Lane HOA', contactEmail: 'pat@example.test' }), session: expect.any(String),
  }));
  expect(h.contacts).toHaveBeenCalledTimes(1);
  expect(screen.getAllByRole('button', { name: /^Link to / })).toHaveLength(1);
  await click('Check more contacts');
  await screen.findByText('Similar name · Contact email');
  expect(h.contacts).toHaveBeenLastCalledWith(expect.objectContaining({ nextToken: 'second', limit: 100 }));
  expect(h.check).toHaveBeenCalledTimes(1);
  expect(h.accounts).not.toHaveBeenCalled();
  expect(h.account).not.toHaveBeenCalled();
  expect(hasWrites()).toBe(false);
  await click('Link to The Oak Lane Homeowners Association, Inc.');
  await screen.findByText('Conversation linked to the existing account.');
  expect(h.request).toHaveBeenCalledWith('linkConversation', { accountId: 'existing', conversationId: 'cnv_1', purpose: 'PROSPECT' }, true);
  expect(h.request.mock.calls.some(([op]) => op === 'createLead')).toBe(false);
});

const warning = {
  changed: true, invalid: false, proof: 'reviewed',
  matches: [{ reason: 'name', token: 'restricted', priority: 'possible', basis: 'Similar name' }],
};

it('cancels an open duplicate warning on switch and lets the next conversation start its own review', async () => {
  h.check.mockResolvedValue(warning);
  select('cnv_first');
  await click('Create lead');
  await click('Check for duplicates');
  await click('Create and link lead');
  await screen.findByRole('button', { name: 'Flag for Owner' });
  select('cnv_second');
  await screen.findByRole('button', { name: 'Create lead' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(hasWrites()).toBe(false);

  await click('Create lead');
  change('Association or client', 'Willow HOA');
  await click('Check for duplicates');
  await click('Create and link lead');
  expect(await screen.findByRole('dialog')).toHaveTextContent('Willow HOA');
  await click('Return to editing');
  expect(hasWrites()).toBe(false);
});

it.each([true, false])('ignores late duplicate decisions after switching conversations (warning %s)', async warn => {
  select('cnv_first');
  await click('Create lead');
  await click('Check for duplicates');
  await screen.findByRole('button', { name: 'Create and link lead' });
  let finish!: () => void;
  h.check.mockImplementationOnce(() => new Promise(resolve => {
    finish = () => resolve(warn ? warning : { matches: [], proof: 'approved' });
  }));
  await click('Create and link lead');
  await waitFor(() => expect(finish).toBeDefined());
  select('cnv_second');
  await act(async () => finish());
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(hasWrites()).toBe(false);
});

it('closes an edit comparison when leaving the Front conversation', async () => {
  linked = true;
  h.check.mockResolvedValue({ ...warning, matches: [{ ...warning.matches[0],
    record: { ...blank(), id: 'other', name: 'Willow Association' } }] });
  select('cnv_first');
  await click('Edit lead details');
  await screen.findByDisplayValue(lead.name);
  change('Association or client', 'Willow HOA');
  await click('Save changes');
  await click('Compare');
  await screen.findByRole('button', { name: 'Submit for Owner review' });
  select('cnv_second');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(h.request.mock.calls.some(([op, input]) => op === 'updateFrontLead' || input.op === 'propose')).toBe(false);
});

it('prefills labeled association fields and reviews them before creating a lead from an unmatched thread', async () => {
  act(() => h.select?.({ conversation: {
    id: 'cnv_new', subject: 'Fwd: Quote requested', recipient: {
      name: 'Pat Lee', type: 'email', handle: 'pat@example.test', contact: {
        customAttributes: [
          { name: 'Association name', type: 'string', value: 'Harbor HOA' },
          { name: 'Address', type: 'string', value: 'Manager office' },
          { name: 'Property address', type: 'string', value: '1 Water Street' },
          { name: 'Property state', type: 'string', value: 'Massachusetts' },
          { name: 'Unit count', type: 'number', value: 42 },
        ],
      },
    },
  } }));
  await click('Create lead');
  expect(screen.getByLabelText('Street address')).toHaveValue('1 Water Street');
  expect(screen.getByLabelText('State')).toHaveValue('MA');
  await click('Check for duplicates');
  await screen.findByText('42 units');
  expect(hasWrites()).toBe(false);
  await click('Create and link lead');
  await screen.findByText('Lead created and linked to this conversation.');
  expect(h.request).toHaveBeenCalledWith('createLead', expect.objectContaining({
    fields: expect.objectContaining({ name: 'Harbor HOA', address: '1 Water Street', state: 'MA', unitCount: 42 }),
    front: expect.objectContaining({ conversationId: 'cnv_new' }),
  }), true);
});

it('stops on an incomplete duplicate check and lets a rep deliberately create a separate association for the same manager', async () => {
  h.check.mockRejectedValueOnce(new Error('Search temporarily unavailable'));
  h.account.mockResolvedValueOnce({ data: { id: 'other', name: 'Birch HOA' } });
  h.contacts.mockResolvedValue({ data: [{ accountId: 'other', email: 'pat@example.test' }] });
  select('cnv_2');
  await click('Create lead');
  change('Contact phone', '6175550111');
  await click('Check for duplicates');
  expect(await screen.findByRole('alert')).toHaveTextContent('Search temporarily unavailable');
  expect(screen.queryByText('Create and link lead')).not.toBeInTheDocument();
  await click('Check for duplicates');
  await click('Create a separate lead');
  await screen.findByText('Lead created and linked to this conversation.');
  expect(h.request).toHaveBeenCalledWith('createLead', expect.objectContaining({
    requestId: expect.any(String), salespersonId: 'rep',
    fields: expect.objectContaining({ name: 'Oak Lane HOA', leadSource: 'EMAIL' }),
    front: expect.objectContaining({ conversationId: 'cnv_2', contact: { name: 'Pat Lee', email: 'pat@example.test', phone: '6175550111' } }),
  }), true);
});

it('recognizes a phone inquiry even when the CRM formats the number differently', async () => {
  h.account.mockResolvedValueOnce({ data: { id: 'a2', name: 'Beach HOA' } });
  h.contacts.mockResolvedValueOnce({ data: [{ accountId: 'retired', phone: '(617) 555-0101', validUntil: '1999-01-01' }], nextToken: 'more' })
    .mockResolvedValueOnce({ data: [], errors: [{ message: 'Contact check failed' }] })
    .mockResolvedValueOnce({ data: [{ accountId: 'a2', phone: '(617) 555-0101' }] });
  select('cnv_sms', { type: 'phone', handle: '+16175550101', name: 'Jules' });
  await click('Create lead');
  expect(screen.getByLabelText('Lead source')).toHaveValue('PHONE');
  await click('Check for duplicates');
  await click('Check more contacts');
  expect(await screen.findByRole('alert')).toHaveTextContent('Contact check failed');
  expect(screen.queryByText(/No matches found/)).toBeNull();
  expect(h.account).not.toHaveBeenCalled();
  await click('Check more contacts');
  expect(await screen.findByText('Contact phone')).toBeVisible();
  expect(h.account).toHaveBeenCalledTimes(1);
  expect(h.account).toHaveBeenCalledWith({ id: 'a2' }, expect.anything());
  expect(screen.getByRole('button', { name: 'Link to Beach HOA' })).toBeVisible();
});

it('discards the old review when switching Front conversations during the duplicate search', async () => {
  let finish!: (value: unknown) => void;
  h.check.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  select('cnv_3');
  await click('Create lead');
  await click('Check for duplicates');
  select('cnv_4', { name: 'Alex', handle: 'alex@example.test', type: 'email' });
  await click('Create lead');
  await act(async () => finish({ matches: [{ record: lead, reason: 'name' }] }));
  expect(screen.getByLabelText('Contact name')).toHaveValue('Alex');
  expect(screen.queryByText('Review new lead')).not.toBeInTheDocument();
  expect(hasWrites()).toBe(false);
});

it('edits only the chosen contact and coverage and updates the address, count and expiration', async () => {
  linked = true;
  const base = { accountId: lead.id, updatedAt: lead.updatedAt };
  h.contacts.mockResolvedValue({ data: [
    { ...base, id: 'old', name: 'Former contact', validUntil: '2000-01-01' },
    { ...base, id: 'c1', name: 'Pat', isPrimary: true }, { ...base, id: 'c2', name: 'Lee' },
  ] });
  h.carriers.mockResolvedValue({ data: [
    { ...base, id: 'p1', carrierName: 'Carrier A', lineOfBusiness: 'Property' },
    { ...base, id: 'p2', carrierName: 'Carrier B', lineOfBusiness: 'Liability' },
  ] });
  select('cnv_5');
  await click('Edit lead details');
  await screen.findByDisplayValue('Pat');
  expect(screen.queryByText('Former contact')).not.toBeInTheDocument();
  change('Contact to edit', 'c2');
  change('Contact email', 'lee@example.test');
  change('Street address', '100 Example Street');
  change('Unit count', '45');
  change('Current policy expiration', '2028-09-30');
  change('Coverage to edit', 'p2');
  expect(screen.getByLabelText('Current carrier')).toHaveValue('Carrier B');
  change('Current carrier', 'New Mutual');
  await click('Save changes');
  await screen.findByText('Lead details saved.');
  expect(h.request).toHaveBeenCalledWith('updateFrontLead', {
    accountId: 'a1', conversationId: 'cnv_5', updatedAt: lead.updatedAt,
    duplicateCheck: { proof: 'approved-check', requestId: expect.any(String) },
    fields: { address: '100 Example Street', unitCount: 45, currentPolicyExpiration: '2028-09-30' },
    contact: { id: 'c2', updatedAt: lead.updatedAt, name: 'Lee', email: 'lee@example.test' },
    carrier: { id: 'p2', updatedAt: lead.updatedAt, carrierName: 'New Mutual' },
  }, true);
});

it('shows the saved next action above activity, retains the note and completes the same follow-up', async () => {
  linked = true;
  select('cnv_6');
  await click('Set next action');
  const date = addCalendarDays(today, 4);
  change('Action', 'Call the manager');
  change('Follow-up date', date);
  change('Follow-up note', 'Confirm how many buildings to quote.');
  await click('Save next action');
  const panel = within(screen.getByRole('region', { name: 'Next action' }));
  await panel.findByText('Call the manager');
  expect(panel.getByText('Confirm how many buildings to quote.')).toBeVisible();
  expect(h.request).toHaveBeenCalledWith('saveLeadSnooze', {
    accountId: 'a1', version: 0, followUpOn: date, action: 'Call the manager', note: 'Confirm how many buildings to quote.',
  }, true);
  await click('Mark complete');
  await waitFor(() => expect(panel.queryByText('Call the manager')).not.toBeInTheDocument());
  expect(h.request).toHaveBeenCalledWith('saveLeadSnooze', { accountId: 'a1', version: 1, followUpOn: null, note: '' }, true);
});
