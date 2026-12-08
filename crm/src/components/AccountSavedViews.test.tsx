import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { normalizeAccountView, type SavedAccountView } from '../../../shared/accountViews';
import { accountViewKey } from '../lib/accountListView';
import { liveUpdates } from '../lib/liveUpdates';
const h=vi.hoisted(()=>({request:vi.fn()}));
vi.mock('../lib/communications',()=>({communicationRequest:h.request}));
import AccountSavedViews from './AccountSavedViews';
let stored:{views:SavedAccountView[];version:number};
beforeEach(()=>{window.localStorage.clear();stored={views:[],version:0};h.request.mockReset();h.request.mockImplementation(async(op,input)=>{
  if(op==='accountViews')return structuredClone(stored);
  if(op==='saveAccountViews'){if(input.version!==stored.version)throw new Error('Your saved views changed on another device. Refresh before saving.');stored={views:structuredClone(input.views),version:stored.version+1};return structuredClone(stored);}
  throw new Error('Unexpected operation');
});});
afterEach(() => vi.restoreAllMocks());
const current=()=>({...normalizeAccountView({},'LEAD',true),state:'MA',columns:['name','contact','renewal']});
function page(onApply=vi.fn()){return <AccountSavedViews current={current()} stage="LEAD" admin onApply={onApply} onReset={vi.fn()}/>;}
async function saveNamed(name:string){await waitFor(()=>expect(screen.getByRole('button',{name:'Save current view'})).toBeEnabled());fireEvent.click(screen.getByRole('button',{name:'Save current view'}));fireEvent.change(screen.getByRole('textbox',{name:'View name'}),{target:{value:name}});fireEvent.click(screen.getByRole('button',{name:'Save view'}));await screen.findByRole('option',{name});}
it.each(['new', 'rename'] as const)('cancels %s naming without saving a valid entered name', async mode => {
  render(page());
  if (mode === 'rename') await saveNamed('Original');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Save current view' })).toBeEnabled());
  const before = structuredClone(stored);
  h.request.mockClear();
  fireEvent.click(screen.getByRole('button', { name: mode === 'rename' ? 'Rename view' : 'Save current view' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'View name' }), { target: { value: 'Do not save' } });
  fireEvent.click(screen.getByRole('button', { name: 'Cancel naming' }));
  await waitFor(() => expect(screen.queryByRole('textbox', { name: 'View name' })).not.toBeInTheDocument());
  expect(h.request.mock.calls.some(([operation]) => operation === 'saveAccountViews')).toBe(false);
  expect(stored).toEqual(before);
  expect(screen.queryByRole('option', { name: 'Do not save' })).not.toBeInTheDocument();
  if (mode === 'rename') expect(screen.getByRole('combobox', { name: 'Saved view' })).toHaveValue(before.views[0].id);
});
it('persists filters and columns and applies the saved account view on a new visit',async()=>{
  const first=render(page());await saveNamed('MA renewals');expect(stored.views[0].view).toEqual(current());first.unmount();
  const apply=vi.fn();render(page(apply));await screen.findByRole('option',{name:'MA renewals'});fireEvent.change(screen.getByRole('combobox',{name:'Saved view'}),{target:{value:stored.views[0].id}});expect(apply).toHaveBeenCalledWith(current());
});
it('creates a second view while another is selected rather than renaming it',async()=>{
  render(page());await saveNamed('First');await saveNamed('Second');expect(stored.views.map(view=>view.name)).toEqual(['First','Second']);
});
it('renames without changing the saved filters',async()=>{
  render(page());await saveNamed('First');fireEvent.click(screen.getByRole('button',{name:'Rename view'}));fireEvent.change(screen.getByRole('textbox',{name:'View name'}),{target:{value:'Renamed'}});fireEvent.click(screen.getByRole('button',{name:'Save view'}));await screen.findByRole('option',{name:'Renamed'});expect(stored.views).toHaveLength(1);expect(stored.views[0].view).toEqual(current());
});
it('rejects another-device conflicts and leaves the remote preferences intact',async()=>{
  render(page());await saveNamed('First');stored.version++;stored.views[0].name='Other device';fireEvent.click(screen.getByRole('button',{name:'Update saved view'}));expect(await screen.findByRole('alert')).toHaveTextContent('another device');expect(stored.views[0].name).toBe('Other device');
});
it('lets the rep hide a column but always retains the account name',async()=>{
  const apply=vi.fn();render(page(apply));fireEvent.click(screen.getByText('Columns · 3'));expect(screen.getByRole('checkbox',{name:'Name'})).toBeDisabled();fireEvent.click(screen.getByRole('checkbox',{name:'Contact'}));fireEvent.click(screen.getByRole('button',{name:'Apply columns'}));expect(apply).toHaveBeenCalledWith({...current(),columns:['name','renewal']});
});

it('does not report unsaved changes solely because preference key order differs',async()=>{
 const view={...current(),columns:['name','units'],filters:[{field:'units',operator:'gte' as const,value:'50'}],filterLogic:'all' as const};
 render(<AccountSavedViews current={view} stage="LEAD" admin onApply={vi.fn()} onReset={vi.fn()}/>);
 await saveNamed('Large associations');
 expect(screen.queryByText('Unsaved view changes')).not.toBeInTheDocument();
});

it('uses header sorting only and applies reordered columns only on confirmation',async()=>{
 const apply=vi.fn();render(page(apply));
 expect(screen.queryByRole('combobox',{name:'Sort by'})).not.toBeInTheDocument();
 expect(screen.queryByRole('combobox',{name:'Sort direction'})).not.toBeInTheDocument();
 fireEvent.click(screen.getByText('Columns · 3'));
 fireEvent.keyDown(screen.getByRole('button',{name:'Reorder Renewal date'}),{key:'Home'});
 expect(apply).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'Cancel'}));
 fireEvent.click(screen.getByText('Columns · 3'));
 fireEvent.click(screen.getByRole('button',{name:'Apply columns'}));
 expect(apply).toHaveBeenCalledWith(current());
});

const selectionKey = accountViewKey('rep-a:PRODUCER', 'LEAD')!;
function scopedPage(view = current(), onApply = vi.fn(), key = selectionKey, stage: 'LEAD' | 'CLIENT' = 'LEAD') {
  return <AccountSavedViews key={key} legacyKey={key} current={view} stage={stage} admin onApply={onApply} onReset={vi.fn()}/>;
}

it('restores the named view after returning with unsaved edits and keeps edits made while loading', async () => {
  const apply = vi.fn();
  const first = render(scopedPage(current(), apply));
  await saveNamed('MA renewals');
  const id = stored.views[0].id;
  const edited = { ...current(), search: 'Maple' };
  first.rerender(scopedPage(edited, apply));
  expect(screen.getByText('Unsaved view changes')).toBeInTheDocument();
  first.unmount();

  let finish!: (value: typeof stored) => void;
  h.request.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const returned = render(scopedPage(edited, apply));
  const newest = { ...edited, state: 'RI' };
  returned.rerender(scopedPage(newest, apply));
  await act(async () => finish(structuredClone(stored)));
  expect(screen.getByRole('combobox', { name: 'Saved view' })).toHaveValue(id);
  expect(apply).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Update saved view' }));
  await waitFor(() => expect(stored.views[0].view).toEqual(newest));
  expect(stored.views).toHaveLength(1);
  expect(screen.queryByText('Unsaved view changes')).not.toBeInTheDocument();
});

it.each([
  [accountViewKey('rep-b:PRODUCER', 'LEAD')!, 'LEAD'],
  [accountViewKey('rep-a:OWNER', 'LEAD')!, 'LEAD'],
  [accountViewKey('rep-a:PRODUCER', 'CLIENT')!, 'CLIENT'],
] as const)('does not restore another user, role or list selection: %s', async (key, stage) => {
  const first = render(scopedPage());
  await saveNamed('Private renewals');
  first.unmount();
  render(scopedPage(current(), vi.fn(), key, stage));
  await waitFor(() => expect(screen.getByRole('combobox', { name: 'Saved view' })).toBeEnabled());
  expect(screen.getByRole('combobox', { name: 'Saved view' })).toHaveValue('');
  expect(screen.queryByRole('button', { name: 'Update saved view' })).not.toBeInTheDocument();
});

it('does not associate an unrelated copied URL with the previous saved view', async () => {
  const first = render(scopedPage());
  await saveNamed('MA renewals');
  first.unmount();
  const apply = vi.fn();
  render(scopedPage({ ...current(), state: 'FL' }, apply));
  await waitFor(() => expect(screen.getByRole('combobox', { name: 'Saved view' })).toBeEnabled());
  expect(screen.getByRole('combobox', { name: 'Saved view' })).toHaveValue('');
  expect(apply).not.toHaveBeenCalled();
});

it.each(['Reset view', 'Delete view'])('clears the restored selection after %s', async action => {
  const first = render(scopedPage());
  await saveNamed('MA renewals');
  fireEvent.click(screen.getByRole('button', { name: action }));
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Update saved view' })).not.toBeInTheDocument());
  first.unmount();
  render(scopedPage());
  await waitFor(() => expect(screen.getByRole('combobox', { name: 'Saved view' })).toBeEnabled());
  expect(screen.getByRole('combobox', { name: 'Saved view' })).toHaveValue('');
});

it('preserves selection across a failed read but clears a view deleted on another device', async () => {
  const first = render(scopedPage());
  await saveNamed('MA renewals');
  const id = stored.views[0].id;
  first.unmount();
  h.request.mockRejectedValueOnce(new Error('Temporary outage'));
  const returned = render(scopedPage());
  await screen.findByRole('alert');
  fireEvent.click(screen.getByRole('button', { name: 'Refresh saved views' }));
  await waitFor(() => expect(screen.getByRole('combobox', { name: 'Saved view' })).toHaveValue(id));
  returned.unmount();
  stored.views = [];
  render(scopedPage());
  await waitFor(() => expect(screen.getByRole('combobox', { name: 'Saved view' })).toBeEnabled());
  expect(screen.getByRole('combobox', { name: 'Saved view' })).toHaveValue('');
  expect(window.localStorage.getItem(`${selectionKey}:selected`)).toBeNull();
});

it('still saves and updates views when browser storage is disabled', async () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('Storage disabled'); });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Storage disabled'); });
  vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new Error('Storage disabled'); });
  const page = render(scopedPage());
  await saveNamed('MA renewals');
  const edited = { ...current(), state: 'RI' };
  page.rerender(scopedPage(edited));
  fireEvent.click(screen.getByRole('button', { name: 'Update saved view' }));
  await waitFor(() => expect(stored.views[0].view).toEqual(edited));
});

it('shows a failed background refresh and lets the rep retry without losing the selected view', async () => {
  const stop = liveUpdates.start('saved-view-review');
  try {
    const apply = vi.fn();
    render(scopedPage(current(), apply));
    await saveNamed('MA renewals');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Update saved view' })).toBeEnabled());
    const id = stored.views[0].id;
    stored.views[0].name = 'Renamed on another device';
    stored.version++;
    h.request.mockRejectedValueOnce(new Error('Saved views temporarily unavailable'));
    act(() => liveUpdates.invalidate());
    expect(await screen.findByRole('alert')).toHaveTextContent('Saved views temporarily unavailable');
    expect(screen.getByRole('option', { name: 'MA renewals' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Saved view' })).toHaveValue(id);
    fireEvent.click(screen.getByRole('button', { name: 'Refresh saved views' }));
    await screen.findByRole('option', { name: 'Renamed on another device' });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Saved view' })).toHaveValue(id);
    expect(apply).not.toHaveBeenCalled();
  } finally { stop(); }
});
