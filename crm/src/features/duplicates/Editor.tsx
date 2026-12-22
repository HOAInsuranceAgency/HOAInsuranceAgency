import { useEffect, useState, useRef } from 'react';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { Textarea } from '../../components/ui/Textarea';
import { US_STATES } from '../../../../shared/usStates';
import { priorities, reasons, maskFein } from '../../../../shared/duplicateRules';
import {
  blank,
  fields,
  label,
  locationText,
  type Call,
  type Account,
  type Check,
  type Field,
  type Match,
  type Result,
  type Proposal,
} from './model';
import { Comparison } from './Comparison';

type Props = {
  call: Call;
  accounts: Account[];
  existing?: Account;
  website: boolean;
  examples: Record<string, Partial<Account>>;
  onSaved: (result: Result) => void;
  onRefresh: () => void;
  setDirty: (changed: boolean) => void;
  onCancel?: () => void;
};
const inputs: Field[] = [
  'name',
  'legalName',
  'fein',
  'address',
  'city',
  'state',
  'zip',
  'unitCount',
  'totalInsuredValue',
  'currentAgent',
  'currentPolicyExpiration',
  'contactName',
  'contactEmail',
  'contactPhone',
];
const placeholders: Partial<Record<Field, string>> = {
  name: 'Association or insured name',
  legalName: 'If different from account name',
  fein: 'XX-XXXXXXX',
  address: 'Number and street',
  zip: '02886',
};
const inputTypes: Partial<Record<Field, string>> = {
  contactEmail: 'email',
  currentPolicyExpiration: 'date',
  unitCount: 'number',
  totalInsuredValue: 'number',
};

export function Editor({
  call,
  accounts,
  existing,
  website,
  examples,
  onSaved,
  onRefresh,
  setDirty,
  onCancel,
}: Props) {
  const [draft, setDraft] = useState<Account>(
    () => existing ?? { ...blank(), ...(website ? examples['Both fields'] : {}) },
  );
  const [compareId, setCompareId] = useState('');
  const [active, setActive] = useState<Match>();
  const [busy, setBusy] = useState(false);
  const [check, setCheck] = useState<Check>();
  const [confirmed, setConfirmed] = useState('');
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [message, setMessage] = useState('');
  const [retry, setRetry] = useState(0);
  const [example, setExample] = useState(website ? 'Both fields' : '');
  const requestId = useRef(crypto.randomUUID());
  const waiting = useRef(false);
  const [showAll, setAll] = useState(false);
  const [channel, setChannel] = useState(onCancel ? 'Account list' : 'Account form');
  const [extract, setExtract] = useState(false);
  const [changed, setChanged] = useState(false);
  const checkKey = JSON.stringify([
    draft.name,
    draft.legalName,
    draft.fein,
    draft.type,
    draft.address,
    draft.city,
    draft.state,
    draft.zip,
    draft.unitCount,
    draft.contactName,
    draft.contactEmail,
    draft.contactPhone,
    draft.currentPolicyExpiration,
    draft.source,
    compareId,
  ]);
  const latest = useRef(draft);
  latest.current = draft;
  useEffect(() => {
    if (website) return;
    let live = true;
    setCheck(undefined);
    setLoadError('');
    setConfirmed('');
    const timer = setTimeout(() => {
      call<Check>({ op: 'check', draft: latest.current, compareId, session: requestId.current })
        .then((data) => {
          if (live) setCheck(data);
        })
        .catch((err: Error) => {
          if (live) setLoadError(err.message);
        });
    }, 220);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [call, checkKey, retry, website]);
  function change(patch: Partial<Account>, source = onCancel ? 'Account list' : 'Account form') {
    setDraft((d) => ({ ...d, ...patch }));
    setDirty(true);
    setChanged(true);
    setMessage('');
    setError('');
    setExample('');
    setChannel(source);
  }
  function pick(name: string) {
    if (changed && !example && !window.confirm('Replace the unsaved form with this fictional example?'))
      return;
    change({ ...blank(), ...examples[name] });
    setExample(name);
    setChanged(false);
    setDirty(false);
    setCompareId('');
  }
  const matches = check?.matches ?? [];
  const hard = matches.some((m) => m.reason === 'fein');
  const warn = check?.changed && matches.some((m) => m.reason !== 'shared' && m.reason !== 'manual');
  const mustConfirm = warn && !hard && check?.proof !== confirmed;
  const manual = matches.find((m) => m.record?.id === compareId);
  const ordered = manual ? [manual, ...matches.filter((m) => m !== manual)] : matches;
  const show = showAll ? ordered : ordered.slice(0, 4);
  const canSave = website || (check && !check.invalid && !mustConfirm);
  async function save() {
    if (waiting.current || !canSave) return;
    waiting.current = true;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const collision = matches.find((m) => m.reason === 'fein');
      const r = await call<Result>(
        collision
          ? { op: 'report', draft, token: collision.token }
          : {
              op: website ? 'website' : 'save',
              draft,
              requestId: requestId.current,
              proof: confirmed,
              channel,
            },
      );
      if (r.blocked) {
        setError(r.message);
        setRetry((n) => n + 1);
        onRefresh();
      } else {
        setDirty(false);
        setChanged(false);
        onSaved(r);
      }
    } catch (e) {
      setError((e as Error).message);
      setRetry((n) => n + 1);
    } finally {
      waiting.current = false;
      setBusy(false);
    }
  }
  async function flag(item: Match, plan?: Proposal, note = '') {
    const result = await call<Result>({
      op: 'propose',
      draft,
      token: item.token,
      compareId,
      session: requestId.current,
      plan,
      note,
    });
    setActive(undefined);
    setMessage(result.message);
    setRetry((n) => n + 1);
    onRefresh();
  }
  function field(k: Field) {
    return (
      <label key={k} className={'du-field du-' + k}>
        <span>
          {fields[k]}
          {k === 'name' ? ' *' : ''}
        </span>
        {k === 'state' ? (
          <Select value={draft.state} onChange={(e) => change({ state: e.target.value })}>
            <option value="">Select</option>
            {US_STATES.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </Select>
        ) : (
          <Input
            type={inputTypes[k] ?? 'text'}
            value={draft[k]}
            autoComplete="off"
            placeholder={placeholders[k]}
            required={k === 'name'}
            min={inputTypes[k] === 'number' ? 0 : undefined}
            step={k === 'totalInsuredValue' ? '0.01' : undefined}
            maxLength={k === 'name' ? 200 : 500}
            aria-invalid={k === 'fein' ? !!check?.invalid || hard : undefined}
            onChange={(e) => change({ [k]: e.target.value })}
          />
        )}
        {k === 'fein' && check?.invalid && (
          <small className="du-error">Enter nine digits, with or without a hyphen.</small>
        )}
      </label>
    );
  }
  return (
    <>
      <div className="du-title">
        <div>
          <h1>{existing ? existing.name : website ? 'Website inquiry' : 'New lead'}</h1>
          <p>
            {existing
              ? label(existing) + ' · ' + existing.producer + ' · ' + existing.source
              : website
                ? 'Simulate a new inquiry with the usual assignment and follow-up. No messages leave this preview.'
                : 'Check for an existing lead or client before creating a new account.'}
          </p>
        </div>
        {onCancel ? (
          <Button onClick={onCancel} disabled={busy}>
            Cancel edit
          </Button>
        ) : (
          existing && <a href={'#/' + (existing.stage === 'LEAD' ? 'leads' : 'clients')}>← Back to list</a>
        )}
      </div>
      {!existing && (
        <div className="du-samples">
          <b>Try an example</b>
          {Object.keys(examples)
            .filter((n) => !website || n !== 'FEIN conflict')
            .map((n) => (
              <Button
                controlSize="compact"
                variant={example === n ? 'primary' : 'secondary'}
                key={n}
                onClick={() => pick(n)}
              >
                {n}
              </Button>
            ))}
          <Button controlSize="compact" variant="link" onClick={() => pick('')}>
            Clear form
          </Button>
        </div>
      )}
      <div className="du-editor">
        <form
          className="du-card"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <fieldset disabled={busy} className="du-section">
            <h2>Account details</h2>
            <div className="du-grid">
              {field('name')}
              <label className="du-field">
                <span>Account type</span>
                <Select
                  disabled={!!existing}
                  value={draft.type}
                  onChange={(e) => change({ type: e.target.value as Account['type'] })}
                >
                  <option value="ASSOCIATION">Association</option>
                  <option value="PERSONAL">Personal / HO-6</option>
                  <option value="COMMERCIAL_OTHER">Other commercial</option>
                </Select>
              </label>
              {!website && (
                <>
                  {field('legalName')}
                  {field('fein')}
                  <label className="du-field">
                    <span>Lead source</span>
                    <Select
                      disabled={!!existing}
                      value={draft.source}
                      onChange={(e) => change({ source: e.target.value })}
                    >
                      {[
                        ...new Set([
                          'Phone',
                          'Email',
                          'Property manager',
                          'Organic website',
                          'Google ad',
                          'Meta ad',
                          draft.source,
                        ]),
                      ].map((n) => (
                        <option key={n}>{n}</option>
                      ))}
                    </Select>
                  </label>
                </>
              )}
            </div>
          </fieldset>
          <fieldset disabled={busy} className="du-section">
            <div className="du-toolbar">
              <h2>Property address</h2>
              {existing && (
                <Button
                  type="button"
                  variant="link"
                  controlSize="compact"
                  onClick={() => setExtract(!extract)}
                >
                  Review extracted address
                </Button>
              )}
            </div>
            {extract && (
              <div className="du-note">
                Sample document · 125 Maple Street, Warwick, RI 02886
                <Button
                  type="button"
                  controlSize="compact"
                  onClick={() => {
                    change(
                      { address: '125 Maple Street', city: 'Warwick', state: 'RI', zip: '02886' },
                      'Document extraction',
                    );
                    setExtract(false);
                  }}
                >
                  Use address
                </Button>
              </div>
            )}
            <div className="du-grid du-location">{inputs.slice(3, 7).map(field)}</div>
          </fieldset>
          <details className="du-section">
            <summary>Coverage, contact and notes</summary>
            <div className="du-grid">
              {inputs.slice(7).map(field)}
              <label className="du-field du-address">
                Notes
                <Textarea
                  value={draft.notes}
                  onChange={(e) => change({ notes: e.target.value })}
                  maxLength={10000}
                />
              </label>
            </div>
          </details>
          <div className="du-save">
            {mustConfirm && (
              <label className="du-confirm">
                <Input type="checkbox" checked={false} onChange={() => setConfirmed(check?.proof ?? '')} /> I
                reviewed the matches and want to keep this account separate.
              </label>
            )}
            {warn && !hard && !mustConfirm && (
              <label className="du-confirm">
                <Input type="checkbox" checked onChange={() => setConfirmed('')} /> Keep this account
                separate.
              </label>
            )}
            {error && (
              <p role="alert" className="du-alert">
                {error}
              </p>
            )}
            <div className="du-toolbar">
              <span className="du-muted">
                {website
                  ? 'Fictional submission'
                  : hard
                    ? 'FEIN conflict · saving blocked'
                    : existing
                      ? 'Changes are checked again on save.'
                      : 'Only the account name is required.'}
              </span>
              <Button
                type="submit"
                variant="primary"
                disabled={busy || !canSave || !draft.name.trim() || (!!existing && !changed)}
              >
                {busy
                  ? 'Checking…'
                  : website
                    ? 'Submit test inquiry'
                    : hard
                      ? 'Send conflict to Owner'
                      : existing
                        ? 'Save changes'
                        : warn
                          ? 'Create separately'
                          : 'Create lead'}
              </Button>
            </div>
          </div>
        </form>
        <aside className="du-aside">
          <section className="du-card du-check" aria-label="Duplicate check">
            <div className="du-toolbar">
              <h2>Duplicate check</h2>
              <span className={'du-badge ' + (hard ? 'red' : matches.length ? 'amber' : 'blue')}>
                {website ? 'Internal' : check ? matches.length + ' found' : 'Checking'}
              </span>
            </div>
            {website ? (
              <p>
                Staff will see possible matches after submission. No existing account details would appear on
                the public form.
              </p>
            ) : loadError ? (
              <div className="du-alert" role="alert">
                Check unavailable. {loadError} <Button onClick={() => setRetry((n) => n + 1)}>Retry</Button>
              </div>
            ) : (
              <div aria-live="polite">
                {message && (
                  <div className="du-success" role="status">
                    {message}
                  </div>
                )}
                {hard && (
                  <div className="du-alert" role="alert">
                    <strong>FEIN already assigned</strong>
                    <div>Correct the number or send it for Owner review. A second account cannot use it.</div>
                  </div>
                )}
                {check && !hard && !!matches.length && (
                  <p className="du-warning">
                    {matches.every((m) => m.reason === 'shared')
                      ? 'Shared address. No confirmation required.'
                      : 'Review the suggested records before continuing.'}
                  </p>
                )}
                {check && !matches.length && (
                  <div className="du-empty">
                    {draft.name || draft.fein || draft.address ? (
                      <>
                        <strong>No matches found</strong>Checking leads and clients as you type.
                      </>
                    ) : (
                      <>
                        <strong>Start with a name or address</strong>Similar names and addresses trigger a
                        warning. A matching FEIN blocks the save.
                      </>
                    )}
                  </div>
                )}
                {show.map((item) => (
                  <article key={item.token} className="du-match">
                    <div className={'du-reason ' + (item.reason === 'fein' ? 'du-error' : '')}>
                      {item.priority !== 'info' && priorities[item.priority] + ' · '}
                      {reasons[item.reason]}
                      {item.confirmed && ' · Confirmed by Owner'}
                      {item.alreadyPending ? ' · In review' : ''}
                    </div>
                    <p>{item.basis}</p>
                    {item.record ? (
                      <>
                        <Button
                          variant="link"
                          className="ui-button--inline"
                          controlSize="compact"
                          disabled={!draft.name.trim() || check?.invalid}
                          onClick={() => setActive(item)}
                        >
                          {item.record.name}
                        </Button>
                        <div>{locationText(item.record)}</div>
                        <div className="du-assigned">
                          <span className={'du-stage ' + item.record.stage}>{label(item.record)}</span>
                          {item.record.producer}
                        </div>
                        {item.conflict && (
                          <p className="du-error">FEINs differ. Verify the legal entities.</p>
                        )}
                        <div className="du-toolbar">
                          <Button
                            controlSize="compact"
                            disabled={!draft.name.trim() || check?.invalid}
                            onClick={() => setActive(item)}
                          >
                            Compare records
                          </Button>
                          <a href={'#/accounts/' + item.record.id} target="_blank" rel="noopener noreferrer">
                            Open ↗
                          </a>
                        </div>
                      </>
                    ) : (
                      <>
                        <p>A restricted record requires Owner review.</p>
                        <Button
                          disabled={item.alreadyPending || !draft.name.trim()}
                          onClick={() => flag(item).catch((e) => setError(e.message))}
                        >
                          Notify Owner
                        </Button>
                      </>
                    )}
                  </article>
                ))}
                {ordered.length > 4 && (
                  <Button variant="link" onClick={() => setAll(!showAll)}>
                    {showAll ? 'Show fewer' : 'See all matches'}
                  </Button>
                )}
              </div>
            )}
            {!website && existing && (
              <label className="du-field du-manual">
                Compare another record
                <Select value={compareId} onChange={(e) => setCompareId(e.target.value)}>
                  <option value="">Select a lead or client</option>
                  {accounts
                    .filter((a) => a.id !== draft.id)
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} · {label(a)}
                      </option>
                    ))}
                </Select>
              </label>
            )}
          </section>
          {existing?.related && (
            <div className="du-card du-check">
              <h2>Linked records</h2>
              <p>{existing.related}</p>
            </div>
          )}
          {!existing &&
            !website &&
            accounts.some((a) => a.id === 'client-101' && a.fein === maskFein('012345678')) && (
              <section className="du-sample-record">
                <b>Fictional client for testing</b>
                <strong>Quill’s Reach HOA</strong>
                <div>125 Maple Street, Warwick, RI 02886</div>
                <div>
                  Test FEIN <b>01-2345678</b>
                </div>
              </section>
            )}
        </aside>
      </div>
      {active?.record && (
        <Comparison
          reason={active.reason}
          rating={active}
          conflict={active.conflict}
          pair={{
            a: {
              ...draft,
              fein: existing?.fein && draft.fein === existing.fein ? existing.fein : maskFein(draft.fein),
            },
            b: active.record,
          }}
          onClose={() => setActive(undefined)}
          submit={planAndNote}
        />
      )}
    </>
  );
  async function planAndNote(plan: Proposal, note: string) {
    if (active) await flag(active, plan, note);
  }
}
