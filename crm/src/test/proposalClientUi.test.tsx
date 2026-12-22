import {it,expect,vi} from 'vitest';
import {render,screen,within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {ProposalAcceptance} from '../../../web/src/components/ProposalAcceptance';
import {acceptanceWording} from '../../../shared/proposalAcceptance';
it('requires a fresh adopted signature for each intent and recovers a saved signature after a failed refresh',async()=>{
 const records:any[]=[];let refreshFailed=false;
 const proposal={id:'p',version:1,accountName:'Fictional association',packageName:'Property package',packageId:'pkg',quotes:[],optionalQuotes:[],options:[],requestedEffectiveAt:'2027-01-01T05:00:00Z',wording:acceptanceWording({association:'Fictional association',reference:'TEST',version:1,date:'December 2',agency:'HOA'}),signerName:'Jordan Ellis',requiredSigners:1,signatures:records,acknowledged:false,authorizedToRequestBinding:false,problems:[]};
 const request=vi.fn(async(input:Record<string,unknown>):Promise<Record<string,unknown>>=>{if(input.action==='download')return {url:'https://example.invalid/proposal.pdf'};if(input.action==='sign'){records.push({id:'ack',intent:input.intent,signedAt:'2026-12-02T15:00:00Z',decision:input.decision});return {ok:true};}if(input.action==='view'&&records.length===1&&!refreshFailed){refreshFailed=true;throw new Error('Status temporarily unavailable');}return {reference:'TEST',expiresAt:'2026-12-09T15:00:00Z',maskedEmail:'b***@example.invalid',verified:true,proposal:{...proposal,signatures:[...records]}};});
 render(<ProposalAcceptance request={request} previewToken="fictional"/>);
 await screen.findByText('Fictional association');
 const fullName=screen.getByLabelText('Your full name');
 await userEvent.clear(fullName);await userEvent.type(fullName,'Another Signer');
 expect(screen.getByText(/Use the designated signer/)).toBeInTheDocument();
 expect(fullName).toHaveAttribute('aria-invalid','true');
 await userEvent.clear(fullName);await userEvent.type(fullName,'Jordan Ellis');
 expect(screen.queryByText(/Use the designated signer/)).not.toBeInTheDocument();
 await userEvent.type(screen.getByLabelText('Title / role'),'President');await userEvent.click(screen.getByLabelText('I am authorized to act for this association.'));expect(screen.getByRole('button',{name:'Download proposal PDF'})).toBeEnabled();expect(screen.queryByText(/I opened the proposal/)).toBeNull();await userEvent.click(screen.getByLabelText(/I consent to electronic records/));
 expect(screen.getByRole('button',{name:'Sign acknowledgment'})).toBeDisabled();await userEvent.type(screen.getByLabelText('Type your full name to sign'),'Jordan Ellis');expect(screen.getByRole('button',{name:'Sign acknowledgment'})).toBeDisabled();await userEvent.click(screen.getByLabelText(/I adopt the signature shown above/));await userEvent.click(screen.getByRole('button',{name:'Sign acknowledgment'}));
 await screen.findByText('Status temporarily unavailable');expect(screen.getByRole('button',{name:'Sign acknowledgment'})).toBeDisabled();await userEvent.click(screen.getByRole('button',{name:'Refresh signing status'}));expect(request.mock.calls.filter(c=>c[0].action==='sign')).toHaveLength(1);
 await screen.findByText('Separate binding authorization');expect(screen.getByLabelText('Type your full name to sign')).toHaveValue('');expect(screen.getByRole('button',{name:'Sign & authorize binding request'})).toBeDisabled();expect(request).toHaveBeenCalledWith(expect.objectContaining({action:'sign',intent:'ACKNOWLEDGMENT',signature:{kind:'TYPED',text:'Jordan Ellis'},adoptSignature:true}));
});

it('refreshes other signer completion without submitting another signature',async()=>{
 const records=[{id:'ack',intent:'ACKNOWLEDGMENT',signedAt:'2026-12-02T15:00:00Z',decision:{packageId:'pkg',elections:[],questions:''}},{id:'auth',intent:'BINDING_AUTHORIZATION',signedAt:'2026-12-02T15:01:00Z',decision:{packageId:'pkg',elections:[],questions:''}}];
 let allDone=false;
 const request=vi.fn(async()=>({reference:'TEST',expiresAt:'2026-12-09T15:00:00Z',maskedEmail:'b***@example.invalid',verified:true,proposal:{id:'p',version:1,accountName:'Fictional association',packageName:'Property package',packageId:'pkg',quotes:[],optionalQuotes:[],options:[],requestedEffectiveAt:'2027-01-01T05:00:00Z',wording:acceptanceWording({association:'Fictional association',reference:'TEST',version:1,date:'December 2',agency:'HOA'}),signerName:'Jordan Ellis',requiredSigners:2,signatures:records,acknowledged:true,authorizedToRequestBinding:allDone,problems:[]}}));
 render(<ProposalAcceptance request={request} previewToken="fictional"/>);
 expect(await screen.findByText('Your authorization is recorded. Other signer decisions or review items remain.')).toBeVisible();
    expect(screen.getByRole('heading',{name:'Both signatures recorded'})).toBeVisible();
    expect(screen.getByText('4 · Done')).toHaveAttribute('aria-current','step');
    expect(screen.queryByRole('button',{name:'Sign & authorize binding request'})).toBeNull();
 allDone=true;await userEvent.click(screen.getByRole('button',{name:'Refresh signing status'}));
 expect(await screen.findByText('All required authorizations received.')).toBeVisible();
 expect(request).toHaveBeenLastCalledWith({action:'view',token:'fictional',session:''});expect(request).toHaveBeenCalledTimes(2);
});

it('starts with compact coverage tiles and preserves choices when collapsed',async()=>{
 const request=vi.fn(async()=>({reference:'TEST',expiresAt:'2026-12-09T15:00:00Z',maskedEmail:'b***@example.invalid',verified:true,proposal:{id:'p',version:1,accountName:'Fictional association',packageName:'Property package',packageId:'pkg',quotes:[{id:'base',lines:['Property'],premium:1000}],optionalQuotes:[{id:'quote-crime',carrierName:'Fictional carrier',lines:['Crime'],premium:250}],options:[{id:'choice-crime',quoteId:'quote-crime',label:'Crime',quoted:true},{id:'umbrella',label:'Umbrella',quoted:false},{id:'review-flood',label:'Flood',quoted:false,details:'Review the flood limit.'}],requestedEffectiveAt:'2027-01-01T05:00:00Z',wording:acceptanceWording({association:'Fictional association',reference:'TEST',version:1,date:'December 2',agency:'HOA'}),signerName:'Jordan Ellis',requiredSigners:1,signatures:[],acknowledged:false,authorizedToRequestBinding:false,problems:[]}}));
 render(<ProposalAcceptance request={request} previewToken="fictional"/>);
 const card=(await screen.findByRole('heading',{name:/^Crime$/})).closest('article')!;
 const details=card.querySelector('details')!,summary=card.querySelector('summary')!;
 const crime=within(card).getByRole('combobox',{name:'Your choice for Crime'});
 expect(details).not.toHaveAttribute('open');expect(crime).toBeVisible();expect(crime).toHaveValue('DECLINE');
 expect(screen.queryByText('Decide later')).toBeNull();
 await userEvent.selectOptions(crime,'SELECT');
 expect(within(card).getByText('Selected addition')).toBeVisible();
 await userEvent.click(summary);expect(details).toHaveAttribute('open');
 await userEvent.click(summary);expect(details).not.toHaveAttribute('open');expect(crime).toHaveValue('SELECT');
 const umbrella=screen.getByRole('combobox',{name:'Your choice for Umbrella'});
 expect(within(umbrella).queryByText('Include')).toBeNull();
 await userEvent.selectOptions(umbrella,'REQUEST_QUOTE');
 expect(within(umbrella.closest('article')!).getByText('Quote requested')).toBeVisible();
 const flood=screen.getByRole('combobox',{name:'Your choice for Flood'});
 expect(screen.getByText('Review the flood limit.')).toBeVisible();
 expect(flood).toHaveValue('DECLINE'); expect(within(flood).getByText('No change / no quote')).toBeInTheDocument();
 await userEvent.selectOptions(flood,'REQUEST_QUOTE'); expect(flood).toHaveValue('REQUEST_QUOTE');
 await userEvent.selectOptions(flood,'DECLINE'); expect(flood).toHaveValue('DECLINE');
 expect(within(screen.getByLabelText('Your review summary')).getByRole('heading',{name:'$1,250.00'})).toBeVisible();
 expect(screen.queryByText('Need paper records?')).toBeNull();expect(screen.getByRole('button',{name:'Sign acknowledgment'})).toBeDisabled();
});

it('shows the recommendation without preselecting it and counts only client choices',async()=>{
 const quotes=[{id:'gl1',carrierName:'Harbor',lines:['General Liability'],premium:1000,effectiveDate:'2027-01-01',expirationDate:'2028-01-01',glEachOccurrence:1000000},{id:'gl2',carrierName:'Northfield',lines:['General Liability'],premium:1500,effectiveDate:'2027-01-01',expirationDate:'2028-01-01',glEachOccurrence:2000000},{id:'gl3',carrierName:'Coastal',lines:['General Liability'],premium:1200,effectiveDate:'2027-01-01',expirationDate:'2028-01-01',glEachOccurrence:1000000}];
 const request=vi.fn(async()=>({reference:'TEST',expiresAt:'2026-12-09T15:00:00Z',maskedEmail:'b***@example.invalid',verified:true,proposal:{id:'p',version:1,accountName:'Comparison association',packageName:'Coverage options',packageId:'one',recommendation:{optionId:'one',optionalQuoteIds:['crime'],rationale:'Recommended for the recorded coverage fit.'},alternatives:[{id:'one',name:'Harbor option',quoteIds:['gl1']},{id:'two',name:'Northfield option',quoteIds:['gl2']},{id:'three',name:'Coastal option',quoteIds:['gl3']}],quotes,optionalQuotes:[{id:'crime',carrierName:'Harbor',lines:['Crime'],premium:250}],options:[{id:'crime',quoteId:'crime',label:'Crime',quoted:true}],requestedEffectiveAt:'2027-01-01T05:00:00Z',wording:acceptanceWording({association:'Comparison association',reference:'TEST',version:1,date:'December 2',agency:'HOA'}),signerName:'Jordan Ellis',requiredSigners:1,signatures:[],acknowledged:false,authorizedToRequestBinding:false,problems:[]}}));
 render(<ProposalAcceptance request={request} previewToken="fictional"/>);
 const comparison=await screen.findByRole('region',{name:'Compare coverage options side by side'});
 expect(screen.getByText('Recommended for the recorded coverage fit.')).toBeVisible();expect(screen.getByRole('combobox',{name:'Your choice for Crime'})).toHaveValue('DECLINE');
 const radios=within(comparison).getAllByRole('radio');expect(radios).toHaveLength(3);radios.forEach(r=>expect(r).not.toBeChecked());
 expect(within(screen.getByLabelText('Your review summary')).getByRole('heading',{name:'Choose an option'})).toBeVisible();
 expect(within(comparison).getByRole('rowheader',{name:'Liability each occurrence'})).toBeVisible();
 await userEvent.click(screen.getByRole('button',{name:'Choose this recommended option'}));expect(radios[0]).toBeChecked();expect(screen.getByRole('combobox',{name:'Your choice for Crime'})).toHaveValue('SELECT');
    expect(within(screen.getByLabelText('Your review summary')).getByRole('heading',{name:'$1,250.00'})).toBeVisible();
    await userEvent.selectOptions(screen.getByRole('combobox',{name:'Your choice for Crime'}),'DECLINE');
 await userEvent.click(radios[1]);expect(within(screen.getByLabelText('Your review summary')).getByRole('heading',{name:'$1,500.00'})).toBeVisible();
 await userEvent.selectOptions(screen.getByRole('combobox',{name:'Your choice for Crime'}),'SELECT');
 expect(within(screen.getByLabelText('Your review summary')).getByRole('heading',{name:'$1,750.00'})).toBeVisible();
 await userEvent.click(radios[2]);expect(radios[1]).not.toBeChecked();expect(within(screen.getByLabelText('Your review summary')).getByRole('heading',{name:'$1,450.00'})).toBeVisible();
});

it('collects and adopts an independent application signature before showing the three download actions',async()=>{
 const who='Jordan Ellis',decision={packageId:'base',elections:[],questions:''};
 const signedAt='2026-12-02T15:00:00Z';
 const core={id:'p',version:1,accountName:'Example association',packageName:'Property',packageId:'base',
   quotes:[{id:'q',carrierName:'Harbor',lines:['Property'],premium:45000}],optionalQuotes:[],options:[],
   requestedEffectiveAt:'2027-01-01T05:00:00Z',signerName:who,requiredSigners:1,
   wording:acceptanceWording({association:'Example association',reference:'TEST',version:1,date:'December 2',agency:'HOA'}),
   signatures:[{id:'ack',intent:'ACKNOWLEDGMENT',decision,signedAt},{id:'auth',intent:'BINDING_AUTHORIZATION',decision,signedAt}],
   acknowledged:true,authorizedToRequestBinding:true,problems:[],applicationQuoteIds:['q']};
 let saved=false;
 const request=vi.fn(async(input:Record<string,unknown>):Promise<Record<string,unknown>>=>{
   if(input.action==='reviewApplication')return {url:'https://example.invalid/application.pdf'};
   if(input.action==='signApplication'){saved=true;return {recordId:'third',delivery:'preview'};}
   return {reference:'TEST',expiresAt:'2026-12-09T15:00:00Z',maskedEmail:'b***@example.invalid',verified:true,
     proposal:{...core,applicationForms:[{quoteId:'q',sha256:'source',fields:[{kind:'SIGNATURE',page:2}],...(saved?{recordId:'third',signedAt}:{})}]}};
 });
 render(<ProposalAcceptance request={request} previewToken="fictional"/>);
 await screen.findByTitle('Carrier application PDF');
 expect(screen.queryByText('Your documents are signed')).toBeNull();
 const submit=screen.getByRole('button',{name:'Sign carrier application'});
 expect(submit).toBeDisabled();
 await userEvent.type(screen.getByLabelText('Type your full name to sign'),who);
 expect(submit).toBeDisabled();
 await userEvent.click(screen.getByRole('checkbox',{name:/I have reviewed this carrier application/}));
 await userEvent.click(submit);
 await screen.findByText('Your documents are signed');
 expect(request).toHaveBeenCalledWith(expect.objectContaining({action:'signApplication',sourceSha256:'source',authorizationId:'auth',
    quoteId:'q',adoptSignature:true,signature:{kind:'TYPED',text:who}}));
 for(const name of ['Download signed carrier application','Download signed authorization','Download signed acknowledgment'])
   expect(screen.getByRole('button',{name})).toBeEnabled();
});

it.each(['declineProgram','requestRemoval'])('recovers %s after a lost response without resubmitting or signing',async(action)=>{
  const close=action==='declineProgram';
  let recorded=false;
  const request=vi.fn(async(input:Record<string,unknown>):Promise<Record<string,unknown>>=>{
    if(input.action===action){
      recorded=true;
      throw new Error('Response interrupted');
    }
    return {reference:'TEST',expiresAt:'2026-12-09T15:00:00Z',maskedEmail:'b***@example.invalid',verified:true,proposal:{
      id:'p',version:1,accountName:'Fictional association',packageName:'Property package',packageId:'pkg',
      quotes:[{id:'base',carrierName:'Property carrier',lines:['Property'],premium:1000}],
      optionalQuotes:[{id:'crime',carrierName:'Fictional carrier',lines:['Crime'],premium:250}],
      options:[{id:'choice-crime',quoteId:'crime',label:'Crime',quoted:true}],
      requestedEffectiveAt:'2027-01-01T05:00:00Z',
      wording:acceptanceWording({association:'Fictional association',reference:'TEST',version:1,date:'December 2',agency:'HOA',singleProgram:true}),
      signerName:'Jordan Ellis',requiredSigners:2,signatures:[],acknowledged:false,authorizedToRequestBinding:false,problems:[],
      program:{removableQuoteIds:['crime'],marketing:[],contact:{name:'Alex Sales',email:'alex@example.invalid',phone:'555-0100'},
        ...(close?{choiceMode:'BIND_OR_DECLINE',declined:recorded}:recorded?{requestedRemovals:['Crime with Fictional carrier']}:{})},
    }};
  });
  render(<ProposalAcceptance request={request} previewToken="fictional"/>);
  const response=close?'Decline entire proposal':'Submit removal request';
  if(close){
    const decline=await screen.findByRole('radio',{name:'Decline'});
    const bind=screen.getByRole('radio',{name:'Request to bind'});
    expect(bind).not.toBeChecked();
    expect(decline).not.toBeChecked();
    expect(screen.queryByRole('button',{name:/Request removal/})).toBeNull();
    await userEvent.click(decline);
    expect(screen.queryByRole('button',{name:'Sign acknowledgment'})).toBeNull();
    await userEvent.click(screen.getByRole('button',{name:'Go back'}));
    expect(request).toHaveBeenCalledTimes(1);
    expect(decline).not.toBeChecked();
    await userEvent.click(decline);
  }else{
    const remove=await screen.findByRole('button',{name:/Request removal of Crime/});
    expect(screen.getAllByRole('button',{name:/Request removal of/})).toHaveLength(1);
    await userEvent.click(remove);
  }
  expect(screen.queryByRole('button',{name:'Sign acknowledgment'})).toBeNull();
  await userEvent.click(screen.getByRole('button',{name:response}));
  expect(await screen.findByText('Response interrupted')).toBeVisible();
  expect(screen.getByRole('button',{name:response})).toBeDisabled();
  await userEvent.click(screen.getByRole('button',{name:'Refresh signing status'}));
  expect(await screen.findByText(close?'This proposal was declined':'Signing is paused for this proposal')).toBeVisible();
  expect(screen.queryByRole('button',{name:'Sign acknowledgment'})).toBeNull();
  expect(request.mock.calls.map(([input])=>input.action)).toEqual(['view',action,'view']);
  expect(request.mock.calls[1][0]).toMatchObject(close?{quoteId:'crime',confirmEntireProposal:true}:{quoteIds:['crime']});
});
