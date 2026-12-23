import {render,screen} from '@testing-library/react';
import {expect,it} from 'vitest';
import LeadWorkspaceHeader, { AccountHeading } from './LeadWorkspaceHeader';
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
it('groups the type and lifecycle dates with the account title', () => {
  const lead = { name: 'Sample HOA', type: 'ASSOCIATION', stage: 'LEAD', createdAt: '2026-01-15T01:00:00Z' } as Account;
  const { rerender } = render(<AccountHeading account={lead} />);
  expect(screen.getByText('Association / HOA')).toBeInTheDocument();
  expect(screen.getByText('Entered 1/15/2026')).toBeInTheDocument();
  rerender(<AccountHeading account={{ ...lead, stage: 'CLIENT', city: 'Boston', state: 'MA', convertedAt: '2026-02-10T01:00:00Z' }} />);
  expect(screen.queryByText(/Entered/)).not.toBeInTheDocument();
  expect(screen.getByText('Boston, MA')).toBeInTheDocument();
  expect(screen.getByText('Client since 2/10/2026')).toBeInTheDocument();
});
