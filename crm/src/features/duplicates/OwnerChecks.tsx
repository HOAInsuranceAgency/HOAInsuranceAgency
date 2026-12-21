import { useContext } from 'react';
import { checklist, gates, identityWarnings, readiness } from './safeguards';
import { Textarea } from '../../components/ui/Textarea';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { ReviewData } from './ReviewTools';
import {
  display,
  preview,
  type Review,
  type Account,
  type GroupPlan,
  type Proposal,
  type Values,
} from './model';
import { members, selectSources, groupPreview } from './groups';
import { masterRecommendation } from './master';
import {
  contactFields,
  reviewEvidence,
  reviewSources,
  type ReviewEvidence,
  type ReviewChoices,
  type Handling,
  type FileHandling,
} from './reviewEvidence';

type Plan = GroupPlan | Proposal;
const dispositions = {
  primary: 'Primary contact',
  review: 'Needs review',
  same: 'Same person · keep aliases',
  separate: 'Keep as separate contact',
};
const fileLabels = {
  unverified: 'Awaiting comparison',
  possible: 'Possible copies · keep all',
  distinct: 'Treat as separate · keep all',
};
const ref = (id: string) => (id === 'draft' ? 'Draft' : id.replace(/^local-/, '#'));
export function ReviewHighlights({ items }: { items: Review[] }) {
  const retention = useContext(ReviewData)?.retention;
  const accounts = members(items),
    first = items[0],
    best = masterRecommendation(accounts);
  if (!first || !best || items.some((r) => r.stale || r.unsaved || r.status !== 'Pending')) return null;
  const plan: Plan =
    items.length === 1
      ? first.plan
      : {
          master: best.id,
          choices: selectSources(
            accounts,
            accounts.find((a) => a.id === best.id)!,
          ),
        };
  const values = items.length === 1 ? preview(first, first.plan) : groupPreview(accounts, plan);
  const data = reviewEvidence({
    accounts,
    retention,
    values,
    sources: reviewSources(accounts, plan.choices, plan.edits),
  });
  const labels = ['Suggested ' + ref(best.id)];
  if (data.flags.length)
    labels.push(data.flags.length + ' field ' + (data.flags.length === 1 ? 'check' : 'checks'));
  if (data.files.length)
    labels.push(data.files.length + ' possible document ' + (data.files.length === 1 ? 'match' : 'matches'));
  return <div className="du-review-highlights">{labels.join(' · ')}</div>;
}
const contactLine = (v: Partial<Values>) =>
  [v.contactName, v.contactType, v.contactEmail, v.contactPhone].filter(Boolean).join(' · ');
export function reviewChange<T extends Plan>(plan: T, next: Partial<T>): T {
  const copy = { ...plan, ...next };
  if (!plan.checks) return copy;
  const reset = !!next.choices && next.choices.contactName !== plan.choices.contactName;
  copy.checks = {
    ...plan.checks,
    reviewed: [],
    verified: [],
    ...(reset ? { people: undefined, alternateEmail: undefined } : {}),
  };
  return copy;
}
export function OwnerChecks<T extends Plan>({
  accounts,
  values,
  plan,
  change,
  disabled,
  saved,
  original,
  showReadiness,
  stale,
}: {
  accounts: Account[];
  values: Values;
  plan: T;
  change?: (plan: T) => void;
  disabled?: boolean;
  saved?: ReviewEvidence;
  original?: Account;
  showReadiness?: boolean;
  stale?: boolean;
}) {
  const retention = useContext(ReviewData)?.retention;
  const checks = plan.checks ?? {};
  const evidence =
    saved ??
    reviewEvidence({
      accounts,
      values,
      retention,
      checks,
      sources: reviewSources(accounts, plan.choices, plan.edits),
    });
  function update(next: ReviewChoices) {
    const verified = checks.verified?.filter(
      (g) =>
        !(next.people && g === 'contacts') &&
        !(next.documents && g === 'documents') &&
        !(next.reviewed && g === 'fields') &&
        !(next.alternateEmail !== undefined && g === 'contacts'),
    );
    change?.({ ...plan, checks: { ...checks, verified, ...next } });
  }
  function primary(id: string) {
    const i = accounts.findIndex((a) => (a.id || 'draft') === id);
    if (i < 0) return;
    const source = accounts[i],
      choices = { ...plan.choices },
      edits = { ...plan.edits };
    for (const field of contactFields) {
      if (source[field]) choices[field] = accounts.length === 2 ? (i ? 'b' : 'a') : id;
      delete edits[field];
    }
    const people: Record<string, Handling> = {};
    for (const k of contactFields) {
      const other =
        accounts.length === 2
          ? accounts[choices[k] === 'a' ? 0 : 1]
          : accounts.find((a) => a.id === choices[k]);
      if (other && other !== source && other[k]) people[other.id || 'draft'] = 'review';
    }
    change?.({
      ...plan,
      choices,
      edits: Object.keys(edits).length ? edits : undefined,
      checks: { documents: checks.documents, people },
    });
  }
  const warnings = identityWarnings(original ? [...accounts, original] : accounts, values);
  const { open, reasons } = readiness(evidence, checks, stale);
  return (
    <>
      {showReadiness && (
        <section className="du-gates" aria-label="Readiness checklist">
          <strong>
            {open.length ? open.length + ' checks outstanding' : 'All seven checks complete'} · Merging
            disabled
          </strong>
          <p>
            Confirm identity separately from readiness. Unfinished checks keep confirmed cases in Corrections.
          </p>
          {!!warnings.length && (
            <div className="du-warning">
              <b>{warnings.join(' ')}</b> Verify the legal entity before confirming, or keep the accounts
              separate.
              <div>
                {accounts
                  .map((a) =>
                    [a.id || 'Draft', a.type, a.legalEntityType, a.legalName || a.name]
                      .filter(Boolean)
                      .join(' · '),
                  )
                  .join(' / ')}
              </div>
            </div>
          )}
          <div className="du-gate-grid">
            {gates.map((g) => {
              const done = checks.verified?.includes(g) && !reasons[g];
              return (
                <div key={g}>
                  <label>
                    <Input
                      type="checkbox"
                      disabled={!change || disabled || !!reasons[g]}
                      checked={!!done}
                      onChange={(e) =>
                        update({
                          verified: e.target.checked
                            ? [...(checks.verified ?? []), g]
                            : (checks.verified ?? []).filter((x) => x !== g),
                        })
                      }
                    />
                    {checklist[g]}
                  </label>
                  {reasons[g] && <small>{reasons[g]}</small>}
                </div>
              );
            })}
          </div>
          {(warnings.length > 0 || checks.identityNote) && (
            <label>
              Legal identity evidence
              <Textarea
                rows={2}
                maxLength={1000}
                disabled={!change || disabled}
                value={checks.identityNote ?? ''}
                placeholder="How did you verify the named insured? Omit tax numbers."
                onChange={(e) => update({ identityNote: e.target.value })}
              />
            </label>
          )}
        </section>
      )}
      <EvidencePanel
        evidence={evidence}
        values={values}
        checks={checks}
        disabled={disabled}
        update={change ? update : undefined}
        primary={primary}
        useDate={(date) =>
          change?.({
            ...plan,
            edits: { ...plan.edits, currentPolicyExpiration: date },
            checks: {
              ...checks,
              reviewed: [],
              verified: checks.verified?.filter((g) => g !== 'policies' && g !== 'fields'),
            },
          })
        }
      />
    </>
  );
}

export function EvidencePanel({
  evidence,
  values,
  checks = {},
  update,
  disabled,
  primary,
  useDate,
}: {
  evidence: ReviewEvidence;
  values: Values;
  checks?: ReviewChoices;
  update?: (choices: ReviewChoices) => void;
  disabled?: boolean;
  primary?: (id: string) => void;
  useDate?: (value: string) => void;
}) {
  const { recommendation: best, people, flags, files, loaded, total } = evidence;
  const open = flags.filter((f) => !f.reviewed).length;
  return (
    <section className="du-checks" aria-label="Review checks">
      {!!people.sourceOnly?.length && (
        <div className="du-warning">
          {people.sourceOnly.join(', ')} kept on the original contact only. Use Reconcile contacts to confirm
          whether this is the same person.
        </div>
      )}
      {best && (
        <div className="du-recommend">
          <strong>
            Suggested master · {ref(best.id)} · {best.name}
          </strong>
          <div>
            {best.reasons.join(' · ')}
            {best.tied ? ' · Equal evidence, ordered by ID' : ''}
          </div>
          <small>Use this starting point only if the accounts represent the same insured.</small>
        </div>
      )}
      {flags.length > 0 && (
        <details className="du-check-block du-check-warning" open>
          <summary>Field conflicts · {open} to review</summary>
          <div className="du-check-body">
            <p>
              Confirming a duplicate leaves unchecked fields flagged in the decision. Verify each source
              before marking it reviewed. Editing field values resets those checkmarks.
            </p>
            {flags.map((f) => (
              <div key={f.id} className="du-check-row">
                <strong>{f.title}</strong>
                <div>{f.message}</div>
                {f.field && <div className="du-proposed">Proposed · {display(f.field, values[f.field])}</div>}
                <div className="du-actions">
                  {f.suggestedDate && update && values.currentPolicyExpiration !== f.suggestedDate && (
                    <Button
                      disabled={disabled}
                      controlSize="compact"
                      onClick={() => useDate?.(f.suggestedDate!)}
                    >
                      Use policy date
                    </Button>
                  )}
                  {update ? (
                    <label>
                      <Input
                        type="checkbox"
                        aria-label={'Reviewed · ' + f.title}
                        checked={f.reviewed}
                        disabled={disabled}
                        onChange={(e) =>
                          update({
                            reviewed: e.target.checked
                              ? [...(checks.reviewed ?? []), f.id]
                              : checks.reviewed?.filter((id) => id !== f.id),
                          })
                        }
                      />{' '}
                      Reviewed
                    </label>
                  ) : (
                    <b>{f.reviewed ? 'Reviewed' : 'Needs verification'}</b>
                  )}
                </div>
              </div>
            ))}
          </div>
        </details>
      )}
      {people.rows.length > 0 && (
        <details className="du-check-block">
          <summary>
            Reconcile contacts · {people.rows.length} source{' '}
            {people.rows.length === 1 ? 'contact' : 'contacts'}
            {people.rows.some((r) => r.handling === 'review') ? ' · Check identity' : ''}
          </summary>
          <div className="du-check-body">
            <p>
              Keep one primary contact. Select Same person to retain alternate names, emails and phones.
              Separate contacts keep their own details. All original records stay intact.
            </p>
            <div className="du-proposed">
              <strong>Proposed primary</strong>
              <div>{contactLine(values) || 'No contact selected'}</div>
              {!!people.otherEmails.length && <div>Alternate emails · {people.otherEmails.join(' · ')}</div>}
              {!!people.otherPhones.length && <div>Alternate phones · {people.otherPhones.join(' · ')}</div>}
              {!!people.otherNames.length && <div>Other names · {people.otherNames.join(' · ')}</div>}
            </div>
            {people.rows.map((r) => (
              <div key={r.key} className="du-check-row">
                <b>
                  {ref(r.account)} · {r.contactName || 'Unnamed contact'}
                  {r.historical ? ' · Linked details' : ''}
                </b>
                <div>{[r.contactType, r.contactEmail, r.contactPhone].filter(Boolean).join(' · ')}</div>
                {r.handling === 'primary' || !update ? (
                  <strong>{dispositions[r.handling]}</strong>
                ) : (
                  <div className="du-actions">
                    <Select
                      disabled={disabled}
                      aria-label={'Contact handling ' + r.key}
                      value={r.handling}
                      onChange={(e) =>
                        update({
                          people: { ...checks.people, [r.key]: e.target.value as Handling },
                          reviewed: [],
                        })
                      }
                    >
                      {(['review', 'same', 'separate'] as const).map((k) => (
                        <option key={k} value={k}>
                          {dispositions[k]}
                        </option>
                      ))}
                    </Select>
                    {!r.historical && !!r.contactName && (
                      <Button controlSize="compact" disabled={disabled} onClick={() => primary?.(r.account)}>
                        Use as primary
                      </Button>
                    )}
                  </div>
                )}
              </div>
            ))}
            {update && (
              <>
                <label>
                  Additional email (optional)
                  <Input
                    type="email"
                    maxLength={254}
                    disabled={disabled}
                    value={checks.alternateEmail ?? ''}
                    onChange={(e) => update({ alternateEmail: e.target.value })}
                  />
                </label>
                <p>
                  Use Edit proposed value to correct a name or address. Changing the primary contact resets
                  contact selections.
                </p>
              </>
            )}
          </div>
        </details>
      )}
      {loaded > 0 && (
        <details className="du-check-block">
          <summary>
            Possible duplicate documents · {files.length} {files.length === 1 ? 'set' : 'sets'}
            {loaded < total ? ' · Partial coverage' : ''}
          </summary>
          <div className="du-check-body">
            <p>
              Filename comparison covers {loaded} of {total} accounts. File contents are unavailable. All
              originals stay linked until a future content check and separate authorization.
            </p>
            {!files.length && <p>No repeated filenames found in the loaded metadata.</p>}
            {files.map((file, i) => (
              <div key={file.id} className="du-check-row">
                <strong>
                  Set {i + 1} · {file.items.length} entries · Content unverified
                </strong>
                {file.items.map((item, j) => (
                  <div key={j} className="du-check-file">
                    <b>
                      {ref(item.account)} · {item.filename}
                    </b>
                    <span>{[item.category, item.date].filter(Boolean).join(' · ')}</span>
                  </div>
                ))}
                {update ? (
                  <Select
                    disabled={disabled}
                    aria-label={'Handling for document set ' + (i + 1)}
                    value={file.handling}
                    onChange={(e) =>
                      update({
                        documents: { ...checks.documents, [file.id]: e.target.value as FileHandling },
                      })
                    }
                  >
                    {Object.entries(fileLabels).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </Select>
                ) : (
                  <b>{fileLabels[file.handling]}</b>
                )}
              </div>
            ))}
          </div>
        </details>
      )}
      {update && (
        <div className="du-muted">
          Selections are saved with Confirmed duplicate. Original records and files stay unchanged.
        </div>
      )}
    </section>
  );
}
