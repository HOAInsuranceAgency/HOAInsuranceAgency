import {render,screen,waitFor,within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {expect,it,vi} from 'vitest';
import CommissionSetupQueue from './CommissionSetupQueue';

const call=vi.hoisted(()=>vi.fn());
vi.mock('../../lib/commissions',()=>({commissionWorkflowAction:call}));
vi.mock('../../lib/useLiveUpdates',()=>({useLiveUpdateBlock:vi.fn()}));
const setup={id:'p',policyNumber:'MG-PROP',accountName:'Example',producerId:'rep',transaction:'NEW' as const,premiumCents:4500000,
  boundOn:'2026-12-15',effectiveDate:'2027-02-01',expirationDate:'2028-02-01',issues:[]};

it('submits only the reviewed rate with unchanged binding facts, with no separate task status action',async()=>{
  const refresh=vi.fn(async()=>{});
  render(<CommissionSetupQueue items={[setup]} refresh={refresh} stale={false}/>);
  await userEvent.click(screen.getByRole('button',{name:'Review setup'}));
  const dialog=within(screen.getByRole('dialog'));
  const save=dialog.getByRole('button',{name:'Save reviewed terms'});
  expect(save).toBeDisabled();
  const rate=dialog.getByLabelText('Agency commission (%)');
  await userEvent.type(rate,'100.01');
  expect(save).toBeDisabled();
  await userEvent.clear(rate);
  await userEvent.type(rate,'12.3456');
  await userEvent.click(save);
  await waitFor(()=>expect(refresh).toHaveBeenCalledOnce());
  expect(call).toHaveBeenCalledWith('adoptPolicy',expect.objectContaining({policyId:'p',agencyRate:'12.3456',premium:'45000.00',producerId:'rep',boundOn:'2026-12-15',transaction:'NEW'}));
  expect(call).toHaveBeenCalledOnce();
});
it('preserves an existing rate and disables stale setup',async()=>{
  const items=[{...setup,agencyRateUnits:125000}];
  const {rerender}=render(<CommissionSetupQueue items={items} refresh={vi.fn()} stale={false}/>);
  await userEvent.click(screen.getByRole('button',{name:'Review setup'}));
  expect(screen.getByLabelText('Agency commission (%)')).toHaveValue('12.5');
  expect(screen.getByLabelText('Agency commission (%)')).toBeDisabled();
  expect(screen.getByRole('button',{name:'Save reviewed terms'})).toBeEnabled();
  rerender(<CommissionSetupQueue items={items} refresh={vi.fn()} stale/>);
  expect(screen.getByRole('button',{name:'Review setup'})).toBeDisabled();
  expect(screen.getByRole('button',{name:'Save reviewed terms'})).toBeDisabled();
});

it('rechecks a linked policy, carries forward its agency rate and blocks saving after a plan revision',async()=>{
  const {commissionPolicy,commissionAccount}=await import('../../test/commissionFixtures');
  const bound=commissionPolicy();
  const item={...setup,version:1,accountId:'a',carrierId:'c',producerId:bound.producerId,issues:['Missing plan']};
  const data={carriers:[bound.carrierTerms],accounts:[commissionAccount()],policies:[],statements:[],batches:[],
    plans:[{id:'producer',producerId:bound.producerId,name:'Avery',version:5,terms:[{from:'2026-01-01',newBps:1000,renewalBps:500,agreement:'Signed'}]}]};
  call.mockReset().mockResolvedValueOnce({...item,updatedAt:'v2',agencyRate:12.5,premium:45000});
  const props={items:[item],refresh:vi.fn(),stale:false,data};
  const {rerender}=render(<CommissionSetupQueue {...props}/>);
  await userEvent.click(screen.getByRole('button',{name:'Review setup'}));
  expect(await screen.findByText(/Agency rate from/)).toBeInTheDocument();
  expect(screen.getByLabelText('Agency commission (%)')).toHaveValue('12.5');
  expect(screen.queryByText('Missing plan')).toBeNull();
  expect(screen.getByRole('button',{name:'Save reviewed terms'})).toBeEnabled();
  rerender(<CommissionSetupQueue {...props} data={{...data,plans:[{...data.plans[0],version:6}]}}/>);
  expect(screen.getByRole('button',{name:'Save reviewed terms'})).toBeDisabled();
  expect(call).toHaveBeenCalledOnce();
});
