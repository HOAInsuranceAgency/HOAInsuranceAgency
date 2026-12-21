import { supportsProjectedAccountView } from '../../../shared/accountList';
import { useRefreshOnReturn } from '../lib/useRefreshOnReturn';
import {
  ACCOUNT_LIST_FIELDS,
  defaultAccountColumns,
  matchesAccountFilters,
} from "../../../shared/accountListFields";
import {
  LEAD_PROGRESS_LABELS,
  displayedLeadProgress,
} from "../../../shared/leadProgress";
import AccountInlineField from "../components/AccountInlineField";
import { useDuplicates } from "../features/duplicates/integration";
import type { ReactNode } from "react";
import { accountPath, newLeadPath } from "../../../shared/crmRoutes";
import { Button } from "../components/ui/Button";
import { Select } from "../components/ui/Select";
import AccountSavedViews from "../components/AccountSavedViews";
import { SegmentedControl } from "../components/ui/SegmentedControl";
import { isOpenLead } from "../lib/dashboardLeads";
import { useIsAdmin } from "../lib/auth";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  fmtDate,
  fmtMoney,
  fmtNum,
  type Account,
  type Contact,
} from "../lib/client";
import { primaryContact } from "../lib/contacts";
import { useAccountsListData } from "../lib/accountsListData";
import { useSort, SortTh } from "../lib/useSort";
import { teammateName } from "../lib/commercial";
import { OpportunityEstimate } from "../components/OpportunityEstimate";
import { AccountSalespersonSelect } from "../components/AccountSalespersonSelect";
import { ReportDownload } from "../components/ReportDownload";
import { LeadSnoozeControl } from "../components/LeadSnoozeControl";
import { followUpDescription, leadSnoozeStatus } from "../../../shared/leadSnooze";
import { useAgencyDay } from "../lib/useAgencyDay";
import { acquisitionLabel, websiteFormLabel } from "../../../shared/leadSource";
import {
  formatCommission,
  pendingCommission,
} from "../../../shared/quotePackages";
import {
  accountStateCode,
  LEAD_VIEWS,
  type LeadView,
} from "../lib/accountListView";
import { US_STATE_NAMES } from "../../../shared/usStates";
import {
  useAccountListPosition,
  useAccountListView,
} from "../lib/useAccountListView";

type AccountsListProps = { stage: "LEAD" | "CLIENT"; viewScope?: string };
export default function AccountsList(props: AccountsListProps) {
  const isAdmin = useIsAdmin();
  return (
    <AccountList
      key={`${props.viewScope ?? "session"}:${props.stage}:${isAdmin}`}
      {...props}
    />
  );
}

function AccountList({ stage, viewScope }: AccountsListProps) {
  const duplicates = useDuplicates();
  const isAdmin = useIsAdmin();
  const view = useAccountListView(stage, isAdmin, viewScope);
  const { leadView } = view;
  const setLeadView = (leadView: LeadView) => view.update({ leadView });
  const setSalesperson = (salesperson: string) => view.update({ salesperson });
  const [notice, setNotice] = useState("");
  const navigate = useNavigate();

  const viewIds = { Active: 'active', Snoozed: 'snoozed', 'Follow-up due': 'due', 'All leads': 'all' } as const;
  const resource = useAccountsListData(stage, supportsProjectedAccountView(view) ? { stage, view: stage === 'LEAD' ? viewIds[leadView] : 'all',
    salespersonId: view.salesperson || undefined, state: view.state || undefined, sort: view.sortKey as import('../../../shared/accountList').AccountListSort, dir: view.dir, limit: 25 } : undefined);
  const { accounts, contacts, policies } = resource.data;
  const refreshing = 'refreshing' in resource ? !!resource.refreshing : resource.loading && resource.loaded;
  const {
    loading,
    loaded,
    error,
    refreshError,
    refetch: refetchAccounts,
  } = resource;
  const commercial = {
    data: resource.data.commercial,
    refetch: resource.refreshCommercial,
    setData: resource.setCommercial,
  };
  const quoteResource = {
    data: resource.data.quotes,
    error: resource.data.quoteError,
  };
  const salespersonAvailable =
    resource.teamLoading || !!resource.teamError || !loaded ||
    loading ||
    !!error ||
    commercial.data.team.some(
      (teammate) =>
        teammate.salesperson && teammate.userId === view.salesperson,
    );
  // A stale shared filter must not leave a hidden selection or an empty work list.
  const salesperson = salespersonAvailable ? view.salesperson : "";
  useEffect(() => {
    if (!salespersonAvailable && view.salesperson)
      view.update({ salesperson: "" });
  }, [salespersonAvailable, view.salesperson]);
  const currentView = {
    ...(view.filters
      ? { filters: view.filters, filterLogic: view.filterLogic }
      : {}),
    ...(view.search ? { search: view.search } : {}),
    ...(view.density ? { density: view.density } : {}),
    leadView,
    salesperson,
    state: view.state,
    sortKey: view.sortKey,
    dir: view.dir,
    ...(view.columns ? { columns: view.columns } : {}),
  };
  const visibleColumns = view.columns ?? defaultAccountColumns(stage, isAdmin);
  useAccountListPosition(view.storageKey, currentView, loaded && !error);
  // Keep authorized rows on screen while checking for changes.
  // Native selects and other row editors still defer focus-triggered refreshes.
  const onInteractionChange = useRefreshOnReturn(refetchAccounts, true, loading);
  const today = useAgencyDay();
  const snoozeOf = (a: Account) => commercial.data.entries[a.id]?.snooze;
  const snoozeStatus = (a: Account) =>
    a.stage === "LEAD" ? leadSnoozeStatus(snoozeOf(a), today) : "ACTIVE";
  const forecastOf = (a: Account) => {
    if (resource.paged) return resource.forecasts[a.id] ?? null;
    const plan = commercial.data.entries[a.id]?.plan;
    return plan
      ? pendingCommission(
          plan,
          quoteResource.data.filter((q) => q.accountId === a.id),
          today,
        )
      : null;
  };
  const assignmentOf = (a: Account) => commercial.data.entries[a.id];
  const assignee = (a: Account, role: "salespersonId") =>
    teammateName(assignmentOf(a)?.[role], commercial.data.team);

  const contactsByAccount = useMemo(() => {
    const map = new Map<string, Contact[]>();
    for (const c of contacts) {
      const list = map.get(c.accountId);
      if (list) list.push(c);
      else map.set(c.accountId, [c]);
    }
    return map;
  }, [contacts]);

  /** The one name shown per row — the same rule the ACORD insured block uses. */
  const contactOf = (a: Account) =>
    primaryContact(contactsByAccount.get(a.id) ?? []);

  // Renewal date: clients → earliest ACTIVE policy expiration;
  // leads → incumbent policy expiration.
  const renewalByAccount = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of policies) {
      if (p.status !== "ACTIVE" || !p.expirationDate) continue;
      const cur = map.get(p.accountId);
      if (!cur || p.expirationDate < cur)
        map.set(p.accountId, p.expirationDate);
    }
    return map;
  }, [policies]);

  const renewalOf = (a: Account): string | null =>
    stage === "CLIENT" && resource.paged ? resource.renewals[a.id] ?? null : stage === "CLIENT"
      ? (renewalByAccount.get(a.id) ?? null)
      : (a.currentPolicyExpiration ?? null);

  const values: Record<
    string,
    (a: Account) => string | number | boolean | null | undefined
  > = {
    name: (a) => a.name,
    type: (a) => a.type,
    contact: (a) => contactOf(a)?.name ?? null,
    city: (a) => a.city,
    state: (a) => a.state,
    salesperson: (a) => assignee(a, "salespersonId"),
    source: (a) => acquisitionLabel(a.leadSource, a.source),
    form: (a) => websiteFormLabel(a.source),
    estimate: (a) => commercial.data.entries[a.id]?.plan.estimatedCents,
    pending: (a) => forecastOf(a)?.cents,
    commissionBasis: (a) => forecastOf(a)?.label,
    units: (a) => a.unitCount,
    tiv: (a) => a.totalInsuredValue,
    // When the lead entered the pipeline — the row's own creation stamp,
    // which every intake path (form, web lead) shares.
    entered: (a) => a.createdAt,
    renewal: (a) => renewalOf(a),
    followUp: (a) => (a.stage === "LEAD" ? snoozeOf(a)?.followUpOn : null),
    followUpNote: (a) => (a.stage === "LEAD" ? followUpDescription(snoozeOf(a)) : null),
    status: (a) =>
      LEAD_PROGRESS_LABELS[
        displayedLeadProgress(
          assignmentOf(a)?.leadProgress,
          assignmentOf(a)?.disposition,
        )
      ],
    contactEmail: (a) => contactOf(a)?.email,
    contactPhone: (a) => contactOf(a)?.phone,
  };
  for (const [key, field] of Object.entries(ACCOUNT_LIST_FIELDS))
    if (!values[key] && field.source)
      values[key] = (a) =>
        (
          a as unknown as Record<
            string,
            string | number | boolean | null | undefined
          >
        )[field.source!];
  const valueOf = (a: Account, key: string) => values[key]?.(a);
  const filterValue = (a: Account, key: string) =>
    ["estimate", "pending"].includes(key)
      ? valueOf(a, key) == null
        ? null
        : Number(valueOf(a, key)) / 100
      : valueOf(a, key);
  const matching = accounts.filter(
    (a) =>
      (a.stage === stage ||
        (stage === "LEAD" &&
          a.stage === "CLIENT" &&
          forecastOf(a)?.unfinished)) &&
      (!isAdmin ||
        !salesperson ||
        assignmentOf(a)?.salespersonId === salesperson) &&
      (!view.state || accountStateCode(a.state) === view.state) &&
      (!view.search ||
        [
          a.name,
          a.legalName,
          a.address,
          a.city,
          a.state,
          a.zip,
          contactOf(a)?.name,
          contactOf(a)?.email,
          contactOf(a)?.phone,
        ].some((v) =>
          String(v ?? "")
            .toLowerCase()
            .includes(view.search!.toLowerCase()),
        )) &&
      matchesAccountFilters(
        (key) => filterValue(a, key),
        view.filters ?? [],
        view.filterLogic ?? "all",
        today,
      ),
  );
  const inView = (a: Account, view: LeadView) =>
    view === "All leads" ||
    ((a.stage === "CLIENT" || isOpenLead(a, commercial.data.entries)) &&
      (view === "Snoozed"
        ? snoozeStatus(a) === "SNOOZED"
        : view === "Follow-up due"
          ? snoozeStatus(a) === "DUE"
          : snoozeStatus(a) !== "SNOOZED"));
  const visible =
    stage === "LEAD" ? matching.filter((a) => inView(a, leadView)) : matching;
  const dueCount = resource.paged ? resource.counts.due : matching.filter(
    (a) => isOpenLead(a, commercial.data.entries) && snoozeStatus(a) === "DUE",
  ).length;
  const accessors = Object.fromEntries(
    Object.entries(values).map(([key, get]) => [
      key,
      (a: Account) => {
        const value = get(a);
        return typeof value === "boolean" ? (value ? "Yes" : "No") : value;
      },
    ]),
  );
  const { sorted: localSorted, sortKey, dir, toggle } = useSort(
    visible,
    accessors,
    "renewal",
    "asc",
    {
      sortKey: view.sortKey,
      dir: view.dir,
      onChange: (sortKey, dir) => view.update({ sortKey, dir }),
    },
  );
  const sorted = resource.paged ? visible : localSorted;
  const displayValue = (a: Account, key: string) => {
    const value = filterValue(a, key),
      kind = ACCOUNT_LIST_FIELDS[key].kind;
    return value == null || value === ""
      ? "—"
      : kind === "money"
        ? fmtMoney(Number(value))
        : kind === "number"
          ? fmtNum(Number(value))
          : kind === "boolean"
            ? value
              ? "Yes"
              : "No"
            : kind === "date"
              ? fmtDate(String(value).slice(0, 10))
              : String(value);
  };
  const label = stage === "LEAD" ? "Leads" : "Clients";
  const viewCount = (view: LeadView) => resource.paged ? resource.counts[viewIds[view]] : matching.filter(a => inView(a, view)).length;


  function fullReport(items: import('../../../shared/accountList').AccountListItem[]): import('../lib/reportDownload').DashboardReport {
    return { title: label, filters: [isAdmin ? `Salesperson: ${commercial.data.team.find(t => t.userId === salesperson)?.name ?? 'All'}` : 'All displayed data', ...(stage === 'LEAD' ? [`View: ${leadView}`] : []), ...(view.state ? [`State: ${US_STATE_NAMES[view.state]}`] : [])].join(' · '),
      sections: [{ title: label, columns: visibleColumns.map(key => ACCOUNT_LIST_FIELDS[key].label),
        rows: items.map(({ account: a, contact, commercial: entry, forecast: f, renewalDate }) => {
          const row: Record<string, string | number | null | undefined> = {
            name: a.name, type: a.type, contact: contact?.name, contactEmail: contact?.email,
            city: a.city, state: a.state, salesperson: teammateName(entry.salespersonId, commercial.data.team),
            status: LEAD_PROGRESS_LABELS[displayedLeadProgress(entry.leadProgress, entry.disposition)],
            source: acquisitionLabel(a.leadSource, a.source), form: websiteFormLabel(a.source),
            estimate: entry.plan.estimatedCents == null ? null : entry.plan.estimatedCents / 100,
            pending: f.cents == null ? null : f.cents / 100, commissionBasis: f.label,
            entered: a.createdAt?.slice(0, 10), followUp: a.stage === 'LEAD' ? entry.snooze?.followUpOn : null,
            followUpNote: a.stage === 'LEAD' ? followUpDescription(entry.snooze) : null,
            units: a.unitCount, tiv: a.totalInsuredValue, renewal: stage === "LEAD" ? a.currentPolicyExpiration : renewalDate,
          };
          return visibleColumns.map(key => row[key]);
        }) }] };
  }

  return (
    <>
      <header
        className="account-list-header"
        aria-label={`${label} workspace controls`}
      >
        <div className="account-list-heading">
          <h1>{label}</h1>
          <div className="account-list-primary-actions">
            <Button variant="secondary" disabled={loading} onClick={() => void refetchAccounts()}>Refresh {label.toLowerCase()}</Button>
            <ReportDownload
              loadReport={resource.paged ? async () => fullReport(await resource.exportAll()) : undefined}
              disabled={
                loading ||
                refreshing ||
                !loaded ||
                !!error ||
                !!refreshError ||
                (isAdmin && (!!resource.teamLoading || !!resource.teamError)) ||
                (stage === "LEAD" && !!quoteResource.error)
              }
              report={{
                title: label,
                filters: [
                  `Private view · ${leadView}`,
                  view.search ? `Search: ${view.search}` : "",
                  view.state ? `State: ${view.state}` : "",
                  salesperson
                    ? `Salesperson: ${teammateName(salesperson, commercial.data.team)}`
                    : "",
                  ...(view.filters ?? []).map(
                    (f) =>
                      `${ACCOUNT_LIST_FIELDS[f.field].label} ${f.operator} ${f.value}`,
                  ),
                ]
                  .filter(Boolean)
                  .join(" · "),
                sections: [
                  {
                    title: label,
                    columns: visibleColumns.map(
                      (key) => ACCOUNT_LIST_FIELDS[key].label,
                    ),
                    rows: sorted.map((a) =>
                      visibleColumns.map((key) => {
                        const v = filterValue(a, key);
                        return typeof v === "boolean" ? (v ? "Yes" : "No") : v;
                      }),
                    ),
                  },
                ],
              }}
            />
            {stage === "LEAD" && (
              <Link to={newLeadPath()}>
                <Button variant="primary">+ New lead</Button>
              </Link>
            )}
          </div>
        </div>

        <div className="account-list-topbar">
          {stage === "LEAD" && (
            <SegmentedControl
              label="Lead views"
              value={leadView}
              onChange={setLeadView}
              rovingFocus
              items={LEAD_VIEWS.map((value) => ({
                value,
                label: value,
                ...(loaded && !error && (!resource.paged || resource.countsLoaded)
                  ? { count: viewCount(value) }
                  : {}),
              }))}
            />
          )}
          <div
            className="account-list-quick-filters"
            role="group"
            aria-label="Quick filters"
          >
            <label className="field">
              State
              <Select
                value={view.state}
                onChange={(event) => view.update({ state: event.target.value })}
              >
                <option value="">All states</option>
                {Object.entries(US_STATE_NAMES)
                  .sort((a, b) => a[1].localeCompare(b[1]))
                  .map(([code, name]) => (
                    <option key={code} value={code}>
                      {name} ({code})
                    </option>
                  ))}
              </Select>
            </label>
            {isAdmin && (
              <label className="field">
                Salesperson
                <Select
                  value={salesperson}
                  onChange={(e) => setSalesperson(e.target.value)}
                >
                  <option value="">All salespeople</option>
                  {commercial.data.team
                    .filter((t) => t.salesperson)
                    .map((t) => (
                      <option key={t.userId} value={t.userId}>
                        {t.name}
                      </option>
                    ))}
                </Select>
              </label>
            )}
          </div>
        </div>

        <AccountSavedViews
          key={view.storageKey ?? stage}
          legacyKey={view.storageKey}
          current={currentView}
          stage={stage}
          admin={isAdmin}
          onApply={view.apply}
          onReset={view.reset}
        />
      </header>
      {stage === "LEAD" && loaded && !error && dueCount > 0 && (
        <div className="lead-follow-up-notice" role="status">
          <p>
            <strong>
              {dueCount} follow-up{dueCount === 1 ? "" : "s"} due
            </strong>{" "}
            — ready to contact again.
          </p>
          {leadView !== "Follow-up due" && (
            <Button variant="link" onClick={() => setLeadView("Follow-up due")}>
              View due leads
            </Button>
          )}
        </div>
      )}
      {stage === "LEAD" && notice && (
        <p className="muted small" role="status">
          {notice}
        </p>
      )}

      <div className="toolbar account-list-toolbar">
        <span className="account-list-row-count">
          {loaded && !error
            ? `${sorted.length} ${sorted.length === 1 ? label.toLowerCase().replace(/s$/, "") : label.toLowerCase()} · Click a column heading to sort · Use ✎ to edit`
            : "Loading list…"}
        </span>
      </div>

      <div
        className="card account-list-table"
        data-density={view.density ?? "comfortable"}
      >
        {refreshing && (
          <p className="muted small" role="status">
            Updating the account list… Showing the last complete results.
            Downloads will resume when the update finishes.
          </p>
        )}
        {isAdmin && resource.teamError && (
          <p className="error-text" role="alert">
            Salesperson names could not be loaded. {resource.teamError}{" "}
            <Button type="button" disabled={loading || resource.teamLoading} onClick={() => void resource.retryTeam()}>Retry salesperson names</Button>
          </p>
        )}
        {refreshError && (
          <p className="error-text" role="alert">
            Some details may be out of date. {refreshError}{" "}
            <Button disabled={loading} onClick={() => void refetchAccounts()}>
              Retry
            </Button>
          </p>
        )}
        {stage === "LEAD" && quoteResource.error && !refreshError && (
          <p className="error-text" role="alert">
            {quoteResource.error}{" "}
            <Button onClick={() => void refetchAccounts()}>Retry</Button>
          </p>
        )}
        {stage === "LEAD" && (
          <p className="muted small">
            Commission estimates are for the agency. Client accounts with a
            selected package still being bound remain here until the package is
            finished.
          </p>
        )}
        {!loaded && loading ? (
          <p className="muted small">Loading…</p>
        ) : error ? (
          <p className="error-text" role="alert">
            {error}{" "}
            <Button onClick={() => void refetchAccounts()}>Retry</Button>
          </p>
        ) : sorted.length === 0 ? (
          <p className="muted small">No {label.toLowerCase()} found.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  {visibleColumns.map((key) => (
                    <SortTh
                      key={key}
                      label={ACCOUNT_LIST_FIELDS[key].label}
                      colKey={key}
                      sortKey={sortKey}
                      dir={dir}
                      onToggle={toggle}
                    />
                  ))}
                </tr>
              </thead>
              <tbody>
                {sorted.map((a) => {
                  const renewal = renewalOf(a);
                  const contact = contactOf(a);
                  const snooze = snoozeOf(a);
                  const assignment = assignmentOf(a);
                  const cells: Record<string, ReactNode> = {
                    name: (
                      <>
                        <Link
                          className="account-name-link"
                          to={accountPath(a.id)}
                        >
                          {a.name}
                        </Link>
                        {duplicates?.flagged.has(a.id) && <div><span className="badge amber">Owner review</span></div>}
                        {stage === "LEAD" && a.stage === "CLIENT" && (
                          <div>
                            <span className="badge amber">
                              Binding in progress
                            </span>
                          </div>
                        )}
                      </>
                    ),
                    type: (
                      <>
                        <span className="badge gray">{a.type}</span>
                      </>
                    ),
                    contact: (
                      <>
                        {contact?.name ?? "—"}
                        {contact?.email && (
                          <div className="muted small">{contact.email}</div>
                        )}
                      </>
                    ),
                    city: <>{a.city || "—"}</>,
                    state: <>{a.state || "—"}</>,
                    salesperson: (
                      <>
                        {assignment?.workflowVersion != null ? (
                          <AccountSalespersonSelect
                            onInteractionChange={onInteractionChange}
                            accountId={a.id}
                            accountName={a.name}
                            salespersonId={assignment.salespersonId}
                            workflowVersion={assignment.workflowVersion}
                            team={commercial.data.team}
                            onSaved={(workflow) =>
                              commercial.setData((current) => {
                                const entry = current.entries[a.id];
                                if (
                                  !entry ||
                                  (entry.workflowVersion ?? -1) >=
                                    workflow.version
                                )
                                  return current;
                                return {
                                  ...current,
                                  entries: {
                                    ...current.entries,
                                    [a.id]: {
                                      ...entry,
                                      salespersonId: workflow.salespersonId,
                                      workflowVersion: workflow.version,
                                    },
                                  },
                                };
                              })
                            }
                            onRefresh={commercial.refetch}
                          />
                        ) : (
                          assignee(a, "salespersonId")
                        )}
                      </>
                    ),
                    followUp: (
                      <>
                        {a.stage === "LEAD" && snooze ? (
                          <LeadSnoozeControl
                            onInteractionChange={onInteractionChange}
                            accountName={a.name}
                            snooze={snooze}
                            today={today}
                            onRefresh={commercial.refetch}
                            onSaved={(saved) => {
                              commercial.setData((current) => {
                                const entry = current.entries[a.id];
                                if (
                                  !entry ||
                                  (entry.snooze?.version ?? -1) >= saved.version
                                )
                                  return current;
                                return {
                                  ...current,
                                  entries: {
                                    ...current.entries,
                                    [a.id]: { ...entry, snooze: saved },
                                  },
                                };
                              });
                              setNotice(
                                saved.followUpOn
                                  ? `${a.name} snoozed until ${fmtDate(saved.followUpOn)}.`
                                  : `${a.name} is back in Active.`,
                              );
                            }}
                          />
                        ) : (
                          "—"
                        )}
                      </>
                    ),
                    source: <>{acquisitionLabel(a.leadSource, a.source)}</>,
                    form: <>{websiteFormLabel(a.source)}</>,
                    estimate: (
                      <>
                        {commercial.data.entries[a.id] ? (
                          <OpportunityEstimate
                            onInteractionChange={onInteractionChange}
                            plan={commercial.data.entries[a.id].plan}
                            onSaved={(plan) =>
                              commercial.setData((data) => {
                                const entry = data.entries[a.id];
                                if (
                                  !entry ||
                                  entry.plan.version >= plan.version
                                )
                                  return data;
                                return {
                                  ...data,
                                  entries: {
                                    ...data.entries,
                                    [a.id]: { ...entry, plan },
                                  },
                                };
                              })
                            }
                          />
                        ) : (
                          "Unavailable"
                        )}
                      </>
                    ),
                    pending: (
                      <>
                        {quoteResource.error ? (
                          "Unavailable"
                        ) : (
                          <>
                            <strong>
                              {forecastOf(a)?.cents == null
                                ? "—"
                                : formatCommission(forecastOf(a)!.cents!)}
                            </strong>
                            <div className="muted small">
                              {forecastOf(a)?.label}
                            </div>
                          </>
                        )}
                      </>
                    ),
                    units: <>{fmtNum(a.unitCount)}</>,
                    tiv: <>{fmtMoney(a.totalInsuredValue)}</>,
                    entered: (
                      <>
                        {a.createdAt ? fmtDate(a.createdAt.slice(0, 10)) : "—"}
                      </>
                    ),
                    renewal: <>{renewal ? fmtDate(renewal) : "—"}</>,
                  };
                  return (
                    <tr
                      key={a.id}
                      className="clickable"
                      onClick={() => navigate(`/accounts/${a.id}`)}
                    >
                      {visibleColumns.map((key) => {
                        const field = ACCOUNT_LIST_FIELDS[key],
                          content = cells[key] ?? displayValue(a, key),
                          editable =
                            field.editable ||
                            (a.stage === "LEAD" &&
                              ["status", "renewal"].includes(key));
                        return (
                          <td key={key}>
                            {editable ? (
                              <AccountInlineField
                                onInteractionChange={onInteractionChange}
                                accountId={a.id}
                                accountName={a.name}
                                fieldKey={key}
                                onSaved={refetchAccounts}
                              >
                                {content}
                              </AccountInlineField>
                            ) : (
                              <div className="account-cell-value">
                                {content}
                              </div>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {resource.paged && loaded && !error && <p className="muted small" aria-live="polite">Showing {sorted.length}{resource.countsLoaded ? ` of ${stage === 'LEAD' ? resource.counts[viewIds[leadView]] : resource.counts.all}` : ''} {label.toLowerCase()}.</p>}
        {resource.paged && resource.nextToken && !error && <button disabled={resource.loadingMore || loading} onClick={() => void resource.loadMore()}>{resource.loadingMore ? 'Loading more…' : `Load more ${label.toLowerCase()}`}</button>}
      </div>
    </>
  );
}
