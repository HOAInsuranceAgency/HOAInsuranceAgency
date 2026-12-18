// Run against a production-like condo build. Every browser request is intercepted.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { after, before, test } from "node:test";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const existing = process.env.PMC_TEST_DIST;
const dist = existing ? resolve(existing) : mkdtempSync(join(tmpdir(), "pmc-insights-"));
const origin = "https://www.protectmycondo.com";
const tag = "https://www.clarity.ms/tag/zv5wbob26i";
const now = Date.UTC(2026, 0, 1);
let browser;

before(async () => {
  if (!existing) {
    execFileSync("npm", ["run", "build", "--", "--outDir", dist], {
      env: { ...process.env, PUBLIC_ALLOW_INDEXING: "true", PUBLIC_PMC_CLARITY: "true",
        PUBLIC_CRM_API_URL: "", PUBLIC_CRM_API_KEY: "", ASTRO_TELEMETRY_DISABLED: "1" },
    });
  }
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL });
});
after(async () => {
  await browser?.close();
  if (!existing) rmSync(dist, { recursive: true, force: true });
});

// Mirror the bootstrap ordering. The downloaded tag asks the existing stub to
// start, then the library drains its queue. Inspect delivery, not just the stub.
const fakeTag = `
  window.clarity("start");
  const pending = window.clarity.q || [];
  window.delivered = [];
  window.clarity = (...args) => window.delivered.push(args);
  for (const args of pending) window.clarity(...args);
`;

async function visit(t, { path = "/carriers/", delay = false, validFor = 0 } = {}) {
  const context = await browser.newContext({
    serviceWorkers: "block",
    storageState: validFor ? {
      cookies: [],
      origins: [{ origin, localStorage: [{ name: "pmc:session-insights:v1", value: "allow:" + (now + validFor) }] }],
    } : undefined,
  });
  context.setDefaultTimeout(5000);
  const gate = Promise.withResolvers();
  const unexpected = [];
  t.after(async () => {
    gate.resolve();
    await context.close();
    assert.deepEqual(unexpected, [], "Unexpected external request");
  });
  await context.routeWebSocket("**/*", socket => {
    unexpected.push(new URL(socket.url()).origin);
    return socket.close();
  });
  await context.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.href === tag) {
      if (delay) await gate.promise;
      return route.fulfill({ contentType: "text/javascript", body: fakeTag });
    }
    if (url.origin !== origin || request.method() !== "GET") {
      unexpected.push(url.origin);
      return route.abort();
    }
    if (!["document", "script", "stylesheet"].includes(request.resourceType())) {
      return route.fulfill({ status: 204 });
    }
    const file = url.pathname.endsWith("/") ? url.pathname + "index.html" : url.pathname;
    return route.fulfill({ path: join(dist, file) });
  });

  const page = await context.newPage();
  if (validFor) {
    await page.clock.install({ time: now - 60_000 });
    await page.clock.pauseAt(now);
  }
  await Promise.all([
    page.waitForRequest(tag),
    page.goto(origin + path, { waitUntil: "domcontentloaded" }).then(async () => {
      if (!validFor) await page.locator("[data-session-allow]").click();
    }),
  ]);
  const delivered = async () => {
    await page.waitForFunction(() => Array.isArray(window.delivered));
    return page.evaluate(() => window.delivered);
  };
  if (!delay) {
    const calls = await delivered();
    assert.ok(calls.some(([op]) => op === "start"), "Missing bootstrap start");
    assert.ok(calls.some(([op, data]) => op === "consentv2" &&
      data.analytics_Storage === "granted" && data.ad_Storage === "denied"), "Missing analytics-only grant");
  }
  return { page, release: gate.resolve, delivered };
}

async function withdraw(page) {
  await page.locator("[data-session-preferences]").click();
  await page.locator("[data-session-decline]").click();
}

test("the full 180-day lifetime survives multiple browser timer limits", async t => {
  const duration = 180 * 24 * 60 * 60 * 1000;
  const { page, delivered } = await visit(t, { validFor: duration });
  for (let remaining = duration - 1; remaining > 0;) {
    const step = Math.min(remaining, 2_147_483_647);
    await page.clock.fastForward(step);
    remaining -= step;
  }
  assert.equal((await delivered()).some(([op]) => op === "stop"), false);
  await page.clock.runFor(1);
  assert.deepEqual((await delivered()).at(-1), ["stop"]);
});

test("a saved choice expires while the page stays open", async t => {
  const { page, delivered } = await visit(t, { validFor: 5000 });
  await page.context().addCookies([
    { name: "_clck", value: "example", domain: ".protectmycondo.com", path: "/" },
    { name: "_clsk", value: "example", url: origin },
    { name: "unrelated", value: "preserve", url: origin },
  ]);
  await page.clock.runFor(4999);
  assert.equal((await delivered()).some(([op]) => op === "stop"), false);
  await page.clock.runFor(1);
  assert.deepEqual((await delivered()).at(-1), ["stop"]);
  assert.deepEqual((await page.context().cookies()).map(cookie => cookie.name), ["unrelated"]);
});

test("an expiring grant cannot activate a delayed tag", async t => {
  const { page, release, delivered } = await visit(t, { validFor: 5000, delay: true });
  await page.clock.runFor(5000);
  release();
  await page.clock.resume();
  assert.deepEqual(await delivered(), [["stop"]]);
});

test("returning to a throttled tab checks wall time before its timer fires", async t => {
  const { page, delivered } = await visit(t, { validFor: 5000 });
  await page.clock.setSystemTime(now + 6000);
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  assert.deepEqual((await delivered()).at(-1), ["stop"]);
});

test("a pending tag cannot deliver a grant after expiry even if timers are suspended", async t => {
  const { page, release, delivered } = await visit(t, { validFor: 5000, delay: true });
  await page.clock.setSystemTime(now + 6000);
  release();
  assert.deepEqual(await delivered(), [["stop"]]);
});

test("withdrawal before tag arrival suppresses both grant and late start", async t => {
  const { page, release, delivered } = await visit(t, { delay: true });
  await withdraw(page);
  release();
  assert.deepEqual(await delivered(), [["stop"]]);
});

test("focusing an embedded address field before tag arrival suppresses grant and late start", async t => {
  const { page, release, delivered } = await visit(t, { path: "/", delay: true });
  await page.locator("#hero-address").focus();
  release();
  assert.deepEqual(await delivered(), [["stop"]]);
});

test("withdrawing consent in another tab stops the active session", async t => {
  const { page, delivered } = await visit(t);
  const other = await page.context().newPage();
  await other.goto(origin + "/privacy/");
  await withdraw(other);
  await page.waitForFunction(() => window.delivered.some(([op]) => op === "stop"));
  assert.deepEqual((await delivered()).at(-1), ["stop"]);
});
