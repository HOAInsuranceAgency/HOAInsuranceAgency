import {beforeEach,expect,it,vi} from 'vitest';
import {render,screen,fireEvent,waitFor,within} from '@testing-library/react';
import {extractQuoteOffers} from '../../../shared/quoteExtraction';
const h=vi.hoisted(()=>({request:vi.fn(),documents:vi.fn(),upload:vi.fn()}));
vi.mock('../lib/storage',()=>({uploadDocument:h.upload}));
vi.mock('../lib/communications',()=>({communicationRequest:h.request}));
vi.mock('../lib/client',()=>({LINES_OF_BUSINESS:['Commercial Property','General Liability'],client:{models:{Document:{listDocumentByEntityId:h.documents}}}}));
vi.mock('../lib/scopedStorage',()=>({getUrl:async()=>({url:new URL('https://example.invalid/fictional.pdf')})}));
vi.mock('./PdfPreview',()=>({default:({page}:{page:number})=><p>Source page {page}</p>}));
import QuotePdfReview from './QuotePdfReview';
const extraction={...extractQuoteOffers('Option 1 - Primary\nPremium: $15000\nEffective date: 01/01/2027\nExpiration date: 01/01/2028\n--- page 2 ---\nOption 2 - Alternative\nPremium: $18000\nEffective date: 01/01/2027\nExpiration date: 01/01/2028'),documentId:'doc',documentName:'Fictional offers',sourceVersion:'v1'};
beforeEach(()=>{vi.clearAllMocks();h.documents.mockResolvedValue({data:[{id:'doc',name:'Fictional offers',entityType:'ACCOUNT',contentType:'application/pdf',ocrStatus:'COMPLETE',s3Key:'fictional'}]});h.request.mockImplementation(async(op)=>op==='quoteExtraction'?{extraction}:op==='confirmQuoteExtraction'?{quoteId:'saved'}:{history:[]});});
it('prefills carrier identity and terms, requires review, and only saves selected additional details',async()=>{
 const extended={...extraction,...extractQuoteOffers('Carrier: Fictional carrier\nCoverage lines: Commercial Property\nPremium: $15000\nPolicy period: 01/01/2027 to 01/01/2028\nValuation: Guaranteed replacement cost\n--- page 2 ---\nCarrier fee: $250\nBinding requirement: Signed application')};
 h.request.mockImplementation(async(op)=>op==='quoteExtraction'?{extraction:extended}:op==='confirmQuoteExtraction'?{quoteId:'saved'}:{history:[]});
 await open();
 expect(screen.getByLabelText('Carrier',{exact:true})).toHaveValue('carrier');expect(screen.getByRole('checkbox',{name:'Commercial Property'})).toBeChecked();
 expect(screen.getByLabelText('Property valuation')).toHaveValue('GRC');
 expect(screen.getByRole('checkbox',{name:/carrier fee.*250/i})).not.toBeChecked();expect(screen.getByRole('checkbox',{name:/I reviewed this offer/})).not.toBeChecked();
 fireEvent.click(screen.getByRole('checkbox',{name:/Signed application/}));
 fireEvent.click(screen.getByRole('checkbox',{name:/I reviewed this offer/}));
 fireEvent.click(screen.getByRole('button',{name:'Confirm & save draft quote'}));await screen.findByRole('button',{name:'Complete quote details'});
 expect(h.request).toHaveBeenCalledWith('confirmQuoteExtraction',expect.objectContaining({extraIds:[extended.offers[0].extraCandidates![1].id],values:expect.objectContaining({carrierId:'carrier',replacementCostType:'GRC'}),confirmed:true}),true);
});
async function open(onReviewQuote=vi.fn(async()=>{})){
 const saved=vi.fn();
 const view=render(<QuotePdfReview accountId="a" carriers={[{id:'carrier',name:'Fictional carrier'}] as any} quotes={[{id:'prior',carrierId:'carrier',status:'QUOTED',premium:12000,blanketLimit:5000000,lines:['Commercial Property'],effectiveDate:'2027-01-01',expirationDate:'2028-01-01',updatedAt:'old'}] as any} onSaved={saved} onReviewQuote={onReviewQuote}/>);
 fireEvent.click(screen.getByRole('button',{name:'Import carrier PDF'}));await screen.findByRole('option',{name:'Fictional offers'});fireEvent.change(screen.getByLabelText('Carrier PDF'),{target:{value:'doc'}});fireEvent.click(screen.getByRole('button',{name:'Read quote PDF'}));await screen.findByLabelText('Offer to review');return {review:onReviewQuote,saved,rerender:view.rerender};
}
it('shows cleared revision values and resets revision review when changing offers',async()=>{
 await open();fireEvent.change(screen.getByLabelText('Save as'),{target:{value:'prior'}});
 expect(screen.getByText('Will be cleared')).toBeVisible();expect(screen.getByText('2 fields changed')).toBeVisible();
 fireEvent.click(screen.getByRole('checkbox',{name:/I reviewed this offer/}));
 fireEvent.change(screen.getByLabelText('Offer to review'),{target:{value:'offer-2'}});
 fireEvent.click(screen.getByRole('button',{name:'Discard review'}));
 expect(screen.getByLabelText('Save as')).toHaveValue('');expect(screen.getByRole('checkbox',{name:/I reviewed this offer/})).not.toBeChecked();
 expect(screen.queryByText('Will be cleared')).toBeNull();
});
it('saves only an explicitly reviewed offer and opens the saved draft for completion',async()=>{
 const {review}=await open();expect(screen.getByRole('button',{name:'Confirm & save draft quote'})).toBeEnabled();
 fireEvent.change(screen.getByLabelText('Carrier',{exact:true}),{target:{value:'carrier'}});fireEvent.click(screen.getByRole('checkbox',{name:'Commercial Property'}));
 fireEvent.click(screen.getByRole('checkbox',{name:/I reviewed this offer/}));fireEvent.click(screen.getByRole('button',{name:'Confirm & save draft quote'}));
 await screen.findByRole('button',{name:'Complete quote details'});expect(within(screen.getByRole('region',{name:'Quote save controls'})).getByRole('button',{name:'Complete quote details'})).toBeEnabled();fireEvent.click(screen.getByRole('button',{name:'Complete quote details'}));await waitFor(()=>expect(review).toHaveBeenCalledWith('saved'));expect(h.request).toHaveBeenCalledWith('confirmQuoteExtraction',expect.objectContaining({offerId:'offer-1',sourceVersion:'v1',confirmed:true}),true);
 await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull());
});

it('retains the reviewed previous values when the parent refreshes its quote list',async()=>{
 const {rerender}=await open();fireEvent.change(screen.getByLabelText('Save as'),{target:{value:'prior'}});
 rerender(<QuotePdfReview accountId="a" carriers={[{id:'carrier',name:'Fictional carrier'}] as any} quotes={[{id:'prior',carrierId:'carrier',status:'DRAFT',premium:15000,blanketLimit:null,lines:['Commercial Property'],effectiveDate:'2027-01-01',expirationDate:'2028-01-01',updatedAt:'new'}] as any} onSaved={vi.fn()}/>);
 expect(screen.getByText('2 fields changed')).toBeVisible();expect(screen.getByText(/Previous: \$12,000/)).toBeVisible();
});

it('shows all missing required fields on save and focuses the first one',async()=>{
 await open();fireEvent.change(screen.getByLabelText('Premium'),{target:{value:''}});
 fireEvent.click(screen.getByRole('button',{name:'Confirm & save draft quote'}));
 expect(screen.getByLabelText('Carrier',{exact:true})).toHaveAttribute('aria-invalid','true');
 expect(screen.getByLabelText('Premium')).toHaveAttribute('aria-invalid','true');
 await waitFor(()=>expect(screen.getByLabelText('Carrier',{exact:true})).toHaveFocus());
 expect(h.request.mock.calls.some(([op])=>op==='confirmQuoteExtraction')).toBe(false);
});
it('uploads a new PDF inside review and selects it without leaving the record',async()=>{
 await open();h.upload.mockResolvedValue({id:'new',name:'New carrier.pdf',entityId:'a',entityType:'ACCOUNT',contentType:'application/pdf',s3Key:'uploaded',ocrStatus:'PENDING'});
 const file=new File(['%PDF-test'],'New carrier.pdf',{type:'application/pdf'});
 Object.defineProperty(file,'slice',{value:()=>({arrayBuffer:async()=>new TextEncoder().encode('%PDF-').buffer})});
 fireEvent.change(screen.getByLabelText('Upload carrier PDF file'),{target:{files:[file]}});
 await waitFor(()=>expect(screen.getByLabelText('Carrier PDF')).toHaveValue('new'));
 expect(h.upload).toHaveBeenCalledWith(expect.objectContaining({entityType:'ACCOUNT',entityId:'a',file}));
 expect(screen.getByRole('dialog')).toBeVisible();expect(screen.queryByText(/Open documents to upload/)).toBeNull();
 expect(screen.getByText(/uploaded and selected/)).toBeVisible();
 fireEvent.click(screen.getByRole('button',{name:'Read quote PDF'}));
 await screen.findByLabelText('Offer to review');
 expect(screen.queryByText(/uploaded and selected/)).toBeNull();
});
it('rejects non-PDF uploads without creating a document',async()=>{
 await open();fireEvent.change(screen.getByLabelText('Upload carrier PDF file'),{target:{files:[new File(['x'],'notes.txt',{type:'text/plain'})]}});
 expect(await screen.findByText('Choose a PDF file.')).toBeVisible();expect(h.upload).not.toHaveBeenCalled();
});
it.each(['Close','Escape'])('keeps edited review fields when %s is cancelled',async action=>{
 await open();fireEvent.change(screen.getByLabelText('Premium'),{target:{value:'16000'}});
 if(action==='Escape')fireEvent.keyDown(window,{key:'Escape'});else fireEvent.click(screen.getByRole('button',{name:'Close'}));
 expect(screen.getByRole('dialog',{name:'Discard unsaved quote review?'})).toBeVisible();
 fireEvent.click(screen.getByRole('button',{name:'Keep reviewing'}));
 expect(screen.getByLabelText('Premium')).toHaveValue('$16,000');
 expect(h.request.mock.calls.some(([op])=>op==='confirmQuoteExtraction')).toBe(false);
 fireEvent.click(screen.getByRole('button',{name:'Close'}));fireEvent.click(screen.getByRole('button',{name:'Discard review'}));
 expect(screen.queryByRole('dialog')).toBeNull();
});
it('does not replace an edited offer until the rep confirms discarding it',async()=>{
 await open();fireEvent.change(screen.getByLabelText('Premium'),{target:{value:'16000'}});
 fireEvent.change(screen.getByLabelText('Offer to review'),{target:{value:'offer-2'}});
 fireEvent.click(screen.getByRole('button',{name:'Keep reviewing'}));
 expect(screen.getByLabelText('Offer to review')).toHaveValue('offer-1');expect(screen.getByLabelText('Premium')).toHaveValue('$16,000');
 fireEvent.change(screen.getByLabelText('Offer to review'),{target:{value:'offer-2'}});
 fireEvent.click(screen.getByRole('button',{name:'Discard review'}));
 expect(screen.getByLabelText('Offer to review')).toHaveValue('offer-2');expect(screen.getByLabelText('Premium')).toHaveValue('$18,000');
 expect(screen.getByRole('checkbox',{name:/I reviewed this offer/})).not.toBeChecked();
});
it('opens the selected offer at its first source page and keeps edits when jumping to evidence',async()=>{
 await open();
 fireEvent.change(screen.getByLabelText('Offer to review'),{target:{value:'offer-2'}});
 expect(await screen.findByText('Source page 2')).toBeVisible();
 fireEvent.change(screen.getByLabelText('Premium'),{target:{value:'18500'}});
 fireEvent.click(screen.getByRole('button',{name:'View Premium source on page 2'}));
 expect(screen.getByLabelText('Premium')).toHaveValue('$18,500');
 expect(screen.getByRole('checkbox',{name:/I reviewed this offer/})).not.toBeChecked();
 expect(h.request.mock.calls.some(([op])=>op==='confirmQuoteExtraction')).toBe(false);
});
it('distinguishes revision targets with coverage and carrier reference',async()=>{
 const {rerender}=await open();
 rerender(<QuotePdfReview accountId="a" carriers={[{id:'carrier',name:'Fictional carrier'}] as any} quotes={[
  {id:'one',carrierId:'carrier',status:'QUOTED',premium:12000,lines:['Commercial Property'],coverageDetails:JSON.stringify({quoteReference:'PROPERTY-27'})},
  {id:'two',carrierId:'carrier',status:'QUOTED',premium:12000,lines:['General Liability'],coverageDetails:JSON.stringify({quoteReference:'GL-27'})},
 ] as any} onSaved={vi.fn()}/>);
 const choices=within(screen.getByLabelText('Save as'));
 expect(choices.getByRole('option',{name:/Commercial Property · Ref PROPERTY-27/})).toHaveValue('one');
 expect(choices.getByRole('option',{name:/General Liability · Ref GL-27/})).toHaveValue('two');
});
it('does not reread the source and replace reviewed edits without confirmation',async()=>{
 await open();fireEvent.change(screen.getByLabelText('Premium'),{target:{value:'16000'}});
 const reads=()=>h.request.mock.calls.filter(([op])=>op==='quoteExtraction').length;
 fireEvent.click(screen.getByRole('button',{name:'Read quote PDF'}));expect(reads()).toBe(1);
 fireEvent.click(screen.getByRole('button',{name:'Keep reviewing'}));expect(screen.getByLabelText('Premium')).toHaveValue('$16,000');
});
it('clears account-specific review state when moving to another account',async()=>{
 const {rerender}=await open();fireEvent.change(screen.getByLabelText('Premium'),{target:{value:'16000'}});
 rerender(<QuotePdfReview accountId="other" carriers={[]} quotes={[]} onSaved={vi.fn()}/>);
 expect(screen.queryByRole('dialog')).toBeNull();expect(screen.queryByLabelText('Premium')).toBeNull();
});


it('keeps actionable validation beside save and updates it as requirements are completed',async()=>{
 await open();
 const controls=within(screen.getByRole('region',{name:'Quote save controls'}));
 fireEvent.click(controls.getByRole('button',{name:'Confirm & save draft quote'}));
 expect(controls.getByText('3 items need attention before saving.')).toBeVisible();
 fireEvent.change(screen.getByLabelText('Carrier',{exact:true}),{target:{value:'carrier'}});
 fireEvent.click(screen.getByRole('checkbox',{name:'Commercial Property'}));
 expect(controls.getByText('1 item needs attention before saving.')).toBeVisible();
 fireEvent.click(controls.getByRole('button',{name:'Review required fields'}));
 await waitFor(()=>expect(screen.getByRole('checkbox',{name:/I reviewed this offer/})).toHaveFocus());
 fireEvent.click(screen.getByRole('checkbox',{name:/I reviewed this offer/}));
 expect(controls.queryByText(/attention before saving/)).toBeNull();
 expect(controls.queryByRole('button',{name:'Review required fields'})).toBeNull();
 expect(controls.getByText('For financing or more edits, save a draft.')).toBeVisible();
 expect(h.request.mock.calls.some(([op])=>op==='confirmQuoteExtraction')).toBe(false);
});
it('shows a failed save beside its retry action without losing reviewed values',async()=>{
 await open();
 fireEvent.change(screen.getByLabelText('Carrier',{exact:true}),{target:{value:'carrier'}});
 fireEvent.click(screen.getByRole('checkbox',{name:'Commercial Property'}));
 fireEvent.click(screen.getByRole('checkbox',{name:/I reviewed this offer/}));
 h.request.mockRejectedValueOnce(new Error('Connection unavailable. Try again.'));
 const controls=within(screen.getByRole('region',{name:'Quote save controls'}));
 fireEvent.click(controls.getByRole('button',{name:'Confirm & save draft quote'}));
 expect(await controls.findByText('Quote not saved. Connection unavailable. Try again.')).toBeVisible();
 expect(controls.getByRole('button',{name:'Confirm & save draft quote'})).toBeEnabled();
 expect(screen.getByLabelText('Premium')).toHaveValue('$15,000');
 expect(screen.getByRole('checkbox',{name:/I reviewed this offer/})).toBeChecked();
});

it('shows the carrier total alongside only the amounts selected for the draft',async()=>{
 const table=['Quotation For Umbrella & Excess Liability Coverage','Limits of Insurance Options:',
  'Limit | Annual Premium | Terrorism Premium | Membership Fee | State Fees | Total',
  '$5,000,000 | $1000.00 | $10.00 | $200.00 | $0.00 | $1210.00'].join('\n');
 const extended={...extraction,...extractQuoteOffers(table)};
 h.request.mockImplementation(async op=>op==='quoteExtraction'?{extraction:extended}:{history:[]});
 await open();
 expect(screen.getByText('Carrier total $1,210.00')).toBeInTheDocument();
 expect(screen.getByText(/1,000.00 in this import/)).toBeInTheDocument();
 fireEvent.click(screen.getByRole('checkbox',{name:/membership fee/i}));
 expect(screen.getByText(/1,200.00 in this import/)).toBeInTheDocument();
 expect(screen.getByRole('checkbox',{name:/I reviewed this offer/})).not.toBeChecked();
});

it('requires a collector, then saves the reviewed amount and closes the dialog without discarding',async()=>{
 const {saved,review}=await open();
 expect(screen.getByLabelText('Premium')).toHaveValue('$15,000');
 fireEvent.change(screen.getByLabelText('Carrier',{exact:true}),{target:{value:'carrier'}});
 fireEvent.click(screen.getByRole('checkbox',{name:'Commercial Property'}));
 fireEvent.click(screen.getByRole('checkbox',{name:/I reviewed this offer/}));
 fireEvent.click(screen.getByRole('button',{name:'Save as quoted'}));
 expect(screen.getByLabelText('Client pays')).toHaveAttribute('aria-invalid','true');
 const routes = within(screen.getByRole('combobox', { name: 'Client pays' }));
 expect(routes.getByRole('option', { name: 'Carrier billed' })).toHaveValue('DIRECT');
 expect(routes.getByRole('option', { name: 'Agency billed' })).toHaveValue('AGENCY');
 expect(h.request.mock.calls.some(([op])=>op==='confirmQuoteExtraction')).toBe(false);
 fireEvent.change(screen.getByLabelText('Client pays'),{target:{value:'AGENCY'}});
 fireEvent.click(screen.getByRole('button',{name:'Save as quoted'}));
 await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull());
 expect(saved).toHaveBeenCalledTimes(1);
 expect(review).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'Import carrier PDF'}));
 expect(await screen.findByLabelText('Carrier PDF')).toHaveValue('');
 expect(screen.queryByLabelText('Premium')).toBeNull();
 expect(h.request).toHaveBeenCalledWith('confirmQuoteExtraction',expect.objectContaining({markQuoted:true,paymentRoute:'AGENCY',values:expect.objectContaining({premium:'15000'})}),true);
});

it('keeps a rejected quoted save editable and closes only after a successful retry',async()=>{
 const {saved}=await open();
 fireEvent.change(screen.getByLabelText('Carrier',{exact:true}),{target:{value:'carrier'}});
 fireEvent.click(screen.getByRole('checkbox',{name:'Commercial Property'}));
 fireEvent.change(screen.getByLabelText('Client pays'),{target:{value:'DIRECT'}});
 fireEvent.click(screen.getByRole('checkbox',{name:/I reviewed this offer/}));
 let rejectSave!:(reason:Error)=>void;
 h.request.mockImplementationOnce(()=>new Promise((_,reject)=>{rejectSave=reject;}));
 const submit=screen.getByRole('button',{name:'Save as quoted'});
 fireEvent.click(submit);
 expect(submit).toBeDisabled();
 fireEvent.click(screen.getByRole('button',{name:'Close'}));
 expect(screen.getByRole('dialog',{name:'Review carrier PDF offers'})).toBeVisible();
 rejectSave(new Error('This offer was already saved with different values.'));
 expect(await screen.findByText(/Quote not saved.*already saved/)).toBeVisible();
 expect(saved).not.toHaveBeenCalled();
 expect(screen.getByLabelText('Premium')).toHaveValue('$15,000');
 expect(screen.getByLabelText('Client pays')).toHaveValue('DIRECT');
 fireEvent.click(submit);
 await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull());
 expect(saved).toHaveBeenCalledTimes(1);
});

it('compares a prior import without cloning lazy Amplify relationships or reading broken terms',async()=>{
 const {rerender}=await open();
 const prior={id:'q1',account:vi.fn(),carrierId:'carrier',status:'QUOTED',premium:12000,updatedAt:'old',lines:['Commercial Property'],
   coverageDetails:JSON.stringify(JSON.stringify({quoteReference:'PRIOR-REF'}))};
 rerender(<QuotePdfReview accountId="a" carriers={[{id:'carrier',name:'Fictional carrier'}] as any}
   quotes={[prior,{...prior,id:'bad',coverageDetails:'broken'}] as any} onSaved={vi.fn()}/>);
 const select=screen.getByLabelText('Save as');
 expect(within(select).getByRole('option',{name:/Review saved terms/})).toBeDisabled();
 expect(within(select).getByRole('option',{name:/Ref PRIOR-REF/})).toHaveValue('q1');
 fireEvent.change(select,{target:{value:'q1'}});
 expect(screen.getByText(/previous quote is retained/i)).toBeVisible();
 expect(screen.getByText(/Will be cleared/)).toBeVisible();
 expect(prior.account).not.toHaveBeenCalled();
});
