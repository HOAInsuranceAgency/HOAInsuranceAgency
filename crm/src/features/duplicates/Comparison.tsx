import { useState, type ReactNode } from 'react';
import { confirmationBlock, conflictMessage, reviewLabel } from './safeguards';
import { ProposalEdits, RetentionPreview, withoutEdit } from './ReviewTools';
import { OwnerChecks, reviewChange } from './OwnerChecks';
import { dueLabel, today } from './groups';
import { useDuplicates } from './integration';
import Modal from '../../components/Modal';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Textarea } from '../../components/ui/Textarea';
import { Select } from '../../components/ui/Select';
import { priorities, reasons, type Reason, type Rating } from '../../../../shared/duplicateRules';
import {
  fields,
  keys,
  label,
  locationText,
  display,
  chooseAll,
  defaultProposal,
  preview,
  decisionOptions,
  type Decision,
  type Pair,
  type Proposal,
  type Review,
  type Side,
  type Account,
} from './model';

export function RecordSummary({ record }: { record: Account }) {
  const integrated = useDuplicates();
  return (
    <div className="du-record">
      <span className={'du-stage ' + record.stage}>{label(record)}</span>
      {record.id && <span> · {record.id}</span>}
      {record.id && (
        <a
          href={(integrated ? '/accounts/' : '#/accounts/') + record.id}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={'Open ' + record.name + ' in new tab'}
        >
          Open ↗
        </a>
      )}
      <strong>{record.name || 'Untitled lead'}</strong>
      {record.legalName && record.legalName !== record.name && <div>Insured · {record.legalName}</div>}
      {record.source === 'website-contact' && !record.legalName && (
        <div>Contact form · Insured unverified</div>
      )}
      <div>{locationText(record) || 'No property address'}</div>
      <div>{[record.producer, record.source].filter(Boolean).join(' · ')}</div>
      {record.related && <div className="du-related">{record.related}</div>}
    </div>
  );
}

type Props = {
  pair: Pair;
  reason: Reason;
  conflict: boolean;
  review?: Review;
  extend?: ReactNode;
  rating?: Rating;
  onClose: () => void;
  submit: (plan: Proposal, note: string, status: Decision | 'Save draft', followUp?: string) => Promise<void>;
};

export function Comparison({ pair, reason, conflict, review, rating, extend, onClose, submit }: Props) {
  const [plan, setPlan] = useState(() => {
    const initial = review?.draft?.plan ?? review?.plan ?? defaultProposal(pair);
    return { ...initial, choices: { ...initial.choices, fein: initial.master } };
  });
  const [diff, setDiff] = useState(true);
  const [note, setNote] = useState(review?.draft?.note ?? review?.investigation?.note ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const readOnly = !!review && review.status !== 'Pending';
  const options = decisionOptions(!!review?.stale, conflict, reason).filter(
    (d) => d !== 'Confirmed duplicate' || (!conflict && !review?.changedFein),
  );
  const [status, setStatus] = useState<Decision | ''>(options.length === 1 ? options[0] : '');
  const [date, setDate] = useState(review?.draft?.followUp ?? review?.investigation?.date ?? '');
  const investigating = status === 'Needs investigation';
  const inquiry = rating?.inquiry ?? review?.inquiry;
  const priority = rating?.priority ?? review?.priority;
  const basis = rating?.basis ?? review?.basis;
  const selected = preview(pair, plan);
  const canDraft = !!review && !readOnly && !review.stale;
  const blocked =
    review && !readOnly
      ? status === 'Confirmed duplicate'
        ? confirmationBlock(
            [pair.a, pair.b],
            pair[plan.master].id,
            selected,
            plan.checks,
            review.links,
            review.savedA,
          )
        : ['Related but separate', 'False positive', 'Shared entity'].includes(status)
          ? conflictMessage(review.links, '', true)
          : ''
      : '';
  const shown = keys.filter((key) => !diff || pair.a[key] !== pair.b[key] || plan.edits?.[key] !== undefined);
  const sideNames = { a: 'A', b: 'B' };
  const sides: Side[] = ['a', 'b'];
  async function send(draft = false) {
    if (busy || readOnly || (!draft && review && (!status || blocked))) return;
    setBusy(true);
    setError('');
    try {
      await submit(
        plan,
        note,
        draft ? 'Save draft' : status || options[0],
        investigating || draft ? date : undefined,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not submit. Try again.');
      setBusy(false);
    }
  }
  return (
    <Modal
      title={review ? 'Owner review · ' + review.id.slice(0, 8) : 'Compare records'}
      onClose={() => {
        if (!busy) onClose();
      }}
      className="du-comparison"
    >
      <div className="du-comparison-content">
        <div className="du-scroll">
          <div className="du-facts">
            <strong>
              {priority && priority !== 'info' ? priorities[priority] + ' · ' : ''}
              {reasons[reason]}
            </strong>
            <span>
              {review
                ? 'Submitted by ' + review.submittedBy
                : pair.a.id
                  ? 'Choose a master, then select the values to keep.'
                  : 'The saved account keeps its ID. Choose the draft values to recommend.'}
            </span>
          </div>
          {basis && (
            <div className="du-note">
              {inquiry && <b>{inquiry}</b>}
              {basis}
            </div>
          )}
          {review?.investigation && (
            <div className="du-warning">
              <b>{readOnly ? 'Previous investigation' : dueLabel(review.investigation.date)}</b>
              <div>
                {review.investigation.by} · {review.investigation.note}
              </div>
            </div>
          )}
          {(review?.note || review?.response) && (
            <div className="du-note">
              {review.note && <div>{review.note}</div>}
              {review.response && (
                <div>
                  <b>{review.decidedBy}</b> · {review.response}
                </div>
              )}
            </div>
          )}
          {review?.reopened && <div className="du-note">Reopened · {review.reopened.note}</div>}
          {review?.draft && (
            <div className="du-note">
              Review draft restored · {new Date(review.draft.savedAt).toLocaleString()}
            </div>
          )}
          {review?.groupDraft && (
            <div className="du-warning">
              A group draft is saved. Open Review group for its master and field choices. Deciding individual
              pairs changes the group.
            </div>
          )}
          {!!review?.links?.related.length && (
            <p className="du-note">Related but separate · {review.links.related.join(', ')}</p>
          )}
          {!!review?.links?.masters.length && !readOnly && (
            <p className="du-note">Previously confirmed master · {review.links.masters.join(', ')}</p>
          )}
          {review?.changedFein && (
            <div className="du-alert">
              Rejected FEIN edit. Record A shows the original saved FEIN. Resolve the change before
              confirming.
            </div>
          )}
          {review?.unsaved && (
            <p className="du-note">
              Record A includes proposed edits. Open the saved record to see its current values.
            </p>
          )}
          {review?.stale && (
            <p className="du-alert">
              A record changed after this request. These are the original values. Decline it and request a
              fresh comparison before approval.
            </p>
          )}
          {conflict && (
            <p className="du-alert">
              Different FEINs. An Owner needs to resolve the legal entities before approving this proposal.
            </p>
          )}
          {reason === 'fein' && (
            <p className="du-alert">
              This FEIN belongs to an existing account. Review whether the properties share a legal entity. No
              second FEIN will be saved.
            </p>
          )}
          {reason === 'shared' && !basis && (
            <p className="du-note">
              Several insureds may share a building. Verify the insured before recommending a master.
            </p>
          )}
          {extend}
          <div className="du-sides">
            {sides.map((s) => (
              <section key={s} className={'du-side ' + (plan.master === s ? 'du-master' : '')}>
                <label className="du-master-select">
                  <Input
                    type="radio"
                    name="master"
                    checked={plan.master === s}
                    disabled={!pair[s].id || readOnly || busy}
                    onChange={() =>
                      setPlan(reviewChange(plan, { master: s, choices: { ...plan.choices, fein: s } }))
                    }
                  />
                  {sideNames[s]} · {pair[s].id ? 'Master record' : 'Unsaved draft'}
                </label>
                <RecordSummary record={pair[s]} />
              </section>
            ))}
          </div>
          <OwnerChecks
            accounts={[pair.a, pair.b]}
            plan={plan}
            values={selected}
            saved={review?.evidence}
            showReadiness={!!review}
            original={review?.savedA}
            stale={review?.stale}
            change={canDraft ? (value: Proposal) => setPlan(value) : undefined}
            disabled={busy}
          />
          <RetentionPreview accounts={[pair.a, pair.b]} master={pair[plan.master].id} />
          {canDraft && (
            <ProposalEdits
              values={selected}
              edits={plan.edits}
              disabled={busy}
              change={(edits) => setPlan(reviewChange(plan, { edits }))}
            />
          )}
          <div className="du-toolbar">
            <label>
              <Input type="checkbox" checked={diff} onChange={(e) => setDiff(e.target.checked)} /> Differences
              only
            </label>
            {!readOnly && (
              <div className="du-actions">
                {sides.map((s) => (
                  <Button
                    key={s}
                    controlSize="compact"
                    disabled={busy}
                    onClick={() =>
                      setPlan({
                        master: plan.master,
                        choices: chooseAll(pair, s, plan.master),
                        checks: plan.checks ? { documents: plan.checks.documents } : undefined,
                      })
                    }
                  >
                    Use all from {sideNames[s]}
                  </Button>
                ))}
              </div>
            )}
          </div>
          <div className="du-choices">
            <div className="du-choice du-heading">
              <span>Field</span>
              <span>Record A</span>
              <span>Record B</span>
              <span>Final preview</span>
            </div>
            {shown.map((key) => (
              <div className="du-choice" role="group" aria-label={fields[key]} key={key}>
                <strong>{fields[key]}</strong>
                {sides.map((s) => (
                  <label
                    key={s}
                    className={plan.edits?.[key] === undefined && plan.choices[key] === s ? 'du-picked' : ''}
                  >
                    <Input
                      type="radio"
                      name={'pick-' + key}
                      checked={plan.edits?.[key] === undefined && plan.choices[key] === s}
                      aria-label={fields[key] + ' from ' + sideNames[s]}
                      disabled={key === 'fein' || busy || readOnly || !pair[s][key]}
                      onChange={() =>
                        setPlan(
                          reviewChange(plan, {
                            edits: withoutEdit(plan.edits, key),
                            choices: { ...plan.choices, [key]: s },
                          }),
                        )
                      }
                    />
                    <span>{display(key, pair[s][key])}</span>
                  </label>
                ))}
                <span className="du-value">
                  {plan.edits?.[key] !== undefined && <b>Edited · </b>}
                  {display(key, selected[key])}
                </span>
              </div>
            ))}
            {!shown.length && (
              <p className="du-muted">
                All editable values match. Clear “Differences only” to see every field.
              </p>
            )}
          </div>
          <p className="du-muted">
            FEIN always stays with the master. Blank values cannot clear saved details. Policies, contacts,
            documents, payments, original lead source and producer credit stay with their accounts.
          </p>
        </div>
        <footer className="du-dialog-footer">
          {blocked && (
            <div className="du-alert" role="alert">
              {blocked}
            </div>
          )}
          {error && (
            <div role="alert" className="du-alert">
              {error}
            </div>
          )}
          {!readOnly && (
            <div className="du-form-line">
              {review && (
                <label>
                  Owner decision
                  <Select
                    aria-label="Owner decision"
                    value={status}
                    onChange={(e) => setStatus(e.target.value as Decision)}
                  >
                    <option value="" disabled>
                      Choose a decision
                    </option>
                    {options.map((d) => (
                      <option key={d}>{d}</option>
                    ))}
                  </Select>
                </label>
              )}
              {canDraft && (
                <label>
                  Follow-up date
                  <Input
                    type="date"
                    required={investigating}
                    min={today()}
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                  />
                </label>
              )}
              <label>
                {review ? 'Decision note' : 'Note for Owner'}
                <Textarea
                  rows={1}
                  maxLength={1000}
                  placeholder={review ? 'Reason required' : 'Optional context'}
                  required={!!review}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              </label>
            </div>
          )}
          <div className="du-toolbar">
            <span className="du-muted">
              {readOnly
                ? (review ? reviewLabel(review) : '') + ' · '
                : investigating
                  ? 'Keeps this review open and flags the follow-up in the queue. '
                  : status === 'Related but separate' || status === 'False positive'
                    ? 'Hides repeat warnings for this pair until matching details change. '
                    : status === 'Confirmed duplicate'
                      ? 'Records the proposed master and field choices. '
                      : 'Preview only. '}
              Merging is disabled.
            </span>
            <div className="du-actions">
              {canDraft && (
                <Button disabled={busy} onClick={() => send(true)}>
                  Save review draft
                </Button>
              )}
              {review && (
                <Button disabled title="Execution is disabled in this build">
                  Merge records
                </Button>
              )}
              {!readOnly && (
                <Button
                  variant="primary"
                  disabled={
                    busy ||
                    !!blocked ||
                    (!!review && (!status || !note.trim())) ||
                    (investigating && date < today())
                  }
                  onClick={() => send()}
                >
                  {busy
                    ? 'Recording…'
                    : !review
                      ? 'Submit for Owner review'
                      : investigating
                        ? 'Schedule follow-up'
                        : 'Record decision'}
                </Button>
              )}
            </div>
          </div>
        </footer>
      </div>
    </Modal>
  );
}
