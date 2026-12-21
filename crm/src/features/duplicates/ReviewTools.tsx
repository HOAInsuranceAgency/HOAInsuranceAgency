import { createContext, useContext, useState } from 'react';
import { useDuplicates } from './integration';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { Textarea } from '../../components/ui/Textarea';
import {
  categories,
  fields,
  keys,
  locationText,
  label,
  type Summary,
  type Review,
  type Account,
  type Field,
  type Values,
  type Overrides,
  type Result,
  type Call,
} from './model';
import { additionalAccounts, members, reviewGroups } from './groups';

export const ReviewData = createContext<Summary | undefined>(undefined);

export function withoutEdit(edits: Overrides | undefined, field: Field) {
  const next = { ...edits };
  delete next[field];
  return Object.keys(next).length ? next : undefined;
}

export function ProposalEdits({
  values,
  edits,
  change,
  disabled,
}: {
  values: Values;
  edits?: Overrides;
  change: (next: Overrides | undefined) => void;
  disabled: boolean;
}) {
  const [key, setKey] = useState<Field>('name');
  const [open, setOpen] = useState(false);
  const edited = keys.filter((k) => edits?.[k] !== undefined);
  const value = values[key] ?? '';
  const inputProps = {
    value,
    disabled,
    'aria-label': 'Proposed ' + fields[key],
    maxLength: key === 'notes' ? 10000 : key === 'name' ? 200 : 500,
    onChange: (e: { target: { value: string } }) => change({ ...edits, [key]: e.target.value }),
  };
  return (
    <div className="du-edit-box">
      <div className="du-toolbar">
        <Button controlSize="compact" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'Close editor' : 'Edit proposed value'}
        </Button>
        <span className="du-muted">
          {edited.length
            ? edited.length + ' edited · Saved with Confirmed duplicate'
            : 'Owner preview only · FEIN is protected'}
        </span>
      </div>
      {open && (
        <>
          <div className="du-edit-line">
            <label>
              Field to edit
              <Select value={key} onChange={(e) => setKey(e.target.value as Field)}>
                {keys
                  .filter((k) => k !== 'fein')
                  .map((k) => (
                    <option key={k} value={k}>
                      {fields[k]}
                    </option>
                  ))}
              </Select>
            </label>
            <label>
              Proposed value
              {key === 'notes' ? (
                <Textarea {...inputProps} rows={5} />
              ) : (
                <Input
                  {...inputProps}
                  type={
                    key === 'currentPolicyExpiration' ? 'date' : key === 'contactEmail' ? 'email' : 'text'
                  }
                />
              )}
            </label>
            <Button
              controlSize="compact"
              disabled={disabled || edits?.[key] === undefined}
              onClick={() => change(withoutEdit(edits, key))}
            >
              Revert field
            </Button>
          </div>
          <p className="du-muted">
            A correction replaces the selected source in the preview. Revert it to use the original value.
            Confirming records the correction in the audit log.
          </p>
        </>
      )}
      {!!edited.length && (
        <div className="du-actions">
          {edited.map((k) => (
            <Button
              key={k}
              variant="link"
              controlSize="compact"
              onClick={() => {
                setKey(k);
                setOpen(true);
              }}
            >
              {fields[k]} · Edited
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}

export function RetentionPreview({ accounts, master }: { accounts: Account[]; master?: string }) {
  const data = useContext(ReviewData);
  const index = data?.retention;
  const sources = accounts.filter((a) => !!a.id);
  if (!sources.length) return null;
  const loaded = sources.filter((a) => index?.records[a.id]);
  const target = sources.find((a) => a.id === master);
  const count = (k: (typeof categories)[number]) =>
    loaded.reduce((n, a) => n + index!.records[a.id][k].length, 0);
  const total = categories.reduce((n, k) => n + count(k), 0);
  return (
    <details className="du-retain">
      <summary>
        Related records · {loaded.length ? total + ' linked items' : 'Details not loaded'}
        {loaded.length > 0 && loaded.length < sources.length ? ' · Partial coverage' : ''}
      </summary>
      {target && (
        <p>
          <b>
            Proposed master · {target.name} ({target.id})
          </b>
        </p>
      )}
      <p>
        Each item stays on its original account. A future master would show the combined history and preserve
        the original IDs, policy references and financial ownership. No records move.
      </p>
      {index && !!loaded.length && (
        <div className="du-muted">
          {index.included ? 'CRM' : 'Protected copy'} · {new Date(index.asOf).toLocaleDateString('en-US')} ·
          Counts cover {loaded.length} of {sources.length} accounts · Summaries only
        </div>
      )}
      {sources.map((a) => (
        <div key={a.id} className="du-retain-source">
          <b>
            {a.name} · {a.id}
          </b>
          <div>{[a.stage, a.source, a.createdAt?.slice(0, 10)].filter(Boolean).join(' · ')}</div>
          {!index?.records[a.id] && <span>Related details not loaded for this account.</span>}
        </div>
      ))}
      {!!loaded.length &&
        (index?.included ?? categories).map((k) => (
          <details key={k} className="du-retain-kind">
            <summary>
              {k} · {count(k)}
            </summary>
            {loaded.map((a) => (
              <div key={a.id}>
                <b>
                  {a.id} · {index!.records[a.id][k].length} retained
                </b>
                {!!index!.records[a.id][k].length && (
                  <ol>
                    {index!.records[a.id][k].map((item, i) => (
                      <li key={i}>{item}</li>
                    ))}
                  </ol>
                )}
              </div>
            ))}
          </details>
        ))}
    </details>
  );
}

export function AddAccount({
  items,
  call,
  onAdded,
  disabled,
}: {
  items: Review[];
  call: Call;
  onAdded: (items: Review[]) => void;
  disabled: boolean;
}) {
  const data = useContext(ReviewData);
  const pickAccount = useDuplicates()?.pickAccount;
  const [lookup, setLookup] = useState('');
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState('');
  const [selected, select] = useState<Account>();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (
    !data ||
    items.some(
      (r) =>
        r.status !== 'Pending' ||
        r.stale ||
        r.unsaved ||
        !r.a.id ||
        r.reason === 'fein' ||
        (!r.manuallyGrouped && ['manual', 'shared'].includes(r.reason)),
    )
  )
    return null;
  if (items.length === 1 && reviewGroups(data.reviews).some((g) => g.some((r) => r.id === items[0].id)))
    return <p className="du-muted">Use Review group to add another account to the full comparison.</p>;
  const exclude = new Set(members(items).map((a) => a.id));
  const results = pickAccount ? [] : additionalAccounts(data.accounts, exclude, query);
  async function lookupAccount(accountId: string) {
    setLookup(accountId);
    select(undefined);
    setNote('');
    setError('');
    if (!accountId) return;
    if (exclude.has(accountId)) {
      setError('This account is already in the review.');
      return;
    }
    setLoading(true);
    try {
      const summary = await call<Summary>({ op: 'summary', queue: false, focus: [accountId] });
      const fresh = summary.accounts.find((a) => a.id === accountId);
      if (!fresh) throw Error('Account unavailable. Choose another record.');
      select(fresh);
    } catch (e) {
      setError((e as Error).message);
      setLookup('');
    } finally {
      setLoading(false);
    }
  }
  async function add() {
    if (!selected || busy || !note.trim()) return;
    setBusy(true);
    setError('');
    try {
      const res = await call<Result>({
        op: 'extend',
        items: items.map(({ id, version }) => ({ id, version })),
        accountId: selected.id,
        accountVersion: selected.version,
        note,
      });
      if (!res.group) throw Error('Reopen the queue to check the comparison.');
      onAdded(res.group);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <details className="du-retain">
      <summary>Add account to review</summary>
      <p>
        Adding an account records new comparisons and opens the expanded group. Finish adding accounts before
        choosing preview values. Unsaved selections reset.
      </p>
      {pickAccount ? (
        <>
          <p>Search all leads and clients by name or exact account ID.</p>
          {pickAccount(lookup, (id) => void lookupAccount(id), busy || loading || disabled)}
          {loading && <p role="status">Loading account…</p>}
        </>
      ) : (
        <>
          <Input
            type="search"
            placeholder="Search by name, address or account ID"
            aria-label="Find account to add"
            disabled={busy}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              select(undefined);
              setNote('');
              setError('');
            }}
          />
          {query.trim() && !results.length && <p>No additional accounts match.</p>}
          {results.some((r) => r.basis === 'Address only') && (
            <p className="du-muted">
              Some results match only on address. Check the insured name before adding another account.
            </p>
          )}
          <div className="du-extend-options">
            {results.map(({ account: a, basis }) => (
              <label key={a.id}>
                <Input
                  type="radio"
                  name="additional-account"
                  disabled={busy}
                  checked={a.id === selected?.id}
                  onChange={() => {
                    select(a);
                    setNote('');
                    setError('');
                  }}
                />
                <span>
                  <strong>{a.name}</strong> · {label(a)} · {a.id} · <b>{basis}</b>
                  {basis === 'Legal name' && (
                    <>
                      <br />
                      {a.legalName}
                    </>
                  )}
                  <br />
                  {locationText(a)}
                  {!a.detailDate ? ' · Identity fields only' : ''}
                </span>
              </label>
            ))}
          </div>
        </>
      )}
      {selected && (
        <>
          <p>
            Selected <strong>{selected.name}</strong> · {selected.id}
            {pickAccount && (
              <>
                {' '}
                · {label(selected)} · {locationText(selected)}
              </>
            )}
          </p>
          <label>
            Reason for adding
            <Textarea
              rows={2}
              value={note}
              disabled={busy}
              maxLength={1000}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
          <Button variant="primary" disabled={busy || disabled || !note.trim()} onClick={add}>
            {busy ? 'Adding…' : 'Add to group'}
          </Button>
        </>
      )}
      {error && (
        <p role="alert" className="du-alert">
          {error}
        </p>
      )}
    </details>
  );
}
