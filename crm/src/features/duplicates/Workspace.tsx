import { useCallback, useEffect, useRef, useState } from 'react';
import { ReviewData } from './ReviewTools';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { Table } from '../../components/ui/Table';
import { Editor } from './Editor';
import { DuplicateAuditLog, Queue } from './Reviews';
import {
  locationText,
  people,
  type Account,
  type Request,
  type User,
  type Summary,
  type Call,
} from './model';
import './duplicates.css';

const icons = {
  leads: 'M4 19h16M5 14l5-5 4 4 6-8M15 5h5v5',
  clients: 'M3 21h18M5 21V4h10v17M15 10h4v11M8 8h1M11 8h1M8 12h1M11 12h1M9 21v-5h2v5',
  website: 'M3 4h18v16H3zM3 9h18M7 6.5h.1M10 6.5h.1M8 14h8M8 17h5',
  review: 'M9 3h6v4H9zM9 5H5v16h14V5h-4M8 14l3 3 5-6',
  settings: 'M4 6h7M15 6h5M4 12h2M10 12h10M4 18h10M18 18h2M11 4h4v4h-4zM6 10h4v4H6zM14 16h4v4h-4z',
  new: 'M12 5v14M5 12h14',
};
function Icon({ name }: { name: keyof typeof icons }) {
  return (
    <svg
      width="19"
      height="19"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={icons[name]} />
    </svg>
  );
}
function List({
  data,
  stage,
  inline,
}: {
  data: Summary;
  stage: Account['stage'];
  inline?: (account: Account) => React.ReactNode;
}) {
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState<Account>();
  const list = data.accounts.filter(
    (a) =>
      a.stage === stage &&
      [a.name, a.legalName, locationText(a)].join(' ').toLowerCase().includes(q.trim().toLowerCase()),
  );
  return (
    <>
      <div className="du-title">
        <div>
          <h1>{stage === 'CLIENT' ? 'Clients' : 'Leads'}</h1>
          <p>Open an account to edit details or compare it with another record.</p>
        </div>
      </div>
      {editing && inline && <div className="du-inline">{inline(editing)}</div>}
      <section className="du-card">
        <div className="du-filters">
          <Input
            placeholder="Search by name or address"
            type="search"
            aria-label="Search accounts"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <span className="du-muted">{list.length} records</span>
        </div>
        <Table>
          <thead>
            <tr>
              <th>Account</th>
              <th>Property address</th>
              <th>FEIN</th>
              <th>Salesperson</th>
              <th>Review status</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {list.map((a) => (
              <tr key={a.id}>
                <td>
                  <strong>
                    <a href={'#/accounts/' + a.id}>{a.name}</a>
                  </strong>
                  <div className="du-muted">{a.source}</div>
                </td>
                <td>{locationText(a) || '—'}</td>
                <td>{a.fein || '—'}</td>
                <td>{a.producer}</td>
                <td>
                  {data.flagged.includes(a.id) ? <span className="du-badge amber">In review</span> : '—'}
                </td>
                <td>
                  <Button disabled={!!editing} onClick={() => setEditing(a)}>
                    Quick edit
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
        {!list.length && <p className="du-section">No records match this search.</p>}
      </section>
    </>
  );
}

const readPath = () => location.hash.slice(2) || 'new';
interface Props {
  api: <T>(user: User, request: Request) => Promise<T>;
  examples: Record<string, Partial<Account>>;
}
export function DuplicateWorkspace({ api, examples }: Props) {
  const [user, setUser] = useState<User>(() => {
    const stored = localStorage.getItem('duplicate-preview-user');
    return stored && Object.hasOwn(people, stored) ? (stored as User) : 'owner';
  });
  const [route, setRoute] = useState(readPath);
  const [data, setData] = useState<Summary>();
  const [listVersion, setListVersion] = useState(0);
  const [issue, setIssue] = useState('');
  const [info, setInfo] = useState('');
  const dirty = useRef(false);
  const generation = useRef(0);
  const call: Call = useCallback(<T,>(req: Request) => api<T>(user, req), [user, api]);
  const refresh = useCallback(async () => {
    const epoch = ++generation.current;
    try {
      const next = await call<Summary>({ op: 'summary' });
      if (epoch === generation.current) {
        setData(next);
        setIssue('');
      }
    } catch (e) {
      if (epoch === generation.current) setIssue((e as Error).message);
    }
  }, [call]);
  function done(message: string) {
    setInfo(message);
    void refresh();
  }
  useEffect(() => {
    void refresh();
    const follow = () => {
      if (route === readPath()) return;
      if (dirty.current && !window.confirm('Leave this form and discard unsaved changes?')) {
        history.replaceState(null, '', '#/' + route);
        return;
      }
      dirty.current = false;
      setInfo('');
      setRoute(readPath());
    };
    const before = (e: BeforeUnloadEvent) => {
      if (dirty.current) {
        e.preventDefault();
        e.returnValue = true;
      }
    };
    window.addEventListener('hashchange', follow);
    window.addEventListener('beforeunload', before);
    window.addEventListener('focus', refresh);
    return () => {
      generation.current++;
      window.removeEventListener('hashchange', follow);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('beforeunload', before);
    };
  }, [refresh, route]);
  function changeUser(next: User) {
    if (dirty.current && !window.confirm('Switch roles and leave unsaved form changes?')) return;
    dirty.current = false;
    localStorage.setItem('duplicate-preview-user', next);
    setInfo('');
    setData(undefined);
    if (route === 'review' || route === 'settings' || route.startsWith('accounts/')) {
      history.replaceState(null, '', '#/new');
      setRoute('new');
    }
    setUser(next);
  }
  const active = route.startsWith('accounts/')
    ? data?.accounts.find((a) => a.id === route.slice(9))
    : undefined;
  const admin = user === 'owner' || user === 'admin';
  const nav = (to: keyof typeof icons, title: string, count?: number) => (
    <a
      href={'#/' + to}
      aria-current={route === to || active?.stage.toLowerCase() + 's' === to ? 'page' : undefined}
      className={'du-nav-' + to}
    >
      <Icon name={to} />
      <span>{title}</span>
      {!!count && <b>{count}</b>}
    </a>
  );
  let content;
  if (data) {
    if (route === 'new' || route === 'website' || active) {
      content = (
        <Editor
          key={user + route}
          accounts={data.accounts}
          call={call}
          existing={active}
          examples={examples}
          website={route === 'website'}
          setDirty={(v) => {
            dirty.current = v;
          }}
          onRefresh={refresh}
          onSaved={(result) => {
            const next = active
              ? active.stage === 'LEAD'
                ? 'leads'
                : 'clients'
              : route === 'website' && user === 'staff'
                ? 'leads'
                : 'accounts/' + result.id;
            history.replaceState(null, '', '#/' + next);
            setRoute(next);
            done(result.message);
          }}
        />
      );
    } else if (route === 'leads' || route === 'clients')
      content = (
        <List
          key={route + listVersion}
          data={data}
          stage={route === 'clients' ? 'CLIENT' : 'LEAD'}
          inline={(record) => (
            <Editor
              call={call}
              examples={examples}
              existing={record}
              accounts={data.accounts}
              website={false}
              setDirty={(d) => {
                dirty.current = d;
              }}
              onRefresh={refresh}
              onCancel={() => {
                if (dirty.current && !window.confirm('Discard unsaved account changes?')) return;
                dirty.current = false;
                setListVersion((n) => n + 1);
              }}
              onSaved={(r) => {
                setListVersion((n) => n + 1);
                done(r.message);
              }}
            />
          )}
        />
      );
    else if (route === 'review' && user === 'owner')
      content = (
        <ReviewData.Provider value={data}>
          <Queue items={data.reviews} call={call} done={done} />
        </ReviewData.Provider>
      );
    else if (route === 'settings' && admin) content = <DuplicateAuditLog key={user} call={call} />;
    else
      content = (
        <div className="du-card du-section">
          <h2>Unavailable in this role</h2>
          <a href="#/leads">Return to leads</a>
        </div>
      );
  }
  return (
    <div className="du-workspace">
      <aside className="du-rail">
        <img src="/logo.png" alt="HOA Insurance Agency" />
        <nav aria-label="CRM navigation">
          {nav('new', 'New lead')}
          <div className="du-nav-label">Accounts</div>
          {nav('leads', 'Leads')}
          {nav('clients', 'Clients')}
          {nav('website', 'Website inquiry')}
          {admin && <div className="du-nav-label">Administration</div>}
          {user === 'owner' &&
            nav('review', 'Owner review', data?.reviews.filter((r) => r.status === 'Pending').length)}
          {admin && nav('settings', 'Admin settings')}
        </nav>
        <div className="du-foot">
          <b>Local workspace</b>
          <span>Fictional records only</span>
          <span>Merge execution disabled</span>
        </div>
      </aside>
      <div className="du-main">
        <header className="du-header">
          <div>
            <b>HOA CRM</b>
            <span className="du-badge blue">Local preview</span>
          </div>
          <label>
            <span>Test as</span>
            <Select
              controlSize="compact"
              aria-label="Test as"
              value={user}
              onChange={(e) => changeUser(e.target.value as User)}
            >
              {Object.entries(people).map(([id, p]) => (
                <option key={id} value={id}>
                  {p.name} · {p.role}
                </option>
              ))}
            </Select>
          </label>
        </header>
        <main className="du-page">
          {issue && (
            <p role="alert" className="du-alert">
              {issue} <Button onClick={refresh}>Retry</Button>
            </p>
          )}
          {info && (
            <div className="du-success du-toolbar" role="status">
              {info}
              <Button onClick={() => setInfo('')} variant="link" controlSize="compact">
                Dismiss
              </Button>
            </div>
          )}
          {data ? content : !issue && 'Loading local records…'}
        </main>
      </div>
    </div>
  );
}
