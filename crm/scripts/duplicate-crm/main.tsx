import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider, Link, useLocation } from 'react-router-dom';
import '../../src/styles.css';
import { Shell } from '../../src/App';
import { AdminContext, OwnerContext, type Role } from '../../src/lib/auth';
import { EditProtectionProvider, useEditProtection } from '../../src/lib/editProtection';
import { LeadDraftScope } from '../../src/lib/newLeadDraft';
import { liveUpdates } from '../../src/lib/liveUpdates';
import type { UserProfile } from '../../src/lib/client';
import { duplicateAuditPath, duplicateRecordsPath } from '../../src/features/duplicates/settings';
import { DuplicateContext, type DuplicateIntegration } from '../../src/features/duplicates/integration';
import { people, type Summary, type Result } from '../../src/features/duplicates/model';
import { Queue, DuplicateAuditLog } from '../../src/features/duplicates/Reviews';
import { Comparison } from '../../src/features/duplicates/Comparison';
import { ReviewData } from '../../src/features/duplicates/ReviewTools';
import '../../src/features/duplicates/duplicates.css';
import { maskFein } from '../../../shared/duplicateRules';
import {
  admin,
  role,
  user,
  call,
  buildDraft,
  attachGate,
  changedEvent,
  roleKey,
  prepare,
  privateMode,
  type Pending,
} from './service';
import { CheckPanel, SavePrompt, type Selection } from './checks';
import './integration.css';
import { WebsiteInquiry } from './WebsiteInquiry';
import { ReportPage } from '../duplicate-snapshot/Report';

const [firstName, lastName] = people[user].name.split(' ');
const profile = { userId: user, firstName, lastName, role, email: user + '@example.invalid' } as UserProfile;
const roles: Role[] = ['OWNER', 'ADMIN', 'PRODUCER', 'STAFF'];

function IntegratedCRM() {
  const { requestLeave } = useEditProtection();
  const location = useLocation();
  const [data, setData] = useState<Summary>();
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState<Pending>();
  const [selected, setSelected] = useState<Selection>();
  const [revision, refresh] = useState(0);
  const [loadedRevision, setLoadedRevision] = useState(0);
  useEffect(() => liveUpdates.start('duplicate-crm:' + user), []);
  useEffect(() => attachGate(setPending), []);
  useEffect(() => {
    const update = () => refresh((n) => n + 1);
    window.addEventListener(changedEvent, update);
    window.addEventListener('focus', update);
    return () => {
      window.removeEventListener(changedEvent, update);
      window.removeEventListener('focus', update);
    };
  }, []);
  useEffect(() => {
    let current = true;
    call<Summary>({ op: 'summary' })
      .then((s) => {
        if (current) {
          setData(s);
          setLoadedRevision(revision);
          setError('');
        }
      })
      .catch((e) => {
        if (current) setError(e.message);
      });
    return () => {
      current = false;
    };
  }, [location.key, revision]);
  useEffect(() => {
    setMessage('');
  }, [location.key]);
  function changeRole(next: Role) {
    requestLeave(() => {
      localStorage.setItem(roleKey, next.toLowerCase());
      window.location.assign('/leads');
    });
  }
  function finish(allow: boolean) {
    pending?.resolve(allow);
    setPending(undefined);
    setMessage('');
  }
  const accounts = data?.accounts ?? [];
  const pendingCount = data?.reviews.filter((review) => review.status === 'Pending').length ?? 0;
  const duplicates: DuplicateIntegration = {
    offline: true,
    notice: (
      <>
        <div className="crm-local-note">
          <span>
            <strong>Local CRM</strong> ·{' '}
            {privateMode
              ? data?.retention
                ? 'Private snapshot · ' + Object.keys(data.retention.records).length + ' detailed accounts'
                : 'Private snapshot · Identity fields only'
              : 'Fictional records only'}{' '}
            · Merging and outbound services disabled
          </span>
          {admin && location.pathname === '/leads' && <WebsiteInquiry />}
          {privateMode && <Link to={duplicateRecordsPath + '&report=matches'}>Snapshot matches</Link>}
          {user === 'owner' && (
            <Link to={duplicateRecordsPath}>
              {pendingCount} pending {pendingCount === 1 ? 'pair' : 'pairs'}
            </Link>
          )}
          {admin && <Link to={duplicateAuditPath}>Duplicate audit</Link>}
        </div>
        {error && (
          <p className="du-alert" role="alert">
            {error}
          </p>
        )}
        {!pending && message && (
          <p className="du-success" role="status">
            {message}
          </p>
        )}
      </>
    ),
    queue: (
      <div className="crm-duplicates">
        {privateMode ? (
          <ReportPage data={data} select={setSelected} feedback={setMessage} />
        ) : (
          <Queue call={call} items={data?.reviews ?? []} done={setMessage} />
        )}
      </div>
    ),
    audit: (
      <div className="crm-duplicates">
        <DuplicateAuditLog call={call} />
      </div>
    ),
    flagged: new Set(data?.flagged),
    version: (account) => ({ duplicateVersion: (account as { duplicateVersion?: number }).duplicateVersion }),
    check: (id, edits, session, salesperson) => {
      const base = accounts.find((a) => a.id === id);
      if (id && !base) return null;
      return (
        <CheckPanel
          call={call}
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
    <OwnerContext.Provider value={user === 'owner'}>
      <AdminContext.Provider value={admin}>
        <LeadDraftScope userId={user} role={role}>
          <ReviewData.Provider value={data}>
            <DuplicateContext.Provider value={duplicates}>
              <Shell
                profile={profile}
                activeRole={role}
                roles={privateMode ? ['OWNER'] : roles}
                onRoleChange={changeRole}
                signOut={() => {}}
              />
              <div className="crm-duplicates">
                {pending && !selected && (
                  <SavePrompt
                    call={call}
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
        </LeadDraftScope>
      </AdminContext.Provider>
    </OwnerContext.Provider>
  );
}
const router = createBrowserRouter([
  {
    path: '*',
    element: (
      <EditProtectionProvider>
        <IntegratedCRM />
      </EditProtectionProvider>
    ),
  },
]);
async function start() {
  const root = createRoot(document.getElementById('root')!);
  if (privateMode) {
    const key = new URLSearchParams(window.location.hash.slice(1)).get('access') ?? '';
    if (key) history.replaceState(null, '', location.pathname + location.search);
    const allowed = await fetch('/api/private-crm/unlock', {
      method: 'POST',
      headers: { 'X-Local-Access': key },
    })
      .then((r) => r.json())
      .then((r) => r.allowed)
      .catch(() => false);
    if (!allowed) {
      root.render(
        <main className="du-page">
          <section className="card">
            <h1>Private CRM snapshot</h1>
            <p>
              Open <b>Open CRM.html</b> in your private CRM folder on this computer to unlock this session.
            </p>
          </section>
        </main>,
      );
      return;
    }
  }
  root.render(<RouterProvider router={router} />);
}
void start();
