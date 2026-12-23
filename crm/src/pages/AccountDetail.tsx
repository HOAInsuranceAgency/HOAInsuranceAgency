import type { LeadSnooze } from "../../../shared/leadSnooze";
import { useDuplicates } from "../features/duplicates/integration";
import SuggestedCarriers from '../components/SuggestedCarriers';
import PackageBrokerFees from '../components/PackageBrokerFees';
import ClientHandoffSummary from "../components/ClientHandoffSummary";
import LeadRecordBrief from "../components/LeadRecordBrief";
import LeadWorkspaceHeader from "../components/LeadWorkspaceHeader";
import LeadProgressSelect from "../components/LeadProgressSelect";
import { AccountPermissions, AccountEditBoundary } from '../components/AccountPermissions';
import { assertGraphqlErrors } from '../lib/apiResponse';
import { Button } from "../components/ui/Button";
import { ControlSizeProvider } from "../components/ui/ControlDensity";
import { Tabs, TabPanel } from "../components/ui/Tabs";
import AccountRelationships from "../components/AccountRelationships";
import SubmissionsPanel from "../components/SubmissionsPanel";
import HoneycombEstimates from "../components/HoneycombEstimates";
import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  client,
  fmtDate,
  type Account,
  type UserProfile,
} from "../lib/client";
import { Badge, statusBadge, ACCOUNT_STAGE_BADGE } from "../lib/badges";
import DocumentsPanel from "../components/DocumentsPanel";
import QuotesPanel from "../components/QuotesPanel";
import PropertyPanel from "../components/PropertyPanel";
import PropertyCoveragePanel from "../components/PropertyCoveragePanel";
import ContactsCard from "../components/ContactsCard";
import FormsTab from "../components/FormsTab";
import ExtractionPanel from "../components/ExtractionPanel";
import Celebration from "../components/Celebration";
import { useAsyncResource } from "../lib/useAsyncResource";
import { OverviewTab } from "./account/OverviewTab";
import { DeleteLeadZone } from "./account/DeleteLeadZone";
import { PoliciesTab } from "./account/PoliciesTab";
import { InvoicesTab } from "./account/InvoicesTab";
import { FinancingTab } from "./account/FinancingTab";
import { PriorCarrierTab } from "./account/PriorCarrierTab";
import { LossesTab } from "./account/LossesTab";
import { ActivityTab } from "./account/ActivityTab";
import { CertificatesTab } from "./account/CertificatesTab";
import { useIsAdmin } from "../lib/auth";
import { communicationRequest, type LeadWorkflow, type WorkflowContext } from "../lib/communications";
import { ACCOUNT_TABS, accountTabLocation, type AccountTab } from '../../../shared/crmRoutes';
import { isAuthorizationError } from "../../../shared/authorizationError";
import { AccountSalespersonSelect } from "../components/AccountSalespersonSelect";
import "./AccountDetail.css";

type Tab = AccountTab;
const VALID_TABS = ACCOUNT_TABS;

/**
 * Tabs that only make sense while the account is still a prospect.
 *
 * Prior coverage is what the association is insured under *today*; once a
 * quote binds, the Policy records answer that question and a second tab
 * claiming to invites someone to maintain two answers to it. The rows stay in
 * the table either way — every renewal submission fills the ACORD 125's
 * prior-coverage block from them.
 */
const LEAD_ONLY_TABS: ReadonlySet<Tab> = new Set<Tab>(["priorcarrier"]);

const CLIENT_ONLY_TABS: ReadonlySet<Tab> = new Set<Tab>(["policies"]);

export function tabsFor(stage: string | null | undefined, showLegacyLoans = false): [Tab, string][] {
  const isLead = stage !== "CLIENT";
  return [
    ["overview", "Overview"],
    ["property", "Property & coverage"],
    ...(isLead ? ([["priorcarrier", "Prior coverage"]] as [Tab, string][]) : []),
    // Not lead-only: loss history follows the account, and a renewal
    // submission declares the same losses a new-business one did.
    ["losses", "Losses"],
    ["submissions", "Submissions"],
    ["quotes", "Quotes"],
    ...(isLead ? [] : ([["policies", "Policies"]] as [Tab, string][])),
    ["invoices", "Invoices"],
    ...(showLegacyLoans ? ([["financing", "Legacy financing"]] as [Tab, string][]) : []),
    ["documents", "Documents"],
    ["certificates", "Certificates"],
    ["activity", "Activity"],
  ];
}

/**
 * The tab actually rendered, given the one the URL or a click asked for.
 *
 * `?tab=` is read before the account has loaded, so at that moment there is
 * nothing to check the stage against. A client reached by a bookmarked
 * `?tab=priorcarrier` would otherwise sit on a tab with no button to leave it
 * by — the tab list would not contain it, so nothing would be highlighted and
 * the panel would be one nobody can navigate back to.
 *
 * Derived rather than corrected in an effect: correcting state after the fact
 * renders the wrong tab for a frame first, and leaves two places that know
 * the rule.
 */
export function resolveTab(
  requested: Tab,
  stage: string | null | undefined
): Tab {
  const isClient = stage === "CLIENT";
  const unreachable = isClient
    ? LEAD_ONLY_TABS.has(requested)
    : CLIENT_ONLY_TABS.has(requested);
  return unreachable ? "overview" : requested;
}

export default function AccountDetail({ profile }: { profile: UserProfile }) {
  const { id } = useParams<{ id: string }>();
  // A route change creates a new editing session, including its pending saves.
  // Late callbacks from the previous account must not replace this account.
  return <AccountDetailPage key={id} profile={profile} />;
}

function AccountDetailPage({ profile }: { profile: UserProfile }) {
  const duplicates = useDuplicates();
  const [contactRevision, setContactRevision] = useState(0);
  const [headerSnooze, setHeaderSnooze] = useState<LeadSnooze | null | undefined>(undefined);
  const isAdmin = useIsAdmin();
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { hash } = useLocation();

  /**
   * Derived from the URL, not stored — the Dashboard's lesson applied here.
   * State seeded once from `?tab=` desyncs the moment the URL changes
   * without a remount, and the universal search bar made that reachable:
   * it navigates to `/accounts/:id?tab=…` from ON this page, and React
   * Router reuses the mounted instance for account→account hops — so a
   * stored tab would render account A's panel under account B's URL.
   */
  const requested = searchParams.get("tab") as Tab | null;
  // Saved workspace links still open communications after their move out of Overview.
  const legacyWorkspace = hash === "#lead-workspace" && (!requested || requested === "overview");
  const tab: Tab =
    legacyWorkspace ? "activity" : requested && VALID_TABS.includes(requested) ? requested : "overview";

  /**
   * Clicking a tab puts it in the URL — which, with `tab` derived above, is
   * the whole action. `replace` rather than `push`: switching tabs is not a
   * navigation Back should have to walk out of one step at a time.
   */
  function selectTab(t: Tab) {
    navigate(accountTabLocation(searchParams, t), { replace: true });
  }
  const [celebrate, setCelebrate] = useState(false);
  const prevStage = useRef<string | null>(null);

  const res = useAsyncResource(
    async () => {
      if (!id) return null;
      const response = await client.models.Account.get({ id });
      assertGraphqlErrors(response);
      return response.data;
    },
    [id],
    { initialData: null as Account | null, errorMessage: "Failed to load account" , live: true }
  );
  const legacyLoans = useAsyncResource(async () => {
    if (!id) return false;
    const result = await client.models.PfLoan.listPfLoanByAccountIdAndQuotedAt(
      { accountId: id }, { limit: 1, selectionSet: ["id"] }
    );
    assertGraphqlErrors(result);
    return result.data.length > 0;
  }, [id], { initialData: false, errorMessage: "Could not check legacy financing" });
  const account = res.data;
  const setAccount = res.setData;
  useEffect(() => {
    if (!res.loaded || !account || !["#contacts", "#lead-workspace", "#carrier-work"].includes(hash)) return;
    const frame = requestAnimationFrame(() => document.getElementById(hash.slice(1))?.scrollIntoView({ block: "start" }));
    return () => cancelAnimationFrame(frame);
  }, [res.loaded, account?.id, tab, hash]);

  // Fire the celebration on a LEAD → CLIENT transition (quote bound). Runs off
  // the locally-patched account QuotesPanel hands back, not a re-read.
  useEffect(() => {
    const stage = account?.stage ?? null;
    if (prevStage.current === "LEAD" && stage === "CLIENT") setCelebrate(true);
    prevStage.current = stage;
  }, [account?.stage]);

  /**
   * Derived, not stored. As a `useState` flag this was set on a missing record
   * and never cleared, so navigating from a bad id to a good one kept
   * rendering "Account not found." over the account that had just loaded.
   */
  const notFound = res.loaded && !res.error && account === null;

  if (!res.loaded) return <p className="muted">Loading…</p>;
  if (res.error) return <p role="alert" className="error-text">{res.error}</p>;
  if (notFound) return <p>Account not found.</p>;
  if (!account) return <p className="muted">Loading…</p>;

  const tabs = tabsFor(account.stage, legacyLoans.data || tab === "financing");
  const activeTab = resolveTab(tab, account.stage);

  return (
    <AccountPermissions accountId={account.id}>
      {celebrate && (
        <Celebration name={account.name} onDone={() => setCelebrate(false)} />
      )}
      {account.stage === "LEAD" ? <LeadWorkspaceHeader account={account}
        followUpOn={headerSnooze?.accountId === account.id ? headerSnooze.followUpOn : undefined}
        followUpUnavailable={headerSnooze === null}
        status={<LeadProgressSelect key={account.id} accountId={account.id} onNavigate={selectTab} onSnoozeChange={setHeaderSnooze} />} />
        : <h1>{account.name} <Badge {...statusBadge(ACCOUNT_STAGE_BADGE, account.stage)} /></h1>}
      <p className="sub">
        {account.type}{account.stage !== "LEAD" && ` · ${[account.city, account.state].filter(Boolean).join(", ") || "no location"}`}
        {/* Lifecycle dates, one each way: when the lead entered, and — once a
            bind converts them — when they became a client. */}
        {account.stage === "LEAD" &&
          account.createdAt &&
          ` · entered ${fmtDate(account.createdAt.slice(0, 10))}`}
        {account.convertedAt && ` · client since ${fmtDate(account.convertedAt.slice(0, 10))}`}
      </p>

      {duplicates?.check(account.id)}
      <div className="account-workspace-frame">
      <Tabs variant="workspace" id="account-detail" label="Account views" items={tabs.map(([value, label]) => ({ value, label }))} value={activeTab} onChange={selectTab} />
      <TabPanel className="account-workspace-panel" tabsId="account-detail" value={activeTab}>
      {['quotes','policies','invoices'].includes(activeTab) && <PackageBrokerFees key={account.id} accountId={account.id} />}
      {activeTab === "overview" && (
        <div className="account-overview">
          <div className="account-workspace-sections">
            <div className="account-work-main">
              {account.stage === "CLIENT" && <ClientHandoffSummary key={account.id} accountId={account.id} onOpen={() => selectTab("policies")} />}
              {account.stage === "LEAD" && <LeadRecordBrief key={account.id} accountId={account.id} onNavigate={selectTab} />}
              {account.stage === "LEAD" && <SuggestedCarriers account={account} compact onOpen={() => selectTab("quotes")} />}
              <details className="account-section" open>
                <summary>Account details <small>Identity, renewal and notes</small></summary>
                <AccountEditBoundary><OverviewTab key={account.id} account={account} onChange={setAccount} /></AccountEditBoundary>
              </details>
              <details className="account-section">
                <summary>Property details <small>Construction, occupancy and exposures</small></summary>
                <PropertyPanel key={account.id} account={account} onChange={setAccount} />
              </details>
            </div>
            <ControlSizeProvider size="compact">
              <div className="account-people-sidebar">
                {isAdmin && account.stage === "LEAD" && <LeadAssignment key={`assignment:${account.id}`} account={account} />}
                <AccountRelationships key={`relationships:${account.id}`} accountId={account.id} onChanged={() => setContactRevision(n => n + 1)} />
                <div id="contacts"><ContactsCard key={`${account.id}:${contactRevision}`} accountId={account.id} /></div>
              </div>
            </ControlSizeProvider>
          </div>
          {isAdmin && account.stage === "LEAD" && <details className="account-section account-record-tools">
            <summary>Record administration <small>Delete lead</small></summary>
            <AccountEditBoundary permission="assigned"><DeleteLeadZone account={account} /></AccountEditBoundary>
          </details>}
        </div>
      )}
      {activeTab === "property" && <PropertyCoveragePanel key={account.id} accountId={account.id} />}
      {activeTab === "submissions" && <SubmissionsPanel key={account.id} account={account} initialEstimateId={searchParams.get("estimate") ?? undefined} />}
      {activeTab === "quotes" && (
        <div id="carrier-work">
          <HoneycombEstimates accountId={account.id} />
          <QuotesPanel account={account} onAccountChange={setAccount} />
        </div>
      )}
      {activeTab === "priorcarrier" && <PriorCarrierTab accountId={account.id} />}
      {activeTab === "losses" && <LossesTab accountId={account.id} />}
      {activeTab === "policies" && <PoliciesTab accountId={account.id} />}
      {activeTab === "invoices" && <InvoicesTab accountId={account.id} initialInvoiceId={searchParams.get("invoice") ?? undefined} />}
      {activeTab === "financing" && <FinancingTab account={account} />}
      {activeTab === "documents" && (
        <div className="account-documents">
          <div className="card">
            <DocumentsPanel
              entityType="ACCOUNT"
              entityId={account.id}
              linkAccountId={account.id}
              initialLink={searchParams.get("link") ?? undefined}
              sourceCommunicationId={searchParams.get("request") ?? undefined}
            />
          </div>
          <details className="account-section">
            <summary>Extract property information <small>Review data from uploaded documents</small></summary>
            <ExtractionPanel account={account} onChange={setAccount} />
          </details>
          <details className="account-section">
            <summary>Applications &amp; forms <small>Prepare account forms</small></summary>
            <FormsTab account={account} profile={profile} />
          </details>
        </div>
      )}
      {activeTab === "certificates" && (
        <CertificatesTab account={account} profile={profile} sourceCommunicationId={searchParams.get("request") ?? undefined} />
      )}
      {activeTab === "activity" && <ActivityTab key={account.id} accountId={account.id} />}
      </TabPanel>
      </div>
    </AccountPermissions>
  );
}

/** Loaded only on Overview; Activity has its own account owner controls. */
function LeadAssignment({ account }: { account: Account }) {
  const savedWorkflow = useRef<LeadWorkflow | null>(null);
  const resource = useAsyncResource(async () => {
    const context = await communicationRequest("context", { accountId: account.id });
    // An explicit retry may finish after a newer assignment save.
    const saved = savedWorkflow.current;
    return saved && saved.version > (context.workflow?.version ?? 0) ? { ...context, workflow: saved } : context;
  }, [account.id], { initialData: null as WorkflowContext | null, errorMessage: "Could not load salesperson", clearDataOnError: isAuthorizationError , live: true });

  return <section className="card account-lead-assignment" aria-label="Lead salesperson">
    <h2>Salesperson</h2>
    {!resource.loaded ? <p className="muted small" role="status">Loading salesperson…</p>
      : resource.data && <AccountSalespersonSelect
        accountId={account.id}
        accountName={account.name}
        salespersonId={resource.data.workflow?.salespersonId}
        workflowVersion={resource.data.workflow?.version ?? 0}
        team={resource.data.team}
        onRefresh={resource.refetch}
        onSaved={workflow => {
          if (!savedWorkflow.current || workflow.version > savedWorkflow.current.version) savedWorkflow.current = workflow;
          resource.setData(current => current && workflow.version > (current.workflow?.version ?? 0) ? { ...current, workflow } : current);
        }}
      />}
    {resource.error && <p className="error-text small" role="alert">{resource.error} <Button variant="link"  onClick={() => void resource.refetch()}>Retry salesperson</Button></p>}
  </section>;
}
