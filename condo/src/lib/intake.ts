import type { CrmLeadInput } from "./webLead";
import { isUSStateCode } from "../../../shared/usStates";

export const roles = ["Board member or trustee", "Property manager", "Other association representative"];
export const boardNeeds = ["Review our renewal", "Compare master policy options", "Insure a new association", "Review deductibles and coverage gaps"];

export function validPhone(value: string) {
  return /^[+(). 0-9-]+$/.test(value) && /^1?\d{10}$/.test(value.replace(/\D/g, ""));
}

/** Only allowlisted association review fields can enter the CRM. */
export function buildLead(form: FormData): CrmLeadInput {
  const read = (key: string) => String(form.get(key) ?? "").trim();
  const first = read("first"), last = read("last"), email = read("email"), phone = read("phone");
  const association = read("association"), city = read("city"), state = read("state"), address = read("address");
  const role = read("role");
  const need = read("need"), units = read("units"), expiry = read("expiration");
  if (!first || !last || !address || !city || !isUSStateCode(state) || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) ||
      (phone && !validPhone(phone)) ||
      (read("zip") && !/^\d{5}(-\d{4})?$/.test(read("zip"))) ||
      !boardNeeds.includes(need) || !association || !roles.includes(role) ||
      !/^[1-9]\d{0,5}$/.test(units) || Number(units) > 100000) {
    throw new Error("Check the property and contact details.");
  }
  if (expiry && (!/^\d{4}-\d\d-\d\d$/.test(expiry) || expiry < "2000-01-01" || expiry > "2100-12-31" || !Number.isFinite(Date.parse(expiry)) ||
      new Date(expiry).toISOString().slice(0, 10) !== expiry)) throw new Error("Check the renewal date.");
  return {
    type: "ASSOCIATION",
    name: association,
    contactFirstName: first, contactLastName: last, contactEmail: email, contactPhone: phone || undefined,
    address, city, state, zip: read("zip") || undefined,
    currentPolicyExpiration: expiry || undefined,
    propertyKind: "condominium", unitCount: units,
    answerSnapshot: JSON.stringify({
      Role: role, "What They Need": need, "Program Expiry": expiry || "Unknown",
      Association: association, "Property type": "condominium",
    }),
    notes: ["Website: ProtectMyCondo.com", "Role: " + role, "What they need: " + need].join("\n"),
  };
}
