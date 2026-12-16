import { stagingRecoveryArgs } from "./staging-job-100.mjs";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {buildScopedCommissionRelease} from './build-commission-scoped-release.mjs';

// Loaded before a pinned checkout, using builtins only. Repository amplify.yml
// takes precedence over Amplify's API buildSpec setting.
const overrideKey = "HOA_CRM_FRONTEND_ONLY_RELEASE";
const allowedFiles = new Set([
  "amplify.yml", "crm/scripts/build-crm-hosting.mjs",
  "scripts/crm-hosting-release.test.mjs", "crm/src/test/crmBuildSpec.test.ts",
  "docs/SENTRY.md", "crm/src/components/UniversalSearch.tsx",
  "crm/src/components/UniversalSearch.test.tsx",
]);
const need = (ok, reason) => { if (!ok) throw new Error(`CRM hosting release: ${reason}`); };
const hash = value => typeof value === "string" && /^[a-f0-9]{40}$/.test(value);

export function buildCrmHosting({ env = process.env, run = (command, args, capture = false) =>
  execFileSync(command, args, { stdio: capture ? "pipe" : "inherit", encoding: "utf8" }),
  read = path => JSON.parse(readFileSync(path, "utf8")), log = value => console.log(JSON.stringify(value)),
  now = Date.now } = {}) {
  if(Object.hasOwn(env,'HOA_CRM_SCOPED_RELEASE'))return buildScopedCommissionRelease({env,run,read,log,now});
  if (!Object.hasOwn(env, overrideKey)) {
    run("node", ["scripts/assert-migration-destination.mjs", ...stagingRecoveryArgs(env, run, now)]);
    run("npm", ["ci", "--cache", ".npm", "--prefer-offline"]);
    if (env.AWS_BRANCH === "codex-hoa-staging-migration") run("node", ["scripts/check-staging-commission-ui.mjs", "check"]);
    run("npm", ["run", "typecheck:backend"]);
    run("npm", ["run", "synth:check"]);
    run("node", ["scripts/deploy-migration-backend.mjs"]);
    run("node", ["scripts/assert-migration-destination.mjs"]);
    return;
  }
  let pin;
  try { pin = JSON.parse(env[overrideKey]); } catch { throw new Error("CRM hosting release: invalid frontend-only manifest"); }
  const keys = ["schema", "nativeCommit", "sourceCommit", "sourceTree", "baselineCommit", "expiresAt", "searchBlob", "testBlob"];
  need(pin && typeof pin === "object" && !Array.isArray(pin)
    && Object.keys(pin).length === keys.length && keys.every(key => Object.hasOwn(pin, key))
    && pin.schema === 1 && keys.filter(key => key.endsWith("Commit") || key.endsWith("Tree") || key.endsWith("Blob")).every(key => hash(pin[key])), "invalid frontend-only pins");
  const expiry = Date.parse(pin.expiresAt);
  need(Number.isFinite(expiry) && expiry > now() && expiry - now() <= 2 * 60 * 60_000, "expired or excessive release window");
  const namespace = { main: "main", "codex-hoa-staging-migration": "staging" }[env.AWS_BRANCH];
  need(namespace && env.AWS_APP_ID === "d1nuh9rw1hcuxo"
    && env.HOA_DEPLOY_ACCOUNT_ID === "917680434255" && env.HOA_DEPLOYMENT_MODE === "steady-state"
    && env.HOA_MIGRATION_AUTH === "true" && env.HOA_MIGRATION_PREVIEW === "false"
    && env.VITE_HOA_MIGRATION_AUTH === "true" && env.VITE_HOA_MIGRATION_PREVIEW === "false"
    && env.HOA_PREVIEW_ADMIN_LOGIN === "false", "wrong retained hosting binding");
  const environment = namespace === "main" ? "production" : "staging";
  need(env.SENTRY_ENVIRONMENT === environment && env.VITE_SENTRY_ENVIRONMENT === environment
    && env.SENTRY_ORG === "master-planning" && env.SENTRY_PROJECT === "hoainsuranceagency-crm", "wrong monitoring binding");
  const git = (...args) => String(run("git", args, true)).trim();
  need(git("rev-parse", "HEAD") === pin.nativeCommit && env.AWS_COMMIT_ID === pin.nativeCommit, "native checkout differs");
  need(!git("status", "--porcelain", "--untracked-files=no"), "native tracked source is dirty");
  need(String(run("aws", ["sts", "get-caller-identity", "--query", "Account", "--output", "text"], true)).trim() === "917680434255", "wrong account");
  if (namespace === "main") need(pin.sourceCommit === pin.nativeCommit, "production must build the native reviewed source");
  for (const commit of [pin.sourceCommit, pin.baselineCommit]) {
    try { git("cat-file", "-e", `${commit}^{commit}`); }
    catch {
      // Existing clone credentials only. Never print fetch errors or reconfigure
      // authentication; private remote URLs can contain credentials.
      try { run("git", ["fetch", "--no-tags", "origin", commit], true); }
      catch { throw new Error("CRM hosting release: pinned source unavailable"); }
    }
  }
  need(git("rev-parse", `${pin.sourceCommit}^{tree}`) === pin.sourceTree, "source tree differs");
  need(git("rev-list", "--parents", "-n", "1", pin.sourceCommit) === `${pin.sourceCommit} ${pin.baselineCommit}`, "source must have the approved sole parent");
  const changed = git("diff", "--name-only", pin.baselineCommit, pin.sourceCommit).split("\n").filter(Boolean);
  // Staging-only PR #248 UI patch: exact reviewed source, tree, parent and paths.
  // This exception cannot select arbitrary frontend changes or deploy a backend.
  if (pin.sourceCommit === "03eb1f93a58b028bded6bd977f058bbc176a68fe") {
    need(namespace === "staging" && pin.sourceTree === "5780b48f27a90cc2c21c60e870082cff5e7eb577"
      && pin.baselineCommit === "56739ed2cb517fee4e3db240fd8ef3a894be48dd", "commission layout source differs");
    const reviewedPaths = new Set(["crm/scripts/connected-commissions-preview/api-fixtures.ts","crm/scripts/connected-commissions-preview/api-preview.css","crm/scripts/connected-commissions-preview/api.tsx","crm/src/components/CommissionIntake.test.tsx","crm/src/components/CommissionIntake.tsx","crm/src/components/CommissionMonthlyWorkspace.drafts.test.tsx","crm/src/components/CommissionMonthlyWorkspace.test.tsx","crm/src/features/commissions/CommissionsPage.tsx","crm/src/features/commissions/CrmCommissionWorkspace.css","crm/src/features/commissions/CrmCommissionWorkspace.tsx","crm/src/pages/Commissions.test.tsx","docs/COMMISSION-UNIFIED-REVIEW-20261210.md"]);
    need(changed.length === reviewedPaths.size && changed.every(path => reviewedPaths.has(path)), "commission layout diff differs");
  } else if (pin.sourceCommit === "56739ed2cb517fee4e3db240fd8ef3a894be48dd") {
    need(namespace === "staging" && pin.sourceTree === "4bd356f44eb6217aca0b380bf56bf107c04023ed"
      && pin.baselineCommit === "d0fd3dd915c5dc01f4419db1ba0b3d4cc1e11f5a", "commission review source differs");
    const reviewedPaths = new Set(["12-IMPROVEMENT-COVERAGE.md","26-IMPROVEMENT-COVERAGE.md","COMMISSION-PREVIEW.md","CRM-API-INTEGRATION.md","Start-Connected-Preview.ps1","crm/scripts/connected-commissions-preview/main.tsx","crm/scripts/connected-commissions-preview/tsconfig.json","crm/scripts/connected-commissions-preview/workflow/Workspace.tsx","crm/scripts/connected-commissions-preview/workflow/drafts.ts","crm/scripts/connected-commissions-preview/workflow/editors.tsx","crm/scripts/connected-commissions-preview/workflow/intake.tsx","crm/scripts/connected-commissions-preview/workflow/ledger.ts","crm/scripts/connected-commissions-preview/workflow/repository.ts","crm/scripts/connected-commissions-preview/workflow/seed.ts","crm/scripts/connected-commissions-preview/workflow/types.ts","crm/scripts/connected-commissions-preview/workflow/ui.tsx","crm/scripts/connected-commissions-preview/workflow/workflow.ts","crm/scripts/connected-commissions-preview/workflow/workspace.css","crm/src/components/CommissionMonthlyWorkspace.css","crm/src/components/CommissionMonthlyWorkspace.drafts.test.tsx","crm/src/components/LeadRecordBrief.css","crm/src/components/LeadWorkspaceHeader.css","crm/src/components/RecordWorkspace.css","crm/src/components/ui/Button.css","crm/src/components/ui/Button.tsx","crm/src/features/commissions/CrmCommissionWorkspace.css","crm/src/features/commissions/CrmCommissionWorkspace.tsx","crm/src/features/commissions/connected/Workspace.test.tsx","crm/src/features/commissions/connected/boundary.test.ts","crm/src/features/commissions/connected/finalPass.test.ts","crm/src/features/commissions/connected/finalPassUI.test.tsx","crm/src/features/commissions/connected/workflow.test.ts","docs/COMMISSION-PREVIEW-INTEGRATION-20261209.md","docs/COMMISSION-UNIFIED-REVIEW-20261210.md"]);
    need(changed.length === reviewedPaths.size && changed.every(path => reviewedPaths.has(path)), "commission review diff differs");
  } else {
    need(changed.length > 0 && changed.every(path => allowedFiles.has(path)), "unrelated source would be released");
  }
  for (const [path, expected] of [["crm/src/components/UniversalSearch.tsx", pin.searchBlob], ["crm/src/components/UniversalSearch.test.tsx", pin.testBlob]]) {
    need(git("rev-parse", `${pin.sourceCommit}:${path}`) === expected, "reviewed UI blob differs");
  }
  // assert-migration-destination does read-only retained identity/cursor/schedule
  // checks. Neither special-mode branch invokes synth or pipeline-deploy.
  run("node", ["scripts/assert-migration-destination.mjs"]);
  if (pin.sourceCommit !== pin.nativeCommit) {
    run("git", ["checkout", "--detach", pin.sourceCommit]);
    run("git", ["clean", "-fdx"]); // Only Amplify's disposable clone.
  }
  run("npm", ["ci", "--cache", ".npm", "--prefer-offline"]);
  run("npx", ["--no-install", "ampx", "generate", "outputs", "--app-id", env.AWS_APP_ID, "--branch", namespace, "--out-dir", "."]);
  const contract = read(`amplify/steady-state-${namespace}.json`);
  const outputs = read("amplify_outputs.json");
  need(contract.account === "917680434255" && contract.crmApp === env.AWS_APP_ID
    && contract.branch === env.AWS_BRANCH && contract.backendBranch === namespace
    && outputs.auth?.user_pool_id === contract.pool && outputs.auth?.user_pool_client_id === contract.client
    && outputs.data?.url === contract.graphqlUrl && outputs.custom?.migration?.account === contract.account
    && outputs.custom?.migration?.appId === contract.crmApp && outputs.custom?.migration?.branch === contract.runtimeBranch
    && outputs.custom?.migration?.preview === "false", "generated outputs differ from the retained backend");
  need(git("rev-parse", "HEAD") === pin.sourceCommit && git("rev-parse", "HEAD^{tree}") === pin.sourceTree
    && !git("status", "--porcelain", "--untracked-files=no"), "prepared source drifted");
  log({ hoaCrmFrontendOnlyPrepared: true, nativeCommit: pin.nativeCommit, sourceCommit: pin.sourceCommit,
    sourceTree: pin.sourceTree, baselineCommit: pin.baselineCommit, namespace, backendDeployed: false });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) buildCrmHosting();
