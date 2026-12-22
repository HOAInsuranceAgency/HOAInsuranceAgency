import { useContext, useEffect, useRef, useState } from 'react';
import Modal from '../../components/Modal';
import { Button } from '../../components/ui/Button';
import { Select } from '../../components/ui/Select';
import { label, locationText, type Account, type Match, type Check, type Result } from './model';
import { priorities, reasons } from '../../../../shared/duplicateRules';
import type { Pending } from './warningFlow';
import type { Call } from './model';
import AccountPicker from '../../components/AccountPicker';
import { ReviewData, RetentionPreview } from './ReviewTools';

export type Selection = { draft: Account; hit: Match; compareId?: string; session?: string };
type Actions = {
  call: Call;
  select: (s: Selection) => void;
  feedback: (message: string) => void;
  session?: string;
};
type MatchesProps = Actions & { draft: Account; check: Check; compareId?: string };
function Matches({ call, draft, check, compareId, select, feedback, session }: MatchesProps) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function flag(hit: Match) {
    setBusy(true);
    setError('');
    try {
      const result = await call<Result>({
        op: 'propose',
        token: hit.token,
        draft,
        compareId,
        session,
        note: 'Request to review a restricted record.',
      });
      feedback(result.message);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      {check.matches.map((hit) => (
        <div key={hit.token} className="crm-match">
          <div>
            {hit.record ? (
              <>
                <Button
                  type="button"
                  controlSize="compact"
                  variant="link"
                  onClick={() => select({ hit, draft, compareId, session })}
                  disabled={check.invalid || !draft.name}
                >
                  {hit.record.name}
                </Button>{' '}
                <span className="du-stage">{label(hit.record)}</span>
              </>
            ) : (
              <strong>Restricted record</strong>
            )}
            <div className="crm-match-caption">
              {hit.priority !== 'info' && priorities[hit.priority] + ' · '}
              {reasons[hit.reason]}
              {hit.confirmed && ' · Confirmed by Owner'}
              {hit.alreadyPending ? ' · In Owner review' : ''}
              {hit.conflict ? ' · Different FEINs' : ''}
            </div>
            {hit.record && <div className="crm-match-address">{locationText(hit.record)}</div>}
            <div className="crm-match-address">
              {hit.inquiry && <b>{hit.inquiry} · </b>}
              {hit.basis}
            </div>
          </div>
          {hit.record ? (
            <Button
              type="button"
              controlSize="compact"
              variant="secondary"
              disabled={check.invalid || !draft.name}
              onClick={() => select({ hit, draft, compareId, session })}
            >
              Compare
            </Button>
          ) : (
            <Button
              type="button"
              controlSize="compact"
              disabled={busy || hit.alreadyPending || check.invalid || !draft.name}
              onClick={() => void flag(hit)}
            >
              Flag for Owner
            </Button>
          )}
        </div>
      ))}
      {error && <p role="alert">{error}</p>}
    </>
  );
}
type PanelProps = Actions & {
  hosted?: boolean;
  accounts: Account[];
  draft: Account;
  editing: boolean;
  revision: number;
};
export function CheckPanel({ hosted, accounts, draft, editing, revision, ...actions }: PanelProps) {
  const reviews = useContext(ReviewData)?.reviews ?? [];
  const relatedIds = new Set(
    reviews
      .filter(
        (r) =>
          r.status === 'Related but separate' &&
          r.a.id &&
          r.b.id &&
          (r.a.id === draft.id || r.b.id === draft.id),
      )
      .map((r) => (r.a.id === draft.id ? r.b.id : r.a.id)),
  );
  const related = accounts.filter((a) => relatedIds.has(a.id));
  const [compareId, setCompareId] = useState('');
  const [checked, setChecked] = useState<{ key: string; check: Check }>();
  const [error, setError] = useState('');
  const fallback = useRef(crypto.randomUUID());
  const session = actions.session ?? fallback.current;
  const current = useRef(draft);
  current.current = draft;
  const key = JSON.stringify([
    draft.id,
    draft.version,
    draft.name,
    draft.legalName,
    draft.legalEntityType,
    draft.type,
    draft.address,
    draft.city,
    draft.state,
    draft.zip,
    draft.fein,
    draft.unitCount,
    draft.contactName,
    draft.contactEmail,
    draft.contactPhone,
    draft.currentPolicyExpiration,
    draft.source,
    compareId,
    revision,
  ]);
  const empty = !draft.name && !draft.address && !draft.fein;
  useEffect(() => {
    let active = true;
    setError('');
    if (empty) return;
    const timer = setTimeout(
      () => {
        actions
          .call<Check>({ op: 'check', draft: current.current, session, compareId })
          .then((check) => {
            if (active) setChecked({ key, check });
          })
          .catch((e) => {
            if (active) setError(e.message);
          });
      },
      editing ? 320 : 0,
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [key, empty, editing, compareId, session, actions.call]);
  const check = checked?.key === key ? checked.check : undefined;
  const hard = check?.matches.some((hit) => hit.reason === 'fein');
  const show = check && (!editing || check.changed) && !!check.matches.length;
  const shared = check?.matches.every((hit) => hit.priority === 'info');
  const [first, ...more] = check?.matches ?? [];
  if (editing && !show && !check?.invalid && !error) {
    if (draft.id || empty) return null;
    return (
      <p className="crm-check-status" role="status">
        {check ? 'No matching leads or clients.' : 'Checking leads and clients…'}
      </p>
    );
  }
  return (
    <section className="crm-duplicates crm-check" aria-label="Duplicate check">
      {!editing && !!related.length && (
        <div className="du-note">
          <strong>Related but separate</strong>
          {related.map((a) => (
            <a key={a.id} href={'/accounts/' + a.id} target="_blank" rel="noopener noreferrer">
              {a.name} · {a.id} ↗
            </a>
          ))}
        </div>
      )}
      {error && (
        <p role="alert" className="du-alert">
          {error}
        </p>
      )}
      {check?.invalid && (
        <p className="du-alert" role="alert">
          Enter a nine-digit FEIN, with an optional hyphen after the first two digits.
        </p>
      )}
      {show && (
        <div className={'crm-matches' + (hard ? ' crm-blocked' : shared ? ' crm-shared' : '')}>
          <strong role="status">
            {hard
              ? 'Duplicate FEIN · Save blocked'
              : shared
                ? 'Shared address · No confirmation required'
                : compareId
                  ? 'Compare records'
                  : (first.confirmed ? 'Confirmed duplicate' : priorities[first.priority]) +
                    (editing ? ' · Review before saving' : '')}
          </strong>
          {hard && <p>Saving will flag this FEIN for Owner review. Shared entities require review too.</p>}
          <Matches
            check={compareId ? check : { ...check, matches: [first] }}
            draft={draft}
            compareId={compareId}
            {...actions}
          />
          {!!more.length && !compareId && (
            <details className="crm-more" key={first.token}>
              <summary>
                {more.length} more {more.length === 1 ? 'match' : 'matches'}
              </summary>
              <Matches check={{ ...check, matches: more }} draft={draft} {...actions} />
            </details>
          )}
        </div>
      )}
      {!editing && draft.detailDate && <RetentionPreview accounts={[draft]} />}
      {!editing && (
        <details className="crm-manual">
          <summary>Compare with another lead or client</summary>
          {hosted ? (
            <AccountPicker value={compareId} onChange={setCompareId} disabled={false} />
          ) : (
            <Select
              aria-label="Choose account to compare"
              value={compareId}
              onChange={(event) => setCompareId(event.target.value)}
            >
              <option value="">Choose a record</option>
              {accounts
                .filter((a) => a.id !== draft.id)
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} · {label(a)} · {a.city}
                  </option>
                ))}
            </Select>
          )}
        </details>
      )}
    </section>
  );
}
export function SavePrompt({
  pending,
  finish,
  message,
  ...actions
}: Actions & { pending: Pending; finish: (allow: boolean) => void; message: string }) {
  const { draft, check, message: block } = pending;
  return (
    <Modal
      title={block ? 'Save blocked' : 'Review possible duplicates'}
      className="crm-save-prompt"
      onClose={() => finish(false)}
    >
      <div className="crm-save-body">
        <p className={block ? 'du-alert' : 'du-confirm'} role="alert">
          {block ||
            'A lead or client looks similar to ' +
              draft.name +
              '. Compare the records or confirm that this one should stay separate.'}
        </p>
        {message && (
          <div role="status" className="du-success">
            {message}
          </div>
        )}
        <Matches draft={draft} check={check} session={pending.session} {...actions} />
        <div className="du-actions">
          <Button variant="secondary" type="button" onClick={() => finish(false)}>
            Return to editing
          </Button>
          {!block && (
            <Button variant="primary" type="button" onClick={() => finish(true)}>
              {draft.id ? 'Save separately' : 'Create separate lead'}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}
