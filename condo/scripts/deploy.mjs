// This manual Amplify app has no access to the monorepo or CRM backend deployments.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { contractReady } from "../../web/scripts/wait-for-intake-contract.mjs";
import { checkDist } from "./check-dist.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const targets = JSON.parse(readFileSync(new URL("../../crm/amplify/migration-targets.json", import.meta.url), "utf8"));
const branch = process.argv[2];
const phoneOnly = process.argv[3] === "--phone-only";
if (process.argv.length !== (phoneOnly ? 4 : 3) || !["staging", "main"].includes(branch)) {
  throw new Error("Choose staging or main, optionally followed by --phone-only.");
}
const app = "d9i6o97ntq8gx";
const production = branch === "main";
const webBranch = production ? "main" : "codex-hoa-staging-migration";
const site = ["--app-id", app, "--branch-name", branch];
function aws(...args) {
  return JSON.parse(execFileSync("aws", [...args, "--region", targets.region, "--output", "json", "--no-cli-pager"], { encoding:"utf8" }));
}
if (aws("sts", "get-caller-identity", "--query", "Account") !== targets.account) throw new Error("Use the HOA AWS account.");
const target = aws("amplify", "get-branch", ...site, "--query", "branch.{auth:enableBasicAuth,stage:stage,auto:enableAutoBuild}");
if (!!target.auth !== !production || target.auto || target.stage !== (production ? "PRODUCTION" : "BETA")) {
  throw new Error("Check the ProtectMyCondo branch and access settings.");
}
const api = aws("amplify", "get-branch", "--app-id", targets.webApp, "--branch-name", webBranch, "--query",
  "branch.environmentVariables.{url:PUBLIC_CRM_API_URL,key:PUBLIC_CRM_API_KEY,mode:HOA_DEPLOYMENT_MODE,preview:PUBLIC_HOA_MIGRATION_PREVIEW}");
if (!api?.key || api.url !== targets.branches[webBranch].graphqlUrl || api.mode !== "steady-state" || api.preview !== "false") {
  throw new Error("The existing website does not have the expected active CRM configuration.");
}
if (!await contractReady(api.url, api.key)) throw new Error("The CRM is not ready for lead intake.");

// A legacy CRM can send association document requests to individual owners.
// Keep the direct phone option until the matching environment supports manual follow-up.
async function supportsOwnerReview() {
  const response = await fetch(api.url, {
    method:"POST", headers:{ "content-type":"application/json", "x-api-key":api.key },
    body:JSON.stringify({query:"query OwnerReadiness { leadIntakeReady(readinessContract: 4) }"}),
    signal:AbortSignal.timeout(10000),
  });
  if (!response.ok) return false;
  const body = await response.json();
  const state = body.data?.leadIntakeReady;
  const result = typeof state === "string" ? JSON.parse(state) : state;
  return !body.errors?.length && result?.ready === true && result.contractVersion === 4 && result.condoOwnerManualFollowUp === true;
}
const owner = !phoneOnly && await supportsOwnerReview();
console.log("Shared CRM ready for " + branch + ". Owner inquiries by " + (owner ? "form or phone." : "phone."));
const tmp = mkdtempSync(join(tmpdir(), "protectmycondo-"));
try {
  const dir = join(tmp, "site");
  const env = { ...process.env, PUBLIC_CRM_API_URL:api.url, PUBLIC_CRM_API_KEY:api.key,
    PUBLIC_ALLOW_INDEXING:String(production), PUBLIC_OWNER_INTAKE:String(owner), ASTRO_TELEMETRY_DISABLED:"1" };
  execFileSync("npm", ["run", "build", "--", "--outDir", dir], {cwd:root, env, stdio:"inherit"});
  checkDist(dir, {indexing:production, owner, api});
  const archive = join(tmp, "site.zip");
  execFileSync("zip", ["-q", "-r", archive, "."], { cwd:dir });
  const { jobId, zipUploadUrl } = aws("amplify", "create-deployment", ...site);
  const put = await fetch(zipUploadUrl, { method:"PUT", body:readFileSync(archive), signal:AbortSignal.timeout(60000) });
  if (!put.ok) throw new Error("Artifact upload failed with HTTP " + put.status);
  aws("amplify", "start-deployment", ...site, "--job-id", jobId);
  for (let i = 0; i < 120; i++) {
    const status = aws("amplify", "get-job", ...site, "--job-id", jobId, "--query", "job.summary.status");
    if (status === "SUCCEED") {
      console.log("ProtectMyCondo " + branch + " job " + jobId + " succeeded.");
      break;
    }
    if (["FAILED", "CANCELLED"].includes(status) || i === 119) throw new Error("Check Amplify job " + jobId + " (" + status + ").");
    await sleep(5000);
  }
} finally {
  rmSync(tmp, { recursive:true, force:true });
}
