import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';
import { DuplicateAuditLog } from './Reviews';
import type { Audit, AuditRequest, Call, Request } from './model';

function entry(seq: number): Audit {
  return {
    seq,
    time: '2026-04-12T12:30:00Z',
    actor: 'Local reviewer',
    role: 'Owner',
    action: 'Review requested',
    subject: 'Fictional account ' + seq,
    detail: {},
  };
}

it('loads audit pages on demand, keeps filters available and resets the cursor on search', async () => {
  const calls: AuditRequest[] = [];
  const call: Call = async <T,>(req: Request) => {
    if (req.op !== 'audit') throw new Error('Unexpected request');
    calls.push(req);
    if (req.before === 2) return { events: [entry(1)] } as T;
    return {
      events: [entry(2)],
      nextBefore: 2,
      filters: { actors: ['Local reviewer'], actions: ['Review requested'] },
    } as T;
  };
  render(<DuplicateAuditLog call={call} />);
  expect(await screen.findByText('Fictional account 2')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Older' }));
  expect(await screen.findByText('Fictional account 1')).toBeInTheDocument();
  expect(calls.at(-1)?.before).toBe(2);
  expect(screen.getByRole('button', { name: 'Older' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Newer' }));
  expect(await screen.findByText('Fictional account 2')).toBeInTheDocument();
  expect(calls.at(-1)?.before).toBe(3);
  expect(screen.getByRole('button', { name: 'Newer' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Older' }));
  await screen.findByText('Fictional account 1');
  fireEvent.change(screen.getByLabelText('Actor'), { target: { value: 'Local reviewer' } });
  fireEvent.change(screen.getByLabelText('Action'), { target: { value: 'Review requested' } });
  fireEvent.change(screen.getByLabelText('Search audit log'), { target: { value: 'Fictional' } });
  await waitFor(() =>
    expect(calls.at(-1)).toMatchObject({
      actor: 'Local reviewer',
      action: 'Review requested',
      query: 'Fictional',
      before: undefined,
    }),
  );
  expect(await screen.findByText('Fictional account 2')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Newer' })).toBeDisabled();
});

it('reports a failed export without offering a partial file or losing the current page', async () => {
  const call: Call = async <T,>(req: Request) => {
    if (req.op !== 'audit' || req.export) throw new Error('Unavailable');
    return { events: [entry(3)] } as T;
  };
  render(<DuplicateAuditLog call={call} />);
  await screen.findByText('Fictional account 3');
  fireEvent.click(screen.getByRole('button', { name: 'Export full audit log' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('No partial file was saved');
  expect(screen.getByText('Fictional account 3')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Export full audit log' })).toBeEnabled();
});
