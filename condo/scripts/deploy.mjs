// This manual Amplify app has no access to the monorepo or CRM backend deployments.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { contractReady } from "./check-intake.mjs";
import { checkDist } from "./check-dist.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const branch = process.argv[2];
if (process.argv.length !== 3 || !["staging", "main"].includes(branch)) {
  throw new Error("Choose staging or main.");
}
const region = "us-east-1";
const account = "917680434255";
// Read the public intake settings. All writes are scoped to the condo hosting app.
const settingsApp = "d1x0kxb71w6nvt";
const app = "d9i6o97ntq8gx";
const production = branch === "main";
const webBranch = production ? "main" : "codex-hoa-staging-migration";
const endpointId = production ? "7n7x6zvx4ze7nixu2lkjcmkteq" : "6ibyan35zrfixjwpspnoi6dc2q";
const expectedUrl = `https://${endpointId}.appsync-api.${region}.amazonaws.com/graphql`;
const site = ["--app-id", app, "--branch-name", branch];
function aws(...args) {
  return JSON.parse(execFileSync("aws", [...args, "--region", region, "--output", "json", "--no-cli-pager"], { encoding:"utf8" }));
}
if (aws("sts", "get-caller-identity", "--query", "Account") !== account) throw new Error("Use the HOA AWS account.");
const target = aws("amplify", "get-branch", ...site, "--query", "branch.{auth:enableBasicAuth,stage:stage,auto:enableAutoBuild}");
if (!!target.auth !== !production || target.auto || target.stage !== (production ? "PRODUCTION" : "BETA")) {
  throw new Error("Check the ProtectMyCondo branch and access settings.");
}
const api = aws("amplify", "get-branch", "--app-id", settingsApp, "--branch-name", webBranch, "--query",
  "branch.environmentVariables.{url:PUBLIC_CRM_API_URL,key:PUBLIC_CRM_API_KEY,mode:HOA_DEPLOYMENT_MODE,preview:PUBLIC_HOA_MIGRATION_PREVIEW}");
if (!api?.key || api.url !== expectedUrl || api.mode !== "steady-state" || api.preview !== "false") {
  throw new Error("The existing website does not have the expected active CRM configuration.");
}
if (!await contractReady(api.url, api.key)) throw new Error("The CRM is not ready for lead intake.");

console.log("Existing intake ready for " + branch + ".");
const tmp = mkdtempSync(join(tmpdir(), "protectmycondo-"));
try {
  const dir = join(tmp, "site");
  const insights = production && process.env.PUBLIC_ANALYTICS_DISABLED !== "true";
  const env = { ...process.env, PUBLIC_CRM_API_URL:api.url, PUBLIC_CRM_API_KEY:api.key,
    PUBLIC_PMC_CLARITY:String(insights),
    PUBLIC_ALLOW_INDEXING:String(production), ASTRO_TELEMETRY_DISABLED:"1" };
  execFileSync("npm", ["run", "build", "--", "--outDir", dir], {cwd:root, env, stdio:"inherit"});
  checkDist(dir, {indexing:production, api, insights});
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
