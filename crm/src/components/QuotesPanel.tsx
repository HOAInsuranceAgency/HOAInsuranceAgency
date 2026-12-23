import { carrierPolicyNumber } from '../../../shared/policyNumber';
import { carrierFeeOnly } from '../../../shared/carrierFeeOnly';
import { quoteReference, readStoredTerms } from '../lib/quoteDisplay';
import {quoteDeletionReason} from '../../../shared/quoteDeletion';
import RecordTabStatus from "./RecordTabStatus";
import BindingProgress from './BindingProgress';
import QuotePdfReview from './QuotePdfReview';
import SuggestedCarriers from './SuggestedCarriers';
import { hasQuoteCollector, usesIpfs } from "../../../shared/ipfsCollection";
import { useAccountPermissions } from './AccountPermissions';
import { assertGraphqlErrors } from '../lib/apiResponse';
import { readBrokerFeeStatus, bindCommissionPolicy, type BrokerFeeStatus } from '../lib/brokerFees';
import { useLiveUpdateBlock } from "../lib/useLiveUpdates";
import { Button } from "./ui/Button";
import { Table } from "./ui/Table";
import { Select } from "./ui/Select";
import { Input } from "./ui/Input";
import { useCallback, useEffect, useRef, useState } from "react";
import QuotePackages from "./QuotePackages";
import "./QuotesPanel.css";
import { packageTerms } from '../../../shared/quotePackages';
import { client, fmtDate, fmtMoney, friendlyError, type Account, type Carrier, type Quote } from "../lib/client";
import { listAllPages } from "../../../shared/pagination";
import { Badge, statusBadge, QUOTE_STATUS_BADGE } from "../lib/badges";
import { useAsyncResource } from "../lib/useAsyncResource";
import { isAuthorizationError } from "../../../shared/authorizationError";
import { useSort, SortTh } from "../lib/useSort";
import CoverageForm from "./CoverageForm";
import Modal from "./Modal";
import { communicationRequest } from "../lib/communications";
import { authorizedQuoteTerms } from "../../../shared/quoteAuthorization";
import { SaveStatus, useSaveStatus } from "./SaveStatus";
import {
  isOpenQuoteStatus,
  SELECTABLE_QUOTE_STATUSES,
} from "../../../shared/quoteStatus";
import { BILL_TYPE_OPTIONS, type BillType } from "../../../shared/enums";
import QuoteOfferExpiry from "./QuoteOfferExpiry";
import { quoteOfferDate } from "../lib/quoteOfferExpiry";
import { useAgencyDay } from "../lib/useAgencyDay";
import { brokerFeeCents } from "../../../shared/brokerFees";
import PolicyCharges from "./PolicyCharges";
import { readCarrierPaymentPreview } from '../lib/commissions';
import { COMMISSION_BASES } from '../../../shared/commissions';
import { useIsOwner, useIsAdmin } from '../lib/auth';

/** Commission is baked into the premium — the $ figure is the agency's cut,
 * never an addition on top. */
export function commissionCell(q: {
  premium?: number | null;
  commissionPct?: number | null;
}): string {
  if (q.commissionPct == null) return "—";
  const dollars =
    q.premium != null ? fmtMoney((q.premium * q.commissionPct) / 100) : null;
  return dollars ? `${q.commissionPct}% · ${dollars}` : `${q.commissionPct}%`;
}

export function termsSummary(q: {
  perOccurrenceDeductible?: number | null;
  perUnitDeductible?: number | null;
  blanketLimit?: number | null;
  coinsurancePct?: number | null;
  replacementCostType?: string | null;
}): string {
  const parts = [
    q.perOccurrenceDeductible != null && `${fmtMoney(q.perOccurrenceDeductible)} occ ded`,
    q.perUnitDeductible != null && `${fmtMoney(q.perUnitDeductible)} unit ded`,
    q.blanketLimit != null && `${fmtMoney(q.blanketLimit)} blanket`,
    q.coinsurancePct != null && `${q.coinsurancePct}% coins`,
    q.replacementCostType,
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : "—";
}

/**
 * Quotes for an account. Binding a quote is the conversion event: it creates
 * a Policy and flips the account LEAD → CLIENT in place.
 */
export default function QuotesPanel(props: Parameters<typeof QuotesPanelContent>[0]) {
  return <QuotesPanelContent key={props.account.id} {...props} />;
}

function QuotesPanelContent({
  account,
  onAccountChange,
  onOpenDocuments,
}: {
  account: Account;
  onAccountChange: (a: Account) => void;
  onOpenDocuments?:()=>void;
}) {
  const today = useAgencyDay();
  const canDelete=useIsAdmin();
  const [deleting,setDeleting]=useState<Quote|null>(null),[deleteBusy,setDeleteBusy]=useState(false),[deleteError,setDeleteError]=useState('');
  const deleteLock=useRef(false);
  async function deleteQuote(){
    if(!deleting||deleteLock.current||!canDelete)return;
    deleteLock.current=true;setDeleteBusy(true);setDeleteError('');
    try{
      const q=deleting;
      const [commercial,proof,policies,invoices,loans,documents]=await Promise.all([
        communicationRequest('commercialTable',{accountIds:[account.id]}),communicationRequest('bindingWorkflow',{accountId:account.id,quoteId:q.id}),
        listAllPages(nextToken=>client.models.Policy.list({filter:{accountId:{eq:account.id}},nextToken})),
        listAllPages(nextToken=>client.models.Invoice.list({filter:{accountId:{eq:account.id}},nextToken})),
        listAllPages(nextToken=>client.models.PfLoan.list({filter:{accountId:{eq:account.id}},nextToken})),
        listAllPages(nextToken=>client.models.Document.list({filter:{or:[{quoteId:{eq:q.id}},{and:[{entityType:{eq:'QUOTE'}},{entityId:{eq:q.id}}]}]},nextToken}))
      ]);
      const reason=quoteDeletionReason(q,{package:commercial.items.some(i=>i.plan.options.some(o=>o.quoteIds.includes(q.id))),proposal:proof.proposals.length>0,binding:!!proof.binding,policy:policies.some(p=>p.quoteId===q.id),billing:[...invoices,...loans].some(p=>p.quoteId===q.id),document:documents.length>0});
      if(reason)throw new Error(reason);
      const result=await client.models.Quote.delete({id:q.id});assertGraphqlErrors(result);if(!result.data)throw new Error('Deletion could not be confirmed. Refresh before retrying.');
      setDeleting(null);await refresh();
    }catch(e){setDeleteError(e instanceof Error?e.message:'Could not delete the quote.');}
    finally{deleteLock.current=false;setDeleteBusy(false);}
  }
  const [showForm, setShowForm] = useState(false);
  const [newCarrier,setNewCarrier]=useState("");
  const [entryNumber,setEntryNumber]=useState(0);
  const [editorBusy,setEditorBusy]=useState(false);
  const [editorDirty,setEditorDirty]=useState(false);
  const [discardEditor,setDiscardEditor]=useState(false);
  function closeEditor(){if(editorBusy)return;if(editorDirty){setDiscardEditor(true);return;}setShowForm(false);setEditing(null);}
  const [editing, setEditing] = useState<Quote | null>(null);
  const permissions = useAccountPermissions();
  const [binding, setBinding] = useState<Quote | null>(null);
  const [setupDeferred, setSetupDeferred] = useState(false);
  const [bindError, setBindError] = useState("");
  const [authorization, setAuthorization] = useState<Quote | null>(null);
  // Auto-clearing: the status change is made from a per-row <select> that
  // then re-renders with the new value, and an open quote that moves to
  // DECLINED/LOST leaves the table entirely — there is no form to go dirty
  // and retire the confirmation, so a timer is what retires it.
  const statusSave = useSaveStatus({ autoClearMs: 4000 });
  const statusLock = useRef(false);
  useLiveUpdateBlock(showForm || !!editing || !!binding || !!authorization);

  const quoteRes = useAsyncResource(
    () =>
      listAllPages((nextToken) =>
        client.models.Quote.list({
          filter: { accountId: { eq: account.id } },
          nextToken,
        })
      ),
    [account.id],
    { initialData: [] as Quote[], errorMessage: "Failed to load quotes", clearDataOnError: isAuthorizationError , live: true }
  );
  const quotes = quoteRes.data;
  const [selectedPolicies,setSelectedPolicies] = useState<string[]>([]);
  const showSelection = useCallback((ids:string[])=>{
    setSelectedPolicies(prev=>prev.length===ids.length && prev.every((id,i)=>id===ids[i]) ? prev : ids);
  },[]);
  const outstanding = selectedPolicies.filter(id=>!quotes.some(q=>q.id===id && q.status==='BOUND'));
  // Identity-stable, so passing it to CoverageForm/BindForm no longer
  // re-renders them on every render of this panel.
  const refresh = quoteRes.refetch;

  // Carriers are agency-wide, not account-scoped, so they are their own
  // resource on their own (empty) deps: refreshing the quotes after a status
  // change or a bind must not re-read the whole carrier table.
  const carrierRes = useAsyncResource(
    () => listAllPages(nextToken => client.models.Carrier.list({ nextToken })),
    [],
    { initialData: [] as Carrier[], clearDataOnError: isAuthorizationError , live: true }
  );
  const carrierRows = carrierRes.data;
  async function completeImportedQuote(id:string){
    const result=await client.models.Quote.get({id});assertGraphqlErrors(result);
    const quote=result.data;
    if(!quote||quote.accountId!==account.id)throw new Error('The imported quote is unavailable on this account. Refresh and try again.');
    if(quote.status==='BOUND')throw new Error('This quote has already been bound. Continue in Policies.');
    quoteRes.setData(rows=>[...(rows??[]).filter(q=>q.id!==quote.id),quote]);
    setShowForm(false);setEditing(quote);
  }

  async function setStatus(quote: Quote, status: Quote["status"]) {
    if (statusLock.current) return;
    if ((quote.coverageReviewRequired || !hasQuoteCollector(quote)) && ["QUOTED", "PRESENTED"].includes(status)) {
      setShowForm(false);
      setEditing(quote.coverageReviewRequired ? quote : {...quote,status});
      return;
    }
    statusLock.current = true;
    try { await statusSave.run(
      async () => {
        // `errors` used to be dropped: the refetch quietly restored the old
        // value and the user was told nothing.
        const { errors } = await client.models.Quote.update({
          id: quote.id,
          status,
          ...(["QUOTED", "PRESENTED"].includes(status) && !quote.readyAt ? { readyAt: new Date().toISOString() } : {}),
          ...(status === "PRESENTED" && !quote.presentedAt ? { presentedAt: new Date().toISOString() } : {}),
        });
        assertGraphqlErrors({ errors: errors });
        await refresh();
      },
      {
        savedMessage: `Quote set to ${status}.`,
        errorMessage: "Couldn't change that quote's status.",
      }
    ); } finally { statusLock.current = false; }
  }

  // Carrier picker order only — no header to click, so the default stands.
  const { sorted: carriers } = useSort(carrierRows, { name: (c) => c.name }, "name");

  const carrierName = (id: string | null | undefined) =>
    carriers.find((c) => c.id === id)?.name ?? "—";

  // Newest quote first, as the fetch used to order them.
  const { sorted, sortKey, dir, toggle } = useSort(
    quotes,
    {
      carrier: (q) => (q.carrierId ? carrierName(q.carrierId) : null),
      lines: (q) => (q.lines ?? []).filter(Boolean).join(", "),
      premium: (q) => q.premium,
      commission: (q) => q.commissionPct,
      effective: (q) => q.effectiveDate,
      offerExpiry: quoteOfferDate,
      status: (q) => q.status,
      created: (q) => q.createdAt,
    },
    "created",
    "desc"
  );

  // Keep the signed policies together until a rep explicitly sorts a column.
  const selectedRank = (quote: (typeof sorted)[number]) =>
    selectedPolicies.includes(quote.id) ? (quote.status === 'BOUND' ? 1 : 0) : 2;
  const displayQuotes = sortKey === 'created' && selectedPolicies.length
    ? [...sorted].sort((a,b) => selectedRank(a) - selectedRank(b))
    : sorted;

  return (
    <div className="quotes-workspace">
      {quoteRes.loaded && !quoteRes.error && !quoteRes.refreshError && <RecordTabStatus label="Quote work summary" metrics={[
        {label:"Recorded quotes",value:quotes.length},
        {label:"Draft / submitted",value:quotes.filter(q=>q.status==='DRAFT'||q.status==='SUBMITTED').length},
        {label:"Quoted / presented",value:quotes.filter(q=>q.status==='QUOTED'||q.status==='PRESENTED').length},
        {label:"Bound",value:quotes.filter(q=>q.status==='BOUND').length},
      ]}>{selectedPolicies.length ? outstanding.length
        ? <>Check <Button variant="link" disabled={!permissions.bind||!!binding||!!authorization||!quotes.some(q=>outstanding.includes(q.id))} onClick={()=>setAuthorization(quotes.find(q=>outstanding.includes(q.id))??null)}>binding progress</Button> for {outstanding.length} remaining {outstanding.length===1?'policy':'policies'}. Confirm each carrier separately.</>
        : <>All selected policies are bound. Open Policies to review issuance, billing and outstanding handoff tasks.</>
        : quotes.some(q=>q.status==='BOUND') ? <>Check <a href="#quote-packages">binding progress</a> for remaining policies. Open Policies for each recorded handoff.</> : quotes.length ? <>Review recorded terms, then <a href="#quote-packages">compare options and prepare one proposal</a>. Binding follows client signing.</> : "Add a carrier quote or import a PDF, review its terms, then build the client's package."}</RecordTabStatus>}
      {!showForm && !editing && <details className="coverage-entry-section"><summary>Suggested carriers & carrier work</summary><SuggestedCarriers account={account} onEnterQuote={carrierId=>{setNewCarrier(carrierId);setEntryNumber(value=>value+1);setEditing(null);setShowForm(true);}} /></details>}
      <section className="card quotes-card" id="quote-list" aria-label="Quotes">
        <div className="quotes-heading">
          <div>
            <h2>Quotes</h2>
            <p>Review terms and mark completed offers Quoted to use them in a proposal.</p>
          </div>
          <div className="quote-entry-actions"><QuotePdfReview accountId={account.id} carriers={carriers} quotes={quotes} onSaved={()=>void refresh()} onReviewQuote={completeImportedQuote} onOpenDocuments={onOpenDocuments}/><Button
            variant={showForm ? "secondary" : "primary"}
            disabled={!permissions.edit}
            onClick={() => {
              setEditing(null);
              setNewCarrier("");setEntryNumber(value=>value+1);setShowForm(!showForm);
            }}
          >
            {showForm ? "Cancel" : "+ New quote"}
          </Button></div>
        </div>

        <div className="quotes-save-status">
          {/* Per-row status changes share one status line. */}
          <SaveStatus {...statusSave.status} />
        </div>

        {(showForm || editing) && (
          <Modal title={editing?"Edit carrier quote":"Add carrier quote"} className="quote-editor-modal" onClose={closeEditor}>
            {editing?.coverageReviewRequired && <p className="muted small" role="status">This revised quote needs a terms review. Review the retained terms below, then choose the status and save.</p>}
            {discardEditor&&<div className="quote-import-errors" role="alert"><p>Discard the unsaved quote changes?</p><Button variant="secondary" onClick={()=>setDiscardEditor(false)}>Keep editing</Button> <Button onClick={()=>{setDiscardEditor(false);setShowForm(false);setEditing(null);}}>Discard changes</Button></div>}
            <div className="quotes-editor">
            <CoverageForm
              key={editing?.id ?? `new-${entryNumber}`}
              initialCarrierId={newCarrier}
              onBusyChange={setEditorBusy} onDirtyChange={setEditorDirty} compactHeader
              kind="quote"
              accountId={account.id}
              carriers={carriers}
              existing={editing}
              onSaved={(addAnother) => {
                setDiscardEditor(false);setEditorDirty(false);setShowForm(!!addAnother);
                if(addAnother)setEntryNumber(value=>value+1);
                setEditing(null);
                refresh();
              }}
              onCancel={closeEditor}
            />
          </div></Modal>
        )}

        {/* Surfaced rather than ignored: without carriers every row's first
          column reads "—", which is indistinguishable from quotes genuinely
          having no carrier set. */}
        {carrierRes.error && (
          <p className="error-text quotes-feedback" role="alert">
            {carrierRes.error} <Button variant="secondary"  disabled={carrierRes.loading} onClick={() => void carrierRes.refetch()}>Retry carriers</Button>
          </p>
        )}

        {!quoteRes.loaded || (quoteRes.loading && quotes.length === 0) ? (
          <div className="quotes-state" role="status">
            Loading quotes…
          </div>
        ) : quoteRes.error ? (
          <div className="quotes-state quotes-state--error" role="alert">
            <p>{quoteRes.error}</p>
            <Button variant="secondary"  onClick={() => void refresh()}>
              Retry quotes
            </Button>
          </div>
        ) : quotes.length === 0 ? (
          !showForm && !editing && (
            <div className="quotes-state quotes-state--empty">
              <strong>No quotes yet</strong>
              <p>Add a carrier quote to record pricing, coverage, and terms.</p>
            </div>
          )
        ) : (
          <div className="table-wrap quotes-table" aria-busy={quoteRes.loading}>
            <Table aria-label="Carrier quotes">
              <thead>
                <tr>
                  <SortTh
                    label="Carrier"
                    colKey="carrier"
                    sortKey={sortKey}
                    dir={dir}
                    onToggle={toggle}
                  />
                  <SortTh
                    label="Lines"
                    colKey="lines"
                    sortKey={sortKey}
                    dir={dir}
                    onToggle={toggle}
                  />
                  <SortTh
                    label="Premium"
                    colKey="premium"
                    sortKey={sortKey}
                    dir={dir}
                    onToggle={toggle}
                  />
                  <SortTh
                    label="Commission"
                    colKey="commission"
                    sortKey={sortKey}
                    dir={dir}
                    onToggle={toggle}
                  />
                  <th>Terms</th>
                  <SortTh
                    label="Effective"
                    colKey="effective"
                    sortKey={sortKey}
                    dir={dir}
                    onToggle={toggle}
                  />
                  <SortTh
                    label="Offer valid through"
                    colKey="offerExpiry"
                    sortKey={sortKey}
                    dir={dir}
                    onToggle={toggle}
                  />
                  <SortTh
                    label="Status"
                    colKey="status"
                    sortKey={sortKey}
                    dir={dir}
                    onToggle={toggle}
                  />
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {displayQuotes.map((qt) => {
                  const terms = readStoredTerms(qt);
                  return (
                  <tr key={qt.id}>
                    <td>{carrierName(qt.carrierId)}{selectedPolicies.includes(qt.id)&&<span className="quote-selected-policy">Client selected</span>}{terms.ok ? terms.coverageDetails.quoteReference && <span className="quote-reference-label">Ref {terms.coverageDetails.quoteReference}</span> : <span className="quote-reference-label error-text">Review saved terms</span>}</td>
                    <td className="small">
                      {(qt.lines ?? []).filter(Boolean).join(", ") || "—"}
                    </td>
                    <td>{fmtMoney(qt.premium)}<PolicyCharges source={qt} /></td>
                    <td className="small">{commissionCell(qt)}</td>
                    <td className="small">{termsSummary(qt)}</td>
                    <td>{fmtDate(qt.effectiveDate)}</td>
                    <td><QuoteOfferExpiry quote={qt} today={today} /></td>
                    <td>
                      {isOpenQuoteStatus(qt.status) ? (
                        <Select
                          className="quote-status-select"
                          aria-label="Quote status"
                          disabled={!terms.ok || !permissions.edit || statusSave.busy || !!binding}
                          value={qt.status}
                          onChange={(e) =>
                            setStatus(qt, e.target.value as Quote["status"])
                          }
                        >
                          {[...SELECTABLE_QUOTE_STATUSES]
                            .sort((a, b) => a.localeCompare(b))
                            .map((s) => (
                              <option key={s}>{s}</option>
                            ))}
                        </Select>
                      ) : <Badge {...statusBadge(QUOTE_STATUS_BADGE, qt.status)} />}
                    </td>
                    <td>
                      <div className="quotes-row-actions">
                        <Button variant="link"
                          className="quote-action"
                          disabled={!permissions.edit || (!permissions.assigned && !["DRAFT", "SUBMITTED", "QUOTED"].includes(qt.status))}
                          onClick={() => {
                            setShowForm(false);
                            setEditing(qt);
                          }}
                        >
                          Edit
                        </Button>
                        <Button variant="link" className="quote-action" aria-label="Delete quote" disabled={!permissions.edit || !permissions.assigned || statusSave.busy || !!binding} onClick={()=>{setDeleting(qt);setDeleteError('');}}>Delete</Button>
                        {terms.ok && isOpenQuoteStatus(qt.status) && (
                          <>
                            {selectedPolicies.includes(qt.id)&&['QUOTED','PRESENTED'].includes(qt.status)&&<Button variant="primary" className="quote-action" disabled={!permissions.bind||!!binding} onClick={()=>setAuthorization(qt)}>Binding progress</Button>}
                            <details className="quote-later-actions"><summary>Binding & policy</summary><p className="small muted">Requires client authorization and carrier confirmation.</p><Button variant="link"
                              className="quote-action"
                              disabled={!permissions.bind || statusSave.busy || !!binding}
                              onClick={() => { setSetupDeferred(false); setBinding(qt); }}
                            >
                              Record policy
                            </Button>
                            {!selectedPolicies.includes(qt.id)&&["QUOTED", "PRESENTED"].includes(qt.status) && <Button variant="link" className="quote-action" disabled={!permissions.bind} onClick={()=>setAuthorization(qt)}>Binding progress</Button>}</details>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </Table>
          </div>
        )}

        {deleting&&<Modal title="Delete carrier quote?" onClose={()=>{if(!deleteBusy)setDeleting(null);}} className="quote-delete-modal"><p><strong>{carriers.find(c=>c.id===deleting.carrierId)?.name??'Carrier quote'}</strong> · {fmtMoney(deleting.premium)} · {deleting.lines?.join(', ')}</p>{quoteReference(deleting)&&<p className="quote-reference-label">Ref {quoteReference(deleting)}</p>}<p>This removes the quote from the account. Quotes used in packages, proposals, binding or billing must be retained.</p>{!canDelete?<p role="status">An administrator can delete an unused quote. Your current role does not have delete permission.</p>:quoteDeletionReason(deleting)?<p role="status">{quoteDeletionReason(deleting)}</p>:<Button variant="primary" disabled={deleteBusy} onClick={()=>void deleteQuote()}>{deleteBusy?'Checking and deleting…':'Delete quote permanently'}</Button>} <Button variant="secondary" disabled={deleteBusy} onClick={()=>setDeleting(null)}>Keep quote</Button>{deleteError&&<p className="error-text" role="alert">{deleteError}</p>}</Modal>}
        {authorization && <BindingProgress summary={[carrierName(authorization.carrierId),authorization.lines?.join(', '),fmtMoney(authorization.premium)].filter(Boolean).join(' · ')} accountId={account.id} quoteId={authorization.id} onClose={()=>setAuthorization(null)} onConfirmed={()=>{setBinding(authorization);setAuthorization(null);}}/>}
        {binding && (
          <BindForm
            key={binding.id}
            quote={binding}
            account={account}
            onDone={(updated, pending) => {
              setSetupDeferred(!!pending);
              setBinding(null);
              refresh();
              if (updated) onAccountChange(updated);
            }}
            error={bindError} onError={setBindError}
          />
        )}
        {setupDeferred && <p className="quotes-feedback" role="status">
          Policy created. An Owner must finish setup in Commissions before employee earnings can be calculated.
        </p>}
        {bindError && !binding && (
          <p className="error-text quotes-feedback" role="alert">
            {bindError}
          </p>
        )}
      </section>
      <QuotePackages accountId={account.id} quotes={quotes} carriers={carrierRows} onSelectedPolicies={showSelection}/>
    </div>
  );
}

function BindForm({
  quote,
  account,
  onDone,
  onError,error,
}: {
  error:string;
  quote: Quote;
  account: Account;
  onDone: (updatedAccount: Account | null, setupPending?: boolean) => void;
  onError: (msg: string) => void;
}) {
  const owner = useIsOwner();
  const [writerId,setWriterId]=useState('');
  const [ownerWritten,setOwnerWritten]=useState(false);
  const writers=useAsyncResource(async()=>{
    if (!owner) return;
    const [accounts,people]=await Promise.all([
      communicationRequest('commercialTable',{accountIds:[account.id]}),
      communicationRequest('team',{}),
    ]);
    const servicingId=accounts.items?.find(a=>a.accountId===account.id)?.salespersonId;
    const team=(people.team??[]).filter(person=>person.enabled);
    return {servicingId,team,assigned:team.find(p=>p.userId===servicingId)?.name};
  },[account.id,owner]);
  const clientProof=useAsyncResource(()=>communicationRequest('bindingWorkflow',{accountId:account.id,quoteId:quote.id}),[account.id,quote.id,quote.updatedAt],{live:true});
  const proofReady=clientProof.data?.binding?.state==='CONFIRMED'&&clientProof.data.proposals.some(p=>p.id===clientProof.data?.binding?.proposalId&&p.ready);

  const [policyNumber, setPolicyNumber] = useState("");
  const invalidNumber = !!policyNumber.trim() && !carrierPolicyNumber(policyNumber);
  const [premium, setPremium] = useState(quote.premium == null ? "" : String(quote.premium));
  const [agencyRate, setAgencyRate] = useState(quote.commissionPct == null ? "" : String(quote.commissionPct));
  const [confirmed, setConfirmed] = useState(false);
  /**
   * Reuse the fee quote's recorded answer; otherwise there is no default.
   * Bill type decides whether anyone here is supposed to collect
   * the premium, and a pre-selected answer to that is one nobody reads — the
   * first policy silently marked agency bill when the carrier is billing the
   * association directly is an invoice sent for money already paid.
   */
  const [billType, setBillType] = useState<BillType | "">(quote.billType ?? "");
  const [recordingRenewal, setRecordingRenewal] = useState(false);
  const [renewalEvidence, setRenewalEvidence] = useState("");
  const [hoaCollects, setHoaCollects] = useState(false);
  const issuedRenewal = owner && recordingRenewal;
  const redirected = quote.carrierBillToAgency === true;
  const ipfs = usesIpfs(quote);
  const carrierBillType = redirected ? "DIRECT" : (issuedRenewal || quote.clientBillingSelected === true || ipfs) && quote.billType ? quote.billType : billType;
  const [enteredIpfsRef, setIpfsAgreementRef] = useState("");
  const ipfsAgreementRef = quote.ipfsQuoteRef || enteredIpfsRef;
  const [ipfsConfirmation, setIpfsConfirmation] = useState("");
  const ipfsKey = JSON.stringify([quote.id, packageTerms(quote), ipfsAgreementRef.trim()]);
  const collectionBillType = redirected || (issuedRenewal && quote.clientBillingSelected !== true && carrierBillType === "DIRECT" && hoaCollects) ? "AGENCY" : carrierBillType;
  const renewalReady = !issuedRenewal || Boolean(quote.commissionPct != null && renewalEvidence.trim() && policyNumber.trim());
  const hasBrokerFee = (quote.brokerFee ?? 0) > 0;
  const allowPendingSetup = !issuedRenewal && !ipfs && !hasBrokerFee;
  const separateFee = carrierFeeOnly(quote);
  const [paymentConfirmation, setPaymentConfirmation] = useState('');
  const paymentPreview = useAsyncResource(
    () => readCarrierPaymentPreview(quote.id, carrierBillType, issuedRenewal),
    [quote.id, quote.updatedAt, carrierBillType, issuedRenewal],
    { manual: !carrierBillType || (hasBrokerFee && !separateFee && collectionBillType !== "AGENCY"), clearDataOnError: () => true , live: true },
  );
  const paymentKey = JSON.stringify({ carrierBillType, issuedRenewal, preview: paymentPreview.data });
  const paymentReady = !!paymentPreview.data && !paymentPreview.loading && !paymentPreview.error &&
    (!paymentPreview.data.setupPending || allowPendingSetup) &&
    (!paymentPreview.data.payment || paymentConfirmation === paymentKey);
  const [saving, setSaving] = useState(false);
  useLiveUpdateBlock(saving);
  const feeStatus = useAsyncResource(async () => {
    if (!(quote.brokerFee && quote.brokerFee > 0)) return null;
    const fees = await readBrokerFeeStatus(account.id, [quote.id]);
    return fees.find(fee => fee.quoteId === quote.id) ?? null;
  }, [quote.id, quote.brokerFee, account.id], { initialData: null as BrokerFeeStatus | null, errorMessage: "Could not load broker fee status", live: { protectEdits: false, intervalMs: 15_000 } });
  const currentFeeSigned = Boolean(feeStatus.data?.signedAt && feeStatus.data.amountCents === brokerFeeCents(quote.brokerFee) && feeStatus.data.terms === authorizedQuoteTerms(quote));
  const feeReady = !separateFee || (!feeStatus.loading && !feeStatus.error && currentFeeSigned &&
    feeStatus.data!.submittedCents >= feeStatus.data!.amountCents && !feeStatus.data!.refundedCents);
  const ipfsReady = !ipfs || Boolean(ipfsAgreementRef.trim() && ipfsConfirmation === ipfsKey && (!hasBrokerFee || currentFeeSigned));
  const bindLock = useRef(false);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);

  // A quote must carry real terms before it can become a policy.
  const blockers = [
    quote.coverageReviewRequired && "review of the retained terms from the revised quote",
    issuedRenewal && quote.bindAuthorizedAt && quote.bindAuthorizedTerms !== authorizedQuoteTerms(quote) && "renewed client authorization for the changed terms",
    !quote.carrierId && "a carrier",
    !(quote.premium && quote.premium > 0) && "a premium",
    !quote.effectiveDate && "an effective date",
    !quote.expirationDate && "an expiration date",
    quote.commissionPct == null && (ipfs || hasBrokerFee) && "the exact agency commission percentage",
    !(quote.lines ?? []).filter(Boolean).length && "at least one line",
    hasBrokerFee && !separateFee && quote.billType !== "AGENCY" && "agency billing for the broker fee",
  ].filter(Boolean) as string[];

  const bindReady = !invalidNumber && !!carrierBillType && (!hasBrokerFee || separateFee || collectionBillType === "AGENCY") &&
    renewalReady && (issuedRenewal || proofReady) && feeReady && confirmed && paymentReady && ipfsReady && !!premium &&
    (quote.commissionPct == null ? allowPendingSetup : !!agencyRate);

  async function bind() {
    // Belt and braces: the button is disabled without one, but `bind` is the
    // thing that writes the row and an unset bill type must never reach it.
    if (!bindReady || !carrierBillType || bindLock.current) return;
    bindLock.current = true;
    let policyCreated = false;
    setSaving(true);
    onError("");
    try {
      const result = await bindCommissionPolicy({
        quoteId: quote.id, terms: packageTerms(quote), premium, agencyRate, billType: collectionBillType, policyNumber,
        ...(allowPendingSetup ? { allowPendingSetup: true } : {}),
        ...(owner && writers.data?.servicingId ? {expectedSalespersonId:writers.data.servicingId} : {}),
        ...(owner && writerId ? {originalWriterId:writerId, ownerWritten} : {}),
        ...(ipfs ? { ipfsAgreementRef: ipfsAgreementRef.trim(), ipfsConfirmed: true } : {}),
        ...(issuedRenewal ? { issuedRenewalEvidence: renewalEvidence.trim(), carrierBillType } : {}),
        carrierTermsVersion: paymentPreview.data!.carrierTermsVersion,
        carrierArrangementId: paymentPreview.data!.payment?.id,
      });
      policyCreated = true;
      // The bind service completes policy links with its captured authority.
      // A shared lead may become inaccessible to this browser on conversion.
      if (live.current) onDone(result.account, result.commissionSetupPending);
    } catch (err) {
      const message = friendlyError(err, "Bind failed");
      if (live.current) onError(policyCreated ? `Policy created, but binding did not finish: ${message}. Check the policies and account before retrying.` : message);
      if (policyCreated && live.current) onDone(null);
      if (!policyCreated && live.current) void paymentPreview.refetch();
    } finally {
      bindLock.current = false;
      setSaving(false);
    }
  }

  return (
    <Modal title="Record confirmed coverage" className="binding-dialog" onClose={()=>{if(!saving)onDone(null);}}>
    <section
      className="quote-flow-panel quote-flow-panel--bind"
      aria-label="Bind quote"
    >
      <div className="binding-summary">{quote.lines?.join(', ')} · {fmtMoney(quote.premium)} · {quote.effectiveDate}</div>
      {error&&<p role="alert" className="error-text">{error}</p>}
      {!issuedRenewal && !proofReady && <p className="warning-text">Complete client signing and carrier confirmation in Binding progress first.</p>}
      {!issuedRenewal && clientProof.error && <p role="alert">{clientProof.error}</p>}
      <p className="small muted">
        Creates a policy
        {account.stage === "LEAD" ? " and converts this lead to a client" : ""}.
      </p>
      {blockers.length > 0 ? (
        <>
          <p className="error-text">
            This quote can't be bound yet — it needs {blockers.join(", ")}. Edit
            the quote details first.
          </p>
          <div className="form-actions quote-flow-actions">
            <Button variant="secondary"  onClick={() => onDone(null)}>
              Close
            </Button>
          </div>
        </>
      ) : (
        <>
          {quote.commissionPct == null && <p className="warning-text">Commission percentage is missing. Coverage can proceed. Check the commission setup owner under Policies after binding. Payroll remains on hold for affected receipts.</p>}
          <p className="small muted">Confirm the exact commissionable premium and agency percentage from the accepted quote. To change either amount, edit the quote first. Producer earnings follow receipts and the agreement saved by the Owner. Broker fees use the same producer share, separately from carrier commission.</p>
          {separateFee && !feeReady && !feeStatus.loading && <p className="small warning-text">Open Invoices to check the separate HOA fee and disclosure before binding.</p>}
          {owner && <label><Input type="checkbox" checked={issuedRenewal} disabled={saving} onChange={e => {
            setRecordingRenewal(e.target.checked);
            setHoaCollects(false);
            setConfirmed(false);
            setPaymentConfirmation("");
          }} /> Record an already-issued renewal</label>}
          {owner && <div className="field">
            <label htmlFor="bind-original-writer">Original writer</label>
            <Select id="bind-original-writer" disabled={saving || writers.loading} value={writerId} onChange={e=>{
              setWriterId(e.target.value); setOwnerWritten(false); setConfirmed(false);
            }}>
              <option value="">Account salesperson{writers.data?.assigned ? ' · '+writers.data.assigned : ''}</option>
              {writers.data?.team.map(p=><option value={p.userId} key={p.userId}>{p.name || p.email}</option>)}
            </Select>
            <span className="small muted">{writers.error ? 'Could not load other writers. Reopen to change the writer.' :
              'Choose who wrote this term. The account salesperson keeps servicing and follow-up tasks.'}</span>
            <label><Input type="checkbox" checked={ownerWritten} disabled={saving || !writerId}
              onChange={e=>{setOwnerWritten(e.target.checked);setConfirmed(false);}}/> Owner-written · agency only, no employee commission</label>
            {!writerId && <span className="small muted">For owner-written business, select the owner by name.</span>}
          </div>}
          {issuedRenewal && <label className="field">Renewal evidence
            <Input value={renewalEvidence} maxLength={2000} disabled={saving} onChange={e => setRenewalEvidence(e.target.value)} />
          </label>}
          {(quote.brokerFee ?? 0) > 0 && <div className="small" role="status"><strong>Broker fee: {fmtMoney(quote.brokerFee)}</strong><p>{feeStatus.loading ? (ipfs ? "Checking signed disclosure…" : "Checking signed disclosure and payment…") : feeStatus.error || (!currentFeeSigned ? "Client signature is needed on the current broker fee disclosure." : ipfs ? "Disclosure signed." : feeStatus.data!.collectedCents >= feeStatus.data!.amountCents ? "Disclosure signed · payment received." : feeStatus.data!.submittedCents >= feeStatus.data!.amountCents ? "Disclosure signed · payment submitted and clearing." : "Disclosure signed · fee payment is still needed.")}</p>{feeStatus.error && <Button variant="link" disabled={feeStatus.loading || saving} onClick={() => void feeStatus.refetch()}>Retry fee status</Button>}</div>}
          <div className="form-grid">
            <label className="field">Exact policy premium ($)<Input aria-label="Exact policy premium" inputMode="decimal" value={premium} disabled={saving} onChange={e => { setPremium(e.target.value); setConfirmed(false); }} /></label>
            {quote.commissionPct == null ? <p className="small muted">{issuedRenewal
              ? 'Add the agency commission percentage to the quote before recording an issued renewal.'
              : 'Agency commission rate pending. An Owner must verify it in Commissions.'}</p> :
            <label className="field">Agency commission (%)<Input aria-label="Agency commission percentage" inputMode="decimal" value={agencyRate} disabled={saving} onChange={e => { setAgencyRate(e.target.value); setConfirmed(false); }} /></label>}
            <div className="field">
              <label htmlFor="bind-bill-type">{issuedRenewal ? "Carrier bill type (required)" : "Bill type (required)"}</label>
              <Select
                id="bind-bill-type"
                value={carrierBillType}
                disabled={saving || (issuedRenewal && !!quote.billType) || hasBrokerFee || ipfs || redirected || quote.clientBillingSelected === true}
                onChange={(e) => setBillType(e.target.value as BillType | "")}
              >
                <option value="">Choose…</option>
                {BILL_TYPE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value} disabled={hasBrokerFee && !separateFee && !redirected && o.value === "DIRECT"}>
                    {o.label}
                  </option>
                ))}
              </Select>
              {redirected ? <p className="small muted">The carrier bills HOA directly. {ipfs ? "IPFS collects from the client." : "HOA collects from the client."}</p> : hasBrokerFee && <p className="small muted">Broker fees require agency billing, as set on the accepted quote.</p>}
            </div>
            <div className="field">
              <label htmlFor="bind-policy-number">
                {issuedRenewal ? "Issued policy number (required)" : "Policy number (can be added later)"}
              </label>
              <Input
                id="bind-policy-number"
                aria-invalid={invalidNumber}
                aria-describedby={invalidNumber ? 'bind-number-error' : undefined}
                value={policyNumber}
                maxLength={issuedRenewal ? 128 : undefined}
                disabled={saving}
                onChange={(e) => setPolicyNumber(e.target.value)}
              />
              {invalidNumber && <small id="bind-number-error" role="alert" className="error-text">Enter the carrier policy number or leave it blank until issued.</small>}
            </div>
          </div>
          {ipfs && (
            <fieldset disabled={saving}>
              <legend>IPFS collection confirmation</legend>
              <label className="field">
                IPFS agreement reference
                <Input value={ipfsAgreementRef} readOnly={Boolean(quote.ipfsQuoteRef)} maxLength={200}
                  onChange={e => { setIpfsAgreementRef(e.target.value); setIpfsConfirmation(""); }} />
              </label>
              <label>
                <Input type="checkbox" checked={ipfsConfirmation === ipfsKey} disabled={!ipfsAgreementRef.trim()}
                  onChange={e => setIpfsConfirmation(e.target.checked ? ipfsKey : "")} />
                {' '}I verified the signed IPFS agreement and confirmed that IPFS received the client’s down payment.
              </label>
            </fieldset>
          )}
          {!redirected && quote.clientBillingSelected !== true && issuedRenewal && carrierBillType === "DIRECT" && <label><Input type="checkbox" checked={hoaCollects} disabled={saving} onChange={e => setHoaCollects(e.target.checked)} /> HOA will collect the premium</label>}
          {carrierBillType === "DIRECT" && !issuedRenewal && !redirected && (
            <p className="small muted">
              The carrier bills the association and pays us commission
              afterwards.
            </p>
          )}
          {carrierBillType && (
            <div className="card" aria-label="Carrier commission payment arrangement">
              {paymentPreview.loading && <p className="small muted">Loading carrier payment terms…</p>}
              {paymentPreview.error && <p role="alert">{paymentPreview.error}</p>}
              {paymentPreview.data && !paymentPreview.loading && !paymentPreview.error && (
                <>
                  <p><strong>{COMMISSION_BASES[paymentPreview.data.basis]}</strong></p>
                  {paymentPreview.data.setupPending ? <p role="status">{allowPendingSetup
                    ? 'Carrier terms are missing. An Owner must complete commission setup after binding.'
                    : 'An Owner must configure the carrier terms before binding this quote.'}</p> : paymentPreview.data.payment ? (
                    <>
                      <p className="small">
                        Payor: {paymentPreview.data.payment.payor}. Remittance: {({ ONCE: 'once', MONTHLY: 'monthly', QUARTERLY: 'quarterly' })[paymentPreview.data.payment.cadence]}.
                        {' '}Trigger: {({ BIND: 'bind date', EFFECTIVE: 'policy effective date', COLLECTION: 'premium collection', EARNED: 'coverage provided' })[paymentPreview.data.payment.trigger]}.
                        {' '}Calendar-day lag: {paymentPreview.data.payment.lagDays}.
                        {paymentPreview.data.payment.cutoffDay !== undefined && ` Statement cutoff day: ${paymentPreview.data.payment.cutoffDay} (clamped to month end).`}
                        {paymentPreview.data.payment.paymentDay !== undefined && ` Payment day: ${paymentPreview.data.payment.paymentDay} (clamped to month end).`}
                      </p>
                      {paymentPreview.data.basis === 'COLLECTED' && <p className="small muted">Expected receipt amounts require collection information or an Owner-entered schedule.</p>}
                      <label><Input type="checkbox" checked={paymentConfirmation === paymentKey} disabled={saving} onChange={e => setPaymentConfirmation(e.target.checked ? paymentKey : '')} /> I reviewed the carrier commission payment arrangement.</label>
                    </>
                  ) : <p className="small muted">{paymentPreview.data.basis === 'UNSPECIFIED' ? 'Actual receipt tracking is enabled. Payment timing is not configured; producer earnings follow reconciled receipts.' : 'Legacy carrier terms: receipt timing is unconfirmed. An Owner can add structured terms; producer earnings continue to follow actual receipts.'}</p>}
                </>
              )}
              <Button variant="secondary" type="button"  disabled={saving || paymentPreview.loading} onClick={() => { setPaymentConfirmation(''); void paymentPreview.refetch(); }}>Refresh carrier payment terms</Button>
            </div>
          )}
          <label><Input type="checkbox" checked={confirmed} disabled={saving} onChange={e => setConfirmed(e.target.checked)} /> {quote.commissionPct == null
            ? 'I confirmed the premium and will leave commission setup pending.'
            : 'I confirmed the exact premium and agency commission percentage.'}</label>
          <div className="form-actions quote-flow-actions">
            <Button variant="primary"

              disabled={saving || !bindReady}
              onClick={bind}
            >
              {issuedRenewal ? saving ? "Recording…" : "Record renewal" : saving ? "Binding…" : "Confirm bind"}
            </Button>
            <Button variant="secondary"  disabled={saving} onClick={() => onDone(null)}>
              Cancel
            </Button>
          </div>
        </>
      )}
    </section></Modal>
  );
}
