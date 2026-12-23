import { useCallback, useEffect, useLayoutEffect, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { maskFein } from '../../../../shared/duplicateRules';
import { useLiveRefresh, useLiveUpdateBlock } from '../../lib/useLiveUpdates';
import { useIsOwner } from '../../lib/auth';
import { duplicateView } from './settings';
import { client } from '../../lib/client';
import AccountPicker from '../../components/AccountPicker';
import { Button } from '../../components/ui/Button';
import { DuplicateContext, type DuplicateIntegration } from './integration';
import { ReviewData } from './ReviewTools';
import { Queue, DuplicateAuditLog } from './Reviews';
import { Comparison } from './Comparison';
import type { Summary, Result } from './model';
import { attachGate, buildDraft, call, changedEvent, prepare, type Pending } from './service';
import { CheckPanel, SavePrompt, type Selection } from './checks';
import './duplicates.css';
import './integration.css';

export function HostedDuplicates({ children }: { children: ReactNode }) {
  if (import.meta.env.VITE_HOA_MIGRATION_PREVIEW === 'true') return <>{children}</>;
  return <Connected>{children}</Connected>;
}
function Connected({ children }: { children: ReactNode }) {
  const location = useLocation();
  const [data, setData] = useState<Summary>();
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Pending>();
  const [selected, setSelected] = useState<Selection>();
  const [revision, refresh] = useState(0);
  const [cursors, setCursors] = useState<number[]>([]);
  const [visible, watchAccounts] = useState<string[]>([]);
  const [loadedRevision, setLoadedRevision] = useState(0);
  useEffect(() => attachGate(setPending), []);
  const owner = useIsOwner();
  const queue = owner && /^\/settings\/?$/.test(location.pathname) &&
    duplicateView(new URLSearchParams(location.search)) === 'review';
  const before = queue ? cursors.at(-1) : undefined;
  const active = queue || /^\/(leads|clients|accounts)(\/|$)/.test(location.pathname);
  useLiveUpdateBlock(!!pending || !!selected);
  useLiveRefresh(
    () => {
      refresh((n) => n + 1);
    },
    {
      enabled: active,
      paused: busy || !!pending || !!selected,
      topics: ['CRM', 'OWNER'],
      intervalMs: 120000,
    },
  );
  useEffect(() => {
    if (!active) return;
    const update = () => refresh((n) => n + 1);
    window.addEventListener(changedEvent, update);
    return () => {
      window.removeEventListener(changedEvent, update);
    };
  }, [active]);
  useEffect(() => {
    if (!active) {
      setData(undefined);
      setError('');
      return;
    }
    let current = true;
    const page = async (): Promise<Summary> => {
      const account = location.pathname.match(/^\/accounts\/([^/]+)/)?.[1];
      if (!queue && !account && !selected) {
        const flagged: string[] = [];
        if (/^\/(leads|clients)\/?$/.test(location.pathname))
          for (let i = 0; i < visible.length && current; i += 100) {
            flagged.push(...(await call<string[]>({ op: 'flags', ids: visible.slice(i, i + 100) })));
          }
        return { accounts: [], flagged, reviews: [] };
      }
      return call<Summary>({
        op: 'summary',
        queue,
        before,
        focus: selected
          ? [selected.draft.id, selected.hit.record?.id ?? ''].filter(Boolean)
          : account
            ? [account]
            : [],
      });
    };
    page()
      .then((next) => {
        if (current) {
          setData(next);
          setError('');
          setLoadedRevision(revision);
        }
      })
      .catch((e) => {
        if (current) {
          setData(undefined);
          setError(e.message || 'Duplicate review unavailable. Please refresh.');
        }
      });
    return () => {
      current = false;
    };
  }, [location.key, active, queue, before, revision, selected, visible]);
  useEffect(() => {
    setMessage('');
    setCursors([]);
    setSelected(undefined);
  }, [location.key]);
  const finish = useCallback((allow: boolean) => {
    pending?.resolve(allow);
    setPending(undefined);
    setSelected(undefined);
    setMessage('');
  }, [pending]);
  useLayoutEffect(() => {
    const signal = pending?.signal;
    if (!signal) return;
    const cancel = () => finish(false);
    if (signal.aborted) return cancel();
    signal.addEventListener('abort', cancel);
    return () => signal.removeEventListener('abort', cancel);
  }, [pending, finish]);
  async function scan() {
    setBusy(true);
    setCursors([]);
    setMessage('');
    try {
      setMessage((await call<Result>({ op: 'scan' })).message);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const accounts = data?.accounts ?? [];
  const beforeEdit: NonNullable<DuplicateIntegration['beforeEdit']> = async (values, requestId, signal) => {
    let base = accounts.find((a) => a.id === values.id);
    if (!base || base.version !== values.duplicateVersion) {
      const fresh = await call<Summary>({ op: 'summary', queue: false, focus: [values.id] });
      base = fresh.accounts.find((a) => a.id === values.id);
    }
    if (!base || base.version !== values.duplicateVersion)
      throw new Error('Refresh this account before saving changes.');
    return prepare(buildDraft(base, values), requestId, signal);
  };
  const duplicates: DuplicateIntegration = {
    notice: active && (
      <div className="crm-duplicates">
        {error && (
          <div role="alert" className="du-alert">
            {error} <Button onClick={() => refresh((n) => n + 1)}>Retry</Button>
          </div>
        )}
        {!pending && message && (
          <p role="status" className="du-success">
            {message}
          </p>
        )}
      </div>
    ),
    queue: (
      <div className="crm-duplicates">
        <div className="du-toolbar du-section">
          <Button disabled={busy || !data} onClick={scan}>
            {busy ? 'Checking accounts…' : 'Scan accounts'}
          </Button>
          {(cursors.length > 0 || !!data?.nextBefore) && (
            <>
              <Button disabled={busy || !cursors.length} onClick={() => setCursors((c) => c.slice(0, -1))}>
                Newer cases
              </Button>
              <span>Page {cursors.length + 1} · Counts include cases linked to this page.</span>
              <Button
                disabled={busy || !data?.nextBefore}
                onClick={() => data?.nextBefore && setCursors((c) => [...c, data.nextBefore!])}
              >
                Older cases
              </Button>
            </>
          )}
          <span className="du-muted">Review decisions appear in Duplicate audit.</span>
        </div>
        {data ? (
          <Queue items={data.reviews} call={call} done={setMessage} />
        ) : (
          !error && <p role="status">Loading review queue…</p>
        )}
      </div>
    ),
    audit: (
      <div className="crm-duplicates">
        <DuplicateAuditLog call={call} />
      </div>
    ),
    flagged: new Set(data?.flagged),
    watchAccounts,
    pickAccount: (value, onChange, disabled) => (
      <AccountPicker value={value} onChange={onChange} disabled={disabled} />
    ),
    version: (account) => ({
      duplicateVersion: Date.parse(String((account as { updatedAt?: string }).updatedAt)) || 1,
    }),
    beforeEdit,
    update: async (values) => {
      const requestId = crypto.randomUUID();
      const prepared = await beforeEdit(values, requestId);
      if (!prepared) throw new Error('Changes were not saved. Review the duplicate warning.');
      const result = await call<Result>({ op: 'edit', values, proof: prepared.proof, requestId });
      if (result.blocked || !result.id) throw new Error(result.message);
      return client.models.Account.get({ id: result.id });
    },
    check: (id, edits, session, salesperson) => {
      const base = accounts.find((a) => a.id === id);
      if (id && !base) return null;
      return (
        <CheckPanel
          call={call}
          hosted
          accounts={accounts}
          draft={edits ? buildDraft(base, edits, salesperson) : base!}
          session={session}
          editing={!!edits}
          select={setSelected}
          feedback={setMessage}
          revision={loadedRevision}
        />
      );
    },
    beforeCreate: (values, salesperson, session, signal) =>
      prepare(buildDraft(undefined, values, salesperson), session, signal),
  };
  return (
    <ReviewData.Provider value={data}>
      <DuplicateContext.Provider value={duplicates}>
        {children}
        <div className="crm-duplicates">
          {pending && !selected && (
            <SavePrompt
              call={call}
              pending={pending}
              select={setSelected}
              finish={finish}
              message={message}
              feedback={(value) => { if (!pending.signal?.aborted) setMessage(value); }}
            />
          )}
          {selected && selected.hit.record && (
            <Comparison
              pair={{
                a: {
                  ...selected.draft,
                  fein: selected.draft.fein.startsWith('••')
                    ? selected.draft.fein
                    : maskFein(selected.draft.fein),
                },
                b: selected.hit.record,
              }}
              reason={selected.hit.reason}
              rating={selected.hit}
              conflict={selected.hit.conflict}
              onClose={() => setSelected(undefined)}
              submit={async (plan, note) => {
                const result = await call<Result>({
                  op: 'propose',
                  draft: selected.draft,
                  token: selected.hit.token,
                  compareId: selected.compareId,
                  session: selected.session,
                  plan,
                  note,
                });
                if (pending?.signal?.aborted) return;
                if (result.blocked) throw new Error(result.message);
                setMessage(result.message);
                setSelected(undefined);
              }}
            />
          )}
        </div>
      </DuplicateContext.Provider>
    </ReviewData.Provider>
  );
}
