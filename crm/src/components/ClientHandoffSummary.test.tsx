import { beforeEach, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ClientHandoffSummary from './ClientHandoffSummary';

const request = vi.hoisted(() => vi.fn());
vi.mock('../lib/communications', () => ({ communicationRequest: request }));
vi.mock('../lib/client', () => ({ friendlyError: () => 'Request failed' }));
const task = (id:string, ownerId='rep') => ({id, label:id, status:'OPEN', ownerId, dueAt:'2027-01-10T15:00:00Z'});
const policy = {accountId:'a', policyId:'p', tasks:[task('binderDelivery'), task('policyReview'), task('policyDelivery'),
  task('invoicePreparation',''),task('commissionSetup',''),{...task('policyCollection'),status:'DONE'}]};
beforeEach(() => request.mockReset());

it('counts only this client’s open tasks, prioritizes review and opens Policies', async()=>{
  const onOpen=vi.fn();
  request.mockResolvedValue({canApprovePolicyNumber:true,handoffs:[
    {...policy,policyNumberChange:{status:'PENDING'}}, {...policy,accountId:'other'},
    {...policy,policyId:'q',tasks:[task('invoicePreparation',''),{...task('commissionSetup',''),status:'WAITING'}]}
  ]});
  render(<ClientHandoffSummary accountId="a" onOpen={onOpen}/>);
  expect(await screen.findByText('7 outstanding')).toBeVisible();
  expect(screen.getByText('4 unassigned')).toBeVisible();
  expect(screen.getByText('Review the proposed policy number.')).toBeVisible();
  await userEvent.click(screen.getByRole('button',{name:'Open Policies'}));
  expect(onOpen).toHaveBeenCalledOnce();
  expect(request).toHaveBeenCalledWith('policyHandoffs',{accountId:'a'});
});

it.each([
  [{discrepancy:{},policyNumberChange:{status:'PENDING'}}, /Resolve the policy discrepancy/],
  [{policyNumberChange:{status:'PENDING'}}, /Awaiting approval/],
  [{missingPolicyNumber:true}, /Propose the final carrier number/],
  [{tasks:[{...task('binderDelivery'),awaitingStart:'BINDER_RECEIPT'}]}, /Record binder receipt/],
  [{tasks:[{...task('invoicePreparation'),awaitingStart:'BILLING_INPUTS'}]}, /Confirm when billing inputs/],
  [{tasks:[{...task('invoicePreparation'),payment:{needsAttention:true}}]}, /Review the payment issue/],
  [{tasks:[{...task('invoicePreparation'),payment:{needsAttention:false,dueOn:'2027-01-12'}}]}, /Review billing/],
  [{tasks:[{...task('binderDelivery'),provisional:true}]}, /Confirm the target date/],
  [{tasks:[task('policyDelivery'), task('invoicePreparation')]}, /Review billing/],
])('shows the next available action for %j', async (changes, label)=>{
  request.mockResolvedValue({handoffs:[{...policy,...changes}]});
  render(<ClientHandoffSummary accountId="a" onOpen={vi.fn()}/>);
  expect(await screen.findByText(label)).toBeVisible();
});

it('hides completed work and never presents a failed lookup as complete',async()=>{
  request.mockResolvedValueOnce({handoffs:[{...policy,tasks:[{...task('policyDelivery'),status:'DONE'}]}]});
  const view=render(<ClientHandoffSummary accountId="a" onOpen={vi.fn()}/>);
  await waitFor(()=>expect(request).toHaveBeenCalledOnce());
  expect(screen.queryByLabelText('Client handoff')).toBeNull();
  request.mockRejectedValueOnce(new Error('Offline'));
  view.rerender(<ClientHandoffSummary accountId="b" onOpen={vi.fn()}/>);
  expect(await screen.findByRole('alert')).toHaveTextContent(/Check Policies/);
  expect(screen.queryByText(/outstanding/)).toBeNull();
});

it('counts a revoked or unassigned owner once per open task, matching Policies',async()=>{
  request.mockResolvedValue({accountEligibleIds:['rep'],handoffs:[{...policy,tasks:[
    task('binderDelivery'),task('commissionSetup','ex-employee'),task('invoicePreparation',''),
    {...task('policyCollection','ex-employee'),status:'DONE'}
  ]}]});
  render(<ClientHandoffSummary accountId="a" onOpen={vi.fn()}/>);
  expect(await screen.findByText('3 outstanding')).toBeVisible();
  expect(screen.getByText('2 unassigned')).toBeVisible();
});

it('shows an issued payment problem even when preparation of another invoice has not started',async()=>{
  request.mockResolvedValue({handoffs:[{...policy,tasks:[
    {...task('invoicePreparation'),awaitingStart:'BILLING_INPUTS',concurrentPaymentIssue:{needsAttention:true}},
    task('commissionSetup')
  ]}]});
  render(<ClientHandoffSummary accountId="a" onOpen={vi.fn()}/>);
  expect(await screen.findByText('2 outstanding')).toBeVisible();
  expect(screen.getByText(/Review the payment issue/)).toBeVisible();
});
