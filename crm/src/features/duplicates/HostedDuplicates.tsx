import { useEffect, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { maskFein } from '../../../../shared/duplicateRules';
import { useLiveRefresh, useLiveUpdateBlock } from '../../lib/useLiveUpdates';
import { client } from '../../lib/client';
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
  const [loadedRevision, setLoadedRevision] = useState(0);
  useEffect(() => attachGate(setPending), []);
  const active = /^\/(leads|clients|duplicate-review|accounts)(\/|$)/.test(location.pathname);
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
    if (!active) return;
    let current = true;
    call<Summary>({
      op: 'summary',
      queue: /^\/duplicate-review\/?$/.test(location.pathname),
      focus: selected ? [selected.draft.id, selected.hit.record?.id ?? ''].filter(Boolean) : undefined,
    })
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
  }, [location.key, active, revision, selected]);
  useEffect(() => {
    setMessage('');
    setSelected(undefined);
  }, [location.key]);
  function finish(allow: boolean) {
    pending?.resolve(allow);
    setPending(undefined);
    setMessage('');
  }
  async function scan() {
    setBusy(true);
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
          <span className="du-muted">Decisions are recorded. Merging is disabled.</span>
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
    version: (account) => ({
      duplicateVersion: Date.parse(String((account as { updatedAt?: string }).updatedAt)) || 1,
    }),
    update: async (values) => {
      let base = accounts.find((a) => a.id === values.id);
      if (!base || base.version !== values.duplicateVersion) {
        const fresh = await call<Summary>({ op: 'summary' });
        base = fresh.accounts.find((a) => a.id === values.id);
      }
      if (!base || base.version !== values.duplicateVersion)
        throw new Error('Refresh this account before saving changes.');
      const requestId = crypto.randomUUID();
      const prepared = await prepare(buildDraft(base, values), requestId);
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
    beforeCreate: (values, salesperson, session) =>
      prepare(buildDraft(undefined, values, salesperson), session),
  };
  return (
    <ReviewData.Provider value={data}>
      <DuplicateContext.Provider value={duplicates}>
        {children}
        <div className="crm-duplicates">
          {pending && !selected && (
            <SavePrompt
              pending={pending}
              select={setSelected}
              finish={finish}
              message={message}
              feedback={setMessage}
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
