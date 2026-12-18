import assert from "node:assert/strict";
import { test } from "node:test";
import { buildLead, boardNeeds, ownerNeeds, roles, sources } from "../src/lib/intake";
import { websiteBrand, websiteLeadSource } from "../../shared/leadSource";
import { createWebLeadSubmission } from "../../shared/webLead";

function answers(changes: Record<string,string> = {}) {
  const data = new FormData();
  const fields = {
    association: " Example Condo Trust ", units: "54", role: roles[1], need: boardNeeds[0],
    first: "Alex", last: "Smith", email: "alex@example.org", phone: "+1 (555) 555-0191",
    address: "1 Example St", city: "Boston", state: "MA", zip: "02113",
    expiration: "2028-02-29", source: "website-quote", contactEmail: "wrong@example.org",
    attribution: "untrusted", ...changes,
  };
  for (const [k,v] of Object.entries(fields)) data.set(k,v);
  return data;
}

test("board and management inquiries preserve renewal, role and the building as the account", () => {
  for (const role of roles) {
    const lead = buildLead("board", answers({role}));
    assert.equal(lead.name, "Example Condo Trust");
    assert.equal(lead.type, "ASSOCIATION");
    assert.equal(lead.propertyKind, "condominium");
    assert.equal(lead.unitCount, "54");
    assert.equal(lead.currentPolicyExpiration, "2028-02-29");
    assert.equal(lead.contactEmail, "alex@example.org");
    assert.equal(JSON.parse(lead.answerSnapshot!).Role, role);
    assert.match(lead.notes!, /ProtectMyCondo\.com/);
    assert.ok(!("attribution" in lead || "source" in lead));
  }
});

test("HO-6 requests create personal accounts without board details", () => {
  const lead = buildLead("owner", answers({need:ownerNeeds[0], unit:"4B", phone:"", expiration:""}));
  assert.equal(lead.type, "PERSONAL");
  assert.equal(lead.name, "Alex Smith");
  assert.equal(lead.unitNumber, "4B");
  assert.ok(!("unitCount" in lead || "propertyKind" in lead));
  assert.equal(lead.currentPolicyExpiration, undefined);
  assert.equal(lead.contactPhone, undefined);
  assert.equal(websiteBrand(sources.owner), "ProtectMyCondo");
});

test("invalid or mixed-audience details are rejected", () => {
  for (const [field, bad] of Object.entries({
    units: ["0","-1","2.5","100001"], role: ["owner"], association: ["  "], state: ["ZZ"],
    phone: ["55555","xyz1112223333"], email:["a@b@c.org","a@b"], zip:["1111"],
    expiration: ["2026-02-29","1999-12-31","2101-01-01"], need:[ownerNeeds[0]],
  })) for (const value of bad) assert.throws(() => buildLead("board", answers({[field]:value})), /Check/);
});

test("CRM wire payload keeps a fixed brand and a separate ad channel across a retry", async () => {
  const requests: Record<string,string>[] = [];
  const store = new Map<string,string>();
  const browser = {
    crypto:globalThis.crypto,
    location: new URL("https://www.protectmycondo.com/?gclid=click&source=website-quote&email=discard"),
    sessionStorage: { getItem:(key:string)=>store.get(key), setItem:(key:string,v:string)=>store.set(key,v), removeItem:(key:string)=>store.delete(key) },
    async fetch(_url:string, init:RequestInit) {
      requests.push(JSON.parse(String(init.body)).variables);
      if (requests.length === 1) return new Response("", {status:503});
      return Response.json({data:{submitWebLead:{ok:true,id:"test-account"}}});
    },
  } as unknown as Window;
  const client = createWebLeadSubmission({source:sources.board,url:"https://example.org/graphql",key:"test"}, browser);
  const payload = {...buildLead("board",answers()),source:"website-quote"};
  await assert.rejects(client.submit(payload));
  assert.doesNotMatch(JSON.stringify([...store.values()]), /alex@example|Example Condo/);
  assert.equal((await client.submit(payload)).accountId, "test-account");
  assert.deepEqual(requests[0],requests[1]);
  assert.equal(requests[0].source,"website-condo-review");
  assert.equal(websiteBrand(requests[0].source),"ProtectMyCondo");
  assert.equal(websiteLeadSource(requests[0].attribution),"GOOGLE_AD_WEBSITE");
  assert.doesNotMatch(requests[0].attribution,/discard|quote/);
});
