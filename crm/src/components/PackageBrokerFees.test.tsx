import { beforeEach,expect,it,vi } from 'vitest';
import { fireEvent,render,screen,waitFor } from '@testing-library/react';
const h=vi.hoisted(()=>({list:vi.fn(),save:vi.fn(),admin:true}));
vi.mock('../lib/client',()=>({client:{models:{Quote:{list:async()=>({data:[{id:'q1',status:'QUOTED',lines:['Property'],effectiveDate:'2026-11-05'}]})},Policy:{list:async()=>({data:[]})},Document:{list:async()=>({data:[{id:'d1',name:'Final PFA.pdf'}]})}}},fmtMoney:(n:number)=>`$${n.toFixed(2)}`}));
vi.mock('../lib/packageBrokerFees',()=>({packageFeeRequest:h.list,savePackageFee:h.save}));
vi.mock('../lib/auth',()=>({useIsAdmin:()=>h.admin}));
import PackageBrokerFees from './PackageBrokerFees';
beforeEach(()=>{vi.clearAllMocks();h.admin=true;h.list.mockResolvedValue({packages:[]});});
it('records one package fee without marking collection or sending an invoice',async()=>{
  render(<PackageBrokerFees accountId="a1"/>);
  await waitFor(()=>expect(screen.getByRole('button',{name:'Add / reconcile package fee'})).toBeEnabled());
  fireEvent.click(screen.getByRole('button',{name:'Add / reconcile package fee'}));
  fireEvent.change(screen.getByLabelText('HOA package broker fee ($)'),{target:{value:'10000'}});
  fireEvent.change(screen.getByLabelText('Effective date'),{target:{value:'2026-11-05'}});
  fireEvent.change(screen.getByLabelText('Financing reference'),{target:{value:'37774432'}});
  fireEvent.change(screen.getByLabelText('Source reference / agreement'),{target:{value:'IPFS quote 37774432'}});
  fireEvent.change(screen.getByLabelText('Supporting document'),{target:{value:'d1'}});
  fireEvent.click(screen.getByLabelText('QUOTED · Property · 2026-11-05'));
  h.save.mockImplementation(async(input:any)=>({...input,kind:'PACKAGE_FEE',booked:false,version:1,collectedCents:0,refundedCents:0,receipts:[]}));
  fireEvent.click(screen.getByRole('button',{name:'Save package fee'}));
  await waitFor(()=>expect(h.save).toHaveBeenCalledWith(expect.objectContaining({op:'savePackage',accountId:'a1',amountCents:1000000,quoteIds:['q1'],policyIds:[],coverageConfirmed:false})));
  expect(await screen.findByText(/Insurance package · Quoted/)).toBeInTheDocument();
  expect(screen.queryByRole('button',{name:'Record receipt / refund'})).not.toBeInTheDocument();
});
it('does not offer reconciliation controls in a non-admin view',async()=>{
  h.admin=false;render(<PackageBrokerFees accountId="a2"/>);
  await screen.findByText('No package broker fees recorded.');
  expect(screen.queryByRole('button',{name:'Add / reconcile package fee'})).not.toBeInTheDocument();
});
