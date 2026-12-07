import { describe, expect, it, vi } from 'vitest';

vi.mock('./agencySettings', () => ({
  AGENCY_SETTINGS_ID: 'AGENCY',
  EMPTY_IDENTIFIERS: { agencyNpn: '', drlpNpn: '', agencyEin: '' },
}));

import { subscribeAgencyIdentifiers } from './agencyIdentifiersSubscription';

const empty = { agencyNpn: '', drlpNpn: '', agencyEin: '' };
type Row = { id: string; agencyNpn?: string | null; drlpNpn?: string | null; agencyEin?: string | null };
type Observer = { next(row: Row): void; error(error: unknown): void };
const flush = async () => { await new Promise(resolve => setTimeout(resolve, 0)); };
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
};
function fixture() {
  const observers = {} as Record<'onCreate' | 'onUpdate' | 'onDelete', Observer>;
  const unsubscribes = [vi.fn(), vi.fn(), vi.fn()];
  const subscription = (operation: keyof typeof observers, index: number) => vi.fn(() => ({
    subscribe: (observer: Observer) => { observers[operation] = observer; return { unsubscribe: unsubscribes[index] }; },
  }));
  const model = {
    list: vi.fn<() => Promise<{ data: Row[]; nextToken?: string; errors?: unknown[] }>>().mockResolvedValue({ data: [] }),
    onCreate: subscription('onCreate', 0),
    onUpdate: subscription('onUpdate', 1),
    onDelete: subscription('onDelete', 2),
  };
  return { model, observers, unsubscribes, publish: vi.fn() };
}

describe('subscribeAgencyIdentifiers', () => {
  it('contains a rejected initial NoSignedUser list and closes every subscription', async () => {
    const f = fixture();
    f.model.list.mockRejectedValue(Object.assign(new Error('Fixture session failure'), { name: 'NoSignedUser' }));
    const stop = subscribeAgencyIdentifiers(f.model, f.publish);
    await flush();
    expect(f.publish).toHaveBeenCalledExactlyOnceWith(empty);
    f.unsubscribes.forEach(unsubscribe => expect(unsubscribe).toHaveBeenCalledOnce());
    stop();
    f.unsubscribes.forEach(unsubscribe => expect(unsubscribe).toHaveBeenCalledOnce());
  });

  it('reads past an empty filtered page and keeps live create/update/delete changes', async () => {
    const f = fixture();
    f.model.list.mockResolvedValueOnce({ data: [], nextToken: 'page-two' })
      .mockResolvedValueOnce({ data: [{ id: 'AGENCY', agencyNpn: '100', drlpNpn: null }] });
    const stop = subscribeAgencyIdentifiers(f.model, f.publish);
    await flush();
    expect(f.model.list.mock.calls).toEqual([
      [{ filter: { id: { eq: 'AGENCY' } }, nextToken: undefined }],
      [{ filter: { id: { eq: 'AGENCY' } }, nextToken: 'page-two' }],
    ]);
    expect(f.publish).toHaveBeenLastCalledWith({ agencyNpn: '100', drlpNpn: '', agencyEin: '' });
    f.observers.onUpdate.next({ id: 'AGENCY', drlpNpn: '200' });
    expect(f.publish).toHaveBeenLastCalledWith({ agencyNpn: '', drlpNpn: '200', agencyEin: '' });
    f.observers.onDelete.next({ id: 'AGENCY' });
    expect(f.publish).toHaveBeenLastCalledWith(empty);
    f.observers.onCreate.next({ id: 'AGENCY', agencyEin: '300' });
    expect(f.publish).toHaveBeenLastCalledWith({ agencyNpn: '', drlpNpn: '', agencyEin: '300' });
    const calls = f.publish.mock.calls.length;
    f.observers.onUpdate.next({ id: 'OTHER', agencyNpn: '999' });
    expect(f.publish).toHaveBeenCalledTimes(calls);
    stop();
  });

  it('applies subscription changes received during a pending initial snapshot afterward', async () => {
    const f = fixture(), page = deferred<{ data: Row[] }>();
    f.model.list.mockReturnValue(page.promise);
    const stop = subscribeAgencyIdentifiers(f.model, f.publish);
    f.observers.onUpdate.next({ id: 'AGENCY', agencyNpn: 'new' });
    expect(f.publish).not.toHaveBeenCalled();
    page.resolve({ data: [{ id: 'AGENCY', agencyNpn: 'old' }] });
    await flush();
    expect(f.publish).toHaveBeenCalledExactlyOnceWith({ agencyNpn: 'new', drlpNpn: '', agencyEin: '' });
    stop();
  });

  it('hides identifiers and closes live transport when a later page has GraphQL errors', async () => {
    const f = fixture();
    f.model.list.mockResolvedValueOnce({ data: [], nextToken: 'page-two' })
      .mockResolvedValueOnce({ data: [{ id: 'AGENCY', agencyNpn: 'partial' }], errors: [{ errorType: 'Unauthorized', message: 'Fixture denial' }] });
    const stop = subscribeAgencyIdentifiers(f.model, f.publish);
    await flush();
    expect(f.publish).toHaveBeenCalledExactlyOnceWith(empty);
    f.unsubscribes.forEach(unsubscribe => expect(unsubscribe).toHaveBeenCalledOnce());
    stop();
  });

  it('ignores a pending read after unmount and never fetches its next page', async () => {
    const f = fixture(), page = deferred<{ data: Row[]; nextToken: string }>();
    f.model.list.mockReturnValue(page.promise);
    const stop = subscribeAgencyIdentifiers(f.model, f.publish);
    stop();
    page.resolve({ data: [{ id: 'AGENCY', agencyNpn: 'stale' }], nextToken: 'later' });
    await flush();
    f.observers.onUpdate.next({ id: 'AGENCY', agencyNpn: 'late' });
    expect(f.publish).not.toHaveBeenCalled();
    expect(f.model.list).toHaveBeenCalledOnce();
    f.unsubscribes.forEach(unsubscribe => expect(unsubscribe).toHaveBeenCalledOnce());
  });

  it('closes subscriptions and hides identifiers on transport failure after loading', async () => {
    const f = fixture();
    f.model.list.mockResolvedValue({ data: [{ id: 'AGENCY', agencyNpn: '100' }] });
    const stop = subscribeAgencyIdentifiers(f.model, f.publish);
    await flush();
    f.observers.onUpdate.error(new Error('Fixture transport failure'));
    f.observers.onCreate.next({ id: 'AGENCY', agencyNpn: 'late' });
    expect(f.publish).toHaveBeenCalledTimes(2);
    expect(f.publish).toHaveBeenLastCalledWith(empty);
    f.unsubscribes.forEach(unsubscribe => expect(unsubscribe).toHaveBeenCalledOnce());
    stop();
  });

  it('contains a synchronous subscription failure before its handle is returned', async () => {
    const f = fixture();
    f.model.onUpdate.mockImplementation(() => ({ subscribe: observer => {
      observer.error(new Error('Fixture synchronous failure'));
      return { unsubscribe: f.unsubscribes[1] };
    } }));
    const stop = subscribeAgencyIdentifiers(f.model, f.publish);
    await flush();
    expect(f.model.list).not.toHaveBeenCalled();
    expect(f.model.onDelete).not.toHaveBeenCalled();
    expect(f.publish).toHaveBeenCalledExactlyOnceWith(empty);
    expect(f.unsubscribes[0]).toHaveBeenCalledOnce();
    expect(f.unsubscribes[1]).toHaveBeenCalledOnce();
    stop();
  });
});
