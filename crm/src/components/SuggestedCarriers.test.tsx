import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Account } from '../lib/client';
const h=vi.hoisted(()=>({request:vi.fn(), carriers:vi.fn(), guides:vi.fn(), losses:vi.fn(), edit:true}));
vi.mock('../lib/communications',()=>({communicationRequest:h.request}));
vi.mock('./AccountPermissions',()=>({useAccountPermissions:()=>({edit:h.edit})}));
vi.mock('../lib/useAgencyDay',()=>({useAgencyDay:()=> '2026-12-07'}));
vi.mock('../lib/client',()=>({client:{models:{Carrier:{list:h.carriers},AppetiteGuide:{list:h.guides},Loss:{list:h.losses}}},friendlyError:(e:Error)=>e.message}));
import SuggestedCarriers from './SuggestedCarriers';
const account={id:'a',state:'MA',totalInsuredValue:24000000} as Account;
let entries: {carrierId:string;addedAt:string;addedBy:string}[];
let version:number;
beforeEach(()=>{
  vi.clearAllMocks(); h.edit=true;entries=[];version=0;
  h.carriers.mockResolvedValue({data:[{id:'market',name:'Harbor',appointed:true}]});
  h.guides.mockResolvedValue({data:[{id:'g',carrierId:'market',states:['MA'],linesWritten:['Property'],maxValue:30000000}]});
  h.losses.mockResolvedValue({data:[]});
  h.request.mockImplementation(async(op:string,input:{accountId:string;carrierId:string;action:string;version:number})=>{
    if(op==='commercialTable') return {items:[{accountId:'a',plan:{requiredLines:['Property']}}]};
    if(op==='updateCarrierWork') { entries=input.action==='add'?[{carrierId:input.carrierId,addedAt:'2026-12-07',addedBy:'rep'}]:[];version++; }
    return {work:{accountId:input.accountId,entries:[...entries],version},losses:[]};
  });
});
it('shows reasons, adds internally, prefills quote handoff and removes without sending',async()=>{
  const enter=vi.fn();render(<SuggestedCarriers account={account} onEnterQuote={enter}/>);
  expect(await screen.findByText('Matches saved criteria',{selector:'span'})).toBeInTheDocument();
  expect(screen.getByText(/Requested coverages written/)).toHaveTextContent('Property');
  fireEvent.click(screen.getByRole('button',{name:'Add to carrier work'}));
  fireEvent.click(await screen.findByRole('button',{name:'Enter quote'}));
  expect(enter).toHaveBeenCalledWith('market');
  expect(h.losses).not.toHaveBeenCalled();
  expect(h.request).toHaveBeenCalledWith('updateCarrierWork',{accountId:'a',carrierId:'market',action:'add',version:0},true);
  fireEvent.click(screen.getByRole('button',{name:'Remove from work'}));
  await screen.findByRole('button',{name:'Add to carrier work'});
  expect(h.request.mock.calls.every(([op])=>['commercialTable','carrierWork','updateCarrierWork'].includes(op))).toBe(true);
});
it('offers a compact Overview summary with a single route to carrier work',async()=>{
  const open=vi.fn();render(<SuggestedCarriers account={account} compact onOpen={open}/>);
  await screen.findByText(/1 match saved criteria/);
  expect(screen.queryByRole('button',{name:'Add to carrier work'})).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'Review carriers'}));expect(open).toHaveBeenCalledOnce();
});
it('retains incomplete loss history as a review item and filters mismatches explicitly',async()=>{
  h.guides.mockResolvedValue({data:[{id:'g',carrierId:'market',states:['MA'],linesWritten:['Property'],maxLosses:0}]});
  render(<SuggestedCarriers account={account}/>);
  expect(await screen.findByText('Complete five-year loss history')).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Show'),{target:{value:'mismatch'}});
  expect(screen.getByText('No carriers in this view.')).toBeInTheDocument();
});
it('keeps shared read-only records visible but disables shortlist changes',async()=>{
  h.edit=false;render(<SuggestedCarriers account={account}/>);
  expect(await screen.findByRole('button',{name:'Add to carrier work'})).toBeDisabled();
});
it('surfaces a stale write and refreshes the current version before retry',async()=>{
  const base=h.request.getMockImplementation()!;
  let conflict=true;
  h.request.mockImplementation(async(op,...args)=>{
    if(op==='updateCarrierWork' && conflict) {conflict=false;version=2;throw new Error('Carrier work changed. Refresh before saving.');}
    return base(op,...args);
  });
  render(<SuggestedCarriers account={account}/>);
  fireEvent.click(await screen.findByRole('button',{name:'Add to carrier work'}));
  const alert=await screen.findByRole('alert');expect(alert).toHaveTextContent('changed');
  await act(async()=>fireEvent.click(within(alert).getByRole('button',{name:'Refresh carriers'})));
  fireEvent.click(screen.getByRole('button',{name:'Add to carrier work'}));
  await screen.findByRole('button',{name:'Remove from work'});
  expect(h.request).toHaveBeenLastCalledWith('updateCarrierWork',expect.objectContaining({version:2}),true);
});
it('does not carry the previous account shortlist into a different account',async()=>{
  const view=render(<SuggestedCarriers account={account}/>);
  fireEvent.click(await screen.findByRole('button',{name:'Add to carrier work'}));
  await screen.findByRole('button',{name:'Remove from work'});
  entries=[];version=0;
  view.rerender(<SuggestedCarriers account={{...account,id:'b'}}/>);
  fireEvent.click(await screen.findByRole('button',{name:'Add to carrier work'}));
  await screen.findByRole('button',{name:'Remove from work'});
  expect(h.request).toHaveBeenLastCalledWith('updateCarrierWork',expect.objectContaining({accountId:'b',version:0}),true);
});
it('fails visibly when a required source cannot load instead of calling carriers a match',async()=>{
  const base=h.request.getMockImplementation()!;
  h.request.mockImplementation(async(op,...args)=>{if(op==='carrierWork')throw new Error('Loss history unavailable');return base(op,...args);});
  render(<SuggestedCarriers account={account}/>);
  expect(await screen.findByRole('alert')).toHaveTextContent('Loss history unavailable');
  expect(screen.queryByRole('button',{name:'Add to carrier work'})).not.toBeInTheDocument();
});

it('can remove an unavailable shortlisted carrier without offering to quote it',async()=>{
  entries=[{carrierId:'missing',addedAt:'2026-12-07',addedBy:'rep'}];version=1;
  render(<SuggestedCarriers account={account} onEnterQuote={vi.fn()}/>);
  await screen.findByText('Unavailable carrier');
  expect(screen.getByRole('button',{name:'Enter quote'})).toBeDisabled();
  fireEvent.click(screen.getByRole('button',{name:'Remove from work'}));
  await screen.findByText(/0 in carrier work/);
  expect(screen.queryByText('Unavailable carrier')).not.toBeInTheDocument();
});
