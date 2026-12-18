import { isUSStateCode, usStateCode } from "../../../../shared/usStates";
import { validPhone } from "../../lib/intake";
import type { CrmLeadInput } from "../../lib/webLead";

type Answers = Record<string, string>;

/** The address travels once, within this tab, never in a URL or campaign field. */
export function takePrefill(browser: Pick<Window, "sessionStorage" | "location">): Answers {
  const state = usStateCode(new URLSearchParams(browser.location.search).get("state"));
  const answers: Answers = state ? { state } : {};
  let address: string;
  try {
    address = browser.sessionStorage.getItem("pmc:hero-address")?.trim() ?? "";
    browser.sessionStorage.removeItem("pmc:hero-address");
  } catch { return answers; }
  if (!address) return answers;
  // The calculator may supply a full address. Split only unambiguous city,
  // state and ZIP suffixes. Keep everything editable for confirmation.
  const parts = /^(.+),\s*([^,]+),\s*([A-Za-z .]+?)(?:\s+(\d{5}(?:-\d{4})?))?$/.exec(address);
  const addressState = usStateCode(parts?.[3]);
  if (parts && addressState && (!state || state === addressState)) {
    return { propertyAddress: parts[1].trim(), city: parts[2].trim(), state: addressState, zip: parts[4] ?? "" };
  }
  return { ...answers, propertyAddress: address };
}

export function checkField(key: string, value: string): string | undefined {
  if (key === "contactEmail" && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value)) return "Please enter a valid email address.";
  if (key === "contactPhone" && !validPhone(value)) return "Please enter a valid phone number.";
  if (key === "state" && !isUSStateCode(value)) return "Please select a state.";
  if (key === "zip" && !/^\d{5}(-\d{4})?$/.test(value)) return "Enter a five-digit ZIP or ZIP+4.";
  if (key === "unitCount" && (!/^[1-9]\d{0,5}$/.test(value) || Number(value) > 100000)) return "Enter a whole number from 1 to 100,000.";
  if ((key === "grossSquareFeet" || key === "replacementValue") &&
      (!/^\d+(\.\d+)?$/.test(value) || !Number.isFinite(Number(value)) || Number(value) <= 0)) {
    return key === "grossSquareFeet" ? "Enter a positive area." : "Enter a positive replacement cost.";
  }
}

/** Only the board and manager paths can request an association estimate.
 * Keep the original CRM snapshot labels for the staff intake brief. */
export function buildCrmLead(data: Answers): CrmLeadInput {
  if (data.role !== "board" && data.role !== "manager") throw new Error("Choose an association role.");
  const role = data.role === "board" ? "Board Member / Trustee" : "Property Manager";
  const text = (key: string) => data[key]?.trim() || undefined;
  const contact = data.contactName.trim();
  const [first, ...last] = contact.split(/\s+/);
  const name = text("associationName");
  const address = text("propertyAddress"), city = text("city"), state = text("state"), zip = text("zip");
  const contactEmail = text("contactEmail"), contactPhone = text("contactPhone");
  const grossSquareFeet = text("grossSquareFeet"), replacementValue = text("replacementValue"), unitCount = text("unitCount");
  return {
    type: "ASSOCIATION", propertyKind: "condominium", name: name || contact,
    contactFirstName: first, contactLastName: last.join(" ") || undefined, contactEmail, contactPhone,
    address, city, state, zip, grossSquareFeet, replacementValue, unitCount,
    notes: "Role: " + role + "\nPath: condominium premium indication page",
    answerSnapshot: JSON.stringify({
      Role: role, "Full Name": contact, Email: contactEmail, Phone: contactPhone,
      Association: name, "Property Address": address, City: city, State: state, ZIP: zip,
      "Property type": "condominium", "Gross building area (sq ft)": grossSquareFeet,
      "Building replacement value (USD)": replacementValue, "Unit Count": unitCount,
    }),
  };
}
