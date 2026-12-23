import {beforeEach,expect,it,vi} from 'vitest';

import {render,screen} from '@testing-library/react';

import userEvent from '@testing-library/user-event';

import {DEFAULT_PROPOSAL_TEMPLATE} from '../../../shared/proposalDesign';

const h=vi.hoisted(()=>({request:vi.fn(),block:vi.fn()}));

vi.mock('../lib/communications',()=>({communicationRequest:h.request}));

vi.mock('../lib/client',()=>({friendlyError:(e:unknown)=>e instanceof Error?e.message:'Could not load'}));

vi.mock('../lib/useLiveUpdates',()=>({useLiveUpdateBlock:h.block,useLiveRefresh:()=>{}}));

vi.mock('./AccountPermissions',()=>({useAccountPermissions:()=>({edit:true,send:true})}));

vi.mock('./PdfPreview',()=>({default:()=> <div>Rendered proposal preview</div>}));

import ProposalPreviewButton from './ProposalPreviewButton';

beforeEach(()=>{vi.clearAllMocks();vi.stubGlobal('URL',Object.assign(URL,{createObjectURL:vi.fn(()=> 'blob:local-preview'),revokeObjectURL:vi.fn()}));});

it('saves preparation before rendering and keeps the open preview protected from lead refreshes',async()=>{

 const design={template:DEFAULT_PROPOSAL_TEMPLATE,templateVersion:1,version:0,customization:{personalMessage:'',sections:[]},contact:{name:'Rep',email:'rep@example.invalid',phone:'508-555-0100',source:'ASSIGNED_REP'}};

 h.request.mockImplementation(async(operation:string,input:any)=>{

   if(operation==='proposalDesign')return {design};

   if(operation==='proposalFormData')return {formData:{accountId:'a',information:{firstNamedInsured:'Maple Grove',propertyAddress:{address:'Property address',city:'Boston',state:'MA',zip:'02101'}},alternatives:[],expiringCandidates:[],optionalCandidates:[],gaps:[]}};

   if(operation==='saveProposalDesign')return {design:{...design,customization:input.customization,version:1}};

   if(operation==='previewProposalPdf')return {base64:'JVBERi0xLjQ=',filename:'Proposal.pdf'};

   throw new Error('Unexpected operation');

 });

 render(<ProposalPreviewButton accountId="a" optionId="one" alternativeOptionIds={['one','two']} onContinue={vi.fn()}/>);

 await userEvent.click(screen.getByRole('button',{name:'Customize & preview PDF'}));

 await screen.findByRole('combobox',{name:'Mailing address'});

 expect(screen.queryByRole('region',{name:'Generated proposal PDF'})).toBeNull();

 expect(screen.getByRole('heading',{name:'Choose what the client will see'})).toBeVisible();

 expect(screen.getByRole('heading',{name:/Quoted additions/})).toBeVisible();

 await userEvent.selectOptions(screen.getByRole('combobox',{name:'Mailing address'}),'PROPERTY');

 await userEvent.click(screen.getByRole('button',{name:'Save & preview PDF'}));

 await screen.findByText('Rendered proposal preview');

 expect(screen.getByRole('link',{name:'Download PDF'})).toHaveAttribute('download','Proposal.pdf');

 expect(screen.getByRole('button',{name:'Continue to signer setup'})).toBeVisible();
 const saved=h.request.mock.calls.find(c=>c[0]==='saveProposalDesign')!;

 expect(saved[1].customization.preparation.mailing.mode).toBe('PROPERTY');expect(saved[1].customization.preparation.coverageRequests).toHaveLength(9);

 expect(h.request).toHaveBeenLastCalledWith('previewProposalPdf',expect.objectContaining({version:1,alternativeOptionIds:['one','two']}),true);

 expect(h.block).toHaveBeenLastCalledWith(true);

 await userEvent.click(screen.getByRole('button',{name:'Edit proposal setup'}));

 expect(screen.getByRole('combobox',{name:'Mailing address'})).toHaveValue('PROPERTY');

 expect(screen.queryByText('Rendered proposal preview')).toBeNull();

 expect(screen.getByRole('button',{name:'View current PDF'})).toBeVisible();

 await userEvent.selectOptions(screen.getByRole('combobox',{name:'Mailing address'}),'UNCONFIRMED');

 expect(screen.queryByRole('button',{name:'View current PDF'})).toBeNull();

 expect(screen.queryByRole('link',{name:'Download PDF'})).toBeNull();

 expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:local-preview');

});



it('keeps setup full width while generating or failing, and only shows the viewer after success',async()=>{

 const design={template:DEFAULT_PROPOSAL_TEMPLATE,templateVersion:1,version:0,customization:{personalMessage:'',sections:[]},contact:{name:'Rep',email:'rep@example.invalid',phone:'508-555-0100',source:'ASSIGNED_REP'}};

 let rejectPreview!:(reason:Error)=>void;

 h.request.mockImplementation(async(operation:string,input:any)=>{

  if(operation==='proposalDesign')return {design};

  if(operation==='proposalFormData')return {formData:{accountId:'a',information:{firstNamedInsured:'Maple Grove',propertyAddress:{address:'Property address',city:'Boston',state:'MA',zip:'02101'}},alternatives:[],expiringCandidates:[],optionalCandidates:[],gaps:[]}};

  if(operation==='saveProposalDesign')return {design:{...design,customization:input.customization,version:1}};

  if(operation==='previewProposalPdf')return new Promise((_resolve,reject)=>{rejectPreview=reject;});

 });

 const view=render(<ProposalPreviewButton accountId="a" optionId="one"/>);

 await userEvent.click(screen.getByRole('button',{name:'Customize & preview PDF'}));

 await userEvent.selectOptions(await screen.findByRole('combobox',{name:'Mailing address'}),'PROPERTY');
 await userEvent.click(screen.getByRole('button',{name:'Save & preview PDF'}));

 expect(screen.getByRole('button',{name:'Preparing PDF…'})).toBeDisabled();

 expect(screen.getByRole('combobox',{name:'Mailing address'})).toBeDisabled();

 expect(view.container.querySelector('.proposal-pdf-stage')).toBeNull();

 expect(screen.queryByRole('region',{name:'Generated proposal PDF'})).toBeNull();

 rejectPreview(new Error('Please review the quote package.'));

 expect(await screen.findByRole('alert')).toHaveTextContent('Please review the quote package.');

 expect(screen.getByRole('combobox',{name:'Mailing address'})).toBeEnabled();

 expect(screen.queryByText('Rendered proposal preview')).toBeNull();

});



it('saves a draft without generating or publishing and protects unsaved changes on close',async()=>{

 let design:any={template:DEFAULT_PROPOSAL_TEMPLATE,templateVersion:1,version:0,customization:{personalMessage:'',sections:[]},contact:{name:'Rep',email:'rep@example.invalid',phone:'555',source:'ASSIGNED_REP'}};

 h.request.mockImplementation(async(op:string,input:any)=>{

  if(op==='proposalDesign')return {design};

  if(op==='proposalFormData')return {formData:{information:{firstNamedInsured:'Maple',propertyAddress:{address:'1 Maple',city:'Boston',state:'MA',zip:'02101'}},alternatives:[],expiringCandidates:[],optionalCandidates:[]}};

  if(op==='saveProposalDesign'){design={...design,version:design.version+1,customization:input.customization};return {design};}

  throw new Error('Unexpected operation: '+op);

 });

 render(<ProposalPreviewButton accountId="a" optionId="o"/>);

 await userEvent.click(screen.getByRole('button',{name:'Customize & preview PDF'}));await screen.findByRole('combobox',{name:'Mailing address'});

 await userEvent.selectOptions(screen.getByRole('combobox',{name:'Mailing address'}),'PROPERTY');

 await userEvent.click(screen.getByRole('button',{name:'Close'}));

 expect(screen.getByText('You have unsaved proposal changes.')).toBeVisible();

 await userEvent.click(screen.getByRole('button',{name:'Keep editing'}));

 await userEvent.click(screen.getByRole('button',{name:'Save draft'}));

 await screen.findByText('Draft saved. Nothing has been sent or published.');

 expect(h.request.mock.calls.some(c=>/previewProposalPdf|publishProposal/.test(c[0]))).toBe(false);

 await userEvent.click(screen.getByRole('button',{name:'Close'}));expect(screen.queryByRole('dialog')).toBeNull();

 await userEvent.click(screen.getByRole('button',{name:'Customize & preview PDF'}));

 expect(await screen.findByRole('combobox',{name:'Mailing address'})).toHaveValue('PROPERTY');

 await userEvent.selectOptions(screen.getByRole('combobox',{name:'Mailing address'}),'UNCONFIRMED');

 await userEvent.click(screen.getByRole('button',{name:'Close'}));await userEvent.click(screen.getByRole('button',{name:'Discard changes & close'}));

 expect(design.customization.preparation.mailing.mode).toBe('PROPERTY');

});

it.each(['assignment','template','draft'])('stops signer setup when the %s changes after the PDF review',async changed=>{
 const contact={name:'Original',email:'rep@example.invalid',phone:'508-555-0100',source:'ASSIGNED_REP'};
 let design={template:DEFAULT_PROPOSAL_TEMPLATE,templateVersion:1,version:0,customization:{personalMessage:'',sections:[]},contact,defaultContact:contact};
 h.request.mockImplementation(async(operation:string,input:any)=>{
   if(operation==='proposalDesign')return {design:structuredClone(design)};
   if(operation==='proposalFormData')return {formData:{accountId:'a',information:{firstNamedInsured:'Maple Grove',propertyAddress:{address:'Property address',city:'Boston',state:'MA',zip:'02101'}},alternatives:[],expiringCandidates:[],optionalCandidates:[],gaps:[]}};
   if(operation==='saveProposalDesign'){design={...design,customization:input.customization,version:1};return {design};}
   if(operation==='previewProposalPdf')return {base64:'JVBERi0xLjQ=',filename:'Proposal.pdf'};
   throw new Error('Unexpected operation');
 });
 const proceed=vi.fn();
 render(<ProposalPreviewButton accountId="a" optionId="one" onContinue={proceed}/>);
 await userEvent.click(screen.getByRole('button',{name:'Customize & preview PDF'}));
 await userEvent.selectOptions(await screen.findByRole('combobox',{name:'Mailing address'}),'PROPERTY');
 await userEvent.click(screen.getByRole('button',{name:'Save & preview PDF'}));
 await screen.findByText('Rendered proposal preview');
 expect(h.request).toHaveBeenCalledWith('previewProposalPdf',expect.objectContaining({reviewedContact:contact}),true);
 if(changed==='assignment')design={...design,defaultContact:{...contact,email:'second@example.invalid'}};
 if(changed==='draft')design={...design,version:2};
 if(changed==='template')design={...design,templateVersion:2};
 await userEvent.click(screen.getByRole('button',{name:'Continue to signer setup'}));
 expect(await screen.findByText(/contact changed|draft or template changed/i)).toBeVisible();
 expect(proceed).not.toHaveBeenCalled();
 expect(screen.queryByRole('link',{name:'Download PDF'})).toBeNull();
});
