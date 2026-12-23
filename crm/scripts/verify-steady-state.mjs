import { createHash } from "node:crypto";

// Scheduler returns epoch seconds in AWS CLI wire format and ISO timestamps in CLI v2 by default.
function scheduleStartMillis(value) {
  if (typeof value === "number") return value * 1000;
  return typeof value === "string" ? Date.parse(value) : NaN;
}

/** Fresh read-only checks of the retained backend before every deployment. */
export function verifySteadyState(namespace, contract, aws) {
  const canonical = value => JSON.stringify(value, function (key, item) {
    return item && typeof item === "object" && !Array.isArray(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) : item;
  });
  const need = (ok, reason) => { if (!ok) throw new Error(`HOA steady-state live guard: ${reason}`); };
  need(namespace?.branchName === contract.backendBranch && namespace?.backend?.stackArn === contract.backendRoot,
    "existing backend root differs; replacement creation is prohibited");
  if (contract.backendBranch === "staging") {
    need(namespace.enableAutoBuild === false && namespace.enablePullRequestPreview !== true,
      "staging backend namespace must remain dormant");
  }
  const root = aws("cloudformation", "describe-stacks", "--stack-name", contract.backendRoot).Stacks;
  need(root.length === 1 && root[0].StackId === contract.backendRoot
    // A successful update rollback is a stable prior deployment. Admit a
    // retry only after all the same identity, cursor and schedule checks below.
    && ["CREATE_COMPLETE", "UPDATE_COMPLETE", "UPDATE_ROLLBACK_COMPLETE"].includes(root[0].StackStatus)
    && root[0].EnableTerminationProtection === true, "backend is unstable or unprotected");
  const inventory = [], seen = new Set();
  const collect = stack => {
    need(stack.startsWith(`arn:aws:cloudformation:${contract.region}:${contract.account}:stack/`)
      && !seen.has(stack) && seen.size < 100, "foreign or cyclic stack inventory");
    seen.add(stack);
    for (const r of aws("cloudformation", "list-stack-resources", "--stack-name", stack).StackResourceSummaries) {
      if (r.ResourceStatus === "DELETE_COMPLETE") continue;
      need(["CREATE_COMPLETE", "UPDATE_COMPLETE"].includes(r.ResourceStatus)
        || r.ResourceType === "AWS::CloudFormation::Stack" && r.ResourceStatus === "UPDATE_ROLLBACK_COMPLETE",
      "resource update is not complete");
      inventory.push({ ...r, stack });
      if (r.ResourceType === "AWS::CloudFormation::Stack") collect(r.PhysicalResourceId);
    }
  };
  collect(contract.backendRoot);
  // Preserve the original cutover inventory byte for byte. The broker-fee
  // feature may add exactly one separately protected, deterministically named
  // ledger; that exception never permits replacing an original resource.
  const ledgerName = `${contract.backendRoot.split('/')[1]}-broker-fees`;
  const ledgers = inventory.filter(r => r.ResourceType === "AWS::DynamoDB::Table"
    && /^BrokerFeeLedger[A-F0-9]{8}$/.test(r.LogicalResourceId)
    && r.PhysicalResourceId === ledgerName);
  need(ledgers.length <= 1, "more than one approved broker fee ledger exists");
  const stateful = inventory.filter(r => contract.statefulTypes.includes(r.ResourceType) && !ledgers.includes(r))
    .map(r => [r.stack, r.LogicalResourceId, r.ResourceType, r.PhysicalResourceId]);
  // Ordinary lexical order is shared with the checked-in canonical inventory.
  stateful.sort((a,b) => { for (let i=0;i<a.length;i++) { if(a[i]!==b[i]) return a[i]<b[i]?-1:1; } return 0; });
  need(stateful.length === 57 && contract.statefulCount === 57
    && createHash("sha256").update(JSON.stringify(stateful)).digest("hex") === contract.statefulInventorySha256,
    "stateful physical identities differ");
  if (ledgers.length) {
    const ledger = aws("dynamodb", "describe-table", "--table-name", ledgerName).Table;
    need(ledger?.TableName === ledgerName
      && ledger.TableArn === `arn:aws:dynamodb:${contract.region}:${contract.account}:table/${ledgerName}`
      && ledger.TableStatus === "ACTIVE" && ledger.DeletionProtectionEnabled === true,
      "broker fee ledger identity, readiness or deletion protection differs");
    need(canonical(ledger.KeySchema) === canonical([{ AttributeName: "id", KeyType: "HASH" }])
      && ledger.AttributeDefinitions?.length === 4
      && ["id", "accountId", "kind", "pending"].every(name => ledger.AttributeDefinitions.some(a => a.AttributeName === name && a.AttributeType === "S")),
      "broker fee ledger key definition differs");
    const expectedIndexes = { account: "accountId", kind: "kind", pending: "pending" };
    need(ledger.GlobalSecondaryIndexes?.length === 3
      && Object.entries(expectedIndexes).every(([name, key]) => {
        const index = ledger.GlobalSecondaryIndexes.find(i => i.IndexName === name);
        return index?.IndexStatus === "ACTIVE" && index.Projection?.ProjectionType === "ALL"
          && !index.Projection.NonKeyAttributes?.length && index.KeySchema?.length === 2
          && index.KeySchema.some(k => k.AttributeName === key && k.KeyType === "HASH")
          && index.KeySchema.some(k => k.AttributeName === "id" && k.KeyType === "RANGE");
      }), "broker fee ledger indexes differ");
  }
  const mappings = inventory.filter(r => r.ResourceType === "AWS::Lambda::EventSourceMapping");
  need(mappings.length === 22 && contract.mappings.length === 22 && new Set(contract.mappings.map(m=>m.uuid)).size === 22,
    "exact existing cursor inventory required");
  for (const expected of contract.mappings) {
    need(mappings.some(r => r.LogicalResourceId === expected.logical && r.PhysicalResourceId === expected.uuid)
      && expected.logical.endsWith("MigrationLiveV1"), "post-copy cursor identity changed");
    const actual = aws("lambda", "get-event-source-mapping", "--uuid", expected.uuid);
    need(actual.UUID === expected.uuid && actual.FunctionArn === expected.functionArn && actual.EventSourceArn === expected.streamArn
      && actual.State === "Enabled" && actual.StartingPosition === "LATEST"
      && !actual.FilterCriteria?.Filters?.length && ["OK", "No records processed"].includes(actual.LastProcessingResult),
      "existing stream cursor is not healthy or has changed scope");
  }
  const schedules = inventory.filter(r => r.ResourceType === "AWS::Scheduler::Schedule");
  const expectedSchedules = [...contract.schedules];
  need(expectedSchedules.length === 8, "exact eight original schedules required");
  // Check the currently deployed release, including the transition from the disabled schedule.
  const payrollStart = root[0].Outputs?.find(o => o.OutputKey === "CommissionPayrollStart")?.OutputValue;
  const payrollStack = inventory.find(r => r.stack === contract.backendRoot &&
    r.ResourceType === "AWS::CloudFormation::Stack" && r.LogicalResourceId === "commissionpayrollC11FCD08");
  need(payrollStart === undefined || (payrollStack && contract.backendBranch === "main" && payrollStart === "2027-01-01T05:00:00Z"),
    "unexpected commission payroll release");
  // The payroll and sales reminder schedules use the same CDK target contract.
  // Resolve each target only from resources in its own nested stack.
  const scheduler = (stack, { label, prefix, logical, workerId, roleId, queueId, expression, state }) => {
    const resource = (type, id) => {
      const found = inventory.find(r => r.stack === stack.PhysicalResourceId &&
        r.ResourceType === type && r.LogicalResourceId === id);
      need(found?.PhysicalResourceId, `incomplete ${label} scheduler stack`);
      return found.PhysicalResourceId;
    };
    const name = resource("AWS::Scheduler::Schedule", logical);
    const rootName = contract.backendRoot.split("/")[1].replace(/[^A-Za-z0-9]/g, "");
    need(name === `${prefix}-${rootName.slice(-40)}`, `${label} scheduler name differs`);
    const functionArn = `arn:aws:lambda:${contract.region}:${contract.account}:function:${resource("AWS::Lambda::Function", workerId)}`;
    const role = resource("AWS::IAM::Role", roleId);
    const queue = resource("AWS::SQS::Queue", queueId).split("/").at(-1);
    return {
      logical, name, functionArn, state,
      scheduleExpression: expression, scheduleExpressionTimezone: "America/New_York",
      flexibleTimeWindow: { Mode: "OFF" }, target: {
        Arn: functionArn, RoleArn: `arn:aws:iam::${contract.account}:role/${role}`,
        DeadLetterConfig: { Arn: `arn:aws:sqs:${contract.region}:${contract.account}:${queue}` },
        RetryPolicy: { MaximumEventAgeInSeconds: 3600, MaximumRetryAttempts: 2 },
        Input: JSON.stringify({ trigger: "scheduled", scheduleArn: "<aws.scheduler.schedule-arn>", scheduledAt: "<aws.scheduler.scheduled-time>" }),
      },
    };
  };
  let payroll, reminders;
  if (payrollStack) {
    payroll = scheduler(payrollStack, {
      label: "payroll", prefix: "commission-payroll", logical: "CommissionPayrollScheduleFB5DD3E9",
      workerId: "commissionpayrollworkerlambda7964D062", roleId: "SchedulerRoleForTarget8840c435C2EB1B",
      queueId: "PayrollScheduleFailures5C1240BA", expression: "cron(0 8-17 * * ? *)",
      state: payrollStart ? "ENABLED" : "DISABLED",
    });
    expectedSchedules.push(payroll);
  }
  const reminderStack = inventory.find(r => r.stack === contract.backendRoot &&
    r.ResourceType === "AWS::CloudFormation::Stack" && r.LogicalResourceId === "salesworkflowremindersEF0D7B41");
  if (contract.backendBranch === "main" && reminderStack) {
    reminders = scheduler(reminderStack, {
      label: "sales reminder", prefix: "sales-workflow", logical: "SalesWorkflowReminderScheduleD198C89D",
      workerId: "salesworkflowreminderslambda5A1685CC", roleId: "SchedulerRoleForTargetebaf8cC00E9220",
      queueId: "WorkflowReminderFailures09F4F811", expression: "cron(* * * * ? *)", state: "DISABLED",
    });
    expectedSchedules.push(reminders);
  }
  need(schedules.length === expectedSchedules.length, "unexpected scheduler inventory");
  for (const expected of expectedSchedules) {
    need(schedules.some(r => r.LogicalResourceId === expected.logical && r.PhysicalResourceId === expected.name), "schedule identity changed");
    const actual = aws("scheduler", "get-schedule", "--name", expected.name, "--group-name", "default");
    const expectedState = expected === payroll || expected === reminders || contract.backendBranch === "staging" ? expected.state : "ENABLED";
    need(["ENABLED", "DISABLED"].includes(expectedState)
      && actual.Name === expected.name && actual.State === expectedState && expected.state === expectedState
      && (expected !== reminders || (actual.StartDate == null && actual.EndDate == null))
      && (expected !== payroll || (actual.EndDate == null && (payrollStart
        ? scheduleStartMillis(actual.StartDate) === Date.parse(payrollStart) : actual.StartDate == null)))
      && actual.Target?.Arn === expected.functionArn && canonical(actual.Target) === canonical(expected.target)
      && actual.ScheduleExpression === expected.scheduleExpression
      && actual.ScheduleExpressionTimezone === expected.scheduleExpressionTimezone
      && JSON.stringify(actual.FlexibleTimeWindow) === JSON.stringify(expected.flexibleTimeWindow), "schedule timing/target/eligibility changed");
  }
}
