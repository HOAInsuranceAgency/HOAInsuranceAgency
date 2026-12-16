import {expect,it} from 'vitest';
import {render,screen} from '@testing-library/react';
import HandoffResources from './HandoffResources';
it('links shared failed invoices and policy-filtered documents without calling a task complete',()=>{
 render(<HandoffResources accountId="a" policyId="p" resource={{policyId:'p',documents:[{id:'d',name:'Policy.pdf',category:'POLICY',deliveredAt:null}],invoices:[{id:'inv',number:'INV-1',status:'PAYMENT_FAILED',dueAt:'2027-01-01',shared:true}]}}/>);
 expect(screen.getByRole('link',{name:'INV-1'})).toHaveAttribute('href','/accounts/a?tab=invoices&invoice=inv');
 expect(screen.getByRole('link',{name:'Open documents'})).toHaveAttribute('href','/accounts/a?tab=documents&link=policy%3Ap');
 expect(screen.getByText('Payment failed')).toBeVisible();expect(screen.getByText('Shared across policies')).toBeVisible();
 expect(screen.queryByText('Complete')).toBeNull();
});
