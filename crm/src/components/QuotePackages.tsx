import {Select} from './ui/Select';
import { readStoredTerms } from '../lib/quoteDisplay';
import {proposalComparisonRows,comparisonLabels} from '../../../shared/proposalComparison';

import type {PublicProposalQuote} from '../../../shared/frontBusinessDelivery';

import PackageProgress from './PackageProgress';

import PackageReadiness from './PackageReadiness';

import ProposalAcceptancePanel from './ProposalAcceptancePanel';

import ProposalPreviewButton from './ProposalPreviewButton';

import { AccountEditBoundary, useAccountPermissions } from './AccountPermissions';

import { useLiveUpdateBlock } from "../lib/useLiveUpdates";

import { Table } from "./ui/Table";
import { Button } from "./ui/Button";

import { Input } from "./ui/Input";

import { useEffect, useRef, useState } from 'react';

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
  packageForTracking,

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
  onSelectedPolicies,

}: {

  accountId: string;
  onSelectedPolicies?: (ids: string[]) => void;

  quotes: Quote[];

  carriers: Carrier[];

}) {

  const permissions = useAccountPermissions();

  const [prepareRequest,setPrepareRequest]=useState(0),[signerRequest,setSignerRequest]=useState(0);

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
  const editorRef = useRef<HTMLFormElement>(null);
  const comparisonRef = useRef<HTMLDivElement>(null);
  const editorOpen = !!editor;
  useEffect(() => {
    if (editorOpen) editorRef.current?.scrollIntoView?.({block:'start'});
  }, [editorOpen, editor?.optionId]);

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
      if (input.action === 'SAVE_OPTION') {
        requestAnimationFrame(() => {
          comparisonRef.current?.scrollIntoView?.({block:'start'});
          comparisonRef.current?.focus({preventScroll:true});
        });
      }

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

      (['QUOTED', 'PRESENTED', 'BOUND'].includes(q.status) ||

        editor?.quoteIds.includes(q.id)),

  );

  const editorAssessment = editor ? packageAssessment(

    { ...plan, requiredLines: editor.requiredLines },

    { id: editor.optionId ?? '', name: editor.name, quoteIds: editor.quoteIds },

    quotes, today, false,

  ) : null;

  const comparisons = plan.options.map(option => {
    const members = quotes.filter(q => option.quoteIds.includes(q.id));
    if (members.some(q => !readStoredTerms(q).ok)) {
      const rows: Record<string, string> = { 'Total quoted policy cost': 'Review saved coverage and fees' };
      return { option, rows };
    }
    const rows = proposalComparisonRows(members.map(q => ({
      ...q, lines: (q.lines ?? []).filter(Boolean),
      carrierName: carriers.find(c => c.id === q.carrierId)?.name ?? 'Carrier not recorded',
    }) as PublicProposalQuote));
    return { option, rows };
  });

  const chosenOption = plan.options.find(o => o.id === plan.selectedOptionId);
  const tracked = chosenOption && packageForTracking(plan, chosenOption);
  const selectedIds = resource.loaded && !resource.error ? tracked?.quoteIds : undefined;
  useEffect(() => { onSelectedPolicies?.(selectedIds ?? []); }, [onSelectedPolicies, selectedIds]);
  const remaining = tracked?.quoteIds.filter(id => !quotes.some(q => q.id === id && q.status === 'BOUND'));
  const incomplete = plan.options.filter(o=>!packageAssessment(plan,o,quotes,today).complete);
  const [programId,setProgramId]=useState('');
  const proposed=chosenOption??plan.options.find(o=>o.id===programId)??plan.options[0];
  const needsReview=proposed&&incomplete.includes(proposed);
  const [programs,setPrograms]=useState<import('../../../shared/proposalClient').ProgramStatus[]>([]);
  const [flagError,setFlagError]=useState(false);
  const declineFlag=programs.find(p=>p.optionId===proposed?.id&&p.programDecline)??programs.find(p=>p.programDecline);
  const removalFlag=programs.find(p=>p.optionId===proposed?.id&&p.removalRequest)??programs.find(p=>p.removalRequest);
  const [refreshVersion,setRefreshVersion]=useState(0);
  const packageIds=JSON.stringify(plan.options.map(o=>o.id));
  useEffect(()=>{
    const ids:string[]=JSON.parse(packageIds);
    if(!permissions.send||!ids.length)return;
    let active=true;
    let pending=false;
    const refresh=async()=>{
      const result=await communicationRequest('proposalAcceptance',{accountId,optionId:ids[0],programStatusOnly:true});
      if(!active)return;
      const statuses=(result?.programs??[]).filter(p=>ids.includes(p.optionId)).sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
      setPrograms(statuses);
      setFlagError(false);
    };
    const check=()=>{
      if(pending||document.visibilityState==='hidden')return;
      pending=true;
      void refresh().catch(()=>{if(active)setFlagError(true);})
        .finally(()=>{pending=false;});
    };
    check();
    window.addEventListener('focus',check);
    const timer=window.setInterval(check,60000);
    return ()=>{active=false;window.clearInterval(timer);window.removeEventListener('focus',check);};
  },[permissions.send,packageIds,accountId,refreshVersion]);
  const compareLabels=comparisonLabels(comparisons.map(c=>c.rows));

  return (

    <section

      className="card quote-packages"

      aria-label="Quote packages"

      id="quote-packages"

    >

      <div className="package-header">

        <div>

          <h2>Build one proposal</h2>

          <p className="muted small">

            Compare quotes here, then choose one package for the client. Other current quotes appear under Alternative Marketing unless you exclude them.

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

          + Comparison option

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

          {flagError&&<p role="alert">Could not refresh proposal status. <Button variant="link" onClick={()=>setRefreshVersion(n=>n+1)}>Try again</Button></p>}
          {declineFlag?.programDecline&&<div role="status" className="proposal-change-alert">
            <strong>Proposal declined · Signing closed</strong>
            <p>{declineFlag.reference} · {declineFlag.programDecline.label}. This closes the entire program. No binding request can proceed.</p>
            <Button onClick={()=>{setProgramId(declineFlag.optionId);setSignerRequest(n=>n+1);}}>Review decline</Button>
          </div>}
          {removalFlag?.removalRequest&&<div role="status" className="proposal-change-alert">
            <strong>Removal requested · Signing paused</strong>
            <p>{removalFlag.removalRequest.labels.join(' · ')}</p>
            <Button onClick={()=>{setProgramId(removalFlag.optionId);setSignerRequest(n=>n+1);}}>Review request</Button>
          </div>}
          {!!plan.options.length && <div className="proposal-unified-actions" ref={comparisonRef} tabIndex={-1}>

            <div className="proposal-base-picker">
              <label className="field">Proposed package
                <Select value={proposed.id} disabled={saving||!!chosenOption} onChange={event=>setProgramId(event.target.value)}>
                  {plan.options.map(o=><option key={o.id} value={o.id}>{o.name}{incomplete.includes(o)?' — needs review':programs.some(p=>p.optionId===o.id&&p.programDecline)?' — declined':programs.some(p=>p.optionId===o.id)?' — issued':''}</option>)}
                </Select>
              </label><p className="small muted">{tracked && remaining && remaining.length < tracked.quoteIds.length
              ? remaining.length
                ? <>Continue binding for {remaining.map(id => quotes.find(q=>q.id===id)?.lines?.join(' / ') || 'missing quote').join(', ')}. Check each carrier’s progress below.</>
                : 'All selected policies are bound. Review outstanding handoff tasks in Policies.'
              : needsReview ? <>Complete {proposed.name} to unlock preview and signing. <Button type="button" variant="link" controlSize="compact" onClick={() => {
              const panel=comparisonRef.current?.parentElement?.querySelector<HTMLDetailsElement>('.package-management');
              if(panel){
                panel.open=true;
                const target=panel.querySelector<HTMLElement>('.package-needs-review');
                target?.scrollIntoView?.({block:'start'});
                target?.focus({preventScroll:true});
              }
            }}>Review missing items</Button></> : 'Review included policies, total cost and other quotes in the next step.'}</p></div>

            <div className="form-actions">

              <ProposalPreviewButton removal={removalFlag?.optionId===proposed.id?removalFlag.removalRequest:undefined} key={'draft-'+proposed.id} openRequest={prepareRequest} onOpenHandled={()=>setPrepareRequest(0)} onContinue={()=>setSignerRequest(v=>v+1)} accountId={accountId} optionId={proposed.id} alternativeOptionIds={[proposed.id]} disabled={saving || !!needsReview} />

              <ProposalAcceptancePanel onDismiss={()=>setRefreshVersion(n=>n+1)} key={'sign-'+proposed.id} alternatives={[proposed]} openRequest={signerRequest} onOpenHandled={()=>setSignerRequest(0)} onPrepare={()=>setPrepareRequest(v=>v+1)} accountId={accountId} optionId={proposed.id} alternativeOptionIds={[proposed.id]} baseQuoteIds={proposed.quoteIds} quotes={quotes} carriers={carriers} disabled={saving || !!needsReview} />

            </div>

          </div>}

          {comparisons.length>1&&<div className="package-comparison-table" role="region" aria-label="Quote alternatives comparison" tabIndex={0}><p className="package-swipe-hint">Swipe to compare all {comparisons.length} options</p><Table><thead><tr><th scope="col">Compare options</th>{comparisons.map(({option})=><th scope="col" key={option.id}><span className="small muted">{plan.selectedOptionId===option.id?'Client selected':incomplete.includes(option)?'Needs review':option.id===proposed.id?'Proposed package':'Internal comparison'}</span><h3>{option.name}</h3><Button variant="link" disabled={saving||!permissions.edit} onClick={()=>edit(option)}>Edit option</Button></th>)}</tr></thead><tbody>{compareLabels.map(label=><tr key={label} className={label==='Total quoted policy cost'?'package-total':undefined}><th scope="row">{label}</th>{comparisons.map(c=><td key={c.option.id}>{c.rows[label]||'Not recorded'}</td>)}</tr>)}</tbody></Table></div>}

          <details className="package-management" open={plan.options.length<=1||incomplete.length>0}><summary>Option readiness, management &amp; binding progress</summary>

          <div className="package-options">

            {plan.options.map((option) => {

              const tracking = packageForTracking(plan, option);
              const assessment = packageAssessment(plan, tracking, quotes, today),

                chosen = option.id === plan.selectedOptionId;

              return (

                <article

                  key={option.id}

                  className={`package-option${chosen ? ' package-option-selected' : ''}`}

                >

                  <h3 className={assessment.complete?undefined:'package-needs-review'} tabIndex={assessment.complete?undefined:-1}>

                    {option.name}{' '}

                    {chosen && (

                      <span className="badge green">Client selected</span>

                    )}

                  </h3>

                  {tracking.quoteIds.map((id) => {

                    const q = quotes.find((q) => q.id === id);

                    return (

                      <p className="small" key={id}>

                        {q

                          ? `${carriers.find((c) => c.id === q.carrierId)?.name ?? 'Carrier not recorded'} · ${(q.lines ?? []).join(', ')} · ${q.status === 'BOUND' ? 'Bound' : q.status === 'PRESENTED' ? 'Presented' : q.status === 'QUOTED' ? 'Quoted' : 'Needs review'}`

                          : 'Quote unavailable'}

                      </p>

                    );

                  })}

                  {!assessment.complete && <PackageReadiness assessment={assessment} />}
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

                  {assessment.complete && !assessment.boundCount && <PackageReadiness assessment={assessment} />}

                  {assessment.complete && assessment.boundCount > 0 && (

                    <p className="small muted">

                      {assessment.boundCount

                        ? `${assessment.boundCount} of ${assessment.quoteCount} policies bound. Remaining commission: ${assessment.pendingCents == null ? 'Pending' : formatCommission(assessment.pendingCents)}.`

                        : 'Reviewed package · complete coverage option'}

                    </p>

                  )}

                  <PackageProgress accountId={accountId} optionId={option.id} />

                  <div className="form-actions">

                    {(!plan.selectedOptionId || chosen) && (

                      <>

                        <Button variant="secondary"



                          disabled={saving || !permissions.edit}

                          onClick={() => edit(option)}

                        >

                          {chosen ? 'Review / revise option' : 'Edit option'}

                        </Button>

                        {(!chosen || !assessment.complete || option.quoteIds.some(id => { const quote = quotes.find(q=>q.id===id); return !quote || plan.selectedTerms?.[id] !== packageTerms(quote); })) && (

                          <details className="package-staff-selection"><summary>Record an offline client choice</summary><p className="small muted">Use only for a choice received outside the portal. Separate signed binding authorization is still required.</p><Button variant="secondary"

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

                              : 'Record client choice'}

                          </Button></details>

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

                        {assessment.boundCount < assessment.quoteCount && <a href="#quote-list">Continue binding policies</a>}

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

          </details>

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

              ref={editorRef}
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

                          · {(q.lines ?? []).join(', ')}{q.renewalPolicyId ? ' · Renewal' : ''}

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
