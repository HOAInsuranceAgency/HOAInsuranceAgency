import {beforeEach,it,expect,vi} from 'vitest';
import {render,screen,waitFor} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
const h=vi.hoisted(()=>({request:vi.fn()}));
vi.mock('../lib/communications',()=>({communicationRequest:h.request}));
vi.mock('../lib/client',()=>({friendlyError:(error:Error)=>error.message}));
import BindingProgress from './BindingProgress';
let context:any;
beforeEach(()=>{vi.clearAllMocks();context={version:0,binding:null,proposals:[{id:'p',reference:'HOA-TEST',version:1,ready:true,problems:[],effectiveAt:'2027-01-01T05:01:00Z'}]};h.request.mockImplementation(async(op,input)=>{if(op==='bindingWorkflow')return structuredClone(context);context.version++;context.binding=op==='recordBindingRequest'?{proposalId:'p',state:'REQUESTED',requestedAt:'2026-12-02T15:00:00Z',followUpAt:'2026-12-03T22:00:00Z',requestEvidence:input.evidence}:{...context.binding,state:'CONFIRMED',confirmationEvidence:input.evidence};return structuredClone(context);});});
it('guides request and confirmation separately before permitting the policy record',async()=>{
 const next=vi.fn();render(<BindingProgress accountId="a" quoteId="q" onClose={vi.fn()} onConfirmed={next}/>);
 const request=await screen.findByRole('button',{name:'Record sent request'});expect(request).toBeDisabled();
 await userEvent.type(screen.getByLabelText('Sent carrier request reference'),'Carrier request message 42');await userEvent.click(screen.getByRole('checkbox',{name:/I reviewed all carrier/}));await userEvent.click(request);
 expect(await screen.findByRole('button',{name:'Record carrier confirmation'})).toBeDisabled();expect(next).not.toHaveBeenCalled();
 await userEvent.type(screen.getByLabelText('Carrier confirmation reference'),'Binder 123');await userEvent.click(screen.getByRole('checkbox',{name:/I verified the carrier confirmed/}));await userEvent.click(screen.getByRole('button',{name:'Record carrier confirmation'}));
 await userEvent.click(await screen.findByRole('button',{name:'Continue to policy record'}));expect(next).toHaveBeenCalledOnce();
 expect(h.request).toHaveBeenCalledWith('recordCarrierConfirmation',expect.objectContaining({effectiveAt:'2027-01-01T05:01:00Z',evidence:'Binder 123',version:1,requirementsReviewed:true}),true);
});
it('shows missing authorization and keeps the request blocked',async()=>{context.proposals[0].ready=false;context.proposals[0].problems=['Second signer still needs to authorize binding.'];render(<BindingProgress accountId="a" quoteId="q" onClose={vi.fn()} onConfirmed={vi.fn()}/>);expect(await screen.findByText('Second signer still needs to authorize binding.')).toBeVisible();expect(screen.getByRole('button',{name:'Record sent request'})).toBeDisabled();expect(screen.queryByLabelText('Sent carrier request reference')).toBeNull();});
it('retains carrier evidence after a failed save so the rep can retry',async()=>{
 const normal=h.request.getMockImplementation()!;h.request.mockImplementation(async(op,input)=>{if(op==='recordBindingRequest')throw new Error('Connection unavailable');return normal(op,input);});render(<BindingProgress accountId="a" quoteId="q" onClose={vi.fn()} onConfirmed={vi.fn()}/>);
 await screen.findByRole('button',{name:'Record sent request'});await userEvent.type(screen.getByLabelText('Sent carrier request reference'),'Message 42');await userEvent.click(screen.getByRole('checkbox'));await userEvent.click(screen.getByRole('button',{name:'Record sent request'}));
 await waitFor(()=>expect(screen.getByRole('alert')).toHaveTextContent('Connection unavailable'));expect(screen.getByLabelText('Sent carrier request reference')).toHaveValue('Message 42');
});

it('offers a fresh carrier request when the old request belongs to a replaced proposal',async()=>{
 context.binding={proposalId:'old',state:'REQUESTED',requestedAt:'2026-12-02T15:00:00Z',followUpAt:'2026-12-03T22:00:00Z',requestEvidence:'Previous request'};context.version=2;
 render(<BindingProgress accountId="a" quoteId="q" onClose={vi.fn()} onConfirmed={vi.fn()}/>);
 expect(await screen.findByText(/previous request is for an earlier proposal/)).toBeVisible();
 await userEvent.type(screen.getByLabelText('Sent carrier request reference'),'Revised request');await userEvent.click(screen.getByRole('checkbox',{name:/I reviewed all carrier/}));await userEvent.click(screen.getByRole('button',{name:'Record sent request'}));
 expect(h.request).toHaveBeenCalledWith('recordBindingRequest',expect.objectContaining({proposalId:'p',version:2}),true);
});

it('clears prior proposal evidence and review when the rep selects another authorized version',async()=>{
 context.proposals.push({...context.proposals[0],id:'p2',reference:'HOA-OTHER'});
 render(<BindingProgress accountId="a" quoteId="q" onClose={vi.fn()} onConfirmed={vi.fn()}/>);
 await screen.findByRole('button',{name:'Record sent request'});
 await userEvent.type(screen.getByLabelText('Sent carrier request reference'),'Old terms request');
 await userEvent.click(screen.getByRole('checkbox',{name:/I reviewed all carrier/}));
 await userEvent.selectOptions(screen.getByLabelText('Signed proposal'),'p2');
 expect(screen.getByLabelText('Sent carrier request reference')).toHaveValue('');
 expect(screen.getByRole('checkbox',{name:/I reviewed all carrier/})).not.toBeChecked();
 expect(screen.getByRole('button',{name:'Record sent request'})).toBeDisabled();
});

it('does not advance a retained confirmation for a different proposal into policy recording',async()=>{
 context.binding={proposalId:'old',state:'CONFIRMED',requestedAt:'2026-12-02T15:00:00Z',followUpAt:'2026-12-03T22:00:00Z',requestEvidence:'Earlier request',confirmationEvidence:'Earlier carrier binder'};
 const next=vi.fn();render(<BindingProgress accountId="a" quoteId="q" onClose={vi.fn()} onConfirmed={next}/>);
 expect(await screen.findByText('Review prior carrier confirmation')).toBeVisible();
 expect(screen.getByText(/retained carrier confirmation belongs to a different proposal/)).toBeVisible();
 expect(screen.getByRole('button',{name:'Continue to policy record'})).toBeDisabled();
 expect(screen.getByText('Earlier carrier binder')).toBeVisible();expect(next).not.toHaveBeenCalled();
 await userEvent.click(screen.getByRole('checkbox',{name:/resolved the earlier confirmation/}));
 const replace=screen.getByRole('button',{name:'Record replacement request'});
 expect(replace).toBeDisabled();
 await userEvent.click(screen.getByRole('checkbox',{name:/I reviewed all carrier/}));
 await userEvent.click(replace);
 expect(h.request).toHaveBeenCalledWith('recordBindingRequest',expect.objectContaining({proposalId:'p',replaceConfirmedProposalId:'old'}),true);
 expect(await screen.findByRole('button',{name:'Record carrier confirmation'})).toBeDisabled();
 expect(next).not.toHaveBeenCalled();
});
it('blocks stale binding controls after a failed status refresh and recovers through retry',async()=>{
 const normal=h.request.getMockImplementation()!;let reads=0;
 h.request.mockImplementation(async(op,input)=>{if(op==='bindingWorkflow'&&++reads===2)throw new Error('Status unavailable');return normal(op,input);});
 render(<BindingProgress accountId="a" quoteId="q" onClose={vi.fn()} onConfirmed={vi.fn()}/>);
 await screen.findByRole('button',{name:'Record sent request'});
 await userEvent.type(screen.getByLabelText('Sent carrier request reference'),'Request 42');await userEvent.click(screen.getByRole('checkbox'));await userEvent.click(screen.getByRole('button',{name:'Record sent request'}));
 expect(await screen.findByRole('alert')).toHaveTextContent('Status unavailable');
 await userEvent.type(screen.getByLabelText('Sent carrier request reference'),'Retry evidence');await userEvent.click(screen.getByRole('checkbox'));
 expect(screen.getByRole('button',{name:'Record sent request'})).toBeDisabled();
 await userEvent.click(screen.getByRole('button',{name:'Refresh binding status'}));
 expect(await screen.findByRole('button',{name:'Record carrier confirmation'})).toBeDisabled();
 expect(screen.getByLabelText('Carrier confirmation reference')).toHaveValue('');
 expect(screen.getByRole('checkbox')).not.toBeChecked();
});

it.each([['America/Los_Angeles', 'Dec 31, 2026, 09:01 PM PST (America/Los_Angeles)'], [undefined, '2027-01-01T05:01:00Z (UTC)']])('displays the frozen proposal timezone %s without using current agency settings',async(timezone,expected)=>{
 context.proposals[0].requestedTimezone=timezone;context.timing={timezone:'America/Chicago'};
 render(<BindingProgress accountId="a" quoteId="q" onClose={vi.fn()} onConfirmed={vi.fn()}/>);
 expect(await screen.findByText(expected)).toBeVisible();
 expect(screen.queryByText('Requested effective time · Eastern')).toBeNull();
});

it('explains the remaining requirements beside the carrier action',async()=>{
 render(<BindingProgress accountId="a" quoteId="q" onClose={vi.fn()} onConfirmed={vi.fn()}/>);
  expect(await screen.findByText('To continue: confirm the requirements review.')).toBeVisible();
 await userEvent.click(screen.getByRole('checkbox',{name:/I reviewed all carrier/}));
 expect(screen.queryByText(/^To continue:/)).toBeNull();
 expect(screen.getByRole('button',{name:'Record sent request'})).toBeEnabled();
  await userEvent.click(screen.getByRole('button',{name:'Record sent request'}));
  expect(h.request).toHaveBeenCalledWith('recordBindingRequest',expect.objectContaining({evidence:'',requirementsReviewed:true}),true);
});
