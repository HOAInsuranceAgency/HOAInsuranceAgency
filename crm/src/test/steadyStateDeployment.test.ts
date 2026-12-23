import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { assertSteadyState } from "../../amplify/steady-state.mjs";
import contract from "../../amplify/steady-state-main.json";
import stagingContract from "../../amplify/steady-state-staging.json";
// CI preflight is JavaScript so it can run before npm ci on Amplify.
// @ts-expect-error the deployment-only reader is exercised directly with a fake AWS boundary
import { verifySteadyState } from "../../scripts/verify-steady-state.mjs";

const env = {
  AWS_APP_ID: contract.crmApp, AWS_BRANCH: "main", HOA_DEPLOY_ACCOUNT_ID: contract.account,
  HOA_DEPLOYMENT_MODE: "steady-state", HOA_MIGRATION_AUTH: "true", HOA_MIGRATION_PREVIEW: "false",
  HOA_MIGRATION_STREAM_PHASE: "armed", HOA_MIGRATION_WORKERS_ENABLED: "true", HOA_MIGRATION_STREAM_PROBE_ENABLED: "false",
  HOA_MIGRATION_SCHEDULES_ENABLED: "true", HOA_TRANSACTIONAL_MAIL_RELEASE: "true", HOA_TRANSACTIONAL_MAIL_RECOVERY_ENABLED: "false",
  HOA_PREVIEW_ADMIN_LOGIN: "false", HOA_RESEND_PREVIEW_ENABLED: "false", HOA_MIGRATION_PENDING_CUTOFF: contract.pendingCutoff,
  HOA_MIGRATION_PENDING_ACCOUNT: contract.account, HOA_PREVIEW_ADMIN_USER_POOL_ID: contract.pool, HOA_PREVIEW_ADMIN_CLIENT_ID: contract.client,
  VITE_HOA_MIGRATION_PREVIEW: "false", VITE_HOA_MIGRATION_AUTH: "true", VITE_HOA_PREVIEW_ADMIN_LOGIN: "false",
};
describe("completed HOA main deployment", () => {
  it("uses permanent cutover provenance without re-aging a historical RELEASE", () => {
    expect(() => assertSteadyState({ ...env, HOA_MIGRATION_RELEASE_RECEIPT: '{"reviewedAt":"2026-11-02T02:19:47Z"}' }, contract)).not.toThrow();
    expect(contract.pendingCutoff).toBe("2026-11-01T22:17:39.654Z");
    expect(contract.runtimeBranch).toBe("codex-hoa-account-migration");
  });
  it.each([
    { HOA_DEPLOY_ACCOUNT_ID: "637423611040" }, { AWS_APP_ID: "d2d4g940z91vj4" }, { AWS_BRANCH: "staging" },
    { HOA_DEPLOYMENT_MODE: "" }, { HOA_MIGRATION_PENDING_CUTOFF: "" }, { HOA_MIGRATION_PENDING_CUTOFF: "2026-11-02T00:00:00.000Z" },
    { HOA_PREVIEW_ADMIN_USER_POOL_ID: "wrong" }, { HOA_PREVIEW_ADMIN_CLIENT_ID: "wrong" },
    { HOA_MIGRATION_SCHEDULES_ENABLED: "false" }, { HOA_MIGRATION_STREAM_PHASE: "quarantine" },
    { HOA_TRANSACTIONAL_MAIL_RECOVERY_ENABLED: "true" }, { HOA_MIGRATION_STREAM_PROBE_ENABLED: "true" },
    { HOA_PREVIEW_ADMIN_LOGIN_EXPIRES_AT: "2027-01-01T00:00:00Z" }, { HOA_MIGRATION_PREPARE_RECEIPT: "old" },
  ])("rejects a foreign or unsafe main configuration %j", delta => expect(() => assertSteadyState({ ...env, ...delta }, contract)).toThrow());
  it("allows only the destination website's production binding", () => {
    const web = { ...env, AWS_APP_ID: contract.webApp, PUBLIC_HOA_MIGRATION_PREVIEW: "false", PUBLIC_ANALYTICS_DISABLED: "false", PUBLIC_CRM_API_URL: contract.graphqlUrl };
    expect(() => assertSteadyState(web, contract)).not.toThrow();
    expect(() => assertSteadyState({ ...web, PUBLIC_CRM_API_URL: "https://source.invalid/graphql" }, contract)).toThrow();
    expect(() => assertSteadyState({ ...web, PUBLIC_ANALYTICS_DISABLED: "true" }, contract)).toThrow();
  });
  it("retains the current auth/mail/pending runtime identity without changing handlers", () => {
    const config = readFileSync("amplify/migration-config.ts", "utf8");
    expect(config).toContain('"runtimeBranch" in retained ? retained.runtimeBranch : branch');
    expect(readFileSync("amplify/migration-preview.ts", "utf8")).toContain('addEnvironment("HOA_MIGRATION_BRANCH", migrationRuntimeBranch)');
    expect(readFileSync("amplify/backend.ts", "utf8")).toContain("backend.stack.terminationProtection = true");
  });
});

function liveFixture(failure = "", source = contract, withLedger = false, stackStatus = "UPDATE_COMPLETE") {
  const c = structuredClone(source);
  const stateful = Array.from({ length: 57 }, (_, i) => [c.backendRoot, `State${String(i).padStart(2,"0")}`, c.statefulTypes[0], `existing-${i}`]);
  c.statefulInventorySha256 = createHash("sha256").update(JSON.stringify(stateful)).digest("hex");
  const resources = [
    ...stateful.map(([, logical, type, physical]) => ({ LogicalResourceId: logical, ResourceType: type, PhysicalResourceId: physical })),
    ...c.mappings.map(m => ({ LogicalResourceId: m.logical, ResourceType: "AWS::Lambda::EventSourceMapping", PhysicalResourceId: m.uuid })),
    ...c.schedules.map(s => ({ LogicalResourceId: s.logical, ResourceType: "AWS::Scheduler::Schedule", PhysicalResourceId: s.name })),
  ].map(r => ({ ...r, ResourceStatus: "CREATE_COMPLETE" }));
  if (failure === "identity") resources[0].PhysicalResourceId = "replacement";
  if (failure === "extra") resources.push({ ...resources[57], PhysicalResourceId: "old-cursor" });
  const ledgerName = `${c.backendRoot.split('/')[1]}-broker-fees`;
  const ledgerResource = { LogicalResourceId: 'BrokerFeeLedger1234ABCD', ResourceType: 'AWS::DynamoDB::Table', PhysicalResourceId: ledgerName, ResourceStatus: 'CREATE_COMPLETE' };
  if (withLedger) resources.push(ledgerResource);
  const ledger = { TableName: ledgerName, TableArn: `arn:aws:dynamodb:${c.region}:${c.account}:table/${ledgerName}`, TableStatus: 'ACTIVE', DeletionProtectionEnabled: true,
    KeySchema: [{ AttributeName: 'id', KeyType: 'HASH' }], AttributeDefinitions: ['id', 'accountId', 'kind', 'pending'].map(AttributeName => ({ AttributeName, AttributeType: 'S' })),
    GlobalSecondaryIndexes: Object.entries({ account: 'accountId', kind: 'kind', pending: 'pending' }).map(([IndexName, key]) => ({ IndexName, IndexStatus: 'ACTIVE', Projection: { ProjectionType: 'ALL' }, KeySchema: [{ AttributeName: key, KeyType: 'HASH' }, { AttributeName: 'id', KeyType: 'RANGE' }] })) };
  const calls: string[][] = [];
  const aws = (...a: string[]) => {
    calls.push(a);
    if (a[1] === "describe-stacks") return { Stacks: [{ StackId: c.backendRoot, StackStatus: failure === "updating" ? "UPDATE_IN_PROGRESS" : stackStatus, EnableTerminationProtection: failure !== "unprotected" }] };
    if (a[1] === "list-stack-resources") return { StackResourceSummaries: resources };
    if (a[1] === "describe-table") return { Table: ledger };
    if (a[1] === "get-event-source-mapping") {
      const m = c.mappings.find(x => x.uuid === a[3])!;
      return { UUID: m.uuid, FunctionArn: m.functionArn, EventSourceArn: failure === "stream" ? "different" : m.streamArn,
        State: failure === "disabled" ? "Disabled" : "Enabled", StartingPosition: failure === "replay" ? "TRIM_HORIZON" : "LATEST",
        LastProcessingResult: failure === "errors" ? "PROBLEM: failure" : "OK", ...(failure === "filter" ? { FilterCriteria: { Filters: [{ Pattern: "{}" }] } } : {}) };
    }
    if (a[1] === "get-schedule") {
      const s = c.schedules.find(x => x.name === a[3])!;
      return { Name: s.name, State: failure === "schedule" ? s.state === "ENABLED" ? "DISABLED" : "ENABLED" : s.state, Target: { ...s.target, ...(failure === "target-input" ? { Input: "{\"unexpected\":true}" } : {}) }, ScheduleExpression: s.scheduleExpression, ScheduleExpressionTimezone: s.scheduleExpressionTimezone, FlexibleTimeWindow: s.flexibleTimeWindow };
    }
    throw new Error("Unexpected AWS operation");
  };
  return { c, aws, calls, resources, ledger, ledgerResource, namespace: { branchName: c.backendBranch, enableAutoBuild: false, enablePullRequestPreview: false, backend: { stackArn: failure === "root" ? "wrong" : c.backendRoot } } };
}
describe("read-only existing backend admission", () => {
  it.each([contract, stagingContract])('validates separate retained child inventories after a completed nested rollback', source => {
    const f = liveFixture('', source, false, 'UPDATE_ROLLBACK_COMPLETE');
    const childArn = `arn:aws:cloudformation:${f.c.region}:${f.c.account}:stack/retained-child/retained-id`;
    const childResources = f.resources.slice(0, 57);
    const child = { LogicalResourceId: 'RetainedChild', ResourceType: 'AWS::CloudFormation::Stack', PhysicalResourceId: childArn, ResourceStatus: 'UPDATE_ROLLBACK_COMPLETE' };
    const rootResources = [...f.resources.slice(57), child];
    const inventory = childResources.map(r => [childArn, r.LogicalResourceId, r.ResourceType, r.PhysicalResourceId]);
    f.c.statefulInventorySha256 = createHash('sha256').update(JSON.stringify(inventory)).digest('hex');
    const aws = (...args: string[]) => args[1] === 'list-stack-resources'
      ? { StackResourceSummaries: args[3] === childArn ? childResources : rootResources }
      : f.aws(...args);
    expect(() => verifySteadyState(f.namespace, f.c, aws)).not.toThrow();
    expect(f.calls.filter(a => a[1] === 'get-event-source-mapping')).toHaveLength(22);
    expect(f.calls.filter(a => a[1] === 'get-schedule')).toHaveLength(8);
    for (const status of ['UPDATE_ROLLBACK_IN_PROGRESS', 'UPDATE_ROLLBACK_FAILED', 'UPDATE_FAILED']) {
      child.ResourceStatus = status;
      expect(() => verifySteadyState(f.namespace, f.c, aws)).toThrow('resource update is not complete');
    }
    child.ResourceStatus = 'UPDATE_ROLLBACK_COMPLETE';
    childResources[0].ResourceStatus = 'UPDATE_ROLLBACK_COMPLETE';
    expect(() => verifySteadyState(f.namespace, f.c, aws)).toThrow('resource update is not complete');
    childResources[0].ResourceStatus = 'CREATE_COMPLETE';
    childResources[0].PhysicalResourceId = 'replacement';
    expect(() => verifySteadyState(f.namespace, f.c, aws)).toThrow('stateful physical identities differ');
  });
  it.each([contract, stagingContract])('admits a completed update rollback only with the original retained identities and controls', source => {
    const valid = liveFixture('', source, false, 'UPDATE_ROLLBACK_COMPLETE');
    expect(() => verifySteadyState(valid.namespace, valid.c, valid.aws)).not.toThrow();
    for (const failure of ['identity', 'stream', 'schedule', 'unprotected']) {
      const invalid = liveFixture(failure, source, false, 'UPDATE_ROLLBACK_COMPLETE');
      expect(() => verifySteadyState(invalid.namespace, invalid.c, invalid.aws)).toThrow();
    }
  });
  it.each(['UPDATE_ROLLBACK_IN_PROGRESS', 'UPDATE_ROLLBACK_FAILED', 'ROLLBACK_COMPLETE', 'UPDATE_FAILED'])('rejects an unrecovered %s backend', status => {
    const f = liveFixture('', contract, false, status);
    expect(() => verifySteadyState(f.namespace, f.c, f.aws)).toThrow('backend is unstable or unprotected');
  });
  it("requires all57 stateful identities,22 existing cursors and8 enabled main schedules", () => {
    const f = liveFixture(); verifySteadyState(f.namespace, f.c, f.aws);
    expect(f.calls.filter(a => a[1] === "get-event-source-mapping")).toHaveLength(22);
    expect(f.calls.filter(a => a[1] === "get-schedule")).toHaveLength(8);
    expect(f.calls.every(a => ["describe-stacks", "list-stack-resources", "get-event-source-mapping", "get-schedule"].includes(a[1]))).toBe(true);
  });
  it.each(["root", "unprotected", "updating", "identity", "extra", "stream", "disabled", "replay", "errors", "filter", "schedule", "target-input"])("rejects %s before a deploy", failure => {
    const f = liveFixture(failure); expect(() => verifySteadyState(f.namespace, f.c, f.aws)).toThrow();
  });
});

describe('sales reminder scheduler rollout', () => {
  it.each([contract, stagingContract])('checks the exact disabled main-only schedule on $backendBranch', source => {
    const f = liveFixture('', source), { account, region, backendRoot } = f.c;
    const childArn = `arn:aws:cloudformation:${region}:${account}:stack/reminders/sample`;
    const name = 'sales-workflow-' + backendRoot.split('/')[1].replace(/[^A-Za-z0-9]/g, '').slice(-40);
    const resource = (LogicalResourceId: string, ResourceType: string, PhysicalResourceId: string) =>
      ({ LogicalResourceId, ResourceType, PhysicalResourceId, ResourceStatus: 'CREATE_COMPLETE' });
    const root = [...f.resources, resource('salesworkflowremindersEF0D7B41', 'AWS::CloudFormation::Stack', childArn)];
    const child = [
      resource('salesworkflowreminderslambda5A1685CC', 'AWS::Lambda::Function', 'reminder-worker'),
      resource('SchedulerRoleForTargetebaf8cC00E9220', 'AWS::IAM::Role', 'reminder-invoker'),
      resource('WorkflowReminderFailures09F4F811', 'AWS::SQS::Queue', `https://sqs.${region}.amazonaws.com/${account}/failed-reminders`),
    ];
    const actual = {
      Name: name, State: 'DISABLED', ScheduleExpression: 'cron(* * * * ? *)', ScheduleExpressionTimezone: 'America/New_York',
      FlexibleTimeWindow: { Mode: 'OFF' }, Target: {
        Arn: `arn:aws:lambda:${region}:${account}:function:reminder-worker`, RoleArn: `arn:aws:iam::${account}:role/reminder-invoker`,
        DeadLetterConfig: { Arn: `arn:aws:sqs:${region}:${account}:failed-reminders` },
        RetryPolicy: { MaximumEventAgeInSeconds: 3600, MaximumRetryAttempts: 2 },
        Input: '{"trigger":"scheduled","scheduleArn":"<aws.scheduler.schedule-arn>","scheduledAt":"<aws.scheduler.scheduled-time>"}',
      },
    };
    const verify = (overrides: object = {}) => verifySteadyState(f.namespace, f.c, (...args: string[]) => {
      if (args[1] === 'list-stack-resources') return { StackResourceSummaries: args[3] === backendRoot ? root : child };
      if (args[1] === 'get-schedule' && args[3] === name) return { ...actual, ...overrides };
      return f.aws(...args);
    });
    if (source.backendBranch === 'staging') expect(verify).not.toThrow();
    else expect(verify).toThrow('incomplete sales reminder scheduler stack');
    const schedule = resource('SalesWorkflowReminderScheduleD198C89D', 'AWS::Scheduler::Schedule', name);
    child.push(schedule);
    if (source.backendBranch === 'staging') {
      expect(verify).toThrow('unexpected scheduler inventory');
      return;
    }
    expect(verify).not.toThrow();
    for (const delta of [
      { State: 'ENABLED' }, { StartDate: 1798779600 }, { EndDate: 1798779600 }, { ScheduleExpression: 'rate(1 minute)' },
      { Target: { ...actual.Target, Arn: 'other' } }, { Target: { ...actual.Target, RoleArn: 'other' } },
      { Target: { ...actual.Target, Input: '{}' } }, { Target: { ...actual.Target, DeadLetterConfig: { Arn: 'other' } } },
    ]) expect(() => verify(delta)).toThrow('schedule timing/target/eligibility changed');
    child.push(resource('Unexpected', 'AWS::Scheduler::Schedule', 'other'));
    expect(verify).toThrow('unexpected scheduler inventory');
    child.pop();
    schedule.PhysicalResourceId += '-different';
    expect(verify).toThrow('sales reminder scheduler name differs');
  });
});

describe('commission payroll scheduler rollout', () => {
  it.each([contract, stagingContract])('pins the payroll release, date and worker on $backendBranch', source => {
    const f = liveFixture('', source), { account, region, backendRoot } = f.c;
    const childArn = `arn:aws:cloudformation:${region}:${account}:stack/payroll/sample`;
    const name = 'commission-payroll-' + backendRoot.split('/')[1].replace(/[^A-Za-z0-9]/g, '').slice(-40);
    const outputs: { OutputKey: string; OutputValue: string }[] = [];
    const resource = (LogicalResourceId: string, ResourceType: string, PhysicalResourceId: string) =>
      ({ LogicalResourceId, ResourceType, PhysicalResourceId, ResourceStatus: 'CREATE_COMPLETE' });
    const root = [...f.resources, resource('commissionpayrollC11FCD08', 'AWS::CloudFormation::Stack', childArn)];
    const child = [
      resource('commissionpayrollworkerlambda7964D062', 'AWS::Lambda::Function', 'payroll-worker'),
      resource('SchedulerRoleForTarget8840c435C2EB1B', 'AWS::IAM::Role', 'payroll-invoker'),
      resource('PayrollScheduleFailures5C1240BA', 'AWS::SQS::Queue', `https://sqs.${region}.amazonaws.com/${account}/failures`),
      resource('CommissionPayrollScheduleFB5DD3E9', 'AWS::Scheduler::Schedule', name),
    ];
    const actual = {
      StartDate: undefined as string | number | undefined, EndDate: undefined as string | undefined,
      Name: name, State: 'DISABLED', ScheduleExpression: 'cron(0 8-17 * * ? *)', ScheduleExpressionTimezone: 'America/New_York',
      FlexibleTimeWindow: { Mode: 'OFF' }, Target: {
        Arn: `arn:aws:lambda:${region}:${account}:function:payroll-worker`, RoleArn: `arn:aws:iam::${account}:role/payroll-invoker`,
        DeadLetterConfig: { Arn: `arn:aws:sqs:${region}:${account}:failures` },
        RetryPolicy: { MaximumEventAgeInSeconds: 3600, MaximumRetryAttempts: 2 },
        Input: '{"trigger":"scheduled","scheduleArn":"<aws.scheduler.schedule-arn>","scheduledAt":"<aws.scheduler.scheduled-time>"}',
      },
    };
    const aws = (...args: string[]) => {
      if (args[1] === 'describe-stacks') return { Stacks: [{ StackId: backendRoot, StackStatus: 'UPDATE_COMPLETE', EnableTerminationProtection: true, Outputs: outputs }] };
      if (args[1] === 'list-stack-resources') return { StackResourceSummaries: args[3] === backendRoot ? root : child };
      if (args[1] === 'get-schedule' && args[3] === name) return actual;
      return f.aws(...args);
    };
    const verify = () => verifySteadyState(f.namespace, f.c, aws);
    expect(verify).not.toThrow();
    actual.State = 'ENABLED'; expect(verify).toThrow('schedule timing/target/eligibility changed');
    actual.StartDate = '2027-01-01T05:00:00+00:00';
    expect(verify).toThrow('schedule timing/target/eligibility changed');
    outputs.push({ OutputKey: 'CommissionPayrollStart', OutputValue: '2027-01-01T05:00:00Z' });
    if (source.backendBranch === 'staging') {
      expect(verify).toThrow('unexpected commission payroll release');
      return;
    }
    expect(verify).not.toThrow();
    actual.StartDate = 1798779600; // 2027-01-01T05:00:00Z in the Scheduler wire format.
    expect(verify).not.toThrow();
    actual.StartDate = 1798779601; expect(verify).toThrow('schedule timing/target/eligibility changed');
    actual.StartDate = 1798779600000; expect(verify).toThrow('schedule timing/target/eligibility changed');
    actual.StartDate = 1798779600;
    actual.State = 'DISABLED'; expect(verify).toThrow('schedule timing/target/eligibility changed');
    actual.State = 'ENABLED';
    actual.StartDate = undefined; expect(verify).toThrow('schedule timing/target/eligibility changed');
    actual.StartDate = '2026-12-01T05:00:00Z'; expect(verify).toThrow('schedule timing/target/eligibility changed');
    outputs[0].OutputValue = actual.StartDate; expect(verify).toThrow('unexpected commission payroll release');
    actual.StartDate = outputs[0].OutputValue = '2027-01-01T05:00:00Z';
    actual.EndDate = '2027-01-02T05:00:00Z'; expect(verify).toThrow('schedule timing/target/eligibility changed');
    actual.EndDate = undefined;
    actual.Target.Arn += '-different'; expect(verify).toThrow('schedule timing/target/eligibility changed');
    child.pop(); expect(verify).toThrow('incomplete payroll scheduler stack');
  });
});

describe('scoped broker fee ledger addition', () => {
  it.each([contract, stagingContract])('allows exactly the new protected ledger while retaining the original $backendBranch inventory hash', source => {
    const f = liveFixture('', source, true), originalHash = f.c.statefulInventorySha256;
    expect(() => verifySteadyState(f.namespace, f.c, f.aws)).not.toThrow();
    expect(f.c.statefulCount).toBe(57); expect(f.c.statefulInventorySha256).toBe(originalHash);
    expect(f.calls.filter(call => call[0] === 'dynamodb')).toEqual([['dynamodb', 'describe-table', '--table-name', f.ledger.TableName]]);
  });
  it.each(['renamed ledger', 'unexpected logical ID', 'unexpected table', 'two ledgers', 'baseline replaced', 'baseline missing'])('rejects %s without changing the cutover baseline', failure => {
    const f = liveFixture('', contract, true);
    if (failure === 'renamed ledger') f.ledgerResource.PhysicalResourceId += '-replacement';
    if (failure === 'unexpected logical ID') f.ledgerResource.LogicalResourceId = 'UnreviewedTable1234ABCD';
    if (failure === 'unexpected table') f.resources.push({ ...f.ledgerResource, PhysicalResourceId: 'unreviewed-stateful-table', LogicalResourceId: 'OtherTable1234ABCD' });
    if (failure === 'two ledgers') f.resources.push({ ...f.ledgerResource, LogicalResourceId: 'BrokerFeeLedgerABCD1234' });
    if (failure === 'baseline replaced') f.resources[0].PhysicalResourceId = 'replacement-original';
    if (failure === 'baseline missing') f.resources.splice(0, 1);
    expect(() => verifySteadyState(f.namespace, f.c, f.aws)).toThrow();
  });
  it.each(['foreign ARN', 'inactive', 'unprotected', 'wrong key', 'wrong key type', 'missing index', 'extra index', 'wrong index key', 'wrong projection', 'building index'])('rejects an approved-name table with %s', failure => {
    const f = liveFixture('', contract, true);
    if (failure === 'foreign ARN') f.ledger.TableArn = f.ledger.TableArn.replace(contract.account, '000000000000');
    if (failure === 'inactive') f.ledger.TableStatus = 'UPDATING';
    if (failure === 'unprotected') f.ledger.DeletionProtectionEnabled = false;
    if (failure === 'wrong key') f.ledger.KeySchema[0].AttributeName = 'accountId';
    if (failure === 'wrong key type') f.ledger.AttributeDefinitions[0].AttributeType = 'N';
    if (failure === 'missing index') f.ledger.GlobalSecondaryIndexes.pop();
    if (failure === 'extra index') f.ledger.GlobalSecondaryIndexes.push({ ...f.ledger.GlobalSecondaryIndexes[0], IndexName: 'unreviewed' });
    if (failure === 'wrong index key') f.ledger.GlobalSecondaryIndexes[0].KeySchema[0].AttributeName = 'kind';
    if (failure === 'wrong projection') f.ledger.GlobalSecondaryIndexes[0].Projection.ProjectionType = 'KEYS_ONLY';
    if (failure === 'building index') f.ledger.GlobalSecondaryIndexes[0].IndexStatus = 'CREATING';
    expect(() => verifySteadyState(f.namespace, f.c, f.aws)).toThrow(/broker fee ledger/);
  });
});

describe("completed HOA staging deployment", () => {
  const stageEnv = { ...env, AWS_BRANCH: stagingContract.branch,
    HOA_MIGRATION_PENDING_CUTOFF: stagingContract.pendingCutoff,
    HOA_PREVIEW_ADMIN_USER_POOL_ID: stagingContract.pool, HOA_PREVIEW_ADMIN_CLIENT_ID: stagingContract.client };
  it("admits the retained staging backend using its historical receipt without renewing the cutover", () => {
    expect(() => assertSteadyState(stageEnv, stagingContract)).not.toThrow();
    expect(stagingContract.pendingCutoff).toBe("2026-11-01T22:17:39.654Z");
    expect(stagingContract.backendBranch).toBe("staging");
    expect(stagingContract.schedules.filter(s => s.state === "ENABLED")).toHaveLength(7);
    expect(stagingContract.schedules.filter(s => s.state === "DISABLED").map(s => s.logical)).toEqual(["WeeklyMarketingReportSchedule6899ACFF"]);
    const f = liveFixture("", stagingContract); verifySteadyState(f.namespace, f.c, f.aws);
    expect(f.calls.every(a => ["describe-stacks", "list-stack-resources", "get-event-source-mapping", "get-schedule"].includes(a[1]))).toBe(true);
  });
  it("requires staging website analytics to stay disabled with its retained staging API binding", () => {
    const web = { ...stageEnv, AWS_APP_ID: stagingContract.webApp, PUBLIC_HOA_MIGRATION_PREVIEW: "false",
      PUBLIC_ANALYTICS_DISABLED: "true", PUBLIC_CRM_API_URL: stagingContract.graphqlUrl };
    expect(() => assertSteadyState(web, stagingContract)).not.toThrow();
    expect(() => assertSteadyState({ ...web, PUBLIC_ANALYTICS_DISABLED: "false" }, stagingContract)).toThrow();
    expect(() => assertSteadyState({ ...web, PUBLIC_CRM_API_URL: contract.graphqlUrl }, stagingContract)).toThrow();
  });
  it.each([
    { AWS_BRANCH: "staging" }, { AWS_BRANCH: "main" }, { HOA_DEPLOYMENT_MODE: "" },
    { HOA_DEPLOY_ACCOUNT_ID: "637423611040" }, { HOA_PREVIEW_ADMIN_USER_POOL_ID: contract.pool },
    { HOA_PREVIEW_ADMIN_CLIENT_ID: contract.client }, { HOA_MIGRATION_PREVIEW: "true" },
    { HOA_MIGRATION_STREAM_PHASE: "quarantine" }, { HOA_MIGRATION_SCHEDULES_ENABLED: "false" },
    { HOA_MIGRATION_PENDING_CUTOFF: "2026-11-02T00:00:00.000Z" }, { HOA_MIGRATION_STREAM_PROBE_TOKEN: "temporary" },
  ])("rejects a foreign or unsafe staging configuration %j", delta => {
    expect(() => assertSteadyState({ ...stageEnv, ...delta }, stagingContract)).toThrow();
  });
  it("rejects a staging contract with a foreign root, auth or runtime identity", () => {
    for (const delta of [{ backendRoot: contract.backendRoot }, { pool: contract.pool }, { client: contract.client },
      { graphqlUrl: contract.graphqlUrl }, { runtimeBranch: "main" }, { backendBranch: "main" }]) {
      expect(() => assertSteadyState(stageEnv, { ...stagingContract, ...delta })).toThrow();
    }
    expect(() => assertSteadyState(stageEnv, contract)).toThrow();
    expect(() => assertSteadyState(env, stagingContract)).toThrow();
  });
  it.each(["root", "unprotected", "updating", "identity", "extra", "stream", "disabled", "replay", "errors", "filter", "schedule", "target-input"])("rejects staging %s before deploy", failure => {
    const f = liveFixture(failure, stagingContract); expect(() => verifySteadyState(f.namespace, f.c, f.aws)).toThrow();
  });
  it("keeps the namespace dormant and preserves the disabled staging marketing schedule", () => {
    const f = liveFixture("", stagingContract);
    expect(() => verifySteadyState({ ...f.namespace, enableAutoBuild: true }, f.c, f.aws)).toThrow();
    expect(() => verifySteadyState({ ...f.namespace, enablePullRequestPreview: true }, f.c, f.aws)).toThrow();
    const marketing = f.c.schedules.find(s => s.state === "DISABLED")!;
    const read = (...args: string[]) => args[1] === "get-schedule" && args[3] === marketing.name
      ? { ...f.aws(...args), State: "ENABLED" } : f.aws(...args);
    expect(() => verifySteadyState(f.namespace, f.c, read)).toThrow();
  });
  it("does not weaken main's requirement that all eight schedules remain enabled", () => {
    const f = liveFixture(); f.c.schedules[0].state = "DISABLED";
    expect(() => verifySteadyState(f.namespace, f.c, f.aws)).toThrow();
  });
});
