import {useState} from 'react';

import {render,screen} from '@testing-library/react';

import userEvent from '@testing-library/user-event';

import {expect,it,vi,afterEach} from 'vitest';

import {webcrypto} from 'node:crypto';

import {waitFor} from '@testing-library/react';

afterEach(()=>vi.unstubAllGlobals());

import ProposalPreparationFields from './ProposalPreparationFields';

import {defaultProposalPreparation} from '../../../shared/proposalPreparation';

import {projectProposalBuildings} from '../../../shared/proposalBuildings';

import type {ProposalFormData} from '../../../shared/proposalFormData';



it('sets a recommendation with explicit additions and hides retired inventory controls',async()=>{

 vi.stubGlobal('crypto',webcrypto);

 const base={id:'base-quote',carrierName:'Harbor',lines:['Property'],premium:1000,effectiveDate:'2027-02-01',expirationDate:'2028-02-01',perOccurrenceDeductible:10000};

 const crime={...base,id:'crime',carrierName:'Test carrier',lines:['Crime'],premium:100};

 const data:ProposalFormData={accountId:'a',information:{firstNamedInsured:'Maple',propertyAddress:{address:'1 Maple',city:'Boston',state:'MA',zip:'02101'},mailingAddress:null,effectiveDate:'2027-02-01',expirationDate:'2028-02-01'},representative:{name:'Rep',email:'rep@example.invalid',phone:'555',source:'ASSIGNED_REP'},alternatives:[{id:'base',name:'Balanced protection',policies:[{quote:base,charges:{premiumCents:100000,passThroughCents:0,brokerFeeCents:0,clientTotalCents:100000},paymentInstructions:''}],charges:{premiumCents:100000,passThroughCents:0,brokerFeeCents:0,clientTotalCents:100000}}],expiringCandidates:[],optionalCandidates:[{...base,id:'prior',quote:{...base,id:'prior'}},{quote:crime,id:'crime',carrierName:'Test carrier',lines:['Crime'],premium:100,effectiveDate:'2027-02-01',expirationDate:'2028-02-01'}],expiringTotal:null,gaps:[],buildingCandidates:projectProposalBuildings([{id:'b',accountId:'a',updatedAt:'v1',label:'Building A',streetAddress:'1 Maple Drive'}],'a')};

 function Harness(){const [value,setValue]=useState(defaultProposalPreparation());return <><ProposalPreparationFields workspace value={value} onChange={setValue} data={data}/><output aria-label="Draft">{JSON.stringify(value)}</output></>;}

 render(<Harness/>);

 expect(screen.queryByText(/Buildings & locations/)).toBeNull();
 const repeated=screen.getByRole('combobox',{name:'Proposal use for Harbor · Property'});
 expect(repeated).toHaveAccessibleDescription('Also in a base option · Property. Check before adding.');
 expect(repeated).toHaveValue('');
 expect(repeated).toBeRequired();
 await userEvent.selectOptions(repeated,'OMIT');
 expect(repeated).toHaveValue('OMIT');
 expect(screen.getAllByRole('combobox',{name:/Proposal use for/})[0]).toHaveAccessibleName('Proposal use for Test carrier · Crime');

 await userEvent.selectOptions(screen.getByRole('combobox',{name:'Recommended coverage option'}),'base');

 const wording=screen.getByRole('textbox',{name:/Why we recommend/});expect((wording as HTMLTextAreaElement).value).toContain('$1,000.00');

 await userEvent.clear(wording);await userEvent.type(wording,'Coverage fit.');

 await userEvent.selectOptions(screen.getByRole('combobox',{name:'Proposal use for Test carrier · Crime'}),'RECOMMEND');

 let draft=JSON.parse(screen.getByLabelText('Draft').textContent!);

 expect(draft.recommendation).toMatchObject({optionId:'base',optionalQuoteIds:['crime'],rationale:'Coverage fit.'});expect(draft.optionalQuoteIds).toEqual(['crime']);

 const reviewed=screen.getByRole('checkbox',{name:/I reviewed this recommendation/});await waitFor(()=>expect(reviewed).toBeEnabled());await userEvent.click(reviewed);expect(reviewed).toBeChecked();

 expect(wording).toHaveValue('Coverage fit.');

 await userEvent.selectOptions(screen.getByRole('combobox',{name:'Proposal use for Test carrier · Crime'}),'OMIT');expect(reviewed).not.toBeChecked();

 draft=JSON.parse(screen.getByLabelText('Draft').textContent!);expect(draft.recommendation.optionalQuoteIds).toEqual([]);expect(draft.coverageRequests).toHaveLength(9);

 await userEvent.click(screen.getByRole('button',{name:'Replace with updated quote draft'}));expect((wording as HTMLTextAreaElement).value).toContain('Harbor');expect(wording).not.toHaveValue('Coverage fit.');await waitFor(()=>expect(reviewed).toBeEnabled());await userEvent.click(reviewed);await userEvent.type(wording,' Rep note.');expect(reviewed).not.toBeChecked();

});
