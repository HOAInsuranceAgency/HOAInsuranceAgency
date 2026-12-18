import type { AccountType } from "./accountType";
import { ATTRIBUTION_KEYS, cleanAttribution, websiteBrand, type LeadAttribution } from "./leadSource";
import { requestPublicApi, type PublicRequest } from "./webLeadApi";

export interface CrmLeadInput {
  /** Both public sites share the CRM enum without importing Amplify. */
  type?: AccountType;
  name: string;
  answerSnapshot?: string;
  attribution?: string;
  contactFirstName?: string;
  contactLastName?: string;
  contactEmail?: string;
  contactPhone?: string;
  address?: string;
  city?: string;
  state?: string;
  zip?: string;
  unitNumber?: string;
  propertyKind?: string;
  grossSquareFeet?: string;
  replacementValue?: string;
  currentCarrier?: string;
  /** Sent as a string: the mutation parses it into `Account.unitCount`. */
  unitCount?: string;
  /** `YYYY-MM-DD`. Becomes `Account.currentPolicyExpiration`. */
  currentPolicyExpiration?: string;
  buildiumId?: string;
  source?: string;
  notes?: string;
}

/**
 * Hand-written, and every variable has to be named three times: once in the
 * signature, once in the call, and once as a key of `CrmLeadInput`. A field
 * missing from any of the three is dropped in silence with no type error, which
 * is how a unit count reached the CRM only as prose for months.
 * `webLeadFields.test.ts` in the CRM compares all three and fails on a mismatch.
 */
const MUTATION = `mutation SubmitWebLead(
  $submissionId: String!, $retryProof: String!, $answerSnapshot: String, $attribution: String,
  $type: String, $name: String!, $contactFirstName: String, $contactLastName: String,
  $contactEmail: String, $contactPhone: String, $address: String, $city: String,
  $state: String, $zip: String, $unitNumber: String, $currentCarrier: String,
  $unitCount: String, $currentPolicyExpiration: String,
  $propertyKind: String, $grossSquareFeet: String, $replacementValue: String,
  $buildiumId: String, $source: String, $notes: String
) {
  submitWebLead(
    submissionId: $submissionId, retryProof: $retryProof, answerSnapshot: $answerSnapshot, attribution: $attribution,
    type: $type, name: $name, contactFirstName: $contactFirstName,
    contactLastName: $contactLastName, contactEmail: $contactEmail,
    contactPhone: $contactPhone, address: $address, city: $city, state: $state,
    zip: $zip, unitNumber: $unitNumber, currentCarrier: $currentCarrier,
    unitCount: $unitCount, currentPolicyExpiration: $currentPolicyExpiration,
    propertyKind: $propertyKind, grossSquareFeet: $grossSquareFeet, replacementValue: $replacementValue,
    buildiumId: $buildiumId, source: $source, notes: $notes
  )
}`;

/**
 * Successful durable intake receipt. Failures throw so the form keeps its
 * answers and shows a retryable error.
 */
export interface CrmLeadResult {
  accountId: string;
  estimateToken?: string;
  /** Absent when the lead had no email address to reply to. */
  uploadToken: string | null;
}

export interface SubmissionIdentity { submissionId: string; retryProof: string }

interface Endpoint { url?: string; key?: string }
type Browser = Pick<Window, "location" | "sessionStorage" | "crypto" | "fetch">;
type SendLead = (input: CrmLeadInput, identity: SubmissionIdentity) => Promise<CrmLeadResult>;

// Only declared variables belong on the wire, even when a form passed an object
// carrying extra UI state. The retry identity always comes from the controller.
const fields = Array.from(MUTATION.matchAll(/\$(\w+):/g), match => match[1])
  .filter(field => field !== "submissionId" && field !== "retryProof") as (keyof CrmLeadInput)[];

function leadVariables(input: CrmLeadInput) {
  if (typeof input.name !== "string" || !input.name.trim()) throw new Error("Name is required.");
  // Use the same order after a reload, even if optional answers were entered
  // in a different order. The digest and request must cover the same fields.
  return Object.fromEntries(fields.flatMap(field => {
    const value = input[field];
    return typeof value === "string" ? [[field, value]] : [];
  }));
}

export async function submitWebLead(
  input: CrmLeadInput, identity: SubmissionIdentity, endpoint: Endpoint, send: PublicRequest,
): Promise<CrmLeadResult> {
  const result = await requestPublicApi(send, MUTATION, {
    ...leadVariables(input), submissionId: identity.submissionId, retryProof: identity.retryProof,
  }, "submitWebLead", {
    url: endpoint.url, key: endpoint.key,
    configurationError: "The enquiry form is temporarily unavailable. Please call us.",
    httpError: "We couldn't confirm your request. Please try again.",
    graphQLError: "We couldn't save your request. Please try again.",
    refused: "We couldn't save your request.",
    request: { signal: AbortSignal.timeout(40000), credentials: "omit", referrerPolicy: "no-referrer" },
  });
  if (typeof result.id !== "string" || !result.id.trim()) throw new Error("We couldn't save your request.");
  return {
    accountId: result.id,
    ...(typeof result.estimateToken === "string" ? { estimateToken: result.estimateToken } : {}),
    uploadToken: typeof result.uploadToken === "string" ? result.uploadToken : null,
  };
}

const ATTRIBUTION_KEY = "hoa:lead-attribution:v1";
const campaigns = new WeakMap<Browser, LeadAttribution>();

/** Retain the latest tagged landing across internal navigation in this tab.
 * Keep only the campaign allowlist and pathname. Never persist the full URL. */
export function captureLeadAttribution(browser: Browser): LeadAttribution {
  const params = new URLSearchParams(browser.location.search);
  const tagged = ATTRIBUTION_KEYS.some(key => key !== "landingPath" && params.get(key)?.trim());
  let saved = campaigns.get(browser);
  try {
    saved = cleanAttribution(browser.sessionStorage.getItem(ATTRIBUTION_KEY));
  } catch { /* Storage may be blocked. Keep the campaign in memory. */ }
  if (tagged || !saved || !Object.keys(saved).length) {
    saved = cleanAttribution({ ...Object.fromEntries(params), landingPath: browser.location.pathname });
    try { browser.sessionStorage.setItem(ATTRIBUTION_KEY, JSON.stringify(saved)); } catch { /* Optional. */ }
  }
  campaigns.set(browser, saved);
  return { ...saved };
}

interface Attempt {
  storageKey: string;
  fingerprint: string;
  identity: SubmissionIdentity;
  pending?: Promise<CrmLeadResult>;
  result?: CrmLeadResult;
}

const hex = (bytes: Uint8Array) => Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");

function readAttempt(browser: Browser, storageKey: string, fingerprint: string, input: CrmLeadInput): Attempt {
  let identity: SubmissionIdentity | undefined;
  try {
    const saved = JSON.parse(browser.sessionStorage.getItem(storageKey) ?? "null");
    // Recover an in-flight request from the previous site build, which stored
    // the full answers. Immediately replace them with just their digest.
    if ((saved?.fingerprint === fingerprint || (saved?.payload && saved.payload === JSON.stringify(input)))
        && /^[a-zA-Z0-9-]{20,100}$/.test(saved.identity?.submissionId)
        && /^[a-zA-Z0-9_-]{40,200}$/.test(saved.identity?.retryProof)) {
      identity = { submissionId: saved.identity.submissionId, retryProof: saved.identity.retryProof };
    }
  } catch { /* No reload recovery. In-memory retries still work. */ }
  identity ??= {
    submissionId: browser.crypto.randomUUID(),
    retryProof: hex(browser.crypto.getRandomValues(new Uint8Array(32))),
  };
  try {
    browser.sessionStorage.setItem(storageKey, JSON.stringify({ identity, fingerprint }));
  } catch { /* Storage is optional. */ }
  return { storageKey, fingerprint, identity };
}

function forgetAttempt(browser: Browser, attempt: Attempt) {
  // A late response must never remove a newer request's recovery proof.
  try {
    const saved = JSON.parse(browser.sessionStorage.getItem(attempt.storageKey) ?? "null");
    if (saved?.identity?.submissionId === attempt.identity.submissionId) {
      browser.sessionStorage.removeItem(attempt.storageKey);
    }
  } catch { /* Storage is optional. */ }
}

/** One controller per form. A lost response and a reload reuse the original
 * proof. Changed answers start a new request. There are no background retries. */
export function createLeadController(send: SendLead, getBrowser: () => Browser) {
  let current: Attempt | undefined;
  return {
    async submit(answers: CrmLeadInput): Promise<CrmLeadResult> {
      const browser = getBrowser();
      const attribution = answers.attribution == null ? captureLeadAttribution(browser) : cleanAttribution(answers.attribution);
      const input = { ...answers, attribution: JSON.stringify(attribution) };
      const storageKey = `hoa:submission:${input.source ?? "website"}`;
      const payload = JSON.stringify(leadVariables(input));
      const digest = await browser.crypto.subtle.digest("SHA-256", new TextEncoder().encode(payload));
      const fingerprint = hex(new Uint8Array(digest));
      if (!current || current.fingerprint !== fingerprint || current.storageKey !== storageKey) {
        current = readAttempt(browser, storageKey, fingerprint, input);
      }
      const attempt = current;
      if (attempt.result) return attempt.result;
      if (attempt.pending) return attempt.pending;
      attempt.pending = send(input, attempt.identity);
      try {
        attempt.result = await attempt.pending;
        forgetAttempt(browser, attempt);
        return attempt.result;
      } finally {
        attempt.pending = undefined;
      }
    },
    reset() {
      if (current) forgetAttempt(getBrowser(), current);
      current = undefined;
    },
  };
}

/** Bind a form's source once. Visitor input and campaign tags cannot change it. */
export function createWebLeadSubmission({ url, key, source }: Endpoint & { source: string }, browser: Browser) {
  if (!websiteBrand(source)) throw new Error("A recognized website form source is required.");
  const controller = createLeadController(
    (input, identity) => submitWebLead(input, identity, { url, key }, (target, init) => browser.fetch(target, init)),
    () => browser,
  );
  return {
    submit(input: Omit<CrmLeadInput, "source" | "attribution">) {
      return controller.submit({ ...input, source, attribution: undefined });
    },
    reset: controller.reset,
  };
}
