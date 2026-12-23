import { expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { DEFAULT_SALES_WORKFLOW_SETTINGS } from '../../../shared/salesWorkflowSettings';
import SalesWorkflowSettings from './SalesWorkflowSettings';

const request=vi.hoisted(()=>vi.fn());
vi.mock('../lib/communications',()=>({communicationRequest:request}));
vi.mock('../lib/client',()=>({friendlyError:(error:Error)=>error.message}));

it('flags an uncovered start date, unavailable primary and missing escalation setup without saving defaults',async()=>{
  const settings=structuredClone(DEFAULT_SALES_WORKFLOW_SETTINGS);
  settings.calendarFrom='2098-01-01';
  settings.calendarThrough='2099-01-01';
  settings.owners.billing.primaryUserId='disabled';
  settings.owners.commission.primaryUserId='enabled';
  request.mockImplementation(async op=>op==='team'?{team:[{userId:'enabled',enabled:true,name:'Available'}]}:{version:1,settings});
  render(<SalesWorkflowSettings/>);
  expect(await screen.findByText(/The calendar starts on 2098-01-01/)).toBeVisible();
  const warning=await screen.findByText(/Choose a primary owner for/);
  expect(warning).toHaveTextContent('Corporate Finance / billing');
  expect(warning).not.toHaveTextContent('HR / commission');
  expect(warning).toHaveTextContent('Add manager assignments');
  expect(request.mock.calls.map(call=>call[0])).not.toContain('saveSalesWorkflowSettings');
});

it('flags each missing manager and payroll route and excludes account-only users from agency choices',async()=>{
  const settings=structuredClone(DEFAULT_SALES_WORKFLOW_SETTINGS);
  settings.managers=[{userId:'one',managerId:'manager'}];
  const team=['one','two','manager'].map(userId=>({userId,name:userId,enabled:true,salesperson:userId!=='manager'}));
  request.mockImplementation(async op=>op==='team'?{team}:{version:1,settings,globalIds:['manager'],ownerIds:[]});
  render(<SalesWorkflowSettings/>);
  expect(await screen.findByText(/Add manager assignments for two/)).toHaveTextContent('HR / payroll calendar');
  expect(screen.getAllByLabelText(/Primary owner/)[0]).not.toHaveTextContent('two');
});

it('clears a rejected digest warning when the correct time is restored without saving',async()=>{
  request.mockImplementation(async op=>op==='team'?{team:[]}:{version:1,settings:DEFAULT_SALES_WORKFLOW_SETTINGS});
  render(<SalesWorkflowSettings/>);
  fireEvent.click(await screen.findByRole('tab',{name:'Hours & holidays'}));
  const digest=screen.getByLabelText('Morning digest');
  fireEvent.change(digest,{target:{value:'12:00'}});
  fireEvent.click(screen.getByRole('button',{name:'Save workflow settings'}));
  expect(await screen.findByText(/Choose a digest before the early closing time/)).toBeVisible();
  fireEvent.change(digest,{target:{value:'08:15'}});
  expect(screen.queryByText(/Choose a digest before/)).toBeNull();
  expect(screen.getByRole('button',{name:'Save workflow settings'})).toBeDisabled();
  expect(request.mock.calls.map(call=>call[0])).not.toContain('saveSalesWorkflowSettings');
});
