import { beforeEach, expect, it, vi } from 'vitest';

import { render, screen } from '@testing-library/react';

import userEvent from '@testing-library/user-event';

const h = vi.hoisted(() => ({block:vi.fn(),request:vi.fn(),context:{version:0,proposal:null,timezone:'America/New_York'} as any}));

vi.mock('../lib/useLiveUpdates',()=>({useLiveUpdateBlock:h.block,useLiveRefresh:()=>{}}));
vi.mock('../lib/communications',()=>({communicationRequest:h.request}));

vi.mock('../lib/client',()=>({friendlyError:(e:Error)=>e.message,client:{models:{Contact:{list:async()=>({data:[{id:'c',accountId:'a',name:'Jordan Contact',email:'jordan@example.invalid'}]})}}}}));

vi.mock('./AccountPermissions',()=>({useAccountPermissions:()=>({send:true,edit:true})}));

vi.mock('./PaperProposalPanel',()=>({default:()=>null}));

import { InvitationPreview } from '../lib/proposalInvitationPreview';
import ProposalAcceptancePanel from './ProposalAcceptancePanel';

beforeEach(()=>{

 vi.clearAllMocks();h.context={version:0,proposal:null,timezone:'America/New_York'};

 h.request.mockImplementation(async(op)=>{

  if(op==='proposalAcceptance')return structuredClone(h.context);

  if(op==='proposalDesign')return {design:{version:0,templateVersion:0,customization:{preparation:{comparisonOnly:true,mailing:{mode:"PROPERTY"},expiring:[],optionalQuoteIds:[],coverageRequests:[]}}}};

  if(op==='proposalAcceptanceHistory')return {proposals:[]};

  if(op==='publishProposalAcceptance'){

   h.context={timezone:'America/New_York',version:1,proposal:{id:'published',reference:'LOCAL',version:1,expiresAt:'2099-01-01T00:00:00Z',signers:[],signatures:[]}};

   return {...h.context,links:[{signerId:'s',name:'Jordan',url:'https://example.invalid/proposal/#token=fictional'}]};

  }

  throw new Error('Unexpected operation');

 });

});

async function open(){render(<ProposalAcceptancePanel accountId="a" optionId="o" baseQuoteIds={[]} quotes={[]} carriers={[]}/>);await userEvent.click(screen.getByRole('button',{name:'Client review & signing'}));await screen.findByLabelText(/Full name/);await userEvent.type(screen.getByLabelText(/Full name/),'Jordan');await userEvent.type(screen.getByLabelText(/Individual email/),'jordan@example.invalid');await userEvent.type(screen.getByLabelText(/Authority basis/),'President');}

it('refreshes signatures without losing signer draft details and resets the review confirmation',async()=>{

 await open();await userEvent.clear(screen.getByLabelText(/Full name/));await userEvent.type(screen.getByLabelText(/Full name/),'Jordan Draft');

 await userEvent.click(screen.getByRole('checkbox',{name:/I reviewed the proposal/}));

 await userEvent.click(screen.getByRole('button',{name:'Refresh signing status'}));

 expect(await screen.findByLabelText(/Full name/)).toHaveValue('Jordan Draft');

 expect(screen.getByRole('checkbox',{name:/I reviewed the proposal/})).not.toBeChecked();

 expect(h.request.mock.calls.filter(c=>c[0]==='proposalAcceptance')).toHaveLength(2);

});

it('retains newly created links on same-version refresh and hides them when that version is replaced',async()=>{

 await open();await userEvent.click(screen.getByRole('checkbox',{name:/I reviewed the proposal/}));await userEvent.click(screen.getByRole('button',{name:'Create private signing links'}));

 expect(await screen.findByLabelText('Jordan')).toHaveValue('https://example.invalid/proposal/#token=fictional');

 await userEvent.click(screen.getByRole('button',{name:'Refresh signing status'}));

 expect(await screen.findByLabelText('Jordan')).toBeVisible();

 h.context={...h.context,version:2,proposal:{...h.context.proposal,id:'replacement',version:2}};

 await userEvent.click(screen.getByRole('button',{name:'Refresh signing status'}));

 expect(await screen.findByText('LOCAL · Version 2')).toBeVisible();

 expect(screen.queryByLabelText('Jordan')).toBeNull();

});



it('shows the configured timezone, submits the reviewed zone and requires refresh when unavailable',async()=>{

 h.context.timezone='America/Los_Angeles';await open();

 expect(screen.getByLabelText(/Requested effective time.*America\/Los_Angeles/)).toBeVisible();

 await userEvent.click(screen.getByRole('checkbox',{name:/I reviewed the proposal/}));

 await userEvent.click(screen.getByRole('button',{name:'Create private signing links'}));

 expect(h.request).toHaveBeenCalledWith('publishProposalAcceptance',expect.objectContaining({reviewedTimezone:'America/Los_Angeles'}),true);

});



it('uses account contacts but still requires signer authority and blocks incomplete publication',async()=>{

 await open();

 await userEvent.selectOptions(screen.getByRole('combobox',{name:'Account contact for signer 1'}),'c');

 expect(screen.getByLabelText(/Full name/)).toHaveValue('Jordan Contact');

 expect(screen.getByLabelText(/Individual email/)).toHaveValue('jordan@example.invalid');

 expect(screen.getByLabelText(/Authority basis/)).toHaveValue('');

 await userEvent.click(screen.getByRole('button',{name:'Create private signing links'}));

 expect(screen.getByLabelText(/Authority basis/)).toHaveAttribute('aria-invalid','true');

 expect(h.request.mock.calls.some(c=>c[0]==='publishProposalAcceptance')).toBe(false);
 await userEvent.type(screen.getByLabelText(/Authority basis/),'President');
 await userEvent.click(screen.getByRole('checkbox',{name:/I reviewed the proposal/}));
 expect(screen.getByText(/Ready to create private links/)).toBeVisible();
 expect(screen.queryByText('Complete the required items below before creating signing links.')).toBeNull();

});


it('consumes a handoff request so closing does not reopen signer setup',async()=>{
 const handled=vi.fn(); const props={accountId:'a',optionId:'o',baseQuoteIds:[],quotes:[],carriers:[],onOpenHandled:handled};
 const view=render(<ProposalAcceptancePanel {...props} openRequest={1}/>);
 await screen.findByLabelText(/Full name/); expect(handled).toHaveBeenCalled();
 view.rerender(<ProposalAcceptancePanel {...props} openRequest={0}/>);
 await userEvent.click(screen.getByRole('button',{name:'Close'}));
 view.rerender(<ProposalAcceptancePanel {...props} openRequest={0}/>);
 expect(screen.queryByRole('dialog')).toBeNull();
});

it('protects an open signer setup before any signer details are entered',async()=>{
 render(<ProposalAcceptancePanel accountId="a" optionId="o" baseQuoteIds={[]} quotes={[]} carriers={[]}/>);
 await userEvent.click(screen.getByRole('button',{name:'Client review & signing'}));
 await screen.findByLabelText(/Full name/);
 expect(screen.getByLabelText(/Full name/)).toHaveValue('');
 expect(h.block).toHaveBeenLastCalledWith(true);
});

it.each([['preview',true],['connected',false],['different origin',false]] as const)('limits in-memory record downloads to this preview origin (%s)',async(mode,allowed)=>{
 const original=h.request.getMockImplementation()!;
 const request=vi.fn(original);
 const url=mode==='different origin'?'blob:https://elsewhere.invalid/record':'blob:'+window.location.origin+'/record';
 h.request.mockImplementation(async(op,...args)=>{
   if(op==='proposalAcceptanceHistory')return {proposals:[{id:'p',reference:'TEST',version:1,signers:[{id:'s',name:'Secretary'}],signatures:[{signerId:'s',id:'ack',intent:'ACKNOWLEDGMENT'}]}]};
   if(op==='proposalAcceptanceDocument')return {url};
   return request(op,...args);
 });
 render(<InvitationPreview.Provider value={mode==='connected'?null:vi.fn()}><ProposalAcceptancePanel accountId="a" optionId="o" baseQuoteIds={[]} quotes={[]} carriers={[]}/></InvitationPreview.Provider>);
 await userEvent.click(screen.getByRole('button',{name:'Client review & signing'}));
 await userEvent.click(await screen.findByText('Proposal versions & signed records'));
 await userEvent.click(screen.getByRole('button',{name:'Secretary · Signed acknowledgment'}));
 if(allowed)expect((await screen.findByRole('link',{name:'Download signed record'})).getAttribute('href')).toBe(url);
 else expect(await screen.findByText('The download link is unavailable.')).toBeTruthy();
});
