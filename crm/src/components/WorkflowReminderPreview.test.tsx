import {it,expect,vi} from 'vitest';
import {render,screen} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {DEFAULT_SALES_WORKFLOW_SETTINGS as settings} from '../../../shared/salesWorkflowSettings';
import WorkflowReminderPreview from './WorkflowReminderPreview';
const request=vi.hoisted(()=>vi.fn());
vi.mock('../lib/communications',()=>({communicationRequest:request}));
it('only performs an explicit preview read and shows missing routes alongside eligible backups',async()=>{
  request.mockResolvedValue({asOf:'2027-01-04T13:15:00Z',timezone:'America/New_York',nextDigestAt:'2027-01-05T13:15:00Z',rows:[
    {label:'Check confirmation',userId:'b',route:'Backup',reason:'Primary unavailable',state:'READY',path:'/accounts/a'},
    {label:'Check dues',route:'Unassigned',reason:'No account access',state:'UNROUTED',path:'/accounts/b'}]});
  render(<WorkflowReminderPreview version={2} draft={settings} users={[{id:'b',name:'Available backup'}]}/>);
  expect(request).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button',{name:'Preview reminders'}));
  expect(await screen.findByText('Available backup')).toBeVisible();
  expect(screen.getByText('No eligible recipient')).toBeVisible();
  await userEvent.click(screen.getByRole('button',{name:'Show exceptions'}));
  expect(screen.queryByText('Available backup')).toBeNull();
  expect(request.mock.calls).toEqual([['salesWorkflowReminderPreview',{version:2,settings}]]);
});

it('labels partial totals and resumes the no-send review without losing earlier exceptions',async()=>{
  const page={asOf:'2027-01-04T13:15:00Z',timezone:'America/New_York',nextDigestAt:'2027-01-05T13:15:00Z'};
  request.mockClear();
  request.mockResolvedValueOnce({...page,nextToken:'continue',rows:[
    {label:'Check binding',route:'Unassigned',state:'UNROUTED',path:'/accounts/a'}]})
    .mockResolvedValueOnce({...page,rows:[
      {label:'Check receipt',userId:'b',route:'Backup',state:'READY',path:'/accounts/b'}]});
  render(<WorkflowReminderPreview version={2} draft={settings} users={[{id:'b',name:'Available backup'}]}/>);
  await userEvent.click(screen.getByRole('button',{name:'Preview reminders'}));
  expect(await screen.findByText(/1 reminder so far/)).toBeVisible();
  await userEvent.click(screen.getByRole('button',{name:'Check next page'}));
  expect(await screen.findByText('Check receipt')).toBeVisible();
  expect(screen.getByText('Check binding')).toBeVisible();
  expect(screen.queryByText('Check next page')).toBeNull();
  expect(request.mock.calls[1]).toEqual(['salesWorkflowReminderPreview',{version:2,settings,nextToken:'continue'}]);
});
