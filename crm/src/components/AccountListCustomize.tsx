import AccountColumnOrder from "./AccountColumnOrder";
import { useEffect, useState } from "react";
import {
  ACCOUNT_LIST_FIELDS,
  availableAccountFields,
  defaultAccountColumns,
  filterOperators,
  FILTER_LABELS,
  normalizeAccountFilters,
  type AccountListFilter,
  type AccountFilterOperator,
} from "../../../shared/accountListFields";
import type {
  AccountListView,
  AccountListStage,
} from "../../../shared/accountViews";
import { LEAD_PROGRESS_LABELS } from "../../../shared/leadProgress";
import { WEBSITE_BRANDS } from "../../../shared/leadSource";
import { useLiveUpdateBlock } from "../lib/useLiveUpdates";
import Modal from "./Modal";
import { Button } from "./ui/Button";
import { Input } from "./ui/Input";
import { Select } from "./ui/Select";
export default function AccountListCustomize({
  current,
  stage,
  admin,
  onApply,
}: {
  current: AccountListView;
  stage: AccountListStage;
  admin: boolean;
  onApply: (view: AccountListView) => void;
}) {
  const fields = availableAccountFields(stage, admin),
    chosen = current.columns ?? defaultAccountColumns(stage, admin);
  const [panel, setPanel] = useState<"columns" | "filters" | null>(null),
    [query, setQuery] = useState(""),
    [columns, setColumns] = useState(chosen),
    [filters, setFilters] = useState<AccountListFilter[]>([]),
    [logic, setLogic] = useState<"all" | "any">("all"),
    [error, setError] = useState(""),
    [search, setSearch] = useState(current.search ?? "");
  useEffect(() => setSearch(current.search ?? ""), [current.search]);
  useLiveUpdateBlock(!!panel);
  const open = (value: "columns" | "filters") => {
    setError("");
    setColumns(chosen);
    setFilters(current.filters ?? []);
    setLogic(current.filterLogic ?? "all");
    setQuery("");
    setPanel(value);
  };
  const options = fields.map((key) => (
    <option value={key} key={key}>
      {ACCOUNT_LIST_FIELDS[key].label}
    </option>
  ));
  return (
    <>
      <div className="account-list-tools">
        <label className="account-list-search">
          <span className="sr-only">Search this list</span>
          <Input
            type="search"
            placeholder="Search this list…"
            aria-label="Search this list"
            value={search}
            maxLength={160}
            onChange={(e) => {
              setSearch(e.target.value);
              onApply({ ...current, search: e.target.value });
            }}
          />
        </label>
        <Button variant="secondary" onClick={() => open("columns")}>
          Columns · {chosen.length}
        </Button>
        <Button variant="secondary" onClick={() => open("filters")}>
          Filters{current.filters?.length ? ` · ${current.filters.length}` : ""}
        </Button>
        <Select
          aria-label="Row spacing"
          value={current.density ?? "comfortable"}
          onChange={(e) =>
            onApply({
              ...current,
              density: e.target.value as "comfortable" | "compact",
            })
          }
        >
          <option value="comfortable">Comfortable rows</option>
          <option value="compact">Compact rows</option>
        </Select>
      </div>
      {!!current.filters?.length && (
        <div className="account-filter-chips" aria-label="Applied filters">
          <span>Match {current.filterLogic === "any" ? "any" : "all"}</span>
          {current.filters.map((rule, i) => (
            <Button
              variant="chip"
              controlSize="compact"
              key={i}
              type="button"
              onClick={() =>
                onApply({
                  ...current,
                  filters: current.filters!.filter((_, index) => index !== i),
                })
              }
              aria-label={`Remove filter ${ACCOUNT_LIST_FIELDS[rule.field].label} ${FILTER_LABELS[rule.operator]} ${rule.value}`}
            >
              {ACCOUNT_LIST_FIELDS[rule.field].label}{" "}
              {FILTER_LABELS[rule.operator]} {rule.value}
              <span aria-hidden="true"> ×</span>
            </Button>
          ))}
          <Button
            variant="link"
            onClick={() => onApply({ ...current, filters: [] })}
          >
            Clear filters
          </Button>
        </div>
      )}
      {panel && (
        <Modal
          title={
            panel === "columns"
              ? "Choose and arrange columns"
              : "Filter this list"
          }
          onClose={() => setPanel(null)}
          className="account-view-modal"
        >
          <div className="account-view-editor">
            {panel === "columns" ? (
              <>
                <p className="muted small">
                  Choose from available account, contact and workflow fields.
                  Select the fields you need, then drag selected columns into
                  your preferred order.
                </p>
                <div className="account-column-workspace">
                  <section>
                    <h3>Available fields</h3>
                    <Input
                      type="search"
                      aria-label="Find a field"
                      placeholder="Find a field…"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                    />
                    <div className="account-field-catalog">
                      {[
                        ...new Set(
                          fields.map((key) => ACCOUNT_LIST_FIELDS[key].group),
                        ),
                      ].map((group) => (
                        <div key={group}>
                          <h4>{group}</h4>
                          {fields
                            .filter(
                              (key) =>
                                ACCOUNT_LIST_FIELDS[key].group === group &&
                                `${ACCOUNT_LIST_FIELDS[key].label} ${group}`
                                  .toLowerCase()
                                  .includes(query.toLowerCase()),
                            )
                            .map((key) => (
                              <label key={key}>
                                <Input
                                  type="checkbox"
                                  checked={columns.includes(key)}
                                  disabled={key === "name"}
                                  onChange={(e) =>
                                    setColumns(
                                      e.target.checked
                                        ? [...columns, key]
                                        : columns.filter((v) => v !== key),
                                    )
                                  }
                                />
                                {ACCOUNT_LIST_FIELDS[key].label}
                              </label>
                            ))}
                        </div>
                      ))}
                    </div>
                  </section>
                  <section>
                    <h3>Selected · {columns.length}</h3>
                    <AccountColumnOrder
                      columns={columns}
                      onChange={setColumns}
                    />
                  </section>
                </div>
              </>
            ) : (
              <>
                <p className="muted small">
                  Filters use the records you have access to. Blank values are
                  matched only by the blank / not blank rules.
                </p>
                <label className="field">
                  Show records matching
                  <Select
                    value={logic}
                    onChange={(e) => setLogic(e.target.value as "all" | "any")}
                  >
                    <option value="all">All filters</option>
                    <option value="any">Any filter</option>
                  </Select>
                </label>
                <div className="account-filter-rules">
                  {filters.map((rule, index) => {
                    const kind = ACCOUNT_LIST_FIELDS[rule.field].kind;
                    const choices = rule.field === "brand" ? WEBSITE_BRANDS
                      : rule.field === "status" ? Object.values(LEAD_PROGRESS_LABELS) : null;
                    const update = (patch: Partial<AccountListFilter>) =>
                      setFilters(
                        filters.map((r, i) =>
                          i === index ? { ...r, ...patch } : r,
                        ),
                      );
                    return (
                      <div className="account-filter-rule" key={index}>
                        <label className="field">
                          Field
                          <Select
                            value={rule.field}
                            onChange={(e) =>
                              update({
                                field: e.target.value,
                                operator: e.target.value === "brand" ? "eq" : filterOperators(
                                  ACCOUNT_LIST_FIELDS[e.target.value].kind,
                                )[0],
                                value: "",
                              })
                            }
                            aria-label={`Filter ${index + 1} field`}
                          >
                            {options}
                          </Select>
                        </label>
                        <label className="field">
                          Condition
                          <Select
                            value={rule.operator}
                            onChange={(e) =>
                              update({
                                operator: e.target
                                  .value as AccountFilterOperator,
                                value: "",
                              })
                            }
                            aria-label={`Filter ${index + 1} condition`}
                          >
                            {filterOperators(kind).map((op) => (
                              <option key={op} value={op}>
                                {FILTER_LABELS[op]}
                              </option>
                            ))}
                          </Select>
                        </label>
                        {!["empty", "notEmpty"].includes(rule.operator) && (
                          <label className="field">
                            Value
                            {kind === "boolean" ? (
                              <Select
                                aria-label={`Filter ${index + 1} value`}
                                value={rule.value}
                                onChange={(e) =>
                                  update({ value: e.target.value })
                                }
                              >
                                <option value="">Choose…</option>
                                <option value="true">Yes</option>
                                <option value="false">No</option>
                              </Select>
                            ) : choices &&
                              ["eq", "ne"].includes(rule.operator) ? (
                              <Select
                                aria-label={`Filter ${index + 1} value`}
                                value={rule.value}
                                onChange={(e) =>
                                  update({ value: e.target.value })
                                }
                              >
                                <option value="">Choose…</option>
                                {choices.map(
                                  (label) => (
                                    <option key={label}>{label}</option>
                                  ),
                                )}
                              </Select>
                            ) : (
                              <Input
                                aria-label={`Filter ${index + 1} value`}
                                type={
                                  rule.operator === "nextDays" ||
                                  kind === "number" ||
                                  kind === "money"
                                    ? "number"
                                    : kind === "date"
                                      ? "date"
                                      : "text"
                                }
                                value={rule.value}
                                maxLength={200}
                                onChange={(e) =>
                                  update({ value: e.target.value })
                                }
                              />
                            )}
                          </label>
                        )}
                        <Button
                          variant="link"
                          aria-label={`Remove filter ${index + 1}`}
                          onClick={() =>
                            setFilters(filters.filter((_, i) => i !== index))
                          }
                        >
                          Remove
                        </Button>
                      </div>
                    );
                  })}
                </div>
                <Button
                  disabled={filters.length >= 12}
                  onClick={() =>
                    setFilters([
                      ...filters,
                      { field: "name", operator: "contains", value: "" },
                    ])
                  }
                >
                  + Add filter
                </Button>
              </>
            )}
            {error && (
              <p role="alert" className="error-text">
                {error}
              </p>
            )}
            <div className="account-view-footer">
              <Button
                variant="link"
                onClick={() =>
                  panel === "columns"
                    ? setColumns(defaultAccountColumns(stage, admin))
                    : setFilters([])
                }
              >
                {panel === "columns" ? "Default columns" : "Clear filters"}
              </Button>
              <div>
                <Button onClick={() => setPanel(null)}>Cancel</Button>
                <Button
                  variant="primary"
                  onClick={() => {
                    if (panel === "columns") onApply({ ...current, columns });
                    else {
                      const checked = normalizeAccountFilters(
                        filters,
                        stage,
                        admin,
                      );
                      if (checked.length !== filters.length) {
                        setError(
                          "Complete each filter with a valid value. Relative date ranges support 0–365 days.",
                        );
                        return;
                      }
                      onApply({
                        ...current,
                        filters: checked,
                        filterLogic: logic,
                      });
                    }
                    setPanel(null);
                  }}
                >
                  Apply {panel}
                </Button>
              </div>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
