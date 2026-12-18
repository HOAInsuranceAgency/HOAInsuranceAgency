import { decodeApiRecord, isRecord } from "../../../shared/apiResponse";
import { ATTRIBUTION_KEYS, cleanAttribution, type LeadAttribution } from "../../../shared/leadSource";

const source = "website-condo-review";
const storageKey = "hoa:submission:" + source;
const attributionKey = "hoa:lead-attribution:v1";
type Browser = Pick<Window, "location" | "sessionStorage" | "crypto" | "fetch">;
interface Endpoint { url?: string; key?: string }
interface Identity { submissionId: string; retryProof: string }
interface Receipt { accountId: string }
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
  "currentPolicyExpiration", "propertyKind", "source", "notes",
] as const;
type Field = typeof fields[number];
export type CrmLeadInput = Partial<Record<Exclude<Field, "source" | "attribution">, string>> & {
  type: "ASSOCIATION";
  propertyKind: "condominium";
  name: string;
  notes: string;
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
    const saved = JSON.parse(browser.sessionStorage.getItem(storageKey) ?? "null");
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
    browser.sessionStorage.setItem(storageKey, JSON.stringify({ identity, fingerprint }));
  } catch { /* Never store contact or property details in the browser. */ }
  return { fingerprint, identity };
}

async function send(browser: Browser, { url, key }: Endpoint, variables: object): Promise<Receipt> {
  const failed = "We couldn't confirm your request. Please try again.";
  if (!url || !key) throw new Error(failed);
  const response = await browser.fetch(url, {
    method: "POST", headers: { "content-type": "application/json", "x-api-key": key },
    credentials: "omit", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(40000),
    body: JSON.stringify({ query: mutation, variables }),
  });
  if (!response.ok) throw new Error(failed);
  const body: unknown = await response.json();
  if (!isRecord(body) || !isRecord(body.data) ||
      (body.errors != null && (!Array.isArray(body.errors) || body.errors.length))) throw new Error(failed);
  const receipt = decodeApiRecord({ data: body.data.submitWebLead }, { fallback: failed });
  if (typeof receipt.id !== "string" || !receipt.id.trim()) throw new Error(failed);
  return { accountId: receipt.id };
}

export function createWebLeadSubmission(endpoint: Endpoint, browser: Browser) {
  let current: Attempt | undefined;
  return {
    async submit(answers: CrmLeadInput): Promise<Receipt> {
      const input = { ...answers, source, attribution: JSON.stringify(captureLeadAttribution(browser)) };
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
        try {
          const saved = JSON.parse(browser.sessionStorage.getItem(storageKey) ?? "null");
          if (saved?.identity?.submissionId === attempt.identity.submissionId) browser.sessionStorage.removeItem(storageKey);
        } catch { /* Optional. */ }
        return attempt.result;
      } finally {
        attempt.pending = undefined;
      }
    },
  };
}
