/** Explicit list-field catalog: no raw payloads, credentials or system metadata. */
export type ListFieldKind = "text" | "number" | "money" | "date" | "boolean";
export interface AccountListField {
  label: string;
  kind: ListFieldKind;
  group: string;
  source?: string;
  editable?: boolean;
  leadOnly?: boolean;
  adminOnly?: boolean;
}
const field = (
  label: string,
  kind: ListFieldKind,
  group: string,
  source?: string,
  editable = false,
): AccountListField => ({ label, kind, group, source, editable });
export const ACCOUNT_LIST_FIELDS: Record<string, AccountListField> = {
  name: field("Name", "text", "Account", "name", true),
  status: { ...field("Status", "text", "Workflow"), leadOnly: true },
  type: field("Type", "text", "Account", "type"),
  contact: field("Contact", "text", "Contact"),
  contactEmail: field("Contact email", "text", "Contact"),
  contactPhone: field("Contact phone", "text", "Contact"),
  city: field("City", "text", "Location", "city", true),
  state: field("State", "text", "Location", "state", true),
  address: field("Street address", "text", "Location", "address", true),
  zip: field("ZIP", "text", "Location", "zip", true),
  county: field("County", "text", "Location", "county", true),
  salesperson: { ...field("Salesperson", "text", "Workflow"), adminOnly: true },
  followUp: { ...field("Follow-up", "date", "Workflow"), leadOnly: true },
  followUpNote: { ...field("Follow-up note", "text", "Workflow"), leadOnly: true },
  source: { ...field("Lead source", "text", "Workflow"), leadOnly: true },
  brand: { ...field("Website brand", "text", "Workflow"), leadOnly: true },
  form: { ...field("Website form", "text", "Workflow"), leadOnly: true },
  estimate: {
    ...field("Estimated opportunity", "money", "Financial"),
    leadOnly: true,
  },
  pending: {
    ...field("Pending commission", "money", "Financial"),
    leadOnly: true,
  },
  commissionBasis: { ...field("Commission basis", "text", "Financial"), leadOnly: true },
  units: field("Units", "number", "Property", "unitCount", true),
  tiv: field(
    "Total insured value",
    "money",
    "Property",
    "totalInsuredValue",
    true,
  ),
  entered: {
    ...field("Entered", "date", "Workflow", "createdAt"),
    leadOnly: true,
  },
  renewal: field("Renewal date", "date", "Workflow"),
  legalName: field("Legal name", "text", "Account", "legalName", true),
  legalEntityType: field(
    "Legal entity type",
    "text",
    "Account",
    "legalEntityType",
  ),
  fein: field("FEIN", "text", "Account", "fein", true),
  sicCode: field("SIC code", "text", "Account", "sicCode", true),
  naicsCode: field("NAICS code", "text", "Account", "naicsCode", true),
  annualRevenue: field(
    "Annual revenue",
    "money",
    "Financial",
    "annualRevenue",
    true,
  ),
  currentAgent: field(
    "Current agent / broker",
    "text",
    "Workflow",
    "currentAgent",
    true,
  ),
  propertyType: field("Property type", "text", "Property", "propertyType"),
  incorporated: field("Incorporated", "boolean", "Account", "incorporated"),
  constructionType: field(
    "Account construction type",
    "text",
    "Property",
    "constructionType",
  ),
  yearBuilt: field("Account year built", "number", "Property", "yearBuilt"),
  stories: field("Account stories", "number", "Property", "stories"),
  firewallsVerified: field(
    "Firewalls verified",
    "boolean",
    "Property",
    "firewallsVerified",
  ),
  coastal: field("Coastal", "boolean", "Property", "coastal"),
  milesToCoast: field("Miles to coast", "number", "Property", "milesToCoast"),
  rentalPct: field("Rental percentage", "number", "Property", "rentalPct"),
  fireDistrict: field(
    "Fire district",
    "text",
    "Property",
    "fireDistrict",
    true,
  ),
  roofUpdatedYear: field(
    "Roof updated",
    "number",
    "Property",
    "roofUpdatedYear",
  ),
  hvacUpdatedYear: field(
    "HVAC updated",
    "number",
    "Property",
    "hvacUpdatedYear",
  ),
  electricalUpdatedYear: field(
    "Electrical updated",
    "number",
    "Property",
    "electricalUpdatedYear",
  ),
  plumbingUpdatedYear: field(
    "Plumbing updated",
    "number",
    "Property",
    "plumbingUpdatedYear",
  ),
  otherUpdates: field(
    "Other property updates",
    "text",
    "Property",
    "otherUpdates",
    true,
  ),
  notes: field("Notes", "text", "Account", "notes", true),
};
export const availableAccountFields = (
  stage: "LEAD" | "CLIENT",
  admin: boolean,
) =>
  Object.keys(ACCOUNT_LIST_FIELDS).filter(
    (key) =>
      (stage === "LEAD" || !ACCOUNT_LIST_FIELDS[key].leadOnly) &&
      (admin || !ACCOUNT_LIST_FIELDS[key].adminOnly),
  );
export const defaultAccountColumns = (
  stage: "LEAD" | "CLIENT",
  admin: boolean,
) => [
  "name",
  ...(stage === "LEAD" ? ["brand", "status"] : []),
  "renewal",
  ...(stage === "LEAD" ? ["followUp"] : []),
  "city",
  "state",
  ...(admin ? ["salesperson"] : []),
  "units",
  "tiv",
];
export type AccountFilterOperator =
  | "contains"
  | "notContains"
  | "eq"
  | "ne"
  | "startsWith"
  | "gte"
  | "lte"
  | "empty"
  | "notEmpty"
  | "nextDays";
export interface AccountListFilter {
  field: string;
  operator: AccountFilterOperator;
  value: string;
}
export const FILTER_LABELS: Record<AccountFilterOperator, string> = {
  contains: "contains",
  notContains: "does not contain",
  eq: "is",
  ne: "is not",
  startsWith: "starts with",
  gte: "at least / on or after",
  lte: "at most / on or before",
  empty: "is blank",
  notEmpty: "is not blank",
  nextDays: "in the next days",
};
export function filterOperators(kind: ListFieldKind): AccountFilterOperator[] {
  return [
    ...(kind === "text"
      ? (["contains", "notContains", "eq", "ne", "startsWith"] as const)
      : kind === "boolean"
        ? (["eq", "ne"] as const)
        : (["eq", "ne", "gte", "lte"] as const)),
    ...(kind === "date" ? (["nextDays"] as const) : []),
    "empty",
    "notEmpty",
  ];
}
export function normalizeAccountFilters(
  raw: unknown,
  stage: "LEAD" | "CLIENT",
  admin: boolean,
): AccountListFilter[] {
  if (!Array.isArray(raw)) return [];
  const allowed = availableAccountFields(stage, admin);
  return raw.slice(0, 12).flatMap((r) => {
    if (
      !r ||
      !allowed.includes(r.field) ||
      !filterOperators(ACCOUNT_LIST_FIELDS[r.field].kind).includes(r.operator)
    )
      return [];
    const operator = r.operator as AccountFilterOperator,
      kind = ACCOUNT_LIST_FIELDS[r.field].kind;
    const value =
      typeof r.value === "string" ? r.value.trim().slice(0, 200) : "";
    if (["empty", "notEmpty"].includes(operator))
      return [{ field: r.field, operator, value: "" }];
    if (!value) return [];
    if (operator === "nextDays" && (!/^\d{1,3}$/.test(value) || +value > 365))
      return [];
    if (
      (kind === "money" || kind === "number") &&
      !/^-?\d+(?:\.\d+)?$/.test(value)
    )
      return [];
    if (kind === "boolean" && !["true", "false"].includes(value)) return [];
    if (
      kind === "date" &&
      operator !== "nextDays" &&
      (!/^\d{4}-\d{2}-\d{2}$/.test(value) ||
        !Number.isFinite(Date.parse(value)) ||
        new Date(value).toISOString().slice(0, 10) !== value)
    )
      return [];
    return [{ field: r.field, operator, value }];
  });
}
export function matchesAccountFilters(
  valueFor: (field: string) => unknown,
  filters: AccountListFilter[],
  logic: "all" | "any",
  today: string,
): boolean {
  const results = filters.map((rule) => {
    const raw = valueFor(rule.field),
      blank = raw == null || raw === "";
    if (rule.operator === "empty") return blank;
    if (rule.operator === "notEmpty") return !blank;
    if (blank) return false;
    const kind = ACCOUNT_LIST_FIELDS[rule.field]?.kind;
    const value =
        kind === "date"
          ? String(raw).slice(0, 10)
          : String(raw).toLocaleLowerCase(),
      wanted = rule.value.toLocaleLowerCase();
    switch (rule.operator) {
      case "contains":
        return value.includes(wanted);
      case "notContains":
        return !value.includes(wanted);
      case "startsWith":
        return value.startsWith(wanted);
      case "eq":
        return kind === "number" || kind === "money"
          ? Number(raw) === Number(wanted)
          : value === wanted;
      case "ne":
        return kind === "number" || kind === "money"
          ? Number(raw) !== Number(wanted)
          : value !== wanted;
      case "gte":
        return kind === "number" || kind === "money"
          ? Number(raw) >= Number(wanted)
          : value >= wanted;
      case "lte":
        return kind === "number" || kind === "money"
          ? Number(raw) <= Number(wanted)
          : value <= wanted;
      case "nextDays": {
        const days = (Date.parse(value) - Date.parse(today)) / 86400000;
        return days >= 0 && days <= Number(wanted);
      }
    }
  });
  return (
    !results.length ||
    (logic === "any" ? results.some(Boolean) : results.every(Boolean))
  );
}
