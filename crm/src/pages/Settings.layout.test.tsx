import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({ admin: true, owner: false, save: vi.fn(), request: vi.fn() }));
vi.mock('aws-amplify', () => ({
  Amplify: { getConfig: () => ({ API: { GraphQL: { endpoint: 'https://6ibyan35zrfixjwpspnoi6dc2q.appsync-api.us-east-1.amazonaws.com/graphql' } } }) },
}));
vi.mock('../lib/communications', () => ({ communicationRequest: h.request }));
vi.mock('../lib/auth', () => ({ useIsAdmin: () => h.admin, useIsOwner: () => h.owner }));
vi.mock('../lib/agencySettings', () => ({ EMPTY_IDENTIFIERS: { agencyNpn: '', drlpNpn: '', agencyEin: '' }, loadAgencyIdentifiers: async () => ({agencyNpn:'123',drlpNpn:'456',agencyEin:'12-3456789'}), saveAgencyIdentifiers: h.save }));
vi.mock('../lib/scopedStorage', () => ({ list: async () => ({items:[]}), uploadData: vi.fn() }));
vi.mock('../components/BrokerFeeSettings', () => ({ default: () => <input aria-label="Broker fee draft" defaultValue=""/> }));
vi.mock('../components/Licensing', () => ({ default: () => <div>License tools</div> }));
vi.mock('../components/SignatureManager', () => ({ default: () => <input aria-label="Signature draft" defaultValue=""/> }));
vi.mock('../components/CommunicationSettings', () => ({ default: () => <div>Integration settings</div> }));
vi.mock('../components/MarketingReportSettings', () => ({ default: () => <div>Report settings</div> }));
vi.mock('./Team', () => ({ default: () => <div>Team settings</div> }));
import Settings from './Settings';
import { StagingDuplicates } from '../features/duplicates/StagingDuplicates';
import type { UserProfile } from '../lib/client';
const profile = { userId:'test', firstName:'Alex', lastName:'Sales' } as UserProfile;
beforeEach(() => { h.admin = true; h.owner = false; h.request.mockReset(); h.save.mockReset(); });
it('keeps unsaved agency and signature drafts when switching sections and tabs', async () => {
  render(<MemoryRouter initialEntries={['/settings?tab=agency']}><Settings profile={profile}/></MemoryRouter>);
  const npn = await screen.findByLabelText('Agency NPN');
  // Wait for the loaded identifiers to seed the form before testing draft retention.
  await waitFor(() => expect(npn).toHaveValue('123'));
  fireEvent.change(npn, {target:{value:'789'}});
  fireEvent.click(screen.getByRole('tab',{name:'Broker fees'}));
  expect(npn).not.toBeVisible();
  fireEvent.change(screen.getByLabelText('Broker fee draft'), {target:{value:'250'}});
  fireEvent.click(screen.getByRole('tab',{name:'My signature'}));
  fireEvent.change(screen.getByLabelText('Signature draft'), {target:{value:'Alex'}});
  fireEvent.click(screen.getByRole('tab',{name:'Agency'}));
  expect(screen.getByLabelText('Broker fee draft')).toHaveValue('250');
  fireEvent.click(screen.getByRole('tab',{name:'Agency details'}));
  expect(screen.getByLabelText('Agency NPN')).toBe(npn);
  expect(npn).toHaveValue('789');
  fireEvent.click(screen.getByRole('tab',{name:'My signature'}));
  expect(screen.getByLabelText('Signature draft')).toHaveValue('Alex');
  expect(h.save).not.toHaveBeenCalled();
});
it('does not expose agency administration through a direct URL to a non-admin', async () => {
  h.admin=false;
  render(<MemoryRouter initialEntries={['/settings?tab=agency&section=billing']}><Settings profile={profile}/></MemoryRouter>);
  expect(screen.queryByRole('tab',{name:'Agency'})).not.toBeInTheDocument();
  expect(screen.queryByLabelText('Broker fee draft')).not.toBeInTheDocument();
  expect(screen.queryByLabelText('Agency NPN')).not.toBeInTheDocument();
  expect(screen.getByRole('tab',{name:'Form templates'})).toHaveAttribute('aria-selected','true');
});

function openSettings(path = '/settings') {
  h.request.mockImplementation(async (_operation, request) => {
    if (request.op === 'summary') return { result: { accounts: [], flagged: [], reviews: [] } };
    if (request.op === 'audit') return { result: { events: [] } };
    throw new Error('Unexpected operation');
  });
  render(<MemoryRouter initialEntries={[path]}><StagingDuplicates><Settings profile={profile} /></StagingDuplicates></MemoryRouter>);
}

it('opens on Form templates and loads only the chosen Duplicate Records section', async () => {
  h.owner = true;
  openSettings();
  expect(screen.getAllByRole('tab').map(tab => tab.textContent)).toEqual([
    'Form templates', 'Licensing', 'My signature', 'Agency', 'Team', 'Front and Dialpad', 'Marketing Reports', 'Duplicate Records',
  ]);
  expect(screen.getByRole('tab', { name: 'Form templates' })).toHaveAttribute('aria-selected', 'true');
  expect(h.request).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('tab', { name: 'Duplicate Records' }));
  expect(await screen.findByRole('heading', { name: 'Owner review' })).toBeInTheDocument();
  expect(h.request).toHaveBeenCalledExactlyOnceWith('duplicateReview', expect.objectContaining({ op: 'summary' }), true);
  expect(screen.getByRole('button', { name: 'Scan staging accounts' })).toBeInTheDocument();
  expect(screen.queryByText('Duplicate audit log')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('tab', { name: 'Duplicate audit' }));
  await waitFor(() => expect(h.request).toHaveBeenCalledWith('duplicateReview', expect.objectContaining({ op: 'audit' }), true));
  expect(screen.getByRole('heading', { name: 'Duplicate audit log' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Scan staging accounts' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('tab', { name: 'Owner review' }));
  expect(await screen.findByRole('heading', { name: 'Owner review' })).toBeInTheDocument();
  expect(h.request.mock.calls.map(([, req]) => req.op)).toEqual(['summary', 'audit', 'summary']);
});

it.each(['?tab=duplicateAudit', '?tab=duplicateRecords&duplicateView=audit'])('opens an Owner audit bookmark without loading cases %s', async query => {
  h.owner = true;
  openSettings('/settings' + query);
  expect(screen.getByRole('tab', { name: 'Duplicate audit' })).toHaveAttribute('aria-selected', 'true');
  await waitFor(() => expect(h.request).toHaveBeenCalledExactlyOnceWith('duplicateReview', expect.objectContaining({ op: 'audit' }), true));
  fireEvent.click(screen.getByRole('tab', { name: 'Owner review' }));
  expect(await screen.findByRole('heading', { name: 'Owner review' })).toBeInTheDocument();
});

it('keeps the audit available to Admins without fetching Owner cases', async () => {
  openSettings('/settings?tab=duplicateRecords');
  expect(screen.getByRole('tab', { name: 'Duplicate Records' })).toHaveAttribute('aria-selected', 'true');
  expect(screen.queryByText('Owner review')).not.toBeInTheDocument();
  expect(screen.queryByText('Scan staging accounts')).not.toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Duplicate audit log' })).toBeInTheDocument();
  await waitFor(() => expect(h.request).toHaveBeenCalledExactlyOnceWith('duplicateReview', expect.objectContaining({ op: 'audit' }), true));
});

it.each(['duplicateRecords', 'duplicateAudit'])('does not expose %s to other staff on a direct link', async tab => {
  h.admin = false;
  openSettings('/settings?tab=' + tab);
  expect(screen.queryByText('Duplicate Records')).not.toBeInTheDocument();
  expect(screen.queryByText('Duplicate audit log')).not.toBeInTheDocument();
  expect(screen.getByRole('tab', { name: 'Form templates' })).toHaveAttribute('aria-selected', 'true');
  expect(h.request).not.toHaveBeenCalled();
});
