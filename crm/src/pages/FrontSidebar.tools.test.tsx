import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { webcrypto } from 'node:crypto';
import { individualChannel, individualReference } from '../lib/individualFront';
import { beforeEach, expect, it, vi } from 'vitest';
import type { WorkflowContext } from '../../../shared/leadWorkflow';
import type { AccountCommunicationSummary } from '../lib/communicationContracts';
import { AdminContext } from '../lib/auth';
import { liveUpdates } from '../lib/liveUpdates';
const h = vi.hoisted(() => ({
  request: vi.fn(), draft: vi.fn(), open: vi.fn(),
  select: undefined as undefined | ((event: unknown) => void),
}));
vi.mock('../lib/communications', () => ({ communicationRequest: h.request }));
vi.mock('../lib/client', async original => ({
  ...await original<typeof import('../lib/client')>(),
  client: { models: { Policy: { list: async () => ({ data: [] }) } } },
}));
vi.mock('@frontapp/plugin-sdk', () => ({ default: {
  contextUpdates: { subscribe: (callback: typeof h.select) => { h.select = callback; return { unsubscribe: vi.fn() }; } },
  createDraft: h.draft, openUrl: h.open,
} }));
import FrontSidebar from './FrontSidebar';

const at = '2026-01-01T12:00:00.000Z';
let context: WorkflowContext;
let summary: AccountCommunicationSummary;
const select = (id: string) => act(() => h.select?.({ conversation: { id, subject: 'Renewal', recipient: { name: 'Jane', handle: 'jane@example.test', type: 'email' } } }));
function show(admin = false) {
  render(<AdminContext.Provider value={admin}><FrontSidebar /></AdminContext.Provider>);
  select('cnv_willow');
}
const click = async (name: string | RegExp) => fireEvent.click(await screen.findByRole('button', { name }));
const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
  vi.resetAllMocks();
  h.draft.mockResolvedValue({});
  summary = { name: 'Willow HOA', updatedAt: at, contacts: [{ id: 'c', name: 'Jane Smith', email: 'jane@example.test' }],
    documents: [{ id: 'p', name: 'Policy.pdf', category: 'PRIOR_POLICY' }], quotes: [{ id: 'q', status: 'QUOTED' }],
    more: false, currentPolicyExpiration: '2027-10-10', unitCount: 12, url: 'https://example.test/accounts/a' };
  context = {
    actorId: 'rep', workflow: { accountId: 'a', name: summary.name, updatedAt: at, disposition: 'ACTIVE', salespersonId: 'rep', version: 7 },
    frontContext: { conversationId: 'cnv_willow', purpose: 'PROSPECT' },
    team: ['rep', 'other'].map(userId => ({ userId, name: userId === 'rep' ? 'John' : 'Mary', available: true,
      enabled: true, salesperson: true, handoffEligible: true, email: userId + '@example.test' })),
    snooze: { accountId: 'a', action: 'Call Jane', note: '', followUpOn: '2029-02-20', version: 2 },
    communications: [
      { id: 'in', accountId: 'a', provider: 'front', providerId: 'msg_first', conversationId: 'cnv_willow', from: 'jane@example.test',
        text: 'Policy expires on 3/10/2028. We have 42 units. New contact: Todd Smith <todd@example.test>.',
        channel: 'EMAIL', direction: 'INBOUND', status: 'RECEIVED', at, version: 1 },
      { id: 'out', accountId: 'a', provider: 'front', providerId: 'msg_earlier', conversationId: 'cnv_willow',
        text: 'Please confirm renewal details.', channel: 'EMAIL', direction: 'OUTBOUND', status: 'SENT', at, version: 1 },
    ], tasks: [], issues: [],
  };
  h.request.mockImplementation(async (operation, input) => {
    if (operation === 'context') return structuredClone(context);
    if (operation === 'accountSummary') return { summary };
    if (operation === 'work') return { items: [] };
    if (operation === 'frontHandoffQueue') return { items: [{ name: 'Maple HOA', accountId: 'b', conversationId: 'cnv_maple', at }] };
    if (operation === 'updateFrontLead') summary = { ...summary, ...input.fields, updatedAt: '2026-02-01T12:00:00Z' };
    return { notice: 'Saved.' };
  });
});

const individual = (address = 'Rep@ProtectMyHOA.com', ownerId = 'tea_rep') => {
  const inbox = { id: 'inb_rep', ownerId };
  return {
    id: 'cnv_individual', type: 'email', inboxes: [inbox],
    channels: [{ id: 'cha_rep', type: 'email', inbox, address }],
    recipient: { name: 'Jane', type: 'email', handle: 'jane@example.test' },
  } as unknown as Parameters<typeof individualChannel>[0];
};

it('shows account details and history without owner actions on a shared read-only lead', async () => {
  context.frontContext!.sharedAccess = { collaborate: false, send: false };
  show();
  expect(await screen.findByRole('button', { name: 'Open CRM account' }, { timeout: 4000 })).toBeEnabled();
  expect(screen.getByText('Recent activity')).toBeInTheDocument();
  for (const name of ['Edit lead details', 'Warm handoff', 'Sales replies', 'Set next action']) {
    expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
  }
  expect(screen.queryByText('Add a note')).not.toBeInTheDocument();
  expect(screen.queryByText('Conversation tools')).not.toBeInTheDocument();
});

it('recognizes only the active teammate’s exact agency domain and preserves the shared inbox path', () => {
  expect(individualChannel(individual(), 'tea_rep')?.id).toBe('cha_rep');
  for (const bad of ['rep@protectmyhoa.com.example', 'rep@sub.protectmyhoa.com', 'rep@getgim.com', 'a@b@protectmyhoa.com'])
    expect(individualChannel(individual(bad), 'tea_rep')).toBeUndefined();
  expect(individualChannel(individual(), 'tea_other')).toBeUndefined();
  expect(individualChannel(individual(undefined, 'tim_team'), 'tea_rep')).toBeUndefined();
  expect(individualChannel({ ...individual(), type: 'sms' }, 'tea_rep')).toBeUndefined();
  expect(individualChannel({ ...individual(), channels: [...individual().channels, ...individual('rep@example.test').channels] }, 'tea_rep')).toBeUndefined();
});

async function openIndividual() {
  vi.stubGlobal('crypto', webcrypto);
  const conversation = individual();
  const ref = await individualReference('tea_rep', conversation.id);
  context.frontContext!.conversationId = ref;
  context.communications = [];
  const message = { id: 'msg_direct', date: new Date(at), status: 'inbound', from: { handle: 'jane@example.test' },
    content: { type: 'html', body: '<div>We have 23 units.</div><div>Private inquiry</div><blockquote>New contact: Wrong Person &lt;old@example.test&gt;</blockquote>' } };
  const listMessages = vi.fn().mockResolvedValue({ results: [message, { ...message, id: 'msg_draft', date: undefined }] });
  render(<AdminContext.Provider value={false}><FrontSidebar /></AdminContext.Provider>);
  act(() => h.select?.({ conversation, teammate: { id: 'tea_rep' }, type: 'singleConversation', listMessages }));
  await screen.findByText(/Private inquiry/);
  return { ref, listMessages, message };
}

it('uses the SDK email only in the individual sidebar and saves only a reviewed change', async () => {
  try {
    const { ref } = await openIndividual();
    expect(ref).toMatch(/^pvt_[a-f0-9]{64}$/);
    expect(screen.queryByText('Also post as a Front comment')).toBeNull();
    await click('Email suggestions');
    expect(screen.queryByText('Add contact')).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: /Unit count/ }));
    await click('Save selected updates (1)');
    await screen.findByText('Selected updates saved to the CRM.');
    expect(h.request).toHaveBeenCalledWith('updateFrontLead', expect.objectContaining({ conversationId: ref, fields: { unitCount: 23 } }), true);
    await click('Warm handoff');
    expect((screen.getByLabelText('Short summary') as HTMLTextAreaElement).value).not.toContain('Private inquiry');
    await click(/Back to sales tools/);
    await click('Sales replies');
    await click('Open reply draft');
    await waitFor(() => expect(h.draft).toHaveBeenCalledWith(expect.objectContaining({
      replyOptions: { type: 'reply', originalMessageId: 'msg_direct' },
    })));
    expect(JSON.stringify(h.request.mock.calls)).not.toMatch(/cnv_individual|Private inquiry|msg_direct|tea_rep|cha_rep/);
  } finally { vi.unstubAllGlobals(); }
});

it('refreshes a new message on the same individual thread without retargeting an open reply', async () => {
  const stop = liveUpdates.start('front-private-refresh');
  try {
    const { message } = await openIndividual();
    const update = (id: string, units: number) => {
      const listMessages = vi.fn().mockResolvedValue({ results: [{ ...message, id,
        content: { type: 'text', body: `New inquiry. We have ${units} units.` } }] });
      act(() => {
        h.select?.({ conversation: individual(), teammate: { id: 'tea_rep' }, type: 'singleConversation', listMessages });
        liveUpdates.invalidate(['CRM']);
      });
      return listMessages;
    };
    update('msg_second', 33);
    await screen.findByText(/New inquiry. We have 33 units/);
    expect(screen.queryByText(/Private inquiry/)).toBeNull();
    await click('Email suggestions');
    expect(screen.getByRole('checkbox', { name: /Unit count.*33/ })).not.toBeChecked();
    await click(/Back to sales tools/);
    await click('Sales replies');
    change('Reply text', 'Keep this edit.');
    update('msg_third', 47);
    await click('Open reply draft');
    await screen.findByText(/This conversation changed/);
    expect(screen.getByLabelText('Reply text')).toHaveValue('Keep this edit.');
    expect(h.draft).not.toHaveBeenCalled();
    await click(/Back to sales tools/);
    await screen.findByText(/New inquiry. We have 47 units/, {}, { timeout: 3000 });
    expect(JSON.stringify(h.request.mock.calls)).not.toContain('New inquiry');
  } finally { stop(); vi.unstubAllGlobals(); }
});

it('drops a private draft if the selected Front thread changes during verification', async () => {
  try {
    const { listMessages, message } = await openIndividual();
    await click('Sales replies');
    let finish!: () => void;
    listMessages.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve({ results: [message] }); }));
    await click('Open reply draft');
    await waitFor(() => expect(finish).toBeDefined());
    context.frontContext!.conversationId = 'cnv_other';
    select('cnv_other');
    await act(async () => finish());
    await screen.findByText('Sales summary');
    expect(h.draft).not.toHaveBeenCalled();
    expect(screen.queryByText(/Private inquiry/)).toBeNull();
  } finally { vi.unstubAllGlobals(); }
});

it('lets admins review the saved individual briefing without opening a private conversation', async () => {
  const conversationId = 'pvt_' + '1'.repeat(64);
  const normal = h.request.getMockImplementation()!;
  h.request.mockImplementation(async (operation, input) => operation === 'frontHandoffQueue' ? {
    items: [{ name: 'Maple HOA', accountId: 'b', conversationId, at, review: { from: 'Jane', to: 'Pat',
      summary: 'New board contact', outstanding: 'Application', nextAction: 'Call Pat', version: 4, handoffVersion: 3 } }],
  } : normal(operation, input));
  show(true);
  fireEvent.click(await screen.findByText('Handoff requests'));
  fireEvent.click(await screen.findByText('Maple HOA · Individual inbox'));
  await click('Approve and transfer');
  expect(h.open).not.toHaveBeenCalled();
  expect(h.request).toHaveBeenCalledWith('frontHandoff', {
    decision: 'APPROVE', accountId: 'b', conversationId, version: 4, handoffVersion: 3,
  }, true);
});

it('summarizes the lead and drafts only the missing items the salesperson selects', async () => {
  show();
  await screen.findByText('Sales summary', { exact: false });
  const panel = within(screen.getByRole('region', { name: 'Sales tools' }));
  expect(panel.getByText(/Please confirm renewal details/)).toBeVisible();
  expect(panel.getByText(/Call Jane ·/)).toBeVisible();
  expect(panel.getByText(/1 quoted/)).toBeVisible();
  await click('Submission readiness');
  expect(screen.queryByRole('checkbox', { name: /Current policies/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('checkbox', { name: /Application/ }));
  await click(/Prepare request/);
  const body = (screen.getByLabelText('Reply text') as HTMLTextAreaElement).value;
  expect(body).toContain('Loss runs');
  expect(body).not.toMatch(/application|current policies/i);
  expect(h.draft).not.toHaveBeenCalled();
  change('Reply text', 'Hi Jane, please send your loss runs.');
  await click('Open reply draft');
  await screen.findByText(/Draft prepared/);
  expect(h.draft).toHaveBeenCalledWith({ replyOptions: { type: 'reply', originalMessageId: 'msg_first' },
    content: { type: 'text', body: 'Hi Jane, please send your loss runs.' } });
  expect(h.request.mock.calls.some(([, , write]) => write)).toBe(false);
});

it('accepts only selected suggestions and refreshes the saved details', async () => {
  show();
  await click('Email suggestions');
  expect(screen.getByRole('button', { name: 'Save selected updates (0)' })).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox', { name: /Policy expiration/ }));
  fireEvent.click(screen.getByRole('checkbox', { name: /Add contact/ }));
  expect(h.request.mock.calls.some(([, , write]) => write)).toBe(false);
  await click('Save selected updates (2)');
  await screen.findByText('Selected updates saved to the CRM.');
  expect(h.request).toHaveBeenCalledWith('updateFrontLead', { accountId: 'a', conversationId: 'cnv_willow', updatedAt: at,
    fields: { currentPolicyExpiration: '2028-03-10' }, contact: { name: 'Todd Smith', email: 'todd@example.test', addContact: true } }, true);
  await click('Email suggestions');
  expect(screen.queryByRole('checkbox', { name: /Policy expiration/ })).not.toBeInTheDocument();
});

it('blocks stale draft targets and clears the editor when the selected conversation changes', async () => {
  show();
  await click('Sales replies');
  change('Reply template', 'renewal');
  expect((screen.getByLabelText('Reply text') as HTMLTextAreaElement).value).toContain('October 10, 2027');
  context.communications[0].providerId = 'msg_new';
  await click('Open reply draft');
  await screen.findByText(/This conversation changed/);
  expect(h.draft).not.toHaveBeenCalled();
  let finish!: (value: WorkflowContext) => void;
  h.request.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  await click('Open reply draft');
  select('cnv_other');
  context.communications[0].providerId = 'msg_first';
  await act(async () => finish(context));
  expect(h.draft).not.toHaveBeenCalled();
  expect(screen.queryByLabelText('Reply text')).not.toBeInTheDocument();
});

it('keeps customer replies and suggestions out of carrier threads', async () => {
  context.frontContext!.purpose = 'CARRIER';
  show();
  await click('Submission readiness');
  expect(screen.queryByRole('button', { name: /Prepare request/ })).not.toBeInTheDocument();
  await click(/Back to sales tools/);
  expect(screen.queryByRole('button', { name: 'Sales replies' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Email suggestions' })).not.toBeInTheDocument();
});

it.each([
  [undefined, 'Unassigned'],
  ['tea_unmapped', 'Unmapped teammate'],
  ['tea_mary', 'Mary'],
] as const)('distinguishes the Front assignee %s from the CRM salesperson', async (assigneeId, label) => {
  context.team[1].frontId = 'tea_mary';
  context.frontContext!.assigneeId = assigneeId;
  show();
  expect(await screen.findByText('In Front: ' + label)).toBeVisible();
});

it('requests a warm handoff without changing ownership or granting the rep an admin queue', async () => {
  context.team[1].salesperson = false; // Assignment rights are masked for reps.
  show();
  await click('Warm handoff');
  expect(screen.queryByText('Handoff requests')).not.toBeInTheDocument();
  change('Hand off to', 'other');
  change('Short summary', 'Follow up with the board.');
  change('Outstanding items', 'Loss runs');
  await click('Request handoff');
  await screen.findByText('Saved.');
  expect(h.request).toHaveBeenCalledWith('frontHandoff', {
    decision: 'REQUEST', accountId: 'a', conversationId: 'cnv_willow', version: 7, handoffVersion: 0,
    details: { to: 'other', summary: 'Follow up with the board.', outstanding: 'Loss runs', nextAction: 'Call Jane' },
  }, true);
  expect(h.request.mock.calls.some(([op]) => op === 'setResponsibilities')).toBe(false);
});

it('lets admins open the request queue and approve only the version they reviewed', async () => {
  context.frontHandoff = { accountId: 'a', conversationId: 'cnv_willow', requestedBy: 'rep', version: 3, status: 'PENDING', at,
    from: 'rep', to: 'other', summary: 'Urgent renewal', nextAction: 'Call the manager', outstanding: 'Signed application' };
  show(true);
  fireEvent.click(await screen.findByText('Handoff requests'));
  await click('Maple HOA');
  expect(h.open).toHaveBeenCalledWith('https://app.frontapp.com/open/cnv_maple');
  await click('Warm handoff');
  expect(screen.getByText('Urgent renewal')).toBeVisible();
  await click('Approve and transfer');
  await screen.findByText('Saved.');
  expect(h.request).toHaveBeenCalledWith('frontHandoff', {
    accountId: 'a', conversationId: 'cnv_willow', version: 7, handoffVersion: 3, decision: 'APPROVE',
  }, true);
});
