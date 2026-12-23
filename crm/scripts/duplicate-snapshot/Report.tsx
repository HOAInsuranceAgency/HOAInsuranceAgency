import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Button } from '../../src/components/ui/Button';
import { Input } from '../../src/components/ui/Input';
import { Select } from '../../src/components/ui/Select';
import { reviewLabel } from '../../src/features/duplicates/safeguards';
import { OwnerDialog, Queue } from '../../src/features/duplicates/Reviews';
import { GroupReview } from '../../src/features/duplicates/GroupReview';
import { dueLabel, reviewGroups } from '../../src/features/duplicates/groups';
import { priorities } from '../../../shared/duplicateRules';
import {
  label,
  locationText,
  type Account,
  type Check,
  type Review,
  type Summary,
} from '../../src/features/duplicates/model';
import type { Selection } from '../duplicate-crm/checks';
import { call, privateRequest } from '../duplicate-crm/service';
import type { analyze } from './snapshot';
import './report.css';

type Report = ReturnType<typeof analyze> & { captured: string; originals: Account[] };
const names = {
  fein: 'Shared FEIN',
  both: 'Name and address',
  name: 'Name only',
  address: 'Address only',
  shared: 'Shared address',
};
const rank = Object.keys(names);
const facts = (a: Account) => [a.name, a.legalName, locationText(a), a.id].join(' ').toLowerCase();

function Side({ record, edited }: { record: Account; edited: boolean }) {
  return (
    <div className="copy-side">
      <div>
        <span className={'du-stage ' + record.stage}>{label(record)}</span>{' '}
        {edited && <small>Edited locally</small>}
      </div>
      <Link to={'/accounts/' + record.id}>{record.name}</Link>
      {record.legalName && record.legalName !== record.name && <div>{record.legalName}</div>}
      <div>{locationText(record) || 'No address recorded'}</div>
      <small>
        {record.fein ? 'FEIN ' + record.fein : 'No FEIN'} ·{' '}
        {record.type === 'PERSONAL'
          ? 'Individual'
          : record.type === 'ASSOCIATION'
            ? 'Association'
            : 'Commercial'}
      </small>
    </div>
  );
}

interface Props {
  data?: Summary;
  select: (s: Selection) => void;
  feedback: (message: string) => void;
}
export function ReportPage({ data, select, feedback }: Props) {
  const [params, setParams] = useSearchParams();
  const queue = params.get('report') !== 'matches';
  function showReport(matches: boolean) {
    const next = new URLSearchParams(params);
    if (matches) next.set('report', 'matches');
    else next.delete('report');
    setParams(next);
  }
  const [report, setReport] = useState<Report>();
  const [reason, setReason] = useState('');
  const [scope, setScope] = useState('open');
  const [active, setActive] = useState<Review>();
  const [activeGroup, setGroup] = useState<Review[]>();
  const [pairType, setType] = useState('');
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let current = true;
    privateRequest<Report>({ op: 'analysis' })
      .then((value) => {
        if (current) setReport(value);
      })
      .catch((e) => {
        if (current) setError(e.message);
      });
    return () => {
      current = false;
    };
  }, []);
  async function compare(a: Account, b: Account) {
    setBusy(true);
    setError('');
    try {
      const check = await call<Check>({ op: 'check', draft: a, compareId: b.id });
      const hit = check.matches.find((m) => m.record?.id === b.id);
      if (!hit) throw new Error('The account changed. Reopen the local copy.');
      select({ draft: a, hit, compareId: b.id });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const nav = (
    <div className="copy-tabs">
      <Button variant={queue ? 'secondary' : 'primary'} aria-pressed={!queue} onClick={() => showReport(true)}>
        Snapshot matches
      </Button>
      <Button
        variant={queue ? 'primary' : 'secondary'}
        aria-pressed={queue}
        onClick={() => showReport(false)}
      >
        Owner review queue
      </Button>
    </div>
  );
  if (queue)
    return (
      <>
        {nav}
        <Queue items={data?.reviews ?? []} call={call} done={feedback} />
      </>
    );
  if (!report || !data)
    return (
      <>
        {nav}
        <p role="status">{error || 'Loading snapshot…'}</p>
      </>
    );
  const current = new Map(data.accounts.map((a) => [a.id, a]));
  const pendingGroups = reviewGroups(data.reviews);
  const original = new Map(report.originals.map((a) => [a.id, a]));
  const reviewFor = (p: Report['pairs'][number]) =>
    data.reviews.find(
      (r) =>
        r.status !== 'Reclassified' &&
        r.status !== 'Reopened' &&
        ((r.a.id === p.left && r.b.id === p.right) || (r.a.id === p.right && r.b.id === p.left)),
    );
  const reviewed = (p: Report['pairs'][number]) => {
    const r = reviewFor(p);
    return !!r && r.status !== 'Pending' && r.status !== 'Declined';
  };
  const openCount = report.pairs.filter((p) => p.priority !== 'info' && !reviewed(p)).length;
  const groups = new Map<string, typeof report.pairs>();
  const order = Object.keys(priorities);
  const sorted = [...report.pairs].sort(
    (a, b) =>
      order.indexOf(a.priority) - order.indexOf(b.priority) ||
      rank.indexOf(a.reason) - rank.indexOf(b.reason),
  );
  for (const p of sorted) {
    const group = p.priority === 'info' ? 'info' : p.group;
    const list = groups.get(group) ?? [];
    list.push(p);
    groups.set(group, list);
  }
  const total = report.clients + report.leads;
  const groupList = [...groups.values()].map((items, i) => {
    const size = new Set(items.flatMap((p) => [p.left, p.right])).size;
    const visible = items.filter((p) => {
      const a = original.get(p.left)!,
        b = original.get(p.right)!;
      if (scope === 'open' && (p.priority === 'info' || reviewed(p))) return false;
      if (scope === 'reviewed' && !reviewed(p)) return false;
      if (scope === 'web' && !p.inquiry) return false;
      if (scope === 'investigation' && !(reviewFor(p)?.investigation && reviewFor(p)?.status === 'Pending'))
        return false;
      if (scope in priorities && p.priority !== scope) return false;
      if (reason && reason !== p.reason) return false;
      if (pairType && (a.stage === b.stage ? a.stage : 'CROSS') !== pairType) return false;
      const text = search.trim().toLowerCase();
      return !text || facts(a).includes(text) || facts(b).includes(text);
    });
    const pending = visible.map(reviewFor);
    const batch = pendingGroups.find((group) => group.some((r) => pending.includes(r)));
    return { size, visible, index: i + 1, pairCount: items.length, batch };
  });
  const visibleCount = groupList.reduce((n, g) => n + g.visible.length, 0);
  return (
    <div className="copy-report">
      {nav}
      <header>
        <div className="copy-date">
          Local snapshot ·{' '}
          {new Date(report.captured).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}
        </div>
        <h1>Potential duplicates</h1>
        <p>
          {report.leads} leads and {report.clients} clients · {report.comparisons.toLocaleString('en-US')}{' '}
          unique pairs checked
        </p>
        <div className="copy-stats">
          <div>
            <strong>{report.potential}</strong>
            <span>Pairs needing a warning</span>
            <small>
              {report.records} accounts in {report.groups} {report.groups === 1 ? 'group' : 'groups'}
            </small>
          </div>
          <div>
            <strong>{report.priorities.likely}</strong>
            <span>Likely duplicates</span>
            <small>
              {report.priorities.possible} additional possible{' '}
              {report.priorities.possible === 1 ? 'pair' : 'pairs'}
            </small>
          </div>
          <div>
            <strong>{report.priorities.info}</strong>
            <span>Shared address pairs</span>
            <small>Informational · no save prompt</small>
          </div>
          <div>
            <strong>{report.sharedNumbers}</strong>
            <span>Shared FEINs</span>
            <small>
              {report.populated} of {total} on file · {report.missing} missing
            </small>
          </div>
        </div>
        <p>
          <b>
            {openCount} actionable {openCount === 1 ? 'pair' : 'pairs'} still open.
          </b>{' '}
          Review linked records together or open a pair separately. Counts reflect the original snapshot.
          Compare uses the latest local values.
        </p>
        <details className="copy-coverage">
          <summary>Match details and data coverage</summary>
          <p>
            {report.reasons.both} name and address · {report.reasons.name} name only ·{' '}
            {report.reasons.address} address only · {report.reasons.fein} FEIN pairs
          </p>
          <p>
            {report.leadFeins} leads and {report.clientFeins} clients have a FEIN. {report.sharedAccounts}{' '}
            accounts share a FEIN. {report.candidateMissing} of {report.records} flagged accounts lack a FEIN.{' '}
            {report.withAddress} of {total} accounts have street addresses.
          </p>
          <p>
            {report.checkedContacts} pairs have prior contact checks. Local test leads and edits stay out of
            snapshot totals.
          </p>
          {data?.retention && (
            <p>
              {Object.keys(data.retention.records).length} accounts include additional fields and linked
              record summaries. Other accounts have identity fields only. Expand Related records in a
              comparison to see coverage and counts by source.
            </p>
          )}
        </details>
      </header>
      <section className="copy-filters">
        <Select
          aria-label="Match priority"
          value={scope}
          onChange={(e) => {
            setScope(e.target.value);
            setReason('');
          }}
        >
          <option value="open">Open warnings ({openCount})</option>
          {Object.entries(priorities).map(([key, title]) => (
            <option key={key} value={key}>
              {title} ({report.priorities[key as keyof typeof priorities]})
            </option>
          ))}
          <option value="web">Website inquiries ({report.pairs.filter((p) => p.inquiry).length})</option>
          <option value="investigation">Needs investigation</option>
          <option value="reviewed">Reviewed ({report.pairs.filter(reviewed).length})</option>
          <option value="all">All matches ({report.pairs.length})</option>
        </Select>
        <Input
          aria-label="Search snapshot matches"
          type="search"
          placeholder="Find a name or address"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <Select
          aria-label="Match reason"
          value={reason}
          onChange={(e) => {
            setReason(e.target.value);
            if (e.target.value === 'shared' && scope === 'open') setScope('info');
          }}
        >
          <option value="">All match reasons</option>
          {Object.entries(names).map(([id, name]) => (
            <option key={id} value={id}>
              {name} ({report.reasons[id as keyof typeof names]})
            </option>
          ))}
        </Select>
        <Select aria-label="Account pairing" value={pairType} onChange={(e) => setType(e.target.value)}>
          <option value="">All account types</option>
          <option value="CROSS">Lead and client</option>
          <option value="LEAD">Two leads</option>
          <option value="CLIENT">Two clients</option>
        </Select>
        <span aria-live="polite">
          {visibleCount} {visibleCount === 1 ? 'pair' : 'pairs'}
        </span>
      </section>
      {error && (
        <p className="du-alert" role="alert">
          {error}
        </p>
      )}
      {!visibleCount && (
        <p className="du-note">
          {(reason === 'fein' || scope === 'blocked') && !report.sharedNumbers
            ? 'Every recorded FEIN is distinct. Missing FEINs cannot be compared.'
            : 'No matches for these filters.'}
        </p>
      )}
      {groupList.map(
        ({ size, visible, index, pairCount, batch }) =>
          visible.length > 0 && (
            <section key={index} className="copy-group">
              <h2>
                {visible[0].priority === 'info' ? 'Shared addresses' : 'Group ' + index}{' '}
                <span>
                  · {size} accounts · {pairCount} {pairCount === 1 ? 'pair' : 'pairs'}
                </span>
                {batch && (
                  <Button variant="primary" controlSize="compact" onClick={() => setGroup(batch)}>
                    Review group
                  </Button>
                )}
              </h2>
              {visible.map((p) => {
                const a = original.get(p.left)!,
                  b = original.get(p.right)!,
                  left = current.get(p.left)!,
                  right = current.get(p.right)!;
                const review = reviewFor(p);
                return (
                  <div key={p.left + '-' + p.right} className="copy-pair">
                    <div className="copy-evidence">
                      <span className={'du-badge du-priority-' + p.priority}>{priorities[p.priority]}</span>
                      {p.inquiry && <span className="du-badge blue">{p.inquiry}</span>}
                      <span>{p.basis}</span>
                    </div>
                    <Side record={a} edited={left.version !== a.version} />
                    <Side record={b} edited={right.version !== b.version} />
                    <div className="copy-action">
                      {p.priority !== 'info' && (
                        <strong className={'copy-reason ' + p.reason}>{names[p.reason]}</strong>
                      )}
                      {p.locationDiffers && <small>Location differs</small>}
                      {p.conflict && <small>Different FEINs</small>}
                      {a.type !== b.type && <small>Different account types</small>}
                      {review && (
                        <small>
                          {review.status === 'Pending'
                            ? review.investigation
                              ? 'Needs investigation · ' + dueLabel(review.investigation.date)
                              : 'In Owner review'
                            : reviewLabel(review)}
                        </small>
                      )}
                      {review && (
                        <Button controlSize="compact" variant="primary" onClick={() => setActive(review)}>
                          {review.status === 'Pending' ? 'Review' : 'View decision'}
                        </Button>
                      )}
                      <Button
                        variant="secondary"
                        controlSize="compact"
                        onClick={() => void compare(left, right)}
                        disabled={busy}
                      >
                        Compare
                      </Button>
                    </div>
                  </div>
                );
              })}
            </section>
          ),
      )}
      {active && (
        <OwnerDialog review={active} call={call} done={feedback} close={() => setActive(undefined)} />
      )}
      {activeGroup && (
        <GroupReview items={activeGroup} call={call} done={feedback} close={() => setGroup(undefined)} />
      )}
    </div>
  );
}
