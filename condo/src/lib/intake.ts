import type { CrmLeadInput } from "../../../shared/webLead";
import { isUSStateCode } from "../../../shared/usStates";

export const sources = { board: "website-condo-review", owner: "website-condo-owner" } as const;
export type Audience = keyof typeof sources;
export const roles = ["Board member or trustee", "Property manager", "Other association representative"];
export const ownerNeeds = ["Review my HO-6 policy", "Insure a new purchase", "Understand a deductible or assessment"];
export const boardNeeds = ["Review our renewal", "Compare master policy options", "Insure a new association", "Review deductibles and coverage gaps"];

export function validPhone(value: string) {
  return /^[+(). 0-9-]+$/.test(value) && /^1?\d{10}$/.test(value.replace(/\D/g, ""));
}

/** The route fixes the product and source. Only allowlisted fields can enter the CRM. */
export function buildLead(audience: Audience, form: FormData): Omit<CrmLeadInput, "source" | "attribution"> {
  const read = (key: string) => String(form.get(key) ?? "").trim();
  const board = audience === "board";
  const first = read("first"), last = read("last"), email = read("email"), phone = read("phone");
  const association = read("association"), city = read("city"), state = read("state"), address = read("address");
  const role = board ? read("role") : "Unit owner (HO-6)";
  const need = read("need"), units = read("units"), expiry = read("expiration");
  if (!first || !last || !address || !city || !isUSStateCode(state) || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) ||
      (phone && !validPhone(phone)) ||
      (read("zip") && !/^\d{5}(-\d{4})?$/.test(read("zip"))) ||
      !(board ? boardNeeds : ownerNeeds).includes(need) ||
      (board && (!association || !roles.includes(role) || !/^[1-9]\d{0,5}$/.test(units) || Number(units) > 100000))) {
    throw new Error("Check the property and contact details.");
  }
  if (expiry && (!/^\d{4}-\d\d-\d\d$/.test(expiry) || expiry < "2000-01-01" || expiry > "2100-12-31" || !Number.isFinite(Date.parse(expiry)) ||
      new Date(expiry).toISOString().slice(0, 10) !== expiry)) throw new Error("Check the renewal date.");
  return {
    type: board ? "ASSOCIATION" : "PERSONAL",
    name: board ? association : first + " " + last,
    contactFirstName: first, contactLastName: last, contactEmail: email, contactPhone: phone || undefined,
    address, city, state, zip: read("zip") || undefined,
    currentPolicyExpiration: expiry || undefined,
    ...(board ? { propertyKind: "condominium", unitCount: units } : { unitNumber: read("unit") || undefined }),
    answerSnapshot: JSON.stringify({
      Role: role, "What They Need": need, "Program Expiry": expiry || "Unknown",
      ...(board ? { Association: association, "Property type": "condominium" } : {}),
    }),
    notes: ["Website: ProtectMyCondo.com", "Role: " + role, "What they need: " + need].join("\n"),
  };
}
