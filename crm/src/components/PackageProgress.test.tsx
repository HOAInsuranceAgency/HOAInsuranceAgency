import {beforeEach,expect,it,vi} from 'vitest';
import {render,screen} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
const h=vi.hoisted(()=>({request:vi.fn()}));
vi.mock('../lib/communications',()=>({communicationRequest:h.request}));
import PackageProgress from './PackageProgress';
beforeEach(()=>{vi.clearAllMocks();h.request.mockResolvedValue({name:'Preferred',selected:true,checkedAt:'2027-01-04T15:00:00Z',items:[{quoteId:'q1',lines:['Property'],optional:false,stage:'HANDOFF',policyId:'p1',policyNumber:'P-101',detail:'2 outstanding handoff tasks.'},{quoteId:'q2',lines:['Umbrella'],optional:true,stage:'AUTHORIZATION',detail:'Second signer still required.'}]});});
it('keeps the summary collapsed, then distinguishes a recorded policy from unfinished optional coverage',async()=>{
 render(<PackageProgress accountId="a" optionId="o"/>);
 expect(h.request).not.toHaveBeenCalled();
 await userEvent.click(screen.getByText('Binding & handoff progress'));
 expect(await screen.findByText('1 of 2 policy records')).toBeVisible();
 expect(screen.getByText('0 handoffs complete')).toBeVisible();
 expect(screen.getByText('Optional · selected')).toBeVisible();
 expect(screen.getByText('Second signer still required.')).toBeVisible();
 expect(screen.getByRole('link',{name:'Open handoff'})).toHaveAttribute('href','/accounts/a?tab=policies');
 expect(screen.getByRole('link',{name:'Review quote'})).toHaveAttribute('href','#quote-list');
 expect(h.request).toHaveBeenCalledWith('packageProgress',{accountId:'a',optionId:'o'});
});
it('offers retry when progress cannot be loaded without showing a false completed state',async()=>{
 h.request.mockRejectedValueOnce(new Error('Progress unavailable'));
 render(<PackageProgress accountId="a" optionId="o"/>);
 await userEvent.click(screen.getByText('Binding & handoff progress'));
 expect(await screen.findByRole('alert')).toHaveTextContent('Progress unavailable');
 expect(screen.queryByText('0 handoffs complete')).toBeNull();
 await userEvent.click(screen.getByRole('button',{name:'Retry progress'}));
 expect(await screen.findByText('1 of 2 policy records')).toBeVisible();
});

it('keeps missing coverage visible even when every existing policy handoff is complete',async()=>{
 h.request.mockResolvedValue({name:'Incomplete',selected:true,coverageProblems:['Missing General Liability'],items:[{quoteId:'q1',lines:['Property'],stage:'COMPLETE',policyId:'p1',detail:'0 outstanding handoff tasks.'}]});
 render(<PackageProgress accountId="a" optionId="o"/>);
 await userEvent.click(screen.getByText('Binding & handoff progress'));
 expect(await screen.findByText('1 of 1 policy records')).toBeVisible();
 expect(screen.getByText('Missing General Liability')).toBeVisible();
 expect(screen.getByText('Package still needs review')).toBeVisible();
});
