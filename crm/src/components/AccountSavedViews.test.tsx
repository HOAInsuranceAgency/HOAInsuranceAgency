import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { normalizeAccountView, type SavedAccountView } from '../../../shared/accountViews';
const h=vi.hoisted(()=>({request:vi.fn()}));
vi.mock('../lib/communications',()=>({communicationRequest:h.request}));
import AccountSavedViews from './AccountSavedViews';
let stored:{views:SavedAccountView[];version:number};
beforeEach(()=>{stored={views:[],version:0};h.request.mockReset();h.request.mockImplementation(async(op,input)=>{
  if(op==='accountViews')return structuredClone(stored);
  if(op==='saveAccountViews'){if(input.version!==stored.version)throw new Error('Your saved views changed on another device. Refresh before saving.');stored={views:structuredClone(input.views),version:stored.version+1};return structuredClone(stored);}
  throw new Error('Unexpected operation');
});});
const current=()=>({...normalizeAccountView({},'LEAD',true),state:'MA',columns:['name','contact','renewal']});
function page(onApply=vi.fn()){return <AccountSavedViews current={current()} stage="LEAD" admin onApply={onApply} onReset={vi.fn()}/>;}
async function saveNamed(name:string){await waitFor(()=>expect(screen.getByRole('button',{name:'Save current view'})).toBeEnabled());fireEvent.click(screen.getByRole('button',{name:'Save current view'}));fireEvent.change(screen.getByRole('textbox',{name:'View name'}),{target:{value:name}});fireEvent.click(screen.getByRole('button',{name:'Save view'}));await screen.findByRole('option',{name});}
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
