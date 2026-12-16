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

for (const altered of [null, 'tree', 'baseline', 'backend', 'production']) test('PR 248 pinned staging UI release ' + (altered ?? 'accepted'), () => {
  const f = fixture(altered === 'production');
  f.pin.sourceCommit = '56739ed2cb517fee4e3db240fd8ef3a894be48dd';
  f.pin.sourceTree = altered === 'tree' ? id('0') : '4bd356f44eb6217aca0b380bf56bf107c04023ed';
  f.pin.baselineCommit = altered === 'baseline' ? id('0') : 'd0fd3dd915c5dc01f4419db1ba0b3d4cc1e11f5a';
  f.env.HOA_CRM_FRONTEND_ONLY_RELEASE = JSON.stringify(f.pin);
  const original = f.run;
  f.run = (command, args, capture) => command === 'git' && args[0] === 'diff'
    ? (altered === 'backend' ? 'crm/amplify/backend.ts' : ["12-IMPROVEMENT-COVERAGE.md","26-IMPROVEMENT-COVERAGE.md","COMMISSION-PREVIEW.md","CRM-API-INTEGRATION.md","Start-Connected-Preview.ps1","crm/scripts/connected-commissions-preview/main.tsx","crm/scripts/connected-commissions-preview/tsconfig.json","crm/scripts/connected-commissions-preview/workflow/Workspace.tsx","crm/scripts/connected-commissions-preview/workflow/drafts.ts","crm/scripts/connected-commissions-preview/workflow/editors.tsx","crm/scripts/connected-commissions-preview/workflow/intake.tsx","crm/scripts/connected-commissions-preview/workflow/ledger.ts","crm/scripts/connected-commissions-preview/workflow/repository.ts","crm/scripts/connected-commissions-preview/workflow/seed.ts","crm/scripts/connected-commissions-preview/workflow/types.ts","crm/scripts/connected-commissions-preview/workflow/ui.tsx","crm/scripts/connected-commissions-preview/workflow/workflow.ts","crm/scripts/connected-commissions-preview/workflow/workspace.css","crm/src/components/CommissionMonthlyWorkspace.css","crm/src/components/CommissionMonthlyWorkspace.drafts.test.tsx","crm/src/components/LeadRecordBrief.css","crm/src/components/LeadWorkspaceHeader.css","crm/src/components/RecordWorkspace.css","crm/src/components/ui/Button.css","crm/src/components/ui/Button.tsx","crm/src/features/commissions/CrmCommissionWorkspace.css","crm/src/features/commissions/CrmCommissionWorkspace.tsx","crm/src/features/commissions/connected/Workspace.test.tsx","crm/src/features/commissions/connected/boundary.test.ts","crm/src/features/commissions/connected/finalPass.test.ts","crm/src/features/commissions/connected/finalPassUI.test.tsx","crm/src/features/commissions/connected/workflow.test.ts","docs/COMMISSION-PREVIEW-INTEGRATION-20261209.md","docs/COMMISSION-UNIFIED-REVIEW-20261210.md"].join('\n'))
    : original(command, args, capture);
  if (altered) assert.throws(() => buildCrmHosting(f));
  else { buildCrmHosting(f); assert.equal(f.logs[0].sourceCommit, f.pin.sourceCommit); }
  assert.equal(f.calls.some(c => /synth:check|typecheck:backend|deploy-migration-backend|pipeline-deploy/.test(c.join(' '))), false);
});

for (const altered of [null, 'tree', 'baseline', 'backend', 'production']) test('PR 248 layout staging release ' + (altered ?? 'accepted'), () => {
  const f = fixture(altered === 'production');
  f.pin.sourceCommit = '03eb1f93a58b028bded6bd977f058bbc176a68fe';
  f.pin.sourceTree = altered === 'tree' ? id('0') : '5780b48f27a90cc2c21c60e870082cff5e7eb577';
  f.pin.baselineCommit = altered === 'baseline' ? id('0') : '56739ed2cb517fee4e3db240fd8ef3a894be48dd';
  f.env.HOA_CRM_FRONTEND_ONLY_RELEASE = JSON.stringify(f.pin);
  const original = f.run;
  f.run = (command, args, capture) => command === 'git' && args[0] === 'diff'
    ? (altered === 'backend' ? 'crm/amplify/backend.ts' : ["crm/scripts/connected-commissions-preview/api-fixtures.ts","crm/scripts/connected-commissions-preview/api-preview.css","crm/scripts/connected-commissions-preview/api.tsx","crm/src/components/CommissionIntake.test.tsx","crm/src/components/CommissionIntake.tsx","crm/src/components/CommissionMonthlyWorkspace.drafts.test.tsx","crm/src/components/CommissionMonthlyWorkspace.test.tsx","crm/src/features/commissions/CommissionsPage.tsx","crm/src/features/commissions/CrmCommissionWorkspace.css","crm/src/features/commissions/CrmCommissionWorkspace.tsx","crm/src/pages/Commissions.test.tsx","docs/COMMISSION-UNIFIED-REVIEW-20261210.md"].join('\n'))
    : original(command, args, capture);
  if (altered) assert.throws(() => buildCrmHosting(f));
  else { buildCrmHosting(f); assert.equal(f.logs[0].sourceCommit, f.pin.sourceCommit); }
  assert.equal(f.calls.some(c => /synth:check|typecheck:backend|deploy-migration-backend|pipeline-deploy/.test(c.join(' '))), false);
});

test("only the designated staging retry requests the existing recovery preflight and retains strict verification", () => {
  const env={ AWS_APP_ID:'d1nuh9rw1hcuxo', AWS_BRANCH:'codex-hoa-staging-migration', AWS_JOB_ID:'0000000100',
    AWS_COMMIT_ID:id('a'), HOA_DEPLOY_ACCOUNT_ID:'917680434255', HOA_DEPLOYMENT_MODE:'steady-state', HOA_MIGRATION_PREVIEW:'false' };
  const parent='1e2124d69141b17c85003048f9d4d86d9ffb472f';
  const title='Run the reviewed staging recovery for CRM job 100';
  function callsFor(changes={}, prior=parent, subject=title, date='2026-12-16T16:00:00Z') {
    const calls=[];
    buildCrmHosting({env:{...env,...changes},now:()=>Date.parse(date),run:(cmd,args)=>{
      if(cmd==='git')return args[0]==='rev-parse'?id('a'):`tree ${id('f')}\nparent ${prior}\nparent ${id('e')}\n\n${subject}`;
      calls.push([cmd,...args]);
    }});
    return calls;
  }
  const strict=['node','scripts/assert-migration-destination.mjs'];
  const retry=callsFor();
  assert.deepEqual(retry[0],[...strict,'--staging-only','--recover-staging-rollback']);
  assert.deepEqual(retry.at(-1),strict);
  for(const inputs of [{AWS_JOB_ID:'0000000101'},{AWS_BRANCH:'main'},{AWS_APP_ID:'other'},
    {AWS_COMMIT_ID:id('b')},{HOA_DEPLOY_ACCOUNT_ID:'different'},{HOA_MIGRATION_PREVIEW:'true'}])
    assert.deepEqual(callsFor(inputs)[0],strict);
  assert.deepEqual(callsFor({},id('b'))[0],strict);
  assert.deepEqual(callsFor({},parent,'Other release')[0],strict);
  assert.deepEqual(callsFor({},parent,title,'2026-12-16T18:00:00Z')[0],strict);
});
