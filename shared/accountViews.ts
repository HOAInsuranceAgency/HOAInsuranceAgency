import {
  ACCOUNT_LIST_FIELDS,
  availableAccountFields,
  normalizeAccountFilters,
  type AccountListFilter,
} from "./accountListFields";
import { usStateCode } from "./usStates";
export type AccountListStage = "LEAD" | "CLIENT";
export const LEAD_VIEWS = [
  "Active",
  "Snoozed",
  "Follow-up due",
  "All leads",
] as const;
export type LeadView = (typeof LEAD_VIEWS)[number];
export type AccountListView = {
  leadView: LeadView;
  salesperson: string;
  state: string;
  sortKey: string;
  dir: "asc" | "desc";
  columns?: string[];
  filters?: AccountListFilter[];
  filterLogic?: "all" | "any";
  search?: string;
  density?: "comfortable" | "compact";
};

const defaults: AccountListView = {
  leadView: "Active",
  salesperson: "",
  state: "",
  sortKey: "renewal",
  dir: "asc",
};

export const accountStateCode = usStateCode;
export function normalizeAccountView(
  raw: Partial<Record<keyof AccountListView, unknown>>,
  stage: AccountListStage,
  admin: boolean,
): AccountListView {
  const sorts = availableAccountFields(stage, admin);
  const filters = normalizeAccountFilters(raw.filters, stage, admin);
  return {
    leadView:
      stage === "LEAD" && LEAD_VIEWS.includes(raw.leadView as LeadView)
        ? (raw.leadView as LeadView)
        : defaults.leadView,
    salesperson:
      admin &&
      typeof raw.salesperson === "string" &&
      /^[a-zA-Z0-9_-]{1,128}$/.test(raw.salesperson)
        ? raw.salesperson
        : "",
    state:
      typeof raw.state === "string" && raw.state.trim().length === 2
        ? accountStateCode(raw.state)
        : "",
    sortKey:
      typeof raw.sortKey === "string" &&
      sorts.includes(raw.sortKey) &&
      (!Array.isArray(raw.columns) || raw.columns.includes(raw.sortKey))
        ? raw.sortKey
        : Array.isArray(raw.columns) && !raw.columns.includes(defaults.sortKey)
          ? "name"
          : defaults.sortKey,
    dir: raw.dir === "desc" ? "desc" : "asc",
    ...(filters.length
      ? {
          filters,
          filterLogic:
            raw.filterLogic === "any" ? ("any" as const) : ("all" as const),
        }
      : {}),
    ...(typeof raw.search === "string" && raw.search.trim()
      ? { search: raw.search.trim().slice(0, 160) }
      : {}),
    ...(raw.density === "compact" ? { density: "compact" as const } : {}),
    ...(Array.isArray(raw.columns)
      ? {
          columns: [
            "name",
            ...[...new Set(raw.columns)].filter(
              (column): column is string =>
                typeof column === "string" &&
                column !== "name" &&
                sorts.includes(column),
            ),
          ],
        }
      : {}),
  };
}

export const ACCOUNT_COLUMNS: Record<string, string> = Object.fromEntries(
  Object.entries(ACCOUNT_LIST_FIELDS).map(([key, value]) => [key, value.label]),
);
export interface SavedAccountView {
  id: string;
  name: string;
  view: AccountListView;
}
export function parseSavedAccountViews(
  value: unknown,
  stage: AccountListStage,
  admin: boolean,
): SavedAccountView[] {
  if (!Array.isArray(value) || value.length > 20)
    throw new Error("Save up to 20 views.");
  const ids = new Set<string>(),
    names = new Set<string>();
  return value.map((raw) => {
    if (
      !raw ||
      typeof raw !== "object" ||
      typeof raw.id !== "string" ||
      !/^[a-zA-Z0-9_-]{1,100}$/.test(raw.id) ||
      typeof raw.name !== "string" ||
      !raw.view ||
      typeof raw.view !== "object"
    )
      throw new Error("Invalid saved view.");
    const name = raw.name.trim().replace(/\s+/g, " ");
    if (
      !name ||
      name.length > 80 ||
      /[\u0000-\u001f\u007f]/.test(raw.name) ||
      ids.has(raw.id) ||
      names.has(name.toLowerCase())
    )
      throw new Error("Use unique view names of 1–80 characters.");
    ids.add(raw.id);
    names.add(name.toLowerCase());
    return {
      id: raw.id,
      name,
      view: normalizeAccountView(raw.view, stage, admin),
    };
  });
}
