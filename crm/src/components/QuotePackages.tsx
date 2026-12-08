import BusinessDraftButton from './BusinessDraftButton';
import PackageReadiness from './PackageReadiness';
import { AccountEditBoundary, useAccountPermissions } from './AccountPermissions';
import { useLiveUpdateBlock } from "../lib/useLiveUpdates";
import { Button } from "./ui/Button";
import { Input } from "./ui/Input";
import { useRef, useState } from 'react';
import { useCommercial } from '../lib/commercial';
import { communicationRequest } from '../lib/communications';
import {
  LINES_OF_BUSINESS,
  type Carrier,
  type Quote,
} from '../lib/client';
import { agencyDay } from "../../../shared/agencyTime";
import {
  formatCommission,
  emptyCommercialPlan,
  packageAssessment,
  packageTerms,
  pendingCommission,
  type CommercialPlan,
  type PackageOption,
} from '../../../shared/quotePackages';
import { OpportunityEstimate } from './OpportunityEstimate';
import { formatMoney } from '../../../shared/invoiceTotals';

import './QuotePackages.css';

export default function QuotePackages(props: Parameters<typeof QuotePackagesContent>[0]) {
  return <QuotePackagesContent key={props.accountId} {...props} />;
}

function QuotePackagesContent({
  accountId,
  quotes,
  carriers,
}: {
  accountId: string;
  quotes: Quote[];
  carriers: Carrier[];
}) {
  const permissions = useAccountPermissions();
  const resource = useCommercial([accountId], quotes),
    plan =
      resource.data.entries[accountId]?.plan ?? emptyCommercialPlan(accountId);
  const [editor, setEditor] = useState<{
    optionId?: string;
    name: string;
    quoteIds: string[];
    requiredLines: string[];
    reviewed: boolean;
  } | null>(null);
  const [saving, setSaving] = useState(false),
    [error, setError] = useState('');
  const today = agencyDay(new Date().toISOString()),
    forecast = pendingCommission(plan, quotes, today);
  const update = (next: CommercialPlan) =>
    resource.setData((data) => ({
      ...data,
      entries: {
        ...data.entries,
        [accountId]: { ...data.entries[accountId], accountId, plan: next },
      },
    }));
  useLiveUpdateBlock(!!editor || saving);
  const writeLock = useRef(false);
  async function write(input: import('../lib/communicationContracts').CommercialChange) {
    if (writeLock.current) return;
    writeLock.current = true;
    setSaving(true);
    setError('');
    try {
      const result = await communicationRequest(
        'saveCommercial',
        { accountId, version: plan.version, ...input },
        true,
      );
      update(result.plan);
      setEditor(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save package');
    } finally {
      writeLock.current = false;
      setSaving(false);
    }
  }
  function edit(option?: PackageOption) {
    setError('');
    setEditor({
      optionId: option?.id,
      name: option?.name ?? `Option ${plan.options.length + 1}`,
      quoteIds: option?.quoteIds ?? [],
      requiredLines: plan.requiredLines.length
        ? plan.requiredLines
        : [
            ...new Set(
              quotes
                .filter(
                  (q) =>
                    !q.renewalPolicyId &&
                    q.status !== 'LOST' &&
                    q.status !== 'DECLINED',
                )
                .flatMap((q) =>
                  (q.lines ?? []).filter((l): l is string => !!l),
                ),
            ),
          ],
      reviewed: false,
    });
  }
  const selectableQuotes = quotes.filter(
    (q) =>
      !q.renewalPolicyId &&
      (['QUOTED', 'PRESENTED', 'BOUND'].includes(q.status) ||
        editor?.quoteIds.includes(q.id)),
  );
  const editorAssessment = editor ? packageAssessment(
    { ...plan, requiredLines: editor.requiredLines },
    { id: editor.optionId ?? '', name: editor.name, quoteIds: editor.quoteIds },
    quotes, today, false,
  ) : null;
  return (
    <section
      className="card quote-packages"
      aria-label="Quote packages"
      id="quote-packages"
    >
      <div className="package-header">
        <div>
          <h2>Package options</h2>
          <p className="muted small">
            Group reviewed quotes into complete coverage options for the client.
          </p>
        </div>
        <Button variant="secondary"

          disabled={
            !permissions.edit || resource.loading ||
            !!resource.error ||
            saving ||
            !!plan.selectedOptionId
          }
          onClick={() => edit()}
        >
          + Package option
        </Button>
      </div>
      {!resource.loaded ? (
        <p className="package-empty" role="status">
          Loading package options…
        </p>
      ) : resource.error ? (
        <p className="error-text" role="alert">
          {resource.error}{' '}
          <Button variant="secondary"  onClick={() => void resource.refetch()}>
            Retry
          </Button>
        </p>
      ) : (
        <>
          <details className="package-internal-estimates">
            <summary>Internal estimates <span>Opportunity and commission follow-up</span></summary>
          <div className="package-summary">
            <div className="package-metric">
              <h3>Estimated opportunity</h3>
              <AccountEditBoundary><OpportunityEstimate plan={plan} onSaved={update} /></AccountEditBoundary>
            </div>
            <div className="package-metric">
              <h3>Pending commission</h3>
              <strong className="package-metric-value">
                {forecast.cents == null
                  ? '—'
                  : formatCommission(forecast.cents)}
              </strong>
              <p className="muted small">{forecast.label}</p>
            </div>
          </div>
          </details>
          {!!plan.requiredLines.length && (
            <div className="package-coverages">
              <span className="muted small">Coverages needed</span>
              {plan.requiredLines.map((line) => (
                <span className="package-chip" key={line}>
                  {line}
                </span>
              ))}
            </div>
          )}
          <div className="package-options">
            {plan.options.map((option) => {
              const assessment = packageAssessment(plan, option, quotes, today),
                chosen = option.id === plan.selectedOptionId;
              return (
                <article
                  key={option.id}
                  className={`package-option${chosen ? ' package-option-selected' : ''}`}
                >
                  <h3>
                    {option.name}{' '}
                    {chosen && (
                      <span className="badge green">Client selected</span>
                    )}
                  </h3>
                  {option.quoteIds.map((id) => {
                    const q = quotes.find((q) => q.id === id);
                    return (
                      <p className="small" key={id}>
                        {q
                          ? `${carriers.find((c) => c.id === q.carrierId)?.name ?? 'Carrier not recorded'} · ${(q.lines ?? []).join(', ')} · ${q.status === 'BOUND' ? 'Bound' : q.status === 'PRESENTED' ? 'Presented' : q.status === 'QUOTED' ? 'Quoted' : 'Needs review'}`
                          : 'Quote unavailable'}
                      </p>
                    );
                  })}
                  <dl className="package-totals">
                    <div>
                      <dt>Premium</dt>
                      <dd>{formatMoney(assessment.premiumCents / 100)}</dd>
                    </div>
                    <div>
                      <dt>Commission</dt>
                      <dd>
                        {assessment.complete && assessment.commissionCents != null
                          ? formatCommission(assessment.commissionCents)
                          : '—'}
                      </dd>
                    </div>
                    <div><dt>Supplier fees and taxes</dt><dd>{formatMoney(assessment.passThroughCents / 100)}</dd></div>
                    <div><dt>HOA broker fees</dt><dd>{formatMoney(assessment.brokerFeeCents / 100)}</dd></div>
                    <div><dt>Client policy total</dt><dd>{formatMoney(assessment.clientTotalCents / 100)}</dd></div>
                    <div><dt>Total agency revenue</dt><dd>{assessment.complete && assessment.agencyRevenueCents != null ? formatMoney(assessment.agencyRevenueCents / 100) : 'Pending'}</dd></div>
                  </dl>
                  <PackageReadiness assessment={assessment} />
                  {assessment.complete && assessment.boundCount > 0 && (
                    <p className="small muted">
                      {assessment.boundCount
                        ? `${assessment.boundCount} of ${assessment.quoteCount} policies bound. Remaining commission: ${assessment.pendingCents == null ? 'Pending' : formatCommission(assessment.pendingCents)}.`
                        : 'Reviewed package · complete coverage option'}
                    </p>
                  )}
                  <div className="form-actions">
                    <BusinessDraftButton accountId={accountId} kind="PACKAGE" recordId={option.id} label="Prepare proposal in Front" disabled={saving || !assessment.complete} />
                    {(!plan.selectedOptionId || chosen) && (
                      <>
                        <Button variant="secondary"

                          disabled={saving || !permissions.edit}
                          onClick={() => edit(option)}
                        >
                          {chosen ? 'Review / revise option' : 'Edit option'}
                        </Button>
                        {(!chosen || !assessment.complete || option.quoteIds.some(id => { const quote = quotes.find(q=>q.id===id); return !quote || plan.selectedTerms?.[id] !== packageTerms(quote); })) && (
                          <Button variant="primary"

                            disabled={saving || !permissions.edit || !assessment.complete}
                            onClick={() =>
                              void write({
                                action: 'SELECT',
                                optionId: option.id,
                                clientSelected: true,
                              })
                            }
                          >
                            {chosen
                              ? 'Client approved revised option'
                              : 'Client chose this option'}
                          </Button>
                        )}
                        {!chosen && (
                          <Button variant="link"

                            disabled={saving || !permissions.edit}
                            onClick={() =>
                              void write({
                                action: 'REMOVE_OPTION',
                                optionId: option.id,
                              })
                            }
                          >
                            Remove option
                          </Button>
                        )}
                      </>
                    )}
                    {chosen && (
                      <>
                        <a href="#quote-list">Continue binding policies</a>
                        {!assessment.boundCount && (
                          <Button variant="link"

                            disabled={saving || !permissions.edit}
                            onClick={() =>
                              void write({ action: 'CLEAR_SELECTION' })
                            }
                          >
                            Clear client selection
                          </Button>
                        )}
                      </>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
          {!plan.options.length && !editor && (
            <div className="package-empty">
              <strong>No package options yet</strong>
              <p>
                Add an option using one bundled quote or several quotes with
                matching coverage needs.
              </p>
            </div>
          )}
          {editor && (
            <form
              aria-label="Edit package option"
              onSubmit={(e) => {
                e.preventDefault();
                void write({ action: 'SAVE_OPTION', ...editor, reviewed: editor.reviewed && !!editorAssessment?.complete });
              }}
              className="package-editor"
            >
              <h3>
                {editor.optionId ? 'Edit package option' : 'New package option'}
              </h3>
              <div className="field package-name">
                <label htmlFor="package-option-name">Option name</label>
                <Input
                  id="package-option-name"
                  autoFocus
                  value={editor.name}
                  disabled={saving || !permissions.edit}
                  maxLength={100}
                  required
                  onChange={(e) =>
                    setEditor({ ...editor, name: e.target.value })
                  }
                />
              </div>
              <div className="package-editor-grid">
                <fieldset className="package-fieldset" disabled={saving || !permissions.edit}>
                  <legend>Coverages needed for this account</legend>
                  <div className="package-coverage-grid">
                    {[
                      ...new Set([
                        ...LINES_OF_BUSINESS,
                        ...editor.requiredLines,
                      ]),
                    ].map((line) => (
                      <label
                        key={line}
                        className={`package-choice${editor.requiredLines.includes(line) ? ' is-selected' : ''}`}
                      >
                        <Input
                          type="checkbox"
                          checked={editor.requiredLines.includes(line)}
                          onChange={(e) =>
                            setEditor({
                              ...editor,
                              reviewed: false,
                              requiredLines: e.target.checked
                                ? [...editor.requiredLines, line]
                                : editor.requiredLines.filter(
                                    (l) => l !== line,
                                  ),
                            })
                          }
                        />
                        <span>{line}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
                <fieldset className="package-fieldset" disabled={saving || !permissions.edit}>
                  <legend>Quotes in this option</legend>
                  <div className="package-quote-choices">
                    {!selectableQuotes.length && (
                      <div className="package-empty">
                        <strong>No quotes available</strong>
                        <p>
                          Add a quote and mark it Quoted or Presented to include
                          it in this option.
                        </p>
                        <a href="#quote-list">Go to quotes</a>
                      </div>
                    )}
                    {selectableQuotes.map((q) => (
                      <label
                        key={q.id}
                        className={`package-choice package-quote-choice${editor.quoteIds.includes(q.id) ? ' is-selected' : ''}`}
                      >
                        <Input
                          type="checkbox"
                          checked={editor.quoteIds.includes(q.id)}
                          onChange={(e) =>
                            setEditor({
                              ...editor,
                              reviewed: false,
                              quoteIds: e.target.checked
                                ? [...editor.quoteIds, q.id]
                                : editor.quoteIds.filter((id) => id !== q.id),
                            })
                          }
                        />
                        <span>
                          {carriers.find((c) => c.id === q.carrierId)?.name ??
                            'Carrier not recorded'}{' '}
                          · {(q.lines ?? []).join(', ')}
                          <small>
                            {formatMoney(q.premium)} premium ·{' '}
                            {q.effectiveDate ?? 'No effective date'} to{' '}
                            {q.expirationDate ?? 'No expiration date'}
                          </small>
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              </div>
              {editorAssessment && <PackageReadiness assessment={editorAssessment} editing />}
              {!!editorAssessment?.overlaps.length && (
                <p className="package-notice small">
                  Some coverage lines overlap. Check limits, layers and carrier
                  requirements before marking this option reviewed.
                </p>
              )}
              <label className="package-review">
                <Input
                  type="checkbox"
                  checked={editor.reviewed && !!editorAssessment?.complete}
                  disabled={saving || !permissions.edit || !editorAssessment?.complete}
                  onChange={(e) =>
                    setEditor({ ...editor, reviewed: e.target.checked })
                  }
                />
                <span>
                  I reviewed these quotes together; their terms and carrier
                  requirements work as a complete package.
                </span>
              </label>
              <div className="form-actions">
                <Button variant="primary"

                  disabled={saving || !editor.quoteIds.length}
                >
                  Save option
                </Button>
                <Button variant="secondary"

                  type="button"
                  disabled={saving || !permissions.edit}
                  onClick={() => setEditor(null)}
                >
                  Cancel
                </Button>
              </div>
            </form>
          )}
          <p className="package-footer muted small">
            Client selection does not bind coverage. Record authorization and
            carrier confirmation for each selected policy.
          </p>
        </>
      )}
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
