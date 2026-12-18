import assert from "node:assert/strict";
import { test } from "node:test";
import { publicPage, safeVisit, readChoice } from "../src/lib/sessionInsights";

const home = "https://www.protectmycondo.com/";

test("only the production condo host and an exact, clean public page qualify", () => {
  assert.ok(safeVisit("/", home, ""));
  assert.ok(safeVisit("/condo-insurance-new-york/", home + "condo-insurance-new-york/", "https://www.google.com/"));
  assert.ok(safeVisit("/", home, home + "carriers/"));
  for (const address of [home + "unknown", home + "?email=private", home + "#private",
    home + "?utm_source=test", "https://protectmycondo.com/", "https://www.protectmyhoa.com/",
    "https://staging.d9i6o97ntq8gx.amplifyapp.com/", "http://localhost:4321/"]) {
    assert.equal(safeVisit("/", address, ""), false, address);
  }
  for (const ref of ["invalid", home + "contact/", home + "quote/condo/", home + "?token=private",
    "https://example.org/policy/123", "https://example.org/?private"]) {
    assert.equal(safeVisit("/", home, ref), false, ref);
  }
});

test("quotes, review requests, tools, contact, redirects and unknown pages never qualify", () => {
  for (const path of ["/quote/", "/quote/condo/", "/contact/", "/master-policy-review/",
    "/board-resources/", "/property-managers/", "/blog/", "/about/", "/404.html", "/privacy/",
    "/terms/", "/future-form/", "/condo-insurance-ma/details/"]) {
    assert.equal(publicPage(path), false, path);
    assert.equal(safeVisit(path, new URL(path, home).href, ""), false);
  }
});

test("session replay requires a valid, unexpired local choice", () => {
  const now = 123456789;
  assert.deepEqual(readChoice("allow:" + (now + 1), now), { choice: "allow", expiresAt: now + 1 });
  assert.deepEqual(readChoice("decline:" + (now + 1), now), { choice: "decline", expiresAt: now + 1 });
  for (const v of [null, "", "yes", "allow", "allow:NaN", "allow:" + now,
    "allow:" + (now - 1), "allow:999999999999999", "allow:0:bad"]) {
    assert.equal(readChoice(v, now), null);
  }
});

test("rechecking a long-lived permission preserves its original expiry", () => {
  const now = 1_800_000_000_000;
  const expiresAt = now + 180 * 24 * 60 * 60 * 1000;
  const value = "allow:" + expiresAt;
  for (const at of [now, now + 2_147_483_647, expiresAt - 1]) {
    assert.deepEqual(readChoice(value, at), { choice: "allow", expiresAt });
  }
  assert.equal(readChoice(value, expiresAt), null);
  assert.equal(readChoice("allow:" + (expiresAt + 1), now), null);
});
