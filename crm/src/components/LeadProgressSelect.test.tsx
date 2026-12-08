import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({ request: vi.fn(), edit: true }));
vi.mock('../lib/communications', () => ({ communicationRequest: h.request }));
vi.mock('./AccountPermissions', () => ({ useAccountPermissions: () => ({ edit: h.edit }) }));
import LeadProgressSelect from './LeadProgressSelect';
const workflow = { accountId: 'a', version: 4, disposition: 'ACTIVE', leadProgress: 'NEW' };
beforeEach(() => { vi.resetAllMocks(); h.edit = true; h.request.mockResolvedValue({ workflow }); });
it('saves the selected status against the current version', async () => {
  h.request.mockResolvedValueOnce({ workflow }).mockResolvedValueOnce({ workflow: { ...workflow, version: 5, leadProgress: 'SUBMITTED' } });
  render(<LeadProgressSelect accountId="a" />);
  const select = screen.getByRole('combobox', { name: 'Lead status' });
  await waitFor(() => expect(select).toBeEnabled());
  fireEvent.change(select, { target: { value: 'SUBMITTED' } });
  await waitFor(() => expect(select).toHaveValue('SUBMITTED'));
  expect(h.request).toHaveBeenLastCalledWith('saveLeadProgress', { accountId: 'a', version: 4, leadProgress: 'SUBMITTED' }, true);
});
it('keeps the original status after a failed save and offers refresh', async () => {
  h.request.mockResolvedValueOnce({ workflow }).mockRejectedValueOnce(new Error('Lead changed'));
  render(<LeadProgressSelect accountId="a" />);
  const select = screen.getByRole('combobox', { name: 'Lead status' });
  await waitFor(() => expect(select).toBeEnabled());
  fireEvent.change(select, { target: { value: 'CONTACTED' } });
  expect(await screen.findByRole('alert')).toHaveTextContent('Lead changed');
  expect(select).toHaveValue('NEW');
  expect(screen.getByRole('button', { name: 'Refresh lead status' })).toBeEnabled();
});
it('does not let a read-only user change status', async () => {
  h.edit = false; render(<LeadProgressSelect accountId="a" />);
  await waitFor(() => expect(h.request).toHaveBeenCalled());
  expect(screen.getByRole('combobox', { name: 'Lead status' })).toBeDisabled();
});
it('reports failed reads without presenting an editable default status or an empty follow-up', async () => {
  h.request.mockRejectedValue(new Error('Status unavailable'));
  const onSnoozeChange = vi.fn();
  render(<LeadProgressSelect accountId="a" onSnoozeChange={onSnoozeChange} />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Status unavailable');
  expect(screen.getByRole('combobox', { name: 'Lead status' })).toBeDisabled();
  expect(onSnoozeChange).toHaveBeenLastCalledWith(null);
});
it('links Submitted to the existing submissions tab', async () => {
  h.request.mockResolvedValue({ workflow: { ...workflow, leadProgress: 'SUBMITTED' } });
  const onNavigate = vi.fn();
  render(<LeadProgressSelect accountId="a" onNavigate={onNavigate} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Track submissions' }));
  expect(onNavigate).toHaveBeenCalledWith('submissions');
});

it.each(['DECLINED','FOLLOW_UP'])('requires a reviewed date when choosing %s and saves it with the status', async progress => {
  const snooze = {accountId:'a',version:2,followUpOn:null,note:''};
  h.request.mockResolvedValueOnce({workflow,snooze}).mockResolvedValueOnce({workflow:{...workflow,version:5,leadProgress:progress},snooze:{...snooze,version:3,followUpOn:'2099-01-02'}});
  const onSnoozeChange = vi.fn();
  render(<LeadProgressSelect accountId="a" onSnoozeChange={onSnoozeChange}/>);
  const select = screen.getByRole('combobox',{name:'Lead status'});
  await waitFor(() => expect(select).toBeEnabled());
  fireEvent.change(select,{target:{value:progress}});
  expect(screen.getByRole('dialog')).toBeInTheDocument();
  expect(screen.getByRole('button',{name:'Save status & follow-up'})).toBeDisabled();
  expect(select).toHaveValue('NEW');
  expect(h.request).toHaveBeenCalledTimes(1);
  fireEvent.change(screen.getByLabelText('Follow-up date'),{target:{value:'2099-01-02'}});
  fireEvent.click(screen.getByRole('button',{name:'Save status & follow-up'}));
  await waitFor(() => expect(select).toHaveValue(progress));
  expect(h.request).toHaveBeenLastCalledWith('saveLeadProgress',{accountId:'a',version:4,leadProgress:progress,followUpOn:'2099-01-02',snoozeVersion:2},true);
  expect(onSnoozeChange).toHaveBeenLastCalledWith(expect.objectContaining({followUpOn:'2099-01-02'}));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});
it('cancels the date prompt without changing a saved status and prevents manual binding', async () => {
  render(<LeadProgressSelect accountId="a"/>);
  const select = screen.getByRole('combobox',{name:'Lead status'});
  await waitFor(() => expect(select).toBeEnabled());
  expect(screen.getByRole('option',{name:'Bound'})).toBeDisabled();
  fireEvent.change(select,{target:{value:'DECLINED'}});
  fireEvent.click(screen.getByRole('button',{name:'Cancel'}));
  expect(select).toHaveValue('NEW'); expect(h.request).toHaveBeenCalledTimes(1);
});
it('retains the date draft and saved status after a concurrent change', async () => {
  h.request.mockResolvedValueOnce({workflow}).mockRejectedValueOnce(new Error('This follow-up changed. Refresh before saving.'));
  render(<LeadProgressSelect accountId="a"/>);
  const select = screen.getByRole('combobox',{name:'Lead status'});
  await waitFor(() => expect(select).toBeEnabled());
  fireEvent.change(select,{target:{value:'FOLLOW_UP'}});
  fireEvent.change(screen.getByLabelText('Follow-up date'),{target:{value:'2099-01-02'}});
  fireEvent.click(screen.getByRole('button',{name:'Save status & follow-up'}));
  expect(await screen.findByRole('alert')).toHaveTextContent('Refresh before saving');
  expect(select).toHaveValue('NEW');
  expect(screen.getByLabelText('Follow-up date')).toHaveValue('2099-01-02');
});
it.each([['AWAITING_DOCUMENTS','CONTACTED'],['OBTAINING_QUOTES','SUBMITTED'],['PROPOSAL_SENT','PRESENTED']])('reads the older %s status without writing the record', async (oldStatus, displayed) => {
  h.request.mockResolvedValue({workflow:{...workflow,leadProgress:oldStatus}});
  render(<LeadProgressSelect accountId="a"/>);
  await waitFor(() => expect(screen.getByRole('combobox',{name:'Lead status'})).toHaveValue(displayed));
  expect(h.request).toHaveBeenCalledTimes(1);
});
