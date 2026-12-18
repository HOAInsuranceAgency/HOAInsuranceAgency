import {AssignmentForm} from './CommissionPlanSettings';
import {CommissionSetupReviewContext,CommissionSetupRequirementsContext,useCommissionSetupReview} from '../lib/commissionSetupReview';
import { useEffect,useRef,useState,type ReactNode } from "react";
import type {
CommissionAccount,
CommissionOverview,
} from "../../../shared/commissions";
import { isAuthorizationError } from "../../../shared/authorizationError";
import { client } from "../lib/client";
import { accountKey } from "../../../shared/commissionSource";
import { policySearchTerms, searchPolicyPages, displayPolicyNumber, type PolicySourceContext } from "../lib/commissionPolicySearch";
import { useCommissionUnsavedChanges as useUnsavedChanges } from "../lib/commissionEditProtection";
import { commissionWorkflowAction as commissionAction } from "../lib/commissions";
import { communicationRequest } from "../lib/communications";
import { useAsyncResource } from "../lib/useAsyncResource";
import CommissionPanel from "./CommissionPanel";
import { Button } from './ui/Button';
import { Input } from './ui/Input';
import { Select } from './ui/Select';
import { Table } from './ui/Table';

type Context = {
  accountId: string;
  accountName: string;
  classification: CommissionAccount | null;
  suggestedProducerId: string;
  boundOn: string;
  effectiveDate: string;
  expirationDate: string;
  premium: number | null;
  agencyRate: number | null;
  transaction: string;
  updatedAt: string;
};
export default function CommissionPolicyLink({
  policyNumber,
  sourceContext,
  carrierId,
  data,
  refresh,
  adopted,
  renderAccountSetup,
  denied,
}: {
  policyNumber: string;
  sourceContext?: PolicySourceContext;
  carrierId: string;
  data: CommissionOverview;
  refresh: () => Promise<void>;
  adopted: (id: string) => void;
  renderAccountSetup: (id: string, saved: () => Promise<void>) => ReactNode;
  denied: (error: unknown) => void;
}) {
  const insured = sourceContext?.insured?.trim() ?? "";
  const term = sourceContext?.effectiveDate;
  const [accountQuery,setAccountQuery]=useState(insured || term || "");
  const [refreshError,setRefreshError]=useState("");
  const trackedMatches = data.policies.filter(p => p.carrierId === carrierId && accountKey(accountQuery).length >= 2 &&
    accountKey(p.accountName+" "+p.effectiveDate+" "+displayPolicyNumber(p.policyNumber,p.id)).includes(accountKey(accountQuery)))
    .sort((a,b)=>Number(b.effectiveDate===term)-Number(a.effectiveDate===term));
  const accounts = new Map((data.accounts ?? []).map(a=>[a.id,a.name]));
  for (const p of data.policies) accounts.set(p.accountId,p.accountName);
  const accountIds = insured ? [...accounts].filter(([,name])=>accountKey(name)===accountKey(insured)).map(([id])=>id).sort() : [];
  const knownAccount = accountIds.length===1 ? accountIds[0] : undefined;
  const [search, setSearch] = useState(policyNumber),
    [query, setQuery] = useState(policyNumber),
    [cursor, setCursor] = useState<string | undefined>(),
    [policyId, setPolicy] = useState("");
  const linkedNumbers = JSON.stringify(data.policies.filter(p=>p.carrierId===carrierId)
    .map(p=>[p.id,p.policyNumber]).sort(([a],[b])=>a.localeCompare(b)));
  const resource = useAsyncResource(
    async () => {
      const useSource = query === policyNumber;
      const filters = [
        ...(query.trim().length>=2 ? policySearchTerms(query).map(value => ({policyNumber:{contains:value}})) : []),
        ...(useSource && term ? [{effectiveDate:{eq:term}}] : []),
        ...(useSource && knownAccount ? [{accountId:{eq:knownAccount}}] : []),
      ];
      if (!filters.length) return { data: [], nextToken: null };
      try {
        return await searchPolicyPages(nextToken => client.models.Policy.list({
          filter: {
            and: [
              { carrierId: { eq: carrierId } },
              { or: filters },
            ],
          },
          selectionSet: ["id","accountId","account.name","policyNumber","effectiveDate","expirationDate","commissionSnapshotId","commissionSetupPending"],
          limit: 100,
          nextToken,
        }), cursor);
      } catch (error) {
        if (isAuthorizationError(error)) denied(error);
        throw error;
      }
    },
    [query, cursor, carrierId, term, knownAccount, policyNumber, linkedNumbers],
    { clearDataOnError: () => true },
  );
  const context = useAsyncResource(
    async () =>
      policyId
        ? commissionAction<Context>("policyIntakeContext", { policyId })
        : null,
    [policyId],
    { clearDataOnError: () => true },
  );
  return (
    <div className="intake-policy-link">
      <p className="small muted">Check the insured, policy start and original producer before choosing a term.
        {sourceContext && " The initial search includes this carrier’s matching numbers, account or start date. A different number starts a new search."}</p>
      <div className="intake-actions">
        <label className="field">
          Policy number search
          <Input value={search} onChange={(e) => setSearch(e.target.value)} />
        </label>
        <Button
          variant="secondary"
          disabled={resource.loading || search.trim().length < 2}
          onClick={() => {
            setQuery(search);
            setCursor(undefined);
            setPolicy("");
            if (query === search && !cursor) void resource.refetch();
          }}
        >
          Search CRM policies
        </Button>
      </div>
      <details className="commission-account-search" open={!!(insured || term)}>
        <summary>Find a tracked policy by account or term</summary>
        <div className="intake-actions">
          <label className="field">Account name or effective date
            <Input value={accountQuery} onChange={e=>setAccountQuery(e.target.value)} placeholder="Account or YYYY-MM-DD"/>
          </label>
          <Button type="button" variant="link" onClick={async()=>{
            setRefreshError("");
            try { await refresh(); await resource.refetch(); }
            catch(error) {
              if (isAuthorizationError(error)) denied(error);
              else setRefreshError("Could not refresh linked policies. Try again.");
            }
          }}>Refresh linked policies</Button>
        </div>
        {refreshError&&<p role="alert" className="error-text">{refreshError}</p>}
        {accountQuery.trim().length>=2&&!trackedMatches.length&&<p>No tracked terms found for this search. Check CRM results below.</p>}
        {trackedMatches.map(p=>{
          const differentTerm = !!term && p.effectiveDate!==term;
          const differentAccount = !!knownAccount && knownAccount!==p.accountId;
          return <div className="commission-term-match" key={p.id}>
            <div><strong>{p.accountName}</strong> · {p.effectiveDate} · {displayPolicyNumber(p.policyNumber,p.id)}
              <div className="small muted">{p.producerName} · {p.producerBps/100}% · {p.agreement}</div>
              {differentTerm && <div className="small error-text">This term starts on a different date. Check the statement start date of {term} first.</div>}
              {differentAccount && <div className="small error-text">This policy belongs to another account. Verify the insured on the source row.</div>}
            </div>
            <Button type="button" disabled={differentTerm||differentAccount} onClick={()=>adopted(p.id)}>Match this term</Button>
          </div>;
        })}
      </details>
      {resource.error && (
        <p className="error-text" role="alert">
          {resource.error} <Button type="button" onClick={()=>void resource.refetch()}>Retry policy search</Button>
        </p>
      )}
      {resource.loading && <p>Searching…</p>}
      <div className="commission-scroll">
        <Table aria-label="CRM policy results">
          <thead>
            <tr>
              <th>Policy</th>
              <th>Term</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {!resource.loading && resource.data?.data.map((p) => {
              const tracked = data.policies.find(t=>t.carrierId===carrierId && t.id===(p.commissionSnapshotId || p.id));
              const account = p.account?.name || tracked?.accountName || accounts.get(p.accountId);
              const reason = tracked && p.accountId && tracked.accountId!==p.accountId ? "The linked account differs. Check the policy before matching."
                : p.commissionSetupPending ? "Finish the original binding in Commission setup due before matching this policy."
                : p.commissionSnapshotId && !tracked ? "Already linked. Refresh linked policies to load tracking."
                : knownAccount && p.accountId && p.accountId!==knownAccount ? "Different account. Check the insured on the statement."
                : term && (p.effectiveDate || tracked?.effectiveDate) && (p.effectiveDate || tracked?.effectiveDate)!==term ? "Different start date. Check the source term before matching."
                : "";
              return <tr key={p.id}>
                <td>{account && <div><strong>{account}</strong></div>}{displayPolicyNumber(p.policyNumber,p.id)}
                  {p.policyNumber&&p.policyNumber!==query&&policySearchTerms(query).some(value=>value.length>=5&&p.policyNumber!.toUpperCase().includes(value.toUpperCase()))&&
                    <div className="small muted">Core number found in a different format. Verify the account and effective date.</div>}
                </td>
                <td>{p.effectiveDate} – {p.expirationDate}
                  {tracked && <div className="small muted">{tracked.producerName} · {tracked.producerBps/100}%</div>}
                </td>
                <td>{reason ? <span className="small muted">{reason}</span> :
                  <Button type="button" variant="secondary" disabled={search!==query} onClick={()=>tracked ? adopted(tracked.id) : setPolicy(p.id)}>
                    {tracked ? "Use this policy" : "Complete commission tracking"}
                  </Button>}
                </td>
              </tr>;
            })}
          </tbody>
        </Table>
      </div>
      {resource.data?.nextToken && (
        <Button
          variant="secondary"
          onClick={() => setCursor(resource.data?.nextToken ?? undefined)}
        >
          {resource.data.data.length ? "More matching policies" : "Continue searching more policies"}
        </Button>
      )}
      {!resource.loading && resource.data && !resource.data.data.length && !trackedMatches.length && (
        <p className="small muted">
          {resource.data.nextToken
            ? "Still searching this carrier's policies. Continue searching more policies; this is not a final no-match result."
            : "No matching policy found for this carrier. Check the statement carrier and search the core policy number without its prefix or suffix."}
        </p>
      )}
      {context.error && (
        <p className="error-text" role="alert">
          {context.error} <Button type="button" onClick={()=>void context.refetch()}>Retry loading policy details</Button>
        </p>
      )}
      {policyId && context.loading && <p>Loading CRM policy details…</p>}
      {policyId && context.data && (
        <PolicyTrackingForm
          key={policyId}
          context={context.data}
          policyId={policyId}
          data={data}
          refresh={refresh}
          adopted={adopted}
          renderAccountSetup={renderAccountSetup}
          reloadContext={context.refetch}
          denied={denied}
        />
      )}
    </div>
  );
}
function PolicyTrackingForm({
  context: c,
  policyId,
  data,
  refresh,
  adopted,
  renderAccountSetup,
  reloadContext,
  denied,
}: {
  context: Context;
  policyId: string;
  data: CommissionOverview;
  refresh: () => Promise<void>;
  adopted: (id: string) => void;
  renderAccountSetup: (id: string, saved: () => Promise<void>) => ReactNode;
  reloadContext: () => Promise<void>;
  denied: (e: unknown) => void;
}) {
  const setupReview=useCommissionSetupReview();
  const [draft, setDraft] = useState({
    producerId: c.suggestedProducerId,
    boundOn: c.boundOn,
    effectiveDate: c.effectiveDate,
    expirationDate: c.expirationDate,
    premium: c.premium == null ? "" : String(c.premium),
    agencyRate: c.agencyRate == null ? "" : String(c.agencyRate),
    transaction: c.transaction,
  });
  const historyNeedsReview = !c.classification?.firstBoundOn || !!c.classification.neverBound ||
    (!!draft.boundOn && c.classification.firstBoundOn > draft.boundOn);
  const originalFields = useRef({ ...draft });
  const initial = useRef(JSON.stringify(draft)),
    [confirmed, setConfirmed] = useState(false),
    [correct, setCorrect] = useState(false),
    [receiptOnly, setReceiptOnly] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const lock = useRef(false);
  const historyError = /first.?bind|policy history/i.test(error);
  useEffect(() => { setConfirmed(false); }, [c.classification?.version]);
  const { markClean } = useUnsavedChanges(
    JSON.stringify(draft) !== initial.current || receiptOnly || confirmed,
    { busy },
  );
  const team = useAsyncResource(
    () =>
      communicationRequest("team", {}),
    [],
    { clearDataOnError: () => true },
  );
  const plan = data.plans.find((p) => p.producerId === draft.producerId);
  const rateDate=draft.transaction==='NEW'?draft.boundOn:draft.effectiveDate;
  const earliest=plan?.terms[0],cutoff=earliest?.accountBoundFrom??plan?.accountBoundFrom;
  const planCoversDate=plan?.terms.some(t=>t.from<=rateDate&&(!t.to||t.to>=rateDate))||
    !!(earliest&&cutoff&&c.classification?.firstBoundOn&&c.classification.firstBoundOn<cutoff&&rateDate<cutoff&&earliest.from<=cutoff&&(!earliest.to||earliest.to>=cutoff));
  const field = (key: keyof typeof draft, label: string, type = "text") => (
    <label className="field" key={key}>
      {label}
      {originalFields.current[key] && !correct && key !== "transaction" ? (
        <>
          <strong>{draft[key]}</strong>
          <span className="small muted">From CRM</span>
        </>
      ) : (
        <Input
          type={type}
          required
          value={draft[key]}
          onChange={(e) => {
            setDraft({ ...draft, [key]: e.target.value });
            setConfirmed(false);
          }}
        />
      )}
    </label>
  );
  return (
    <CommissionSetupRequirementsContext.Provider value={{boundOn:draft.boundOn,rateDate}}><CommissionSetupReviewContext.Provider value={setupReview}><div>
      <div className="commission-notice">
        <strong>{c.accountName}</strong>
        <p className="small">
          {c.classification
            ? "Saved classification: " +
              c.classification.periods
                .map((p) => p.classification + " from " + p.from)
                .join("; ")
            : "Account classification and original bind history are needed."}
        </p>
      </div>
      {(historyNeedsReview || historyError) && <div className="commission-notice" role="alert">
        <strong>Confirm the account's original first bind date before saving tracking.</strong>
        <p>{c.classification?.neverBound
          ? 'This account is marked Never bound with this agency, but the selected policy is already bound. Choose Previously bound with this agency below.'
          : 'Review the account binding history below and enter its earliest actual bind date with this agency.'}</p>
        <p>The policy bind date{draft.boundOn ? ' (' + draft.boundOn + ')' : ''} is separate from the account's first-ever bind date. Include business predating the CRM. Preserve the saved Standard/GIM classification unless its supporting records require a correction.</p>
      </div>}
      <CommissionPanel open={historyNeedsReview || historyError} title="Account eligibility & first bind history"
        hint={c.classification?.firstBoundOn ? 'Saved first bind: ' + c.classification.firstBoundOn : 'Confirm prior account history here, then continue with this policy'}>
        <CommissionSetupReviewContext.Provider value={historyNeedsReview||historyError?setupReview:null}>{renderAccountSetup(c.accountId, async () => {
          setConfirmed(false);
          setError('');
          await reloadContext();
          await refresh();
        })}</CommissionSetupReviewContext.Provider>
      </CommissionPanel>
      {!planCoversDate && (
        <CommissionPanel
          title="Assign the missing employee plan" open
          hint="Saved plan rates will be reused"
        >
          {draft.producerId?<AssignmentForm key={draft.producerId} plan={plan} producerId={draft.producerId} name={team.data?.team.find(p=>p.userId===draft.producerId)?.name||plan?.name||draft.producerId} definitions={data.planDefinitions??[]} refresh={refresh} denied={denied}/>:<p>Choose the original producer below to show the applicable agreement options here.</p>}
        </CommissionPanel>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (lock.current) return;
          lock.current = true;
          setBusy(true);
          setError("");
          void (async () => {
            try {
              await setupReview.run();
              await commissionAction("adoptPolicy", {
                policyId,
                ...draft,
                policyUpdatedAt: c.updatedAt,
                actualReceiptsOnly: receiptOnly,
                evidence:
                  "Owner confirmed original producer attribution and policy terms against CRM policy " +
                  policyId +
                  " as of " +
                  c.updatedAt +
                  " and the attached carrier statement.",
                confirmed: true,
              });
              markClean();
              await refresh();
              adopted(policyId);
            } catch (e) {
              setError(
                e instanceof Error
                  ? e.message
                  : "Could not complete policy tracking.",
              );
              if (isAuthorizationError(e)) denied(e);
            } finally {
              lock.current = false;
              setBusy(false);
            }
          })();
        }}
      >
        <fieldset disabled={busy}>
          <label className="field">
            Original producer
            <Select
              required
              value={draft.producerId}
              onChange={(e) => {
                setDraft({ ...draft, producerId: e.target.value });
                setConfirmed(false);
              }}
            >
              <option value="">Confirm original producer</option>
              {[
                ...new Map([
                  ...data.plans.map((p) => [p.producerId, p.name] as const),
                  ...(team.data?.team ?? []).map(
                    (p) => [p.userId, p.name] as const,
                  ),
                ]).entries(),
              ].map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </Select>
          </label>
          {plan && (
            <p className="small muted">
              The applicable saved agreement and GIM/standard rate will be
              selected using the original policy dates.
            </p>
          )}
          <div className="form-grid">
            {field("boundOn", "Original bind date", "date")}
            {field("effectiveDate", "Policy effective date", "date")}
            {field("expirationDate", "Policy expiration date", "date")}
            {field("premium", "Policy premium ($)")}
            {field("agencyRate", "Agency commission rate (%)")}
            <label className="field">
              Original transaction
              <Select
                required
                value={draft.transaction}
                onChange={(e) => {
                  setDraft({ ...draft, transaction: e.target.value });
                  setConfirmed(false);
                }}
              >
                <option value="">Confirm transaction</option>
                <option value="NEW">New business</option>
                <option value="RENEWAL">Renewal</option>
              </Select>
            </label>
          </div>
          <div className="commission-notice">
            <strong>Carrier payment tracking</strong>
            <p>Use the saved carrier terms when they cover this historical policy. If the old payment schedule is unknown or does not cover the policy, you can track verified receipts without a forecast.</p>
            <label className="commission-check">
              <Input type="checkbox" checked={receiptOnly} onChange={e => { setReceiptOnly(e.target.checked); setConfirmed(false); }} />
              Track this policy using actual receipts only
            </label>
            <p className="small muted">This choice applies only to this policy's commission tracking. Carrier defaults and other policies stay unchanged. Expected payment dates remain unknown; source review, payment evidence and employee eligibility are still required.</p>
          </div>
          <label className="commission-check">
            <Input
              type="checkbox"
              checked={correct}
              onChange={(e) => setCorrect(e.target.checked)}
            />{" "}
            Correct existing policy details
          </label>
          <p>Confirm the displayed account history, original producer, agreement and policy terms together. Any completed setup is saved if a later step needs correction.</p>
          <Button
            variant="primary"
            disabled={!draft.producerId || busy || !team.data}
          >
            Confirm facts & use policy
          </Button>
        </fieldset>
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
      </form>
    </div></CommissionSetupReviewContext.Provider></CommissionSetupRequirementsContext.Provider>
  );
}
