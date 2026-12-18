import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { captureLeadAttribution, createWebLeadSubmission } from "../../../shared/webLead";
import { submitCrmLead } from "../../../web/src/lib/crmLead";

/**
 * Every field a website lead can carry has to be named in four places, none of
 * which the compiler connects:
 *
 *   1. `CrmLeadInput` in `shared/webLead.ts`        — what a form may pass
 *   2. the GraphQL variable signature               — what is declared
 *   3. the `submitWebLead(...)` argument list       — what is forwarded
 *   4. `submitWebLead.arguments` in the CRM schema  — what AppSync accepts
 *
 * Miss any one and the value is dropped in silence: no type error, no GraphQL
 * error, and a lead that looks like it never answered the question. That is
 * exactly what happened to `unitCount` and `currentPolicyExpiration`, whose
 * answers reached the CRM only as a line of prose in `notes` while the columns
 * that drive the Units list and the renewal pipeline stayed empty.
 *
 * Compare the source because the interface is erased at runtime.
 */

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

const CRM_LEAD = read("../../../shared/webLead.ts");
const SCHEMA = read("../../amplify/data/resource.ts");

/** The `CrmLeadInput` interface body → its field names. */
function inputFields(): string[] {
  const body = CRM_LEAD.match(/export interface CrmLeadInput \{([\s\S]*?)\n\}/)?.[1];
  if (!body) throw new Error("CrmLeadInput not found in shared/webLead.ts");
  return [...body.matchAll(/^\s{2}(\w+)\??:/gm)].map((m) => m[1]);
}

/** `mutation SubmitWebLead( ... )` → the declared variable names. */
function declaredVariables(): string[] {
  const sig = CRM_LEAD.match(/mutation SubmitWebLead\(([\s\S]*?)\)\s*\{/)?.[1];
  if (!sig) throw new Error("mutation signature not found");
  return [...sig.matchAll(/\$(\w+):/g)].map((m) => m[1]);
}

/** `submitWebLead( ... )` inside the document → the forwarded argument names. */
function forwardedArguments(): string[] {
  const call = CRM_LEAD.match(/submitWebLead\(([\s\S]*?)\)\n\}/)?.[1];
  if (!call) throw new Error("submitWebLead call not found");
  return [...call.matchAll(/(\w+):\s*\$(\w+)/g)].map((m) => {
    // A field renamed on one side of the colon would forward the wrong value.
    expect(m[1]).toBe(m[2]);
    return m[1];
  });
}

/** `submitWebLead: a.mutation().arguments({ ... })` → what AppSync accepts. */
function schemaArguments(): string[] {
  const block = SCHEMA.match(
    /submitWebLead: a\s*\n?\s*\.mutation\(\)\s*\n?\s*\.arguments\(\{([\s\S]*?)\n      \}\)/
  )?.[1];
  if (!block) throw new Error("submitWebLead arguments not found in the schema");
  return [...block.matchAll(/^\s{8}(\w+): a\./gm)].map((m) => m[1]);
}

describe("web lead fields agree across all four declarations", () => {
  it("finds all four lists", () => {
    // Guards the regexes themselves: a reformat that silently matched nothing
    // would turn every test below into a vacuous pass.
    expect(inputFields().length).toBeGreaterThan(10);
    expect(declaredVariables().length).toBeGreaterThan(10);
    expect(forwardedArguments().length).toBeGreaterThan(10);
    expect(schemaArguments().length).toBeGreaterThan(10);
  });

  it("declares, forwards and accepts exactly the input's fields", () => {
    const input = [...inputFields(), "submissionId", "retryProof"].sort();
    expect(declaredVariables().sort()).toEqual(input);
    expect(forwardedArguments().sort()).toEqual(input);
    expect(schemaArguments().sort()).toEqual(input);
  });

  /**
   * The two that prompted this test. Named explicitly so deleting them from the
   * chain fails with the reason rather than as an anonymous set difference.
   */
  it("carries the fields that feed the Units column and the renewal pipeline", () => {
    for (const field of ["unitCount", "currentPolicyExpiration"]) {
      expect(inputFields()).toContain(field);
      expect(declaredVariables()).toContain(field);
      expect(forwardedArguments()).toContain(field);
      expect(schemaArguments()).toContain(field);
    }
  });
});

describe("shared public website lead submission", () => {
  const endpoint = { url: "https://api.example.test/graphql", key: "public-test-key" };
  const receipt = () => Response.json({
    data: { submitWebLead: JSON.stringify({ ok: true, id: "receipt", uploadToken: "upload-proof" }) },
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    sessionStorage.clear();
    window.history.replaceState(null, "", "/");
  });

  it.each([
    ["website-condo-review", "ASSOCIATION"],
    ["website-condo-owner", "PERSONAL"],
  ] as const)("keeps the fixed %s source separate from campaign and form input", async (source, type) => {
    const request = vi.fn().mockResolvedValue(receipt());
    vi.stubGlobal("fetch", request);
    window.history.replaceState(null, "", "/start/?gclid=AdClick&token=private&source=website-quote");
    captureLeadAttribution(window);
    window.history.replaceState(null, "", "/review/");
    const form = createWebLeadSubmission({ ...endpoint, source }, window);
    const input = { name: "Example", type, source: "website-contact", attribution: "{}", extra: "private" };
    await expect(form.submit(input)).resolves.toEqual({ accountId: "receipt", uploadToken: "upload-proof" });
    expect(request).toHaveBeenCalledTimes(1);
    const [url, init] = request.mock.calls[0];
    expect(url).toBe(endpoint.url);
    expect(init).toMatchObject({ headers: { "x-api-key": endpoint.key }, credentials: "omit", referrerPolicy: "no-referrer" });
    const { variables } = JSON.parse(init.body);
    expect(variables).toMatchObject({ name: "Example", type, source });
    expect(JSON.parse(variables.attribution)).toEqual({ gclid: "AdClick", landingPath: "/start/" });
    expect(init.body).not.toContain("private");
    expect(JSON.stringify(sessionStorage)).not.toMatch(/private|retryProof|upload-proof/);
  });

  it("retries a lost receipt after reload without storing form answers or keeping proofs after success", async () => {
    const request = vi.fn().mockRejectedValueOnce(new Error("Response lost")).mockResolvedValueOnce(receipt());
    vi.stubGlobal("fetch", request);
    const config = { ...endpoint, source: "website-condo-review" };
    const name = "Example Condominium", contactEmail = "board@example.test";
    await expect(createWebLeadSubmission(config, window).submit({ name, contactEmail })).rejects.toThrow("Response lost");
    const recovery = JSON.stringify(sessionStorage);
    expect(recovery).toContain("retryProof");
    expect(recovery).not.toContain(name);
    expect(recovery).not.toContain(contactEmail);
    await createWebLeadSubmission(config, window).submit({ contactEmail, name });
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[1][1].body).toEqual(request.mock.calls[0][1].body);
    expect(JSON.stringify(sessionStorage)).not.toMatch(/retryProof|upload-proof/);
  });

  it("does not send a lead from a viewing-only HOA preview or an unconfigured site", async () => {
    const request = vi.fn();
    vi.stubGlobal("fetch", request);
    vi.stubEnv("PUBLIC_HOA_MIGRATION_PREVIEW", "true");
    vi.stubEnv("PUBLIC_CRM_API_URL", endpoint.url);
    vi.stubEnv("PUBLIC_CRM_API_KEY", endpoint.key);
    await expect(submitCrmLead({ name: "Example" }, { submissionId: "id", retryProof: "proof" })).rejects.toThrow("viewing-only");
    await expect(createWebLeadSubmission({ source: "website-condo-owner" }, window).submit({ name: "Example" }))
      .rejects.toThrow("temporarily unavailable");
    expect(request).not.toHaveBeenCalled();
  });
});
