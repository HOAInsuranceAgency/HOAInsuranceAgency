import { expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { DEFAULT_SALES_WORKFLOW_SETTINGS } from '../../../shared/salesWorkflowSettings';
import SalesWorkflowSettings from './SalesWorkflowSettings';

const request=vi.hoisted(()=>vi.fn());
vi.mock('../lib/communications',()=>({communicationRequest:request}));
vi.mock('../lib/client',()=>({friendlyError:()=> 'Failed'}));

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
