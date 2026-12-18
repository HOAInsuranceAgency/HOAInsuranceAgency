import assert from "node:assert/strict";
import { test } from "node:test";
import { buildCrmLead, checkField, takePrefill } from "../src/components/quote/submission";
import { fetchEstimate } from "../src/lib/publicApi";
import { createWebLeadSubmission, captureLeadAttribution } from "../src/lib/webLead";

const endpoint = { url: "https://crm.example.test/graphql", key: "fixture" };
const answers = {
  role: "board", contactName: " Alex   Test Example ", contactEmail: "alex@example.test", contactPhone: "(555) 555-0123",
  propertyAddress: " 14 Sample Ave ", city: "Boston", state: "MA", zip: "02113", associationName: "Example Condos",
  grossSquareFeet: "12500", replacementValue: "2750000", unitCount: "4",
};

function clientFixture(path: string, fetch?: typeof globalThis.fetch) {
  const storage = new Map<string, string>();
  const browser = {
    location: new URL(path, "https://site.example.test"), crypto: globalThis.crypto,
    sessionStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    },
    fetch,
  } as unknown as Window;
  return { browser, storage };
}

test("a hero or calculator address is consumed once, while validated state links also work alone", () => {
  const { browser, storage } = clientFixture("/quote/condo/?state=MA");
  storage.set("pmc:hero-address", " 14 Sample Ave ");
  assert.deepEqual(takePrefill(browser), { propertyAddress: "14 Sample Ave", state: "MA" });
  assert.equal(storage.size, 0);
  assert.deepEqual(takePrefill(browser), { state: "MA" });
  browser.location.search = "?state=XX&address=discard";
  assert.deepEqual(takePrefill(browser), {});
  storage.set("pmc:hero-address", "14 Sample Ave, Boston, MA 02113");
  assert.deepEqual(takePrefill(browser), { propertyAddress: "14 Sample Ave", city: "Boston", state: "MA", zip: "02113" });
  assert.equal(storage.size, 0);
});

test("master-policy answers preserve rating fields and roles, even below indication thresholds", () => {
  const lead = buildCrmLead(answers);
  assert.equal(lead.type, "ASSOCIATION");
  assert.equal(lead.propertyKind, "condominium");
  assert.equal(lead.name, "Example Condos");
  assert.equal(lead.address, "14 Sample Ave");
  assert.equal(lead.contactFirstName, "Alex");
  assert.equal(lead.contactLastName, "Test Example");
  assert.equal(lead.unitCount, "4");
  assert.equal(lead.grossSquareFeet, "12500");
  assert.equal(lead.replacementValue, "2750000");
  const manager = buildCrmLead({ ...answers, role: "manager", associationName: "" });
  assert.equal(JSON.parse(manager.answerSnapshot!).Role, "Property Manager");
  assert.throws(() => buildCrmLead({ ...answers, role: "owner" }));
  assert.equal(checkField("replacementValue", "100000"), undefined);
  assert.equal(checkField("grossSquareFeet", "450"), undefined);
  assert.equal(checkField("unitCount", "2"), undefined);
  for (const key of ["grossSquareFeet", "replacementValue", "unitCount"]) {
    for (const value of ["0", "-1", "NaN", "2e3"]) assert.ok(checkField(key, value));
  }
  assert.ok(checkField("unitCount", "1.5"));
  assert.ok(checkField("zip", "123"));
  assert.ok(checkField("contactEmail", "bad@email"));
  assert.ok(checkField("contactPhone", "bad"));
});

test("quote retries after reload keep one identity, one site marker and the original campaign", async () => {
  const requests: Record<string, string>[] = [];
  const { browser, storage } = clientFixture("/?gclid=campaign&token=discard&source=website-quote", async (url, init) => {
    assert.equal(url, endpoint.url);
    const { query, variables } = JSON.parse(String(init?.body));
    assert.match(query, /grossSquareFeet: \$grossSquareFeet/);
    assert.match(query, /replacementValue: \$replacementValue/);
    requests.push(variables);
    if (requests.length === 1) return new Response("", { status: 503 });
    return Response.json({ data: { submitWebLead: JSON.stringify({
      ok: true, id: "account", estimateToken: "estimate-receipt", uploadToken: "upload-receipt",
    }) } });
  });
  captureLeadAttribution(browser);
  browser.location.href = "https://site.example.test/quote/condo/?state=MA";
  const input = {
    ...buildCrmLead(answers), source: "website-quote", attribution: "injected", submissionId: "injected",
    notes: "Website: ProtectMyCondo.com\nRole: Board\nWebsite: ProtectMyHOA.com\nWebsite: ProtectMyCondo.com",
  };
  await assert.rejects(createWebLeadSubmission(endpoint, browser).submit(input));
  assert.doesNotMatch(JSON.stringify([...storage.values()]), /alex@|Example Condos|Sample Ave/);
  const reloaded = createWebLeadSubmission(endpoint, browser);
  const [receipt, duplicate] = await Promise.all([reloaded.submit(input), reloaded.submit(input)]);
  assert.deepEqual(receipt, { accountId: "account", estimateToken: "estimate-receipt" });
  assert.deepEqual(receipt, duplicate);
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[0], requests[1]);
  const vars = requests[1];
  assert.equal(vars.source, "website-condo-review");
  assert.equal(vars.notes, "Website: ProtectMyCondo.com\nRole: Board");
  assert.equal(vars.propertyKind, "condominium");
  assert.equal(vars.grossSquareFeet, "12500");
  assert.equal(vars.replacementValue, "2750000");
  assert.deepEqual(JSON.parse(vars.attribution), { gclid: "campaign", landingPath: "/" });
  assert.notEqual(vars.submissionId, "injected");
  assert.doesNotMatch(JSON.stringify([...storage.values()]), /retryProof|submissionId|receipt|discard/);
  reloaded.reset();
  await reloaded.submit(input);
  assert.notEqual(requests[2].submissionId, vars.submissionId);
});

test("estimate polling returns only public, valid USD pricing or a neutral fallback", async () => {
  const controller = new AbortController();
  const read = (result: object, errors?: object[]) => fetchEstimate({
    async fetch(_url, init) {
      assert.deepEqual(JSON.parse(String(init?.body)).variables, { estimateToken: "receipt" });
      assert.equal(init?.signal, controller.signal);
      return Response.json({ data: { webLeadEstimate: JSON.stringify(result) }, errors });
    },
  }, endpoint, "receipt", controller.signal);
  assert.deepEqual(await read({ status: "pending" }), { status: "pending" });
  const price = { status: "ready", price: 12500, currency: "USD", staging: true };
  assert.deepEqual(await read({ ...price, detail: "private" }), price);
  for (const result of [{ status: "declined", reason: "private" }, { ...price, price: 0 }, { ...price, currency: "CAD" }]) {
    assert.deepEqual(await read(result), { status: "unavailable" });
  }
  assert.deepEqual(await read(price, [{ message: "private" }]), { status: "unavailable" });
});

test("personal insurance inputs are blocked and partial receipts never count as a saved request", async () => {
  const responses = [
    { data: { submitWebLead: { ok: true } } },
    { data: { submitWebLead: { ok: true, id: "test" } }, errors: [{ message: "private" }] },
    { data: { submitWebLead: { ok: true, id: "test" } } },
  ];
  const { browser } = clientFixture("/quote/", async () => Response.json(responses.shift()));
  const client = createWebLeadSubmission(endpoint, browser);
  const input = buildCrmLead(answers);
  await assert.rejects(client.submit({ ...input, type: "PERSONAL" } as unknown as typeof input));
  assert.equal(responses.length, 3);
  await assert.rejects(client.submit(input));
  await assert.rejects(client.submit(input), /couldn't confirm/);
  assert.deepEqual(await client.submit(input), { accountId: "test" });
});

test("a contact request does not displace a pending quote retry in the same tab", async () => {
  const ids: string[] = [];
  const { browser, storage } = clientFixture("/quote/", async (_, init) => {
    const { variables } = JSON.parse(String(init?.body));
    ids.push(variables.submissionId);
    if (ids.length === 1) throw new Error("Lost receipt");
    return Response.json({ data: { submitWebLead: JSON.stringify({ ok: true, id: "account" }) } });
  });
  const quote = buildCrmLead(answers);
  await assert.rejects(createWebLeadSubmission(endpoint, browser).submit(quote));
  await createWebLeadSubmission(endpoint, browser).submit({
    type: "ASSOCIATION", name: "New contact", notes: "Contact form",
  });
  await createWebLeadSubmission(endpoint, browser).submit(quote);
  assert.notEqual(ids[0], ids[1]);
  assert.equal(ids[0], ids[2]);
  assert.doesNotMatch(JSON.stringify([...storage]), /retryProof|submissionId|Example Condos/);
});
