import {render,screen} from '@testing-library/react';
import {expect,it} from 'vitest';
import LeadWorkspaceHeader from './LeadWorkspaceHeader';
import type {Account} from '../lib/client';
it('shows the requested facts in order without a second address, year built or agent row', () => {
 const account = {name:'Maple Grove',stage:'LEAD',city:'Worcester',state:'MA',address:'125 Maple Drive',unitCount:84,totalInsuredValue:24000000,currentPolicyExpiration:'2027-02-01',yearBuilt:1998,currentAgent:'Old agent'} as Account;
 const {container}=render(<LeadWorkspaceHeader account={account} status={<label>Status<select aria-label="Lead status"><option>Follow Up</option></select></label>} followUpOn="2027-01-15"/>);
 expect([...container.querySelector('.lead-workspace-facts')!.children].map(el=>el.querySelector('dt,label')?.textContent)).toEqual(['StatusFollow Up','Renewal date','Follow up date','City / State','# of Units','Total Insured value']);
 expect(screen.getByText('Worcester, MA')).toBeInTheDocument();
 expect(screen.getByText('84')).toBeInTheDocument();
 expect(screen.queryByText('Old agent')).not.toBeInTheDocument();
 expect(screen.queryByText(/125 Maple/)).not.toBeInTheDocument();
});
it('distinguishes an unavailable follow-up read from an unscheduled follow-up', () => {
 const account = { name: 'Maple Grove', stage: 'LEAD' } as Account;
 const { rerender } = render(<LeadWorkspaceHeader account={account} followUpUnavailable />);
 expect(screen.getByText('Unavailable')).toBeInTheDocument();
 expect(screen.queryByText('Not scheduled')).not.toBeInTheDocument();
 rerender(<LeadWorkspaceHeader account={account} followUpOn={null} />);
 expect(screen.getByText('Not scheduled')).toBeInTheDocument();
});
