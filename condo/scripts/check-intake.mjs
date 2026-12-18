import { ESTIMATE } from "../src/lib/publicApi.ts";
import { mutation } from "../src/lib/webLead.ts";

// Validate the actual form signature without running the mutation resolver.
const probe = mutation.replace(/\)\s*\}$/, ") @skip(if: true) }");
if (probe === mutation || !probe.endsWith(") @skip(if: true) }")) {
  throw new Error("Cannot safely check the intake schema.");
}

export async function contractReady(url, key, request = fetch) {
  async function read(query, variables) {
    const response = await request(url, {
      method: "POST", headers: { "content-type": "application/json", "x-api-key": key },
      body: JSON.stringify({ query, variables }), signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) return null;
    const body = await response.json();
    return body.errors?.length ? null : body.data;
  }
  const result = await read(probe, {
    name: "", submissionId: "contract-check-no-write", retryProof: "contract-check-no-write-contract-check-no-write",
  });
  if (!result || Object.keys(result).length) return false;
  // Ask GraphQL to validate the indication query without looking up a receipt.
  const checkEstimate = ESTIMATE.replace(/\)\s*\}$/, ") @skip(if: true) }");
  if (checkEstimate === ESTIMATE) return false;
  const estimate = await read(checkEstimate, { estimateToken: "contract-check-no-read" });
  if (!estimate || Object.keys(estimate).length) return false;
  const data = await read("query IntakeReadiness { leadIntakeReady(readinessContract: 3) }");
  const state = data?.leadIntakeReady;
  const ready = typeof state === "string" ? JSON.parse(state) : state;
  return ready?.ready === true && ready.contractVersion >= 3;
}
