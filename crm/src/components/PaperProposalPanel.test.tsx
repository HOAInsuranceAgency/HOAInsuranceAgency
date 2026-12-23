import {beforeEach,it,expect,vi} from 'vitest';
import {render,screen} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
const h=vi.hoisted(()=>({request:vi.fn(),documents:vi.fn()}));
vi.mock('../lib/communications',()=>({communicationRequest:h.request}));
vi.mock('../lib/client',()=>({friendlyError:(e:Error)=>e.message,client:{models:{Document:{listDocumentByEntityId:h.documents}}}}));
import PaperProposalPanel from './PaperProposalPanel';
let canVerify=true;
beforeEach(()=>{vi.clearAllMocks();canVerify=true;h.documents.mockResolvedValue({data:[{id:'d',name:'Returned signed packet.pdf',entityType:'ACCOUNT',contentType:'application/pdf',updatedAt:'document-v1'}],nextToken:null});h.request.mockImplementation(async op=>op==='paperProposalContext'?{proposalId:'p',packageId:'pkg',options:[],signers:[{id:'s',name:'Jordan Ellis'}],packets:[{id:'packet',signerId:'s',intent:'ACKNOWLEDGMENT',createdAt:'2026-12-01T15:00:00Z'}],canVerify}:{recordId:'record'});});
it('requires the returned PDF, identity details and every review confirmation',async()=>{
 render(<PaperProposalPanel accountId="a" optionId="pkg" proposalId="p" onSaved={()=>{}}/>);
 await userEvent.click(screen.getByText('Paper signing & returned signatures'));
 await userEvent.click(await screen.findByRole('tab',{name:'Verify returned signature'}));
 const save=screen.getByRole('button',{name:'Verify & retain signed record'});expect(save).toBeDisabled();
 await userEvent.selectOptions(screen.getByLabelText('Signing packet'),'packet');await userEvent.selectOptions(screen.getByLabelText('Returned signed PDF'),'d');
 await userEvent.type(screen.getByLabelText('Signer title / authority'),'Board president');
 await userEvent.type(screen.getByLabelText('Actual signing time (your local time)'),'2026-12-02T10:00');
 await userEvent.type(screen.getByLabelText('Identity, authority and document verification reference'),'Verified designated signer and board authority');
 const checks=screen.getAllByRole('checkbox');for(const c of checks.slice(0,-1))await userEvent.click(c);expect(save).toBeDisabled();await userEvent.click(checks.at(-1)!);
 expect(save).toBeEnabled();await userEvent.click(save);
 expect(h.request).toHaveBeenCalledWith('verifyPaperProposal',expect.objectContaining({accountId:'a',proposalId:'p',packetId:'packet',documentId:'d',documentVersion:'document-v1',name:'Jordan Ellis',signatureReviewed:true,decisionsReviewed:true}),true);
});
it('keeps the administrative verification fields out of a rep’s view',async()=>{
 canVerify=false;render(<PaperProposalPanel accountId="a" optionId="pkg" proposalId="p" onSaved={()=>{}}/>);await userEvent.click(screen.getByText('Paper signing & returned signatures'));await screen.findByText('Prepare a paper signing packet');expect(screen.queryByText('Verify a returned paper signature')).toBeNull();
});

it('keeps preparation choices when switching to review and back',async()=>{
 render(<PaperProposalPanel standalone accountId="a" optionId="pkg" proposalId="p" onSaved={()=>{}}/>);
 await userEvent.selectOptions(await screen.findByLabelText('Designated signer'),'s');
 await userEvent.click(screen.getByText('Questions or requested changes',{selector:'summary'}));
 await userEvent.type(screen.getByLabelText('Questions or requested changes'),'Review the wind deductible');
 await userEvent.click(screen.getByRole('tab',{name:'Verify returned signature'}));
 await userEvent.click(screen.getByRole('tab',{name:'Prepare packet'}));
 expect(screen.getByLabelText('Designated signer')).toHaveValue('s');
 expect(screen.getByLabelText('Questions or requested changes')).toHaveValue('Review the wind deductible');
 expect(screen.queryByText('Paper signing & returned signatures')).toBeNull();
});

it('requires staff to transcribe each decision on a returned blank selection form',async()=>{
 h.request.mockImplementation(async op=>op==='paperProposalContext'?{proposalId:'p',packageId:'pkg',options:[{id:'crime',label:'Crime',quoted:true}],signers:[{id:'s',name:'Jordan Ellis'}],packets:[{id:'packet',signerId:'s',intent:'ACKNOWLEDGMENT',blankDecisions:true,createdAt:'2026-12-01T15:00:00Z'}],canVerify:true}:{recordId:'record'});
 render(<PaperProposalPanel standalone accountId="a" optionId="pkg" proposalId="p" onSaved={()=>{}}/>);
 await userEvent.click(await screen.findByRole('tab',{name:'Verify returned signature'}));
 await userEvent.selectOptions(screen.getByLabelText('Signing packet'),'packet');await userEvent.selectOptions(screen.getByLabelText('Returned signed PDF'),'d');
 await userEvent.type(screen.getByLabelText('Signer title / authority'),'President');await userEvent.type(screen.getByLabelText('Actual signing time (your local time)'),'2026-12-02T10:00');await userEvent.type(screen.getByLabelText('Identity, authority and document verification reference'),'Matched designated signer and retained signed scan');
 for(const c of screen.getAllByRole('checkbox'))await userEvent.click(c);
 const save=screen.getByRole('button',{name:'Verify & retain signed record'});expect(save).toBeDisabled();
 await userEvent.selectOptions(screen.getByLabelText('Crime'),'DECLINE');expect(save).toBeDisabled();
 await userEvent.click(screen.getByLabelText('Entered decisions and questions match the returned signed PDF; quoted terms are unchanged'));expect(save).toBeEnabled();await userEvent.click(save);
 expect(h.request).toHaveBeenCalledWith('verifyPaperProposal',expect.objectContaining({decision:{packageId:'pkg',elections:[{optionId:'crime',choice:'DECLINE'}],questions:''}}),true);
});

it('clears an earlier packet and requires a fresh option even without add-ons',async()=>{
 const packets=['first','second'].map(id=>({id,signerId:'s',intent:'ACKNOWLEDGMENT',blankDecisions:true,createdAt:'2026-12-01T15:00:00Z'}));
 h.request.mockResolvedValue({proposalId:'p',packageId:'pkg',options:[],signers:[{id:'s',name:'Jordan Ellis'}],packets,canVerify:true,alternatives:[{id:'pkg',name:'Base'},{id:'alt',name:'Alternate'}]});
 render(<PaperProposalPanel standalone accountId="a" optionId="pkg" proposalId="p" onSaved={()=>{}}/>);
 await userEvent.click(await screen.findByRole('tab',{name:'Verify returned signature'}));
 const choose=(label:string,id:string)=>userEvent.selectOptions(screen.getByLabelText(label),id);
 await choose('Signing packet','first');
 await choose('Returned signed PDF','d');
 await userEvent.type(screen.getByLabelText('Signer title / authority'),'President');
 await userEvent.type(screen.getByLabelText('Actual signing time (your local time)'),'2026-12-02T10:00');
 await userEvent.type(screen.getByLabelText('Identity, authority and document verification reference'),'Reviewed scan');
 for(const c of screen.getAllByRole('checkbox'))await userEvent.click(c);
 const save=screen.getByRole('button',{name:'Verify & retain signed record'});
 expect(save).toBeDisabled();
 await choose('Handwritten coverage option','alt');
 await userEvent.click(screen.getByLabelText(/Entered decisions and questions/));
 expect(save).toBeEnabled();
 await userEvent.clear(screen.getByLabelText('Signer title / authority'));
 expect(screen.getAllByRole('checkbox').every(c=>!(c as HTMLInputElement).checked)).toBe(true);
 await choose('Signing packet','second');
 expect(screen.getByLabelText('Handwritten coverage option')).toHaveValue('');
 expect(screen.getByLabelText('Returned signed PDF')).toHaveValue('');
 expect(screen.getByLabelText('Actual signing time (your local time)')).toHaveValue('');
 expect(save).toBeDisabled();
});

it('prepares the selected signer’s authorization from their verified decisions only',async()=>{
 const decision={packageId:'alt',elections:[{optionId:'crime',choice:'SELECT'},{optionId:'do',choice:'DECLINE'}],questions:''};
 h.request.mockImplementation(async op=>op==='paperProposalContext'?{
   proposalId:'p',packageId:'pkg',options:[{id:'crime',label:'Crime',quoted:true},{id:'do',label:'D&O',quoted:true}],
   alternatives:[{id:'pkg',name:'Base'},{id:'alt',name:'Alternate'}],signers:[{id:'s',name:'Signer'},{id:'t',name:'Other'},{id:'u',name:'Questions'}],
   acknowledgments:[{signerId:'s',decision,authorized:false},{signerId:'u',decision:null,authorized:false}],packets:[],canVerify:false
 }:{url:'blob:test'});
 render(<PaperProposalPanel standalone accountId="a" optionId="pkg" proposalId="p" onSaved={()=>{}}/>);
 await userEvent.selectOptions(await screen.findByLabelText('Signing intent'),'BINDING_AUTHORIZATION');
 const signer=screen.getByLabelText('Designated signer'),button=screen.getByRole('button',{name:'Prepare paper PDF'});
 await userEvent.selectOptions(signer,'s');
 expect(screen.getByText('Alternate')).toBeVisible();
 expect(screen.getByText('Included · Crime')).toBeVisible();
 expect(screen.getByText('Declined · D&O')).toBeVisible();
 expect(screen.queryByLabelText('Coverage option')).toBeNull();
 for(const id of ['t','u']){
   await userEvent.selectOptions(signer,id);
   expect(screen.queryByText('Alternate')).toBeNull();
   expect(button).toBeDisabled();
 }
 await userEvent.selectOptions(signer,'s');
 await userEvent.click(button);
 expect(h.request).toHaveBeenCalledWith('preparePaperProposal',expect.objectContaining({decision,signerId:'s',intent:'BINDING_AUTHORIZATION',blankDecisions:false}),true);
});
