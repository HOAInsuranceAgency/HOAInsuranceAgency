// Explicit opt-in for one manually released merge after the Dec 16 rollback.
// Both preflights still verify the original stack, data, workers and schedules.
// The post-deploy check and every other job use the ordinary strict guard.
export function stagingRecoveryArgs(env, run, now = Date.now) {
  if (env.AWS_JOB_ID !== "0000000100" || env.AWS_APP_ID !== "d1nuh9rw1hcuxo"
    || env.AWS_BRANCH !== "codex-hoa-staging-migration" || env.HOA_DEPLOY_ACCOUNT_ID !== "917680434255"
    || env.HOA_DEPLOYMENT_MODE !== "steady-state" || env.HOA_MIGRATION_PREVIEW !== "false"
    || now() >= Date.parse("2026-12-16T18:00:00Z")) return [];
  const git = (...args) => run("git", args, true).trim();
  if (!/^[0-9a-f]{40}$/.test(env.AWS_COMMIT_ID ?? "") || git("rev-parse", "HEAD") !== env.AWS_COMMIT_ID) return [];
  // Reading the commit object works in a shallow clone without fetching parents.
  const [headers, message] = git("cat-file", "-p", "HEAD").split("\n\n");
  const parents = headers.split("\n").filter(line => line.startsWith("parent "));
  if (parents.length !== 2 || parents[0] !== "parent 1e2124d69141b17c85003048f9d4d86d9ffb472f"
    || message?.split("\n")[0] !== "Run the reviewed staging recovery for CRM job 100") return [];
  return ["--staging-only", "--recover-staging-rollback"];
}
