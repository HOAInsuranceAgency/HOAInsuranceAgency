import { useState } from 'react';
import Modal from '../../components/Modal';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { Textarea } from '../../components/ui/Textarea';
import { Table } from '../../components/ui/Table';
import { RecordSummary } from './Comparison';
import { OwnerChecks, reviewChange } from './OwnerChecks';
import { confirmationBlock } from './safeguards';
import { masterRecommendation } from './master';
import { AddAccount, ProposalEdits, RetentionPreview, withoutEdit } from './ReviewTools';
import type { GroupPlan } from './model';
import { completeGroup, dueLabel, groupPreview, members, selectSources, today } from './groups';
import { display, fields, keys, type Call, type GroupDecision, type Result, type Review } from './model';

export function GroupResult({ group }: { group: GroupDecision }) {
  const { accounts, plan } = group;
  const values = groupPreview(accounts, plan);
  const record = (id: string) => accounts.find((a) => a.id === id)!;
  return (
    <>
      <div className="du-note">
        <b>
          Proposed master · {record(plan.master).name} · {plan.master}
        </b>
        {accounts.map((a) => (
          <span key={a.id}>
            {a.name} · {a.id}
          </span>
        ))}
        <div>{group.requests.length} pair decisions · Merging is disabled.</div>
      </div>
      {group.evidence && (
        <OwnerChecks showReadiness accounts={accounts} values={values} plan={plan} saved={group.evidence} />
      )}
      <RetentionPreview accounts={accounts} master={plan.master} />
      <Table>
        <thead>
          <tr>
            <th>Field</th>
            <th>Proposed value</th>
            <th>Source account</th>
          </tr>
        </thead>
        <tbody>
          {keys
            .filter((key) => values[key])
            .map((key) => (
              <tr key={key}>
                <td>{fields[key]}</td>
                <td>
                  <div className="du-audit-value">{display(key, values[key])}</div>
                </td>
                <td>{plan.edits?.[key] !== undefined ? 'Owner edit' : plan.choices[key]}</td>
              </tr>
            ))}
        </tbody>
      </Table>
    </>
  );
}

export function GroupReview({
  items,
  call,
  done,
  close,
}: {
  items: Review[];
  call: Call;
  done: (message: string) => void;
  close: () => void;
}) {
  const accounts = members(items);
  const [expanded, setExpanded] = useState<Review[]>();
  const suggested = masterRecommendation(accounts);
  const preferred = accounts.find((a) => a.id === suggested?.id) ?? accounts[0];
  const previous = items.find((r) => r.groupDraft)?.groupDraft;
  const saved =
    previous &&
    previous.requests.length === items.length &&
    items.every((r) => r.groupDraft?.id === previous.id && previous.requests.includes(r.id))
      ? previous
      : undefined;
  const links = items[0].groupLinks;
  const [plan, setPlan] = useState<GroupPlan>(
    () =>
      saved?.plan ?? {
        master: preferred.id,
        choices: selectSources(accounts, preferred),
      },
  );
  const [note, setNote] = useState(saved?.note ?? '');
  const [choice, setChoice] = useState('');
  const [date, setDate] = useState(saved?.followUp ?? '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const confirmable = completeGroup(items);
  const investigating = choice === 'Needs investigation';
  const values = groupPreview(accounts, plan);
  const blocked =
    choice === 'Confirmed duplicate'
      ? confirmationBlock(accounts, plan.master, values, plan.checks, links)
      : '';
  if (expanded) return <GroupReview items={expanded} call={call} done={done} close={close} />;
  async function submit(draft = false) {
    if (busy || (!draft && (!choice || blocked || !note.trim() || (investigating && !date)))) return;
    setBusy(true);
    setError('');
    try {
      const result = await call<Result>({
        op: 'group',
        items: items.map(({ id, version }) => ({ id, version })),
        status: draft ? 'Save draft' : investigating ? 'Needs investigation' : 'Confirmed duplicate',
        note,
        followUp: date,
        plan,
      });
      close();
      done(result.message);
    } catch (e) {
      setBusy(false);
      setError((e as Error).message);
    }
  }
  return (
    <Modal
      title={'Review group · ' + accounts.length + ' accounts'}
      className="du-comparison du-group-dialog"
      onClose={() => {
        if (!busy) close();
      }}
    >
      <div className="du-comparison-content">
        <div className="du-scroll">
          <strong>One decision covers all {items.length} open pairs</strong>
          <p className="du-muted">
            Choose one master and one value per field. To keep any account separate, close this view and
            review the individual pairs.
          </p>
          {saved && (
            <div className="du-note">Group draft restored · {new Date(saved.savedAt).toLocaleString()}</div>
          )}
          {items[0].reopened && <div className="du-note">Reopened · {items[0].reopened.note}</div>}
          {previous && !saved && (
            <details className="du-warning">
              <summary>Group changed. Review the previous draft before selecting new values.</summary>
              {previous.note}
              <GroupResult group={previous} />
            </details>
          )}
          {!!links?.related.length && (
            <p className="du-note">Related but separate · {links.related.join(', ')}</p>
          )}
          {!!links?.masters.length && (
            <p className="du-note">Previously confirmed master · {links.masters.join(', ')}</p>
          )}
          {items.some((r) => r.draft) && (
            <div className="du-note">
              Individual pair drafts are saved separately. Check those choices before confirming the group.
            </div>
          )}
          {!confirmable && (
            <div className="du-alert">
              Some accounts lack a direct comparison or have different FEINs. Investigate the group or review
              individual pairs.
            </div>
          )}
          <details className="du-evidence">
            <summary>Match evidence and review notes</summary>
            {items.map((r) => (
              <div className="du-note" key={r.id}>
                <b>
                  {r.a.id} · {r.b.id}
                </b>
                {r.basis}
                {r.note && (
                  <span>
                    {r.submittedBy} · {r.note}
                  </span>
                )}
                {r.investigation && (
                  <span>
                    {dueLabel(r.investigation.date)} · {r.investigation.note}
                  </span>
                )}
              </div>
            ))}
          </details>
          <AddAccount items={items} call={call} onAdded={setExpanded} disabled={busy} />
          <div className="du-group-accounts">
            {accounts.map((a, i) => (
              <section key={a.id} className={'du-side ' + (plan.master === a.id ? 'du-master' : '')}>
                <label className="du-master-select">
                  <Input
                    type="radio"
                    name="group-master"
                    checked={plan.master === a.id}
                    disabled={busy}
                    onChange={() =>
                      setPlan(reviewChange(plan, { master: a.id, choices: { ...plan.choices, fein: a.id } }))
                    }
                  />
                  {i + 1} · Master record
                </label>
                <RecordSummary record={a} />
                <Button
                  controlSize="compact"
                  disabled={busy}
                  onClick={() =>
                    setPlan({
                      master: plan.master,
                      choices: selectSources(accounts, a, plan.master),
                      checks: plan.checks ? { documents: plan.checks.documents } : undefined,
                    })
                  }
                >
                  Use all from {i + 1}
                </Button>
              </section>
            ))}
          </div>
          <OwnerChecks
            accounts={accounts}
            plan={plan}
            values={values}
            showReadiness
            change={(value: GroupPlan) => setPlan(value)}
            disabled={busy}
          />
          <RetentionPreview accounts={accounts} master={plan.master} />
          <ProposalEdits
            values={values}
            edits={plan.edits}
            disabled={busy}
            change={(edits) => setPlan(reviewChange(plan, { edits }))}
          />
          <p className="du-muted">
            FEIN stays on the master. Use all keeps existing values where the selected account is blank.
          </p>
          <Table className="du-group-fields">
            <thead>
              <tr>
                <th>Field</th>
                {accounts.map((a, i) => (
                  <th key={a.id}>Record {i + 1}</th>
                ))}
                <th>Final preview</th>
              </tr>
            </thead>
            <tbody>
              {keys
                .filter((k) => accounts.some((a) => a[k]) || plan.edits?.[k] !== undefined)
                .map((k) => (
                  <tr key={k}>
                    <td>
                      <b>{fields[k]}</b>
                    </td>
                    {accounts.map((a, i) => (
                      <td key={a.id}>
                        <label
                          className={
                            plan.edits?.[k] === undefined && plan.choices[k] === a.id
                              ? 'du-source-selected'
                              : ''
                          }
                        >
                          <Input
                            type="radio"
                            name={'group-field-' + k}
                            aria-label={fields[k] + ' from record ' + (i + 1)}
                            checked={plan.edits?.[k] === undefined && plan.choices[k] === a.id}
                            disabled={k === 'fein' || busy || !a[k]}
                            onChange={() =>
                              setPlan(
                                reviewChange(plan, {
                                  edits: withoutEdit(plan.edits, k),
                                  choices: { ...plan.choices, [k]: a.id },
                                }),
                              )
                            }
                          />
                          {display(k, a[k])}
                        </label>
                      </td>
                    ))}
                    <td>
                      <strong>
                        {plan.edits?.[k] !== undefined ? 'Edited · ' : ''}
                        {display(k, values[k])}
                      </strong>
                    </td>
                  </tr>
                ))}
            </tbody>
          </Table>
        </div>
        <footer className="du-dialog-footer">
          {blocked && (
            <div className="du-alert" role="alert">
              {blocked}
            </div>
          )}
          {error && (
            <div className="du-alert" role="alert">
              {error}
            </div>
          )}
          <div className="du-form-line">
            <label>
              Group decision
              <Select aria-label="Group decision" value={choice} onChange={(e) => setChoice(e.target.value)}>
                <option value="" disabled>
                  Choose a decision
                </option>
                <option disabled={!confirmable}>Confirmed duplicate</option>
                <option>Needs investigation</option>
              </Select>
            </label>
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
            <label>
              Decision note
              <Textarea
                rows={1}
                required
                value={note}
                maxLength={1000}
                placeholder="Reason required"
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
          </div>
          <div className="du-toolbar">
            <span className="du-muted">Preview only. Merging is disabled.</span>
            <div className="du-actions">
              <Button disabled={busy} onClick={() => submit(true)}>
                Save review draft
              </Button>
              <Button disabled>Merge records</Button>
              <Button
                variant="primary"
                disabled={busy || !!blocked || !choice || !note.trim() || (investigating && date < today())}
                onClick={() => submit()}
              >
                {busy ? 'Recording…' : investigating ? 'Schedule follow-up' : 'Record group decision'}
              </Button>
            </div>
          </div>
        </footer>
      </div>
    </Modal>
  );
}
