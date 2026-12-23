import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Loaded before a pinned checkout, using builtins only. Repository amplify.yml
// takes precedence over Amplify's API buildSpec setting.
const overrideKey = "HOA_CRM_FRONTEND_ONLY_RELEASE";
const allowedFiles = new Set([
  "amplify.yml", "crm/scripts/build-crm-hosting.mjs",
  "scripts/crm-hosting-release.test.mjs", "crm/src/test/crmBuildSpec.test.ts",
  "docs/SENTRY.md", "crm/src/components/UniversalSearch.tsx",
  "crm/src/components/UniversalSearch.test.tsx",
]);
// This profile is limited to the imported-quote browser repair and its checks.
// Every changed path must also have an explicit reviewed blob in the manifest.
const quoteReaderFiles = new Set([
  "crm/scripts/build-crm-hosting.mjs", "scripts/crm-hosting-release.test.mjs", "docs/SENTRY.md",
  "shared/coverageDetails.ts", "shared/passThroughCharges.ts", "shared/quotePackages.ts",
  "crm/src/lib/quoteDisplay.ts", "crm/src/lib/quoteDisplay.test.ts",
  "crm/src/components/CoverageForm.tsx", "crm/src/components/QuoteEditWorkflow.test.tsx",
  "crm/src/test/coverageDetails.test.ts", "crm/src/test/passThroughCharges.test.ts",
  "crm/src/test/quotePackages.test.ts",
]);
const need = (ok, reason) => { if (!ok) throw new Error(`CRM hosting release: ${reason}`); };
const hash = value => typeof value === "string" && /^[a-f0-9]{40}$/.test(value);

export function buildCrmHosting({ env = process.env, run = (command, args, capture = false) =>
  execFileSync(command, args, { stdio: capture ? "pipe" : "inherit", encoding: "utf8" }),
  read = path => JSON.parse(readFileSync(path, "utf8")), log = value => console.log(JSON.stringify(value)),
  now = Date.now } = {}) {
  if (!Object.hasOwn(env, overrideKey)) {
    run("node", ["scripts/assert-migration-destination.mjs"]);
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
  const quoteReaders = pin?.schema === 2;
  const keys = ["schema", "nativeCommit", "sourceCommit", "sourceTree", "baselineCommit", "expiresAt",
    ...(quoteReaders ? ["profile", "reviewedBlobs"] : ["searchBlob", "testBlob"])];
  need(pin && typeof pin === "object" && !Array.isArray(pin)
    && Object.keys(pin).length === keys.length && keys.every(key => Object.hasOwn(pin, key))
    && (quoteReaders || pin.schema === 1) && keys.filter(key => key.endsWith("Commit") || key.endsWith("Tree") || key.endsWith("Blob")).every(key => hash(pin[key])), "invalid frontend-only pins");
  if (quoteReaders) need(pin.profile === "quote-readers" && pin.reviewedBlobs && typeof pin.reviewedBlobs === "object"
    && !Array.isArray(pin.reviewedBlobs) && Object.keys(pin.reviewedBlobs).length > 0
    && Object.entries(pin.reviewedBlobs).every(([path, blob]) => quoteReaderFiles.has(path) && hash(blob)), "invalid quote reader pins");
  const expiry = Date.parse(pin.expiresAt);
  need(Number.isFinite(expiry) && expiry > now() && expiry - now() <= 2 * 60 * 60_000, "expired or excessive release window");
  const namespace = { main: "main", "codex-hoa-staging-migration": "staging" }[env.AWS_BRANCH];
  need(namespace && env.AWS_APP_ID === "d1nuh9rw1hcuxo"
    && env.HOA_DEPLOY_ACCOUNT_ID === "917680434255" && env.HOA_DEPLOYMENT_MODE === "steady-state"
    && env.HOA_MIGRATION_AUTH === "true" && env.HOA_MIGRATION_PREVIEW === "false"
    && env.VITE_HOA_MIGRATION_AUTH === "true" && env.VITE_HOA_MIGRATION_PREVIEW === "false"
    && env.HOA_PREVIEW_ADMIN_LOGIN === "false", "wrong retained hosting binding");
  const environment = namespace === "main" ? "production" : "staging";
  if (quoteReaders) need(namespace === "main", "quote reader profile requires production native source");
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
  need(changed.length > 0 && changed.every(path => (quoteReaders ? quoteReaderFiles : allowedFiles).has(path)), "unrelated source would be released");
  if (quoteReaders) need(Object.keys(pin.reviewedBlobs).length === changed.length
    && changed.every(path => Object.hasOwn(pin.reviewedBlobs, path)), "reviewed blob set differs from changed source");
  const blobs = quoteReaders ? Object.entries(pin.reviewedBlobs)
    : [["crm/src/components/UniversalSearch.tsx", pin.searchBlob], ["crm/src/components/UniversalSearch.test.tsx", pin.testBlob]];
  for (const [path, expected] of blobs) {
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
