import { publicApi, type Endpoint } from "./publicApi";
import { ATTRIBUTION_KEYS, cleanAttribution, type LeadAttribution } from "../../../shared/leadSource";

const source = "website-condo-review";
const legacyKey = "hoa:submission:" + source;
// Unconfirmed submissions can coexist in one tab across the different forms.
// Use the digest for the lookup so the key contains no address or contact data.
const attemptKey = (digest: string) => legacyKey + ":" + digest;
const attributionKey = "hoa:lead-attribution:v1";
type Browser = Pick<Window, "location" | "sessionStorage" | "crypto" | "fetch">;
interface Identity { submissionId: string; retryProof: string }
export interface Receipt { accountId: string; estimateToken?: string }
interface Attempt {
  fingerprint: string;
  identity: Identity;
  pending?: Promise<Receipt>;
  result?: Receipt;
}

// Keep the original field order for retry fingerprints from the live site.
// The form never supplies its own origin, campaign metadata or retry credentials.
const fields = [
  "answerSnapshot", "attribution", "type", "name", "contactFirstName", "contactLastName",
  "contactEmail", "contactPhone", "address", "city", "state", "zip", "unitCount",
  "currentPolicyExpiration", "propertyKind", "grossSquareFeet", "replacementValue", "source", "notes",
] as const;
type Field = typeof fields[number];
export type CrmLeadInput = Partial<Record<Exclude<Field, "source" | "attribution">, string>> & {
  type: "ASSOCIATION";
  propertyKind?: "condominium";
  name: string;
  /** Old form components may supply their original source. Never trust it. */
  source?: string;
};

const args = ["submissionId", "retryProof", ...fields];
const required = new Set(["submissionId", "retryProof", "name"]);
export const mutation = `mutation SubmitWebLead(
  ${args.map(name => "$" + name + ": String" + (required.has(name) ? "!" : "")).join(", ")}
) {
  submitWebLead(${args.map(name => name + ": $" + name).join(", ")})
}`;

// Campaign information continues to use the existing attribution field. Only
// keep the landing path and recognized campaign tags between pages in this tab.
const campaigns = new WeakMap<Browser, LeadAttribution>();
export function captureLeadAttribution(browser: Browser): LeadAttribution {
  const params = new URLSearchParams(browser.location.search);
  const tagged = ATTRIBUTION_KEYS.some(key => key !== "landingPath" && params.get(key)?.trim());
  let saved = campaigns.get(browser);
  try {
    saved = cleanAttribution(browser.sessionStorage.getItem(attributionKey));
  } catch { /* Keep the campaign in memory if storage is blocked. */ }
  if (tagged || !saved || !Object.keys(saved).length) {
    saved = cleanAttribution({ ...Object.fromEntries(params), landingPath: browser.location.pathname });
    try { browser.sessionStorage.setItem(attributionKey, JSON.stringify(saved)); } catch { /* Optional. */ }
  }
  campaigns.set(browser, saved);
  return { ...saved };
}

const hex = (bytes: Uint8Array) => Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");

function readAttempt(browser: Browser, fingerprint: string): Attempt {
  try {
    const saved = JSON.parse(browser.sessionStorage.getItem(attemptKey(fingerprint)) ?? browser.sessionStorage.getItem(legacyKey) ?? "null");
    if (saved?.fingerprint === fingerprint &&
        /^[a-zA-Z0-9-]{20,100}$/.test(saved.identity?.submissionId) &&
        /^[a-zA-Z0-9_-]{40,200}$/.test(saved.identity?.retryProof)) {
      return { fingerprint, identity: { submissionId: saved.identity.submissionId, retryProof: saved.identity.retryProof } };
    }
  } catch { /* In-memory retries still work. */ }
  const identity = {
    submissionId: browser.crypto.randomUUID(),
    retryProof: hex(browser.crypto.getRandomValues(new Uint8Array(32))),
  };
  try {
    browser.sessionStorage.setItem(attemptKey(fingerprint), JSON.stringify({ identity, fingerprint }));
  } catch { /* Never store contact or property details in the browser. */ }
  return { fingerprint, identity };
}

async function send(browser: Browser, endpoint: Endpoint, variables: object): Promise<Receipt> {
  const receipt = await publicApi(browser, endpoint, mutation, variables, "submitWebLead");
  if (typeof receipt.id !== "string" || !receipt.id.trim()) throw new Error("We couldn't confirm your request. Please try again.");
  return {
    accountId: receipt.id,
    ...(typeof receipt.estimateToken === "string" && receipt.estimateToken.trim() ? { estimateToken: receipt.estimateToken } : {}),
  };
}

function markedNotes(notes = "") {
  const lines = notes.split(/\r?\n/).filter(line => !/^website:\s*protectmy(?:condo|hoa)\.com$/i.test(line.trim()));
  return ["Website: ProtectMyCondo.com", lines.join("\n").trim()].filter(Boolean).join("\n");
}

function forgetAttempt(browser: Browser, attempt: Attempt) {
  try {
    for (const key of [attemptKey(attempt.fingerprint), legacyKey]) {
      const saved = JSON.parse(browser.sessionStorage.getItem(key) ?? "null");
      if (saved?.identity?.submissionId === attempt.identity.submissionId) browser.sessionStorage.removeItem(key);
    }
  } catch { /* In-memory submissions also work without storage. */ }
}

export function createWebLeadSubmission(endpoint: Endpoint, browser: Browser) {
  let current: Attempt | undefined;
  return {
    async submit(answers: CrmLeadInput): Promise<Receipt> {
      if (answers.type !== "ASSOCIATION" || !answers.name?.trim()) throw new Error("An association enquiry is required.");
      const input = {
        ...answers, source, propertyKind: "condominium", notes: markedNotes(answers.notes),
        attribution: JSON.stringify(captureLeadAttribution(browser)),
      };
      const variables = Object.fromEntries(fields.flatMap(field =>
        typeof input[field] === "string" ? [[field, input[field]]] : []));
      const payload = new TextEncoder().encode(JSON.stringify(variables));
      const fingerprint = hex(new Uint8Array(await browser.crypto.subtle.digest("SHA-256", payload)));
      if (current?.fingerprint !== fingerprint) current = readAttempt(browser, fingerprint);
      const attempt = current;
      if (attempt.result) return attempt.result;
      if (attempt.pending) return attempt.pending;
      attempt.pending = send(browser, endpoint, { ...variables, ...attempt.identity });
      try {
        attempt.result = await attempt.pending;
        forgetAttempt(browser, attempt);
        return attempt.result;
      } finally {
        attempt.pending = undefined;
      }
    },
    reset() {
      if (current) forgetAttempt(browser, current);
      current = undefined;
    },
  };
}
