import { CfnOutput, Stack, RemovalPolicy, Duration, Names, TimeZone } from 'aws-cdk-lib';
import { Schedule, ScheduleExpression, ScheduleTargetInput, ContextAttribute } from 'aws-cdk-lib/aws-scheduler';
import { LambdaInvoke } from 'aws-cdk-lib/aws-scheduler-targets';
import { Alarm, TreatMissingData } from 'aws-cdk-lib/aws-cloudwatch';
import { SnsAction } from 'aws-cdk-lib/aws-cloudwatch-actions';
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import { Queue, QueueEncryption } from 'aws-cdk-lib/aws-sqs';
import { fileURLToPath } from 'node:url';
import { CfnFunction, Code, LayerVersion, type Function as LambdaFunction } from 'aws-cdk-lib/aws-lambda';
import { businessBranch, migrationExecution, migrationSchedulesEnabled, steadyStateDeployment } from './migration-config';
import { AttributeType, BillingMode, Table, TableEncryption } from 'aws-cdk-lib/aws-dynamodb';
import { Bucket, BucketEncryption, BlockPublicAccess, HttpMethods } from 'aws-cdk-lib/aws-s3';
import { PolicyStatement, type Policy } from 'aws-cdk-lib/aws-iam';
import type { Table as DynamoTable } from 'aws-cdk-lib/aws-dynamodb';
import type { backend as Backend } from './backend';
export function installCommissions(backend: typeof Backend, communicationTable: DynamoTable, accessPolicy: Policy, alerts: ITopic, sender: string, crmUrl: string) {
  const stack = backend.createStack('ProducerCommissions');
  const table = new Table(stack, 'CommissionLedger', {
    partitionKey: { name: 'kind', type: AttributeType.STRING },
    sortKey: { name: 'id', type: AttributeType.STRING },
    billingMode: BillingMode.PAY_PER_REQUEST,
    encryption: TableEncryption.AWS_MANAGED,
    pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
    removalPolicy: RemovalPolicy.RETAIN,
  });
  table.addGlobalSecondaryIndex({
    indexName: 'producer',
    partitionKey: { name: 'producerId', type: AttributeType.STRING },
    sortKey: { name: 'id', type: AttributeType.STRING },
  });
  const bucket = new Bucket(stack, 'PrivateStatements', {
    encryption: BucketEncryption.S3_MANAGED,
    blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
    enforceSSL: true,
    versioned: true,
    removalPolicy: RemovalPolicy.RETAIN,
    cors: [
      {
        allowedOrigins: ['*'],
        allowedMethods: [HttpMethods.PUT, HttpMethods.GET],
        allowedHeaders: ['*'],
        exposedHeaders: ['ETag'],
      },
    ],
  });
  const fn = backend.commissions,
    api = backend.data.resources.graphqlApi;
  fn.addEnvironment('COMMISSION_TABLE', table.tableName);
  table.grantReadWriteData(fn.resources.lambda);
  fn.addEnvironment('COMMISSION_PAYROLL_ENV', businessBranch || 'local');
  fn.addEnvironment('COMMISSION_BUCKET', bucket.bucketName);
  bucket.grantReadWrite(fn.resources.lambda);
  // Textract analysis APIs do not support resource-level IAM. Sources stay in the private bucket.
  fn.resources.lambda.addToRolePolicy(new PolicyStatement({ actions: ['textract:StartDocumentAnalysis', 'textract:GetDocumentAnalysis'], resources: ['*'] }));
  fn.addEnvironment('ACCESS_API_ID', api.apiId);
  fn.addEnvironment('COMMUNICATION_TABLE', communicationTable.tableName);
  communicationTable.grantReadData(fn.resources.lambda);
  const modelArn = (model: string) => Stack.of(api).formatArn({ service: 'dynamodb', resource: 'table', resourceName: `${model}-${api.apiId}-NONE` });
  // Keep model grants on the same external policy as bind completion. The
  // existing role/default policy still owns its ledger, S3 and other grants.
  accessPolicy.addStatements(new PolicyStatement({
    actions: ['dynamodb:GetItem', 'dynamodb:ConditionCheckItem', 'dynamodb:PutItem', 'dynamodb:UpdateItem'],
    resources: ['Account', 'Quote', 'Policy'].map(modelArn),
  }));
  accessPolicy.addStatements(new PolicyStatement({
    actions: ['dynamodb:GetItem', 'dynamodb:ConditionCheckItem'], resources: [modelArn('Carrier')],
  }));
  accessPolicy.addStatements(new PolicyStatement({ actions: ['dynamodb:Query'], resources: [`${modelArn('Policy')}/index/*`] }));
  accessPolicy.addStatements(new PolicyStatement({actions:['dynamodb:PutItem'],resources:[communicationTable.tableArn],conditions:{'ForAllValues:StringLike':{'dynamodb:LeadingKeys':['handoff:*','policy-number:*']}}}));
  fn.addEnvironment('QUOTE_TABLE', `Quote-${api.apiId}-NONE`);
  const activityName = `Activity-${api.apiId}-NONE`;
  fn.addEnvironment('ACTIVITY_TABLE', activityName);
  accessPolicy.addStatements(
    new PolicyStatement({actions:['dynamodb:UpdateItem'],resources:[communicationTable.tableArn],
      conditions:{'ForAllValues:StringLike':{'dynamodb:LeadingKeys':['commercial:*']}}}),
    new PolicyStatement({actions:['dynamodb:PutItem'],
      resources:[Stack.of(api).formatArn({service:'dynamodb',resource:'table',resourceName:activityName})],
      conditions:{'ForAllValues:StringLike':{'dynamodb:LeadingKeys':['communication:*']}}}),
  );
  accessPolicy.addStatements(
    new PolicyStatement({
      actions: ['dynamodb:ConditionCheckItem'],
      resources: [communicationTable.tableArn],
    }),
  );
  const worker = backend.commissionPayrollWorker;
  const fonts = new LayerVersion(stack, 'CommissionReportFonts', {
    description: 'Bundled Noto fonts for portable Unicode payroll reports',
    code: Code.fromAsset(fileURLToPath(new URL('./functions/commissions/report-fonts/', import.meta.url))),
  });
  for (const renderer of [fn, worker, backend.proposalClient, backend.communications]) {
    (renderer.resources.lambda as LambdaFunction).addLayers(fonts);
    renderer.addEnvironment('COMMISSION_REPORT_FONT_DIRECTORY', '/opt');
  }
  const workerStack = Stack.of(worker.resources.lambda);
  worker.addEnvironment('COMMISSION_TABLE', table.tableName);
  worker.addEnvironment('COMMISSION_PAYROLL_ENV', businessBranch || 'local');
  worker.addEnvironment('COMMISSION_PAYROLL_FROM', sender);
  worker.addEnvironment('COMMISSION_PAYROLL_URL', crmUrl);
  worker.addEnvironment('USER_POOL_ID', backend.auth.resources.userPool.userPoolId);
  worker.resources.lambda.addToRolePolicy(new PolicyStatement({ actions: ['cognito-idp:ListUsersInGroup'], resources: [backend.auth.resources.userPool.userPoolArn] }));
  worker.addEnvironment('HOA_MIGRATION_BUSINESS_HELD', String(migrationExecution.holdBusinessExecution));
  // The scheduler can inspect approved payroll and record delivery only. It
  // cannot alter policies, earnings, plans, source statements or payroll batches.
  worker.resources.lambda.addToRolePolicy(new PolicyStatement({
    actions: ['dynamodb:GetItem', 'dynamodb:Query', 'dynamodb:BatchGetItem', 'dynamodb:ConditionCheckItem'], resources: [table.tableArn],
    conditions: { 'ForAllValues:StringEquals': { 'dynamodb:LeadingKeys': ['PAYROLL_SETTINGS', 'PAYROLL_CYCLE', 'PAYROLL_DELIVERY', 'PAYROLL_REPORT', 'PAYROLL_REPORT_FILE', 'BATCH'] } },
  }));
  worker.resources.lambda.addToRolePolicy(new PolicyStatement({
    actions: ['dynamodb:PutItem'], resources: [table.tableArn],
    conditions: { 'ForAllValues:StringEquals': { 'dynamodb:LeadingKeys': ['PAYROLL_DELIVERY', 'AUDIT'] } },
  }));
  const scheduleName = `commission-payroll-${Names.uniqueId(backend.stack).slice(-40)}`;
  worker.addEnvironment('COMMISSION_PAYROLL_SCHEDULE_ARN', workerStack.formatArn({ service: 'scheduler', resource: 'schedule', resourceName: `default/${scheduleName}` }));
  const failed = new Queue(workerStack, 'PayrollScheduleFailures', { encryption: QueueEncryption.SQS_MANAGED, retentionPeriod: Duration.days(14) });
  const automaticPayroll = steadyStateDeployment && businessBranch === 'main' && migrationSchedulesEnabled && migrationExecution.workersEnabled;
  const firstPayrollStart = '2027-01-01T05:00:00Z'; // Midnight Eastern, January 1.
  if (automaticPayroll) {
    worker.addEnvironment('COMMISSION_PAYROLL_FIRST_MONTH', firstPayrollStart.slice(0, 7));
    // Preflight must distinguish the prior disabled stack from a released schedule that drifted.
    new CfnOutput(backend.stack, 'CommissionPayrollStart', { value: firstPayrollStart });
  }
  new Schedule(workerStack, 'CommissionPayrollSchedule', {
    scheduleName, enabled: automaticPayroll, start: automaticPayroll ? new Date(firstPayrollStart) : undefined,
    description: 'Check approved commission payroll and review deadlines hourly, 8 AM to 5 PM Eastern. Delivery defaults off in settings.',
    schedule: ScheduleExpression.cron({ minute: '0', hour: '8-17', timeZone: TimeZone.AMERICA_NEW_YORK }),
    target: new LambdaInvoke(worker.resources.lambda, { retryAttempts: 2, maxEventAge: Duration.hours(1), deadLetterQueue: failed, input: ScheduleTargetInput.fromObject({ trigger: 'scheduled', scheduleArn: ContextAttribute.scheduleArn, scheduledAt: ContextAttribute.scheduledTime }) }),
  });
  (worker.resources.lambda.node.defaultChild as CfnFunction).reservedConcurrentExecutions = 1;
  worker.resources.lambda.configureAsyncInvoke({ retryAttempts: 0, maxEventAge: Duration.minutes(5) });
  for (const [name, metric] of [
    ['PayrollDeliveryErrors', worker.resources.lambda.metricErrors({ period: Duration.minutes(5), statistic: 'Sum' })],
    ['PayrollScheduleErrors', failed.metricApproximateNumberOfMessagesVisible({ period: Duration.minutes(5), statistic: 'Maximum' })],
  ] as const) {
    const alarm = new Alarm(workerStack, name, { metric, threshold: 1, evaluationPeriods: 1, treatMissingData: TreatMissingData.NOT_BREACHING, alarmDescription: 'Commission payroll reporting requires review. Check the payroll workspace and mail ledger before retrying.' });
    alarm.addAlarmAction(new SnsAction(alerts));
  }
  return { table, bucket };
}
