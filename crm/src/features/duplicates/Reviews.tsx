import { useEffect, useRef, useState } from 'react';
import { auditFile } from './audit';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { Table } from '../../components/ui/Table';
import Modal from '../../components/Modal';
import { reviewLabel } from './safeguards';
import { Comparison } from './Comparison';
import { GroupReview, GroupResult } from './GroupReview';
import { AddAccount, RetentionPreview } from './ReviewTools';
import { EvidencePanel, ReviewHighlights } from './OwnerChecks';
import type { ReviewEvidence } from './reviewEvidence';
import { dueLabel, members, reviewGroups, today } from './groups';
import { priorities, reasons } from '../../../../shared/duplicateRules';
import {
  fields,
  keys,
  label,
  display,
  preview,
  type Account,
  type Audit,
  type AuditPage,
  type Call,
  type Result,
  type GroupDecision,
  type Review,
} from './model';

const when = (time: string) =>
  new Date(time).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
  });
const byText = (value: unknown, query: string) =>
  JSON.stringify(value).toLowerCase().includes(query.toLowerCase().trim());

function Reopen({
  review,
  call,
  done,
  close,
}: {
  review: Review;
  call: Call;
  done: (message: string) => void;
  close: () => void;
}) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (['Pending', 'Reclassified', 'Reopened'].includes(review.status)) return null;
  async function reopen() {
    setBusy(true);
    try {
      const result = await call<Result>({ op: 'reopen', id: review.id, version: review.version, note });
      close();
      done(result.message);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <div className="du-reopen">
      <label>
        Reason for reopening
        <Input value={note} maxLength={1000} disabled={busy} onChange={(e) => setNote(e.target.value)} />
      </label>
      <Button disabled={busy || !note.trim()} onClick={reopen}>
        {review.group ? 'Reopen group' : 'Reopen decision'}
      </Button>
      {error && (
        <span role="alert" className="du-error">
          {error}
        </span>
      )}
    </div>
  );
}

export function OwnerDialog({
  review,
  call,
  done,
  close,
}: {
  review: Review;
  call: Call;
  done: (message: string) => void;
  close: () => void;
}) {
  const [expanded, setExpanded] = useState<Review[]>();
  if (expanded) return <GroupReview items={expanded} call={call} done={done} close={close} />;
  if (review.group)
    return (
      <Modal title="Confirmed duplicate · Group decision" className="du-audit-modal" onClose={close}>
        <div className="du-section">
          <b>
            {review.decidedBy} · {when(review.decidedAt!)}
          </b>
          <p>{review.response}</p>
          <strong>{reviewLabel(review)}</strong>
          {review.stale && (
            <p className="du-alert">
              An account changed after confirmation. Review the latest records before proceeding.
            </p>
          )}
          <Reopen review={review} call={call} close={close} done={done} />
          <GroupResult group={review.group} />
        </div>
      </Modal>
    );
  return (
    <Comparison
      pair={review}
      reason={review.reason}
      conflict={review.conflict}
      review={review}
      extend={
        <>
          {review.status === 'Pending' ? (
            <AddAccount items={[review]} call={call} disabled={false} onAdded={setExpanded} />
          ) : (
            <Reopen review={review} call={call} close={close} done={done} />
          )}
          {review.groupDraft && (
            <details className="du-evidence">
              <summary>Saved group draft · {review.groupDraft.accounts.length} accounts</summary>
              <div>{review.groupDraft.note}</div>
              <GroupResult group={review.groupDraft} />
            </details>
          )}
        </>
      }
      onClose={close}
      submit={async (plan, note, status, followUp) => {
        const r = await call<Result>({
          op: 'decide',
          id: review.id,
          version: review.version,
          plan,
          note,
          status,
          followUp,
        });
        close();
        done(r.message);
      }}
    />
  );
}

export function Queue({
  items,
  call,
  done,
}: {
  items: Review[];
  call: Call;
  done: (message: string) => void;
}) {
  const [status, setStatus] = useState('Pending');
  const [priority, setPriority] = useState('');
  const [query, setQuery] = useState('');
  const [active, setActive] = useState<Review>();
  const [activeGroup, setGroup] = useState<Review[]>();
  const pending = items.filter((r) => r.status === 'Pending');
  const groups = reviewGroups(pending);
  const investigations = pending.filter((r) => r.investigation);
  const due = investigations.filter((r) => r.investigation!.date <= today());
  const cases = pending.length - groups.reduce((n, g) => n + g.length - 1, 0);
  const corrections = items.filter((r) => reviewLabel(r) === 'Confirmed — corrections required');
  const ready = items.filter((r) => reviewLabel(r) === 'Ready for merger');
  const drafts = pending.filter((r) => r.draft || r.groupDraft);
  const count = (list: Review[]) => new Set(list.map((r) => r.group?.id ?? r.groupDraft?.id ?? r.id)).size;
  const rank = Object.keys(priorities);
  const visible = items
    .filter(
      (r) =>
        (!priority || r.priority === priority) &&
        (status === 'All' ||
          (status === 'Corrections' && corrections.includes(r)) ||
          (status === 'Ready' && ready.includes(r)) ||
          (status === 'Drafts' && drafts.includes(r)) ||
          (status === 'Reviewed'
            ? r.status !== 'Pending' && r.status !== 'Reclassified' && r.status !== 'Reopened'
            : status === 'Investigating'
              ? investigations.includes(r)
              : status === 'Due'
                ? due.includes(r)
                : r.status === status)) &&
        byText(
          [
            r.id,
            r.a.id,
            r.b.id,
            r.draft?.note,
            r.groupDraft?.note,
            reviewLabel(r),
            r.a.name,
            r.b.name,
            r.a.address,
            r.b.address,
            r.note,
            r.response,
            r.inquiry,
            r.investigation,
            r.a.legalName,
            r.b.legalName,
            r.submittedBy,
            r.status,
            reasons[r.reason],
          ],
          query,
        ),
    )
    .sort((a, b) =>
      status === 'Investigating' || status === 'Due'
        ? a.investigation!.date.localeCompare(b.investigation!.date)
        : status === 'Pending'
          ? rank.indexOf(a.priority ?? 'possible') - rank.indexOf(b.priority ?? 'possible')
          : 0,
    );
  const visibleGroups = ['Pending', 'Investigating', 'Due', 'Drafts'].includes(status)
    ? groups.filter(
        (g) =>
          g.some((r) => visible.includes(r)) &&
          ((status === 'Pending' && !query.trim() && !priority) || g.some((r) => r.groupDraft)),
      )
    : [];
  const rows = visible.filter(
    (r, i) =>
      !visibleGroups.some((g) => g.includes(r)) &&
      (!r.group || visible.findIndex((x) => x.group?.id === r.group!.id) === i),
  );
  return (
    <>
      <div className="du-title">
        <div>
          <h1>Owner review</h1>
          <p>
            {cases} open {cases === 1 ? 'case' : 'cases'} · {pending.length} pending{' '}
            {pending.length === 1 ? 'pair' : 'pairs'} · {due.length} follow-ups due · {count(corrections)}{' '}
            {count(corrections) === 1 ? 'needs' : 'need'} corrections · {count(ready)} ready. Merging is
            disabled.
          </p>
        </div>
        <span className="du-badge amber">{investigations.length} under investigation</span>
      </div>
      <section className="du-card">
        <div className="du-filters">
          <div className="du-actions">
            {['Pending', 'Drafts', 'Investigating', 'Due', 'Corrections', 'Ready', 'Reviewed', 'All'].map(
              (s) => (
                <Button
                  key={s}
                  controlSize="compact"
                  aria-pressed={status === s}
                  variant={s === status ? 'primary' : 'secondary'}
                  onClick={() => setStatus(s)}
                >
                  {s}
                </Button>
              ),
            )}
          </div>
          <Select aria-label="Review priority" value={priority} onChange={(e) => setPriority(e.target.value)}>
            <option value="">All priorities</option>
            {Object.entries(priorities).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </Select>
          <Input
            type="search"
            placeholder="Find a request"
            aria-label="Find a request"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        {visibleGroups.map((group) => (
          <div key={group[0].id} className="du-queue-group">
            <div>
              <strong>
                {members(group).length} accounts · {group.length} linked pairs
              </strong>
              <div>{[...new Set(members(group).map((a) => a.name))].join(' · ')}</div>
              <ReviewHighlights items={group} />
              {group.some((r) => r.groupDraft) && <div className="du-follow-up">Group draft saved</div>}
              {group.some((r) => r.draft) && <div className="du-follow-up">Individual drafts saved</div>}
              <details className="du-evidence">
                <summary>Review pairs separately</summary>
                {group.map((r) => (
                  <div key={r.id}>
                    <Button variant="link" onClick={() => setActive(r)}>
                      {r.a.name} ({r.a.id}) / {r.b.name} ({r.b.id})
                    </Button>
                  </div>
                ))}
              </details>
              {group.some((r) => r.investigation) && (
                <div className="du-follow-up">
                  Needs investigation ·{' '}
                  {dueLabel(group.flatMap((r) => (r.investigation ? [r.investigation.date] : [])).sort()[0])}
                </div>
              )}
            </div>
            <Button variant="primary" onClick={() => setGroup(group)}>
              Review group
            </Button>
          </div>
        ))}
        {!!rows.length && (
          <Table>
            <thead>
              <tr>
                <th>Accounts</th>
                <th>Reason</th>
                <th>Submitted by</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>
                    {r.group ? (
                      <>
                        <strong>Group · {r.group.accounts.length} accounts</strong>
                        <div>{[...new Set(r.group.accounts.map((a) => a.name))].join(' · ')}</div>
                      </>
                    ) : (
                      <>
                        <strong>{r.a.name}</strong> · {label(r.a)}
                        <div>
                          {r.b.name} · {label(r.b)}
                        </div>
                        {r.status === 'Pending' && <ReviewHighlights items={[r]} />}
                      </>
                    )}
                  </td>
                  <td>
                    {r.priority && (
                      <div>
                        <span className={'du-badge du-priority-' + r.priority}>{priorities[r.priority]}</span>
                      </div>
                    )}
                    {r.priority !== 'info' && reasons[r.reason]}
                    {r.inquiry && <div className="du-muted">{r.inquiry}</div>}
                    {r.conflict && <div className="du-error">Different FEINs</div>}
                    {r.unsaved && <div className="du-error">Includes proposed edits</div>}
                    {r.stale && r.status === 'Pending' && <div className="du-error">Record changed</div>}
                  </td>
                  <td>
                    {r.submittedBy}
                    <div className="du-muted">
                      {when(r.created)}
                      {r.revised ? ' · Revised' : ''}
                    </div>
                  </td>
                  <td>
                    <span className={'du-badge ' + (r.status === 'Pending' ? 'amber' : 'blue')}>
                      {reviewLabel(r)}
                    </span>
                    {r.status === 'Pending' && (r.draft || r.groupDraft) && (
                      <div className="du-follow-up">Draft saved</div>
                    )}
                    {r.status === 'Pending' && r.investigation && (
                      <div className="du-follow-up">{dueLabel(r.investigation.date)}</div>
                    )}
                  </td>
                  <td>
                    <Button onClick={() => setActive(r)}>
                      {r.status === 'Pending' ? 'Review' : 'View decision'}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
        {!visible.length && <p className="du-section">No requests in this view.</p>}
      </section>
      {active && <OwnerDialog review={active} call={call} done={done} close={() => setActive(undefined)} />}
      {activeGroup && (
        <GroupReview items={activeGroup} call={call} done={done} close={() => setGroup(undefined)} />
      )}
    </>
  );
}

function downloadAudit(file: Blob) {
  const link = document.createElement('a');
  const url = URL.createObjectURL(file);
  link.download = 'duplicate-audit-' + new Date().toISOString().slice(0, 10) + '.json';
  link.href = url;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function AuditDetail({ event, onClose }: { event: Audit; onClose: () => void }) {
  const d = event.detail;
  const recorded = (d.after ?? d.proposal) as Review | undefined;
  const group = (d.group ?? recorded?.groupDraft) as GroupDecision | undefined;
  const plan = group ? undefined : recorded?.draft ? { ...recorded, plan: recorded.draft.plan } : recorded;
  const from = (plan?.a ?? d.previous) as Account | undefined;
  const to = (plan?.b ?? d.saved ?? d.draft) as Account | undefined;
  const values = plan
    ? ((d.proposedValues as ReturnType<typeof preview> | undefined) ?? preview(plan, plan.plan))
    : undefined;
  const evidence = (plan?.evidence ?? d.evidence) as ReviewEvidence | undefined;
  const scan = d.priorities as Record<keyof typeof priorities, number> | undefined;
  const matches = d.matches as { record: Account; reason: keyof typeof reasons }[] | undefined;
  return (
    <Modal title={'Audit entry #' + event.seq} className="du-audit-modal" onClose={onClose}>
      <div className="du-section">
        <h2>{event.action}</h2>
        <p>
          {event.actor} · {event.role} · {when(event.time)}
        </p>
        <p>
          <strong>{event.subject}</strong>
        </p>
        {recorded?.reopened && <p>Reopened · {recorded.reopened.note}</p>}
        {recorded?.draft && <p>Draft · {recorded.draft.note}</p>}
        {group && (
          <>
            <p>{String(recorded?.groupDraft?.note ?? d.note ?? '')}</p>
            <GroupResult group={group} />
          </>
        )}
        {event.action === 'Account added to review' && (
          <p className="du-note">
            {String(d.note)} · Compared with {(d.existing as string[]).join(', ')}
          </p>
        )}
        {event.action === 'Case details loaded' && (
          <p className="du-note">
            {(d.accounts as string[]).length} detailed accounts ·{' '}
            {Object.entries(d.totals as object)
              .map(([key, n]) => key + ' ' + n)
              .join(' · ')}
          </p>
        )}
        {scan && (
          <div className="du-note">
            <b>
              {Number(d.comparisons).toLocaleString()} pairs checked · {String(d.queued)} added to Owner
              review
            </b>
            <div>
              {scan.blocked} blocked · {scan.likely} likely · {scan.possible} possible · {scan.info} shared
              address
            </div>
            <div>
              {String(d.ruleVersion)} · {String(d.checkedContacts)} pairs with contact checks
            </div>
            {d.reclassified !== undefined && (
              <div>
                {String(d.refreshed)} refreshed · {String(d.reclassified)} reclassified
              </div>
            )}
          </div>
        )}
        {plan && (
          <div className="du-note">
            <b>
              {plan.priority && plan.priority !== 'info' && priorities[plan.priority] + ' · '}
              {reasons[plan.reason]}
            </b>
            {plan.basis && <div>{plan.basis}</div>}
            {plan.investigation && (
              <div>
                Follow up {plan.investigation.date} · {plan.investigation.by} · {plan.investigation.note}
              </div>
            )}
            <span>Proposed master {plan[plan.plan.master].name}</span>
            {plan.note && <div>Submitted · {plan.note}</div>}
            {plan.response && <div>Decision · {plan.response}</div>}
          </div>
        )}
        {values && evidence && (
          <EvidencePanel evidence={evidence} values={values} checks={plan?.plan.checks} />
        )}
        {plan && <RetentionPreview accounts={[plan.a, plan.b]} master={plan[plan.plan.master].id} />}
        {!!matches?.length && (
          <p>Matched {matches.map((m) => m.record.name + ' (' + reasons[m.reason] + ')').join(', ')}</p>
        )}
        {to && (
          <Table>
            <thead>
              <tr>
                <th>Field</th>
                {from && <th>{plan ? 'Record A' : 'Before'}</th>}
                <th>{plan ? 'Record B' : d.saved ? 'Saved' : 'Entered'}</th>
                {values && <th>Proposed result</th>}
              </tr>
            </thead>
            <tbody>
              {keys
                .filter((k) => from?.[k] || to[k] || values?.[k])
                .map((k) => (
                  <tr key={k}>
                    <td>{fields[k]}</td>
                    {from && (
                      <td>
                        <div className="du-audit-value">{display(k, from[k])}</div>
                      </td>
                    )}
                    <td>
                      <div className="du-audit-value">{display(k, to[k])}</div>
                    </td>
                    {values && plan && (
                      <td>
                        <strong>{display(k, values[k])}</strong> ·{' '}
                        {plan.plan.edits?.[k] !== undefined
                          ? 'Owner edit'
                          : plan.plan.choices[k]?.toUpperCase()}
                      </td>
                    )}
                  </tr>
                ))}
            </tbody>
          </Table>
        )}
        <details className="du-raw">
          <summary>Full masked event and record IDs</summary>
          <pre>{JSON.stringify(event, null, 2)}</pre>
        </details>
      </div>
    </Modal>
  );
}

export function DuplicateAuditLog({ call }: { call: Call }) {
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState('');
  const [who, setWho] = useState('');
  const [active, setActive] = useState<Audit>();
  const [page, setPage] = useState<AuditPage>();
  const [filters, setFilters] = useState<AuditPage['filters']>();
  const [cursors, setCursors] = useState<number[]>([]);
  const [error, setError] = useState('');
  const [exportError, setExportError] = useState('');
  const [exporting, setExporting] = useState(false);
  const download = useRef<AbortController | null>(null);
  useEffect(() => () => download.current?.abort(), []);
  useEffect(() => {
    let current = true;
    setError('');
    setPage(undefined);
    const timer = setTimeout(
      () => {
        call<AuditPage>({ op: 'audit', before: cursors.at(-1), actor: who, action: kind, query })
          .then((result) => {
            if (!current) return;
            setPage(result);
            if (result.filters) setFilters(result.filters);
          })
          .catch((e) => {
            if (current) setError(e.message || 'Unable to load audit history.');
          });
      },
      query ? 250 : 0,
    );
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [call, cursors, who, kind, query]);

  async function exportAudit() {
    const controller = new AbortController();
    download.current = controller;
    setExporting(true);
    setExportError('');
    try {
      const file = await auditFile(call, controller.signal);
      if (!controller.signal.aborted) downloadAudit(file);
    } catch {
      if (!controller.signal.aborted)
        setExportError('Export failed. No partial file was saved. Please try again.');
    } finally {
      if (!controller.signal.aborted) setExporting(false);
    }
  }
  function older() {
    if (page?.nextBefore === undefined) return;
    // Pin the first page too, so new events cannot shift it when going back.
    const previous = cursors.length
      ? cursors
      : [page.pageBefore ?? (page.events[0]?.seq ?? page.nextBefore) + 1];
    setCursors([...previous, page.nextBefore]);
  }
  return (
    <>
      <div className="du-title">
        <div>
          <h1>Admin settings</h1>
          <p>Read-only history of duplicate warnings, saves and Owner decisions.</p>
        </div>
        <Button onClick={exportAudit} disabled={exporting}>
          {exporting ? 'Preparing export…' : 'Export full audit log'}
        </Button>
      </div>
      {exportError && (
        <p role="alert" className="du-alert">
          {exportError}
        </p>
      )}
      <section className="du-card">
        <div className="du-toolbar du-log-title">
          <h2>Duplicate audit log</h2>
          <span className="du-muted">
            {page && `Page ${cursors.length || 1} · ${page.events.length} events · `}FEINs masked
          </span>
          <Button onClick={() => setCursors([])}>Refresh</Button>
        </div>
        <div className="du-filters">
          <Input
            aria-label="Search audit log"
            placeholder="Search record, request ID or event"
            type="search"
            maxLength={500}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setCursors([]);
            }}
          />
          <Select
            aria-label="Action"
            value={kind}
            onChange={(e) => {
              setKind(e.target.value);
              setCursors([]);
            }}
          >
            <option value="">All actions</option>
            {filters?.actions.map((k) => (
              <option key={k}>{k}</option>
            ))}
          </Select>
          <Select
            aria-label="Actor"
            value={who}
            onChange={(e) => {
              setWho(e.target.value);
              setCursors([]);
            }}
          >
            <option value="">All people</option>
            {filters?.actors.map((k) => (
              <option key={k}>{k}</option>
            ))}
          </Select>
        </div>
        <Table>
          <thead>
            <tr>
              <th>Event</th>
              <th>When</th>
              <th>Who</th>
              <th>Action</th>
              <th>Account</th>
              <th>Details</th>
            </tr>
          </thead>
          <tbody>
            {page?.events.map((e) => (
              <tr key={e.seq}>
                <td>#{e.seq}</td>
                <td>{when(e.time)}</td>
                <td>
                  {e.actor}
                  <div className="du-muted">{e.role}</div>
                </td>
                <td>
                  <strong>{e.action}</strong>
                </td>
                <td>{e.subject}</td>
                <td>
                  <Button onClick={() => setActive(e)}>Details</Button>
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
        {error && (
          <p role="alert" className="du-alert">
            {error}
          </p>
        )}
        {!error && !page && (
          <p role="status" className="du-section">
            Loading audit history…
          </p>
        )}
        {page && !page.events.length && (
          <p className="du-section">
            {page.nextBefore
              ? 'No matches on this page. Choose Older to continue searching.'
              : 'No events match your search.'}
          </p>
        )}
        <div className="du-section">
          <Button disabled={cursors.length < 2} onClick={() => setCursors(cursors.slice(0, -1))}>
            Newer
          </Button>
          <Button disabled={page?.nextBefore === undefined} onClick={older}>
            Older
          </Button>
        </div>
      </section>
      {active && <AuditDetail event={active} onClose={() => setActive(undefined)} />}
    </>
  );
}
