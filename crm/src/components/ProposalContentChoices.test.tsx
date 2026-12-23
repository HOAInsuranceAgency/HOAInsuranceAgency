import {useState} from 'react';
import {render,screen,fireEvent} from '@testing-library/react';
import {expect,it,vi} from 'vitest';
import ProposalContentChoices from './ProposalContentChoices';
import {DEFAULT_PROPOSAL_TEMPLATE} from '../../../shared/proposalDesign';
const publish=vi.fn();
function Harness(){const [template,setTemplate]=useState(DEFAULT_PROPOSAL_TEMPLATE);return <form onSubmit={e=>{e.preventDefault();publish();}}><ProposalContentChoices template={template} onChange={setTemplate}/></form>;}
it('creates named administrator choices without exposing mandatory wording for override',()=>{
 render(<Harness/>);fireEvent.click(screen.getByText('Approved content templates'));fireEvent.click(screen.getByRole('button',{name:'Add content template'}));fireEvent.click(screen.getByText('Proposal option 1'));
 fireEvent.change(screen.getByLabelText('Template name'),{target:{value:'Renewal review'}});expect(screen.getByText('Renewal review')).toBeVisible();expect(screen.queryByLabelText('Required wording')).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'Remove this choice'}));expect(screen.queryByLabelText('Template name')).toBeNull();
 expect(publish).not.toHaveBeenCalled();
});
