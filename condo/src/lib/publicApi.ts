import { decodeApiRecord, isRecord } from "../../../shared/apiResponse";

export interface Endpoint { url?: string; key?: string }
type Client = Pick<Window, "fetch">;

/** Public operations against the existing CRM. Never include browser credentials,
 * the current page URL, or GraphQL diagnostics in another request or the UI. */
export async function publicApi(
  browser: Client, { url, key }: Endpoint, query: string, variables: object,
  field: "submitWebLead" | "webLeadEstimate",
  signal: AbortSignal = AbortSignal.timeout(40000),
) {
  const failed = "We couldn't confirm your request. Please try again.";
  if (!url || !key) throw new Error(failed);
  const response = await browser.fetch(url, {
    method: "POST", headers: { "content-type": "application/json", "x-api-key": key },
    credentials: "omit", referrerPolicy: "no-referrer",
    signal,
    body: JSON.stringify({ query, variables }),
  });
  if (!response.ok) throw new Error(failed);
  const body: unknown = await response.json();
  if (!isRecord(body) || !isRecord(body.data) ||
      (body.errors != null && (!Array.isArray(body.errors) || body.errors.length))) throw new Error(failed);
  return decodeApiRecord({ data: body.data[field] }, { fallback: failed, requireOk: field !== "webLeadEstimate" });
}

export const ESTIMATE = `query WebLeadEstimate($estimateToken: String!) {
  webLeadEstimate(estimateToken: $estimateToken)
}`;

export type PublicEstimate =
  | { status: "pending" | "unavailable" }
  | { status: "ready"; price: number; currency: "USD"; staging: boolean };

/** Only the opaque token from the receipt can retrieve this indication. */
export async function fetchEstimate(
  browser: Client, endpoint: Endpoint, estimateToken: string, signal: AbortSignal,
): Promise<PublicEstimate> {
  const value = await publicApi(browser, endpoint, ESTIMATE, { estimateToken }, "webLeadEstimate", signal).catch(() => null);
  if (value?.status === "pending") return { status: "pending" };
  if (value?.status !== "ready" || value.currency !== "USD" ||
      typeof value.price !== "number" || !Number.isFinite(value.price) || value.price <= 0) return { status: "unavailable" };
  return { status: "ready", price: value.price, currency: "USD", staging: value.staging === true };
}
