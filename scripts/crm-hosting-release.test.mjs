import { test } from "node:test";
import assert from "node:assert/strict";
import { buildCrmHosting } from "../crm/scripts/build-crm-hosting.mjs";

// Builtins-only module, fake command port: no SDK, telemetry or provider calls.
const id = n => n.repeat(40);
const now = Date.parse("2026-12-08T20:00:00Z");
function fixture(production = false) {
  const pin = { schema: 1, nativeCommit: id("a"), sourceCommit: production ? id("a") : id("b"), sourceTree: id("c"),
    baselineCommit: id("d"), expiresAt: new Date(now + 60_000).toISOString(), searchBlob: id("e"), testBlob: id("f") };
  const branch = production ? "main" : "codex-hoa-staging-migration";
  const env = { HOA_CRM_FRONTEND_ONLY_RELEASE: JSON.stringify(pin), AWS_APP_ID: "d1nuh9rw1hcuxo", AWS_BRANCH: branch,
    AWS_COMMIT_ID: pin.nativeCommit, HOA_DEPLOY_ACCOUNT_ID: "917680434255", HOA_DEPLOYMENT_MODE: "steady-state",
    HOA_MIGRATION_AUTH: "true", HOA_MIGRATION_PREVIEW: "false", VITE_HOA_MIGRATION_AUTH: "true",
    VITE_HOA_MIGRATION_PREVIEW: "false", HOA_PREVIEW_ADMIN_LOGIN: "false",
    SENTRY_ENVIRONMENT: production ? "production" : "staging", VITE_SENTRY_ENVIRONMENT: production ? "production" : "staging",
    SENTRY_ORG: "master-planning", SENTRY_PROJECT: "hoainsuranceagency-crm" };
  const calls = [], logs = [];
  let head = pin.nativeCommit;
  const run = (command, args) => {
    calls.push([command, ...args]);
    if (command === "aws") return "917680434255\n";
    if (command !== "git") return "";
    if (args[0] === "checkout") { head = args.at(-1); return ""; }
    if (["status", "cat-file", "clean"].includes(args[0])) return "";
    if (args[0] === "diff") return "crm/src/components/UniversalSearch.tsx\ncrm/src/components/UniversalSearch.test.tsx\n";
    if (args[0] === "rev-list") return `${pin.sourceCommit} ${pin.baselineCommit}`;
    if (args[1] === "HEAD") return head;
    if (args[1].endsWith("^{tree}")) return pin.sourceTree;
    if (args[1].endsWith(":crm/src/components/UniversalSearch.tsx")) return pin.searchBlob;
    if (args[1].endsWith(":crm/src/components/UniversalSearch.test.tsx")) return pin.testBlob;
    throw Error("Unexpected fake command");
  };
  const contract = { account: "917680434255", crmApp: env.AWS_APP_ID, branch, backendBranch: production ? "main" : "staging",
    pool: "retained-pool", client: "retained-client", graphqlUrl: "https://retained.invalid/graphql", runtimeBranch: "retained-runtime" };
  const outputs = { auth: { user_pool_id: contract.pool, user_pool_client_id: contract.client }, data: { url: contract.graphqlUrl },
    custom: { migration: { account: contract.account, appId: contract.crmApp, branch: contract.runtimeBranch, preview: "false" } } };
  const read = path => path === "amplify_outputs.json" ? outputs : contract;
  return { pin, env, calls, logs, run, read, outputs, contract, now: () => now, log: value => logs.push(value) };
}

test("absent override preserves guard/install/types/synth/deploy/post-guard order", () => {
  const calls = [];
  buildCrmHosting({ env: {}, run: (command, args) => calls.push([command, ...args]) });
  assert.deepEqual(calls, [
    ["node", "scripts/assert-migration-destination.mjs"], ["npm", "ci", "--cache", ".npm", "--prefer-offline"],
    ["npm", "run", "typecheck:backend"], ["npm", "run", "synth:check"],
    ["node", "scripts/deploy-migration-backend.mjs"], ["node", "scripts/assert-migration-destination.mjs"],
  ]);
});

test("ordinary retained staging preserves its commission check before backend compilation", () => {
  const calls = [];
  buildCrmHosting({ env: { AWS_BRANCH: "codex-hoa-staging-migration" }, run: (command, args) => calls.push([command, ...args]) });
  assert.deepEqual(calls[2], ["node", "scripts/check-staging-commission-ui.mjs", "check"]);
  assert.deepEqual(calls[3], ["npm", "run", "typecheck:backend"]);
  assert.deepEqual(calls.at(-1), ["node", "scripts/assert-migration-destination.mjs"]);
});

for (const value of ["", "{", "null", "[]", "{}", '{"schema":2}']) test(`invalid present manifest ${JSON.stringify(value)} fails before commands`, () => {
  const f = fixture(); f.env.HOA_CRM_FRONTEND_ONLY_RELEASE = value;
  assert.throws(() => buildCrmHosting(f)); assert.equal(f.calls.length, 0);
});

for (const production of [false, true]) test(`pinned ${production ? "production" : "staging"} reads retained outputs without backend deployment`, () => {
  const f = fixture(production); buildCrmHosting(f);
  assert.ok(f.calls.some(c => c.join(" ") === `npx --no-install ampx generate outputs --app-id d1nuh9rw1hcuxo --branch ${production ? "main" : "staging"} --out-dir .`));
  assert.equal(f.calls.some(c => /synth:check|typecheck:backend|deploy-migration-backend|pipeline-deploy/.test(c.join(" "))), false);
  assert.equal(f.calls.some(c => c[0] === "git" && c[1] === "checkout"), !production);
  assert.equal(f.logs[0].sourceCommit, f.pin.sourceCommit);
  assert.equal(f.logs[0].backendDeployed, false);
});

const rejected = {
  expired: /release window/, unknown: /invalid frontend-only pins/,
  wrongApp: /hosting binding/, wrongHost: /hosting binding/, wrongAccount: /hosting binding/,
  wrongNative: /native checkout differs/, foreignSource: /native reviewed source/,
  foreignParent: /sole parent/, backendDiff: /unrelated source/, wrongBlob: /UI blob/,
  wrongOutputs: /generated outputs differ/, dirty: /native tracked source is dirty/,
  wrongTree: /source tree differs/, generateFailed: /mock output generation failed/,
  fetchFailed: /pinned source unavailable/,
  wrongMonitoring: /monitoring binding/,
};
for (const [kind, message] of Object.entries(rejected)) test(`${kind} is rejected without any backend deployment`, () => {
  const f = fixture(kind === "foreignSource");
  if (kind === "expired") f.pin.expiresAt = new Date(now - 1).toISOString();
  if (kind === "unknown") f.pin.typo = true;
  if (kind === "wrongApp") f.env.AWS_APP_ID = "marketing-app";
  if (kind === "wrongHost") f.env.AWS_BRANCH = "staging";
  if (kind === "wrongAccount") f.env.HOA_DEPLOY_ACCOUNT_ID = "000000000000";
  if (kind === "wrongNative") f.env.AWS_COMMIT_ID = id("f");
  if (kind === "wrongMonitoring") f.env.VITE_SENTRY_ENVIRONMENT = "production";
  if (kind === "foreignSource") f.pin.sourceCommit = id("b");
  if (kind === "wrongOutputs") f.outputs.auth.user_pool_id = "foreign-pool";
  const original = f.run;
  f.run = (command, args, capture) => {
    if (command === "git" && kind === "foreignParent" && args[0] === "rev-list") return `${f.pin.sourceCommit} ${id("f")}`;
    if (command === "git" && kind === "backendDiff" && args[0] === "diff") return "crm/amplify/backend.ts";
    if (command === "git" && kind === "wrongBlob" && args[0] === "rev-parse" && args[1].includes(":crm/src/components/")) return id("0");
    if (command === "git" && kind === "dirty" && args[0] === "status") return " M crm/src/App.tsx";
    if (command === "git" && kind === "wrongTree" && args[0] === "rev-parse" && args[1].endsWith("^{tree}")) return id("0");
    if (command === "npx" && kind === "generateFailed") throw Error("mock output generation failed");
    if (command === "git" && kind === "fetchFailed" && ["cat-file", "fetch"].includes(args[0])) throw Error("private remote error must not escape");
    return original(command, args, capture);
  };
  f.env.HOA_CRM_FRONTEND_ONLY_RELEASE = JSON.stringify(f.pin);
  assert.throws(() => buildCrmHosting(f), message);
  assert.equal(f.calls.some(c => /synth:check|typecheck:backend|deploy-migration-backend|pipeline-deploy/.test(c.join(" "))), false);
  assert.equal(f.logs.length, 0);
});

function quoteFixture() {
  const f = fixture(true), original = f.run;
  f.pin.schema = 2;
  delete f.pin.searchBlob; delete f.pin.testBlob;
  f.pin.profile = "quote-readers";
  f.pin.reviewedBlobs = {
    "shared/coverageDetails.ts": id("1"),
    "shared/passThroughCharges.ts": id("2"),
    "crm/src/components/CoverageForm.tsx": id("3"),
  };
  f.run = (command, args, capture) => {
    if (command === "git" && args[0] === "diff") { f.calls.push([command, ...args]); return Object.keys(f.pin.reviewedBlobs).join("\n"); }
    if (command === "git" && args[0] === "rev-parse" && args[1].startsWith(`${f.pin.sourceCommit}:`)) { f.calls.push([command, ...args]); return f.pin.reviewedBlobs[args[1].slice(41)]; }
    return original(command, args, capture);
  };
  f.env.HOA_CRM_FRONTEND_ONLY_RELEASE = JSON.stringify(f.pin);
  return f;
}

test("quote reader profile pins every changed browser repair blob and preserves the retained backend", () => {
  const f = quoteFixture(); buildCrmHosting(f);
  for (const path of Object.keys(f.pin.reviewedBlobs)) assert.ok(f.calls.some(c => c[0] === "git" && c[2] === `${f.pin.sourceCommit}:${path}`));
  assert.equal(f.calls.some(c => /synth:check|typecheck:backend|deploy-migration-backend|pipeline-deploy/.test(c.join(" "))), false);
  assert.equal(f.calls.some(c => c[0] === "git" && c[1] === "checkout"), false);
  assert.equal(f.logs[0].backendDeployed, false);
});

for (const [kind, message] of Object.entries({
  unknownProfile: /invalid quote reader pins/, backendPin: /invalid quote reader pins/,
  missingPin: /blob set differs/, extraPin: /blob set differs/, wrongBlob: /UI blob/,
  unrelatedDiff: /unrelated source/, stagingProfile: /production native source/,
  foreignSource: /native reviewed source/, foreignParent: /sole parent/,
  wrongTree: /source tree differs/, wrongOutputs: /generated outputs differ/,
})) test(`quote reader ${kind} fails closed without backend deployment`, () => {
  const f = quoteFixture(), original = f.run;
  if (kind === "unknownProfile") f.pin.profile = "anything";
  if (kind === "backendPin") f.pin.reviewedBlobs["crm/amplify/backend.ts"] = id("4");
  if (kind === "stagingProfile") {
    f.env.AWS_BRANCH = "codex-hoa-staging-migration";
    f.env.SENTRY_ENVIRONMENT = f.env.VITE_SENTRY_ENVIRONMENT = "staging";
  }
  if (kind === "foreignSource") f.pin.sourceCommit = id("b");
  if (kind === "wrongOutputs") f.outputs.auth.user_pool_id = "foreign-pool";
  f.run = (command, args, capture) => {
    if (command === "git" && args[0] === "diff") {
      if (kind === "missingPin") return Object.keys(f.pin.reviewedBlobs).join("\n") + "\ncrm/src/lib/quoteDisplay.ts";
      if (kind === "extraPin") return "shared/coverageDetails.ts";
      if (kind === "unrelatedDiff") return "crm/src/App.tsx";
    }
    if (command === "git" && kind === "wrongBlob" && args[0] === "rev-parse" && args[1].includes(":")) return id("0");
    if (command === "git" && kind === "foreignParent" && args[0] === "rev-list") return `${f.pin.sourceCommit} ${id("f")}`;
    if (command === "git" && kind === "wrongTree" && args[0] === "rev-parse" && args[1].endsWith("^{tree}")) return id("0");
    return original(command, args, capture);
  };
  f.env.HOA_CRM_FRONTEND_ONLY_RELEASE = JSON.stringify(f.pin);
  assert.throws(() => buildCrmHosting(f), message);
  assert.equal(f.calls.some(c => /synth:check|typecheck:backend|deploy-migration-backend|pipeline-deploy/.test(c.join(" "))), false);
  assert.equal(f.logs.length, 0);
});
