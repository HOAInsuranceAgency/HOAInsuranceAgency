// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { App, Stack } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { Construct } from 'constructs';
import { Code, Function, Runtime } from 'aws-cdk-lib/aws-lambda';
import { AttributeType, Table } from 'aws-cdk-lib/aws-dynamodb';
import { Topic } from 'aws-cdk-lib/aws-sns';
import { Policy } from 'aws-cdk-lib/aws-iam';
const deployment = vi.hoisted(() => ({
  businessBranch: 'main', steadyStateDeployment: true, migrationSchedulesEnabled: true,
  migrationExecution: { workersEnabled: true, holdBusinessExecution: false },
}));
vi.mock('../../amplify/migration-config', () => deployment);
import { installCommissions } from '../../amplify/commissions';

it.each([
  { name: 'released main', branch: 'main', steady: true, schedules: true, workers: true, enabled: true },
  { name: 'staging', branch: 'staging', steady: true, schedules: true, workers: true, enabled: false },
  { name: 'migration', branch: 'main', steady: false, schedules: true, workers: true, enabled: false },
  { name: 'held schedules', branch: 'main', steady: true, schedules: false, workers: true, enabled: false },
  { name: 'held workers', branch: 'main', steady: true, schedules: true, workers: false, enabled: false },
])('gates payroll mail and limits worker writes to delivery and audit on $name', ({ branch, steady, schedules, workers, enabled }) => {
  deployment.businessBranch = branch;
  deployment.steadyStateDeployment = steady;
  deployment.migrationSchedulesEnabled = schedules;
  deployment.migrationExecution = { workersEnabled: workers, holdBusinessExecution: !workers };
  const app = new App(), stack = new Stack(app, 'PayrollTest');
  const api = Object.assign(new Construct(stack, 'Api'), { apiId: 'test-api' });
  const fn = (name: string) => { const lambda = new Function(stack, name, { code: Code.fromInline('exports.handler=async()=>{}'), handler: 'index.handler', runtime: Runtime.NODEJS_22_X }); return { resources: { lambda }, addEnvironment: (k: string, v: string) => lambda.addEnvironment(k,v) }; };
  const backend: any = { stack, createStack: (name: string) => new Stack(app,name), commissions: fn('Resolver'), commissionPayrollWorker: fn('Worker'), communications: fn('CommunicationsRenderer'), proposalClient: fn('ProposalRenderer'), data: { resources: { graphqlApi: api } }, auth: { resources: { userPool: { userPoolId: 'pool', userPoolArn: 'arn:aws:cognito-idp:us-east-1:123456789012:userpool/pool' } } } };
  const communicationTable = new Table(stack,'Communications',{partitionKey:{name:'id',type:AttributeType.STRING}});
  const accessStack = new Stack(app, 'BusinessDeliveryPermissions');
  const accessPolicy = new Policy(accessStack, 'BindQuoteLinks', { roles: [backend.commissions.resources.lambda.role!] });
  installCommissions(backend,communicationTable,accessPolicy,new Topic(stack,'Alerts'),'insurance@example.test','https://crm.example.test');
  Template.fromStack(stack).hasResourceProperties('AWS::Scheduler::Schedule', {
    State: enabled ? 'ENABLED' : 'DISABLED',
    StartDate: enabled ? '2027-01-01T05:00:00.000Z' : Match.absent(),
    ScheduleExpression: 'cron(0 8-17 * * ? *)',
    ScheduleExpressionTimezone: 'America/New_York',
  });
  const template = Template.fromStack(stack).toJSON();
  for (const name of ['CommunicationsRenderer', 'ProposalRenderer']) {
    const fn = Object.entries(template.Resources).find(([id, resource]: [string, any]) =>
      id.startsWith(name) && resource.Type === 'AWS::Lambda::Function')?.[1] as any;
    expect(fn.Properties.Layers).toHaveLength(1);
    expect(fn.Properties.Environment.Variables.COMMISSION_REPORT_FONT_DIRECTORY).toBe('/opt');
  }
  const policies = Object.values(template.Resources).filter((r:any)=>r.Type==='AWS::IAM::Policy') as any[];
  const worker = policies.find(p=>JSON.stringify(p.Properties.Roles).includes('Worker'));
  const statements = worker.Properties.PolicyDocument.Statement;
  const write = statements.find((s:any)=>s.Condition?.['ForAllValues:StringEquals']?.['dynamodb:LeadingKeys'] && s.Action==='dynamodb:PutItem');
  expect(write.Condition['ForAllValues:StringEquals']['dynamodb:LeadingKeys']).toEqual(['PAYROLL_DELIVERY','AUDIT']);
  const read = statements.find((s:any)=>Array.isArray(s.Action)&&s.Action.includes('dynamodb:BatchGetItem'));
  expect(read.Condition['ForAllValues:StringEquals']['dynamodb:LeadingKeys']).toEqual(expect.arrayContaining(['PAYROLL_REPORT','PAYROLL_REPORT_FILE']));
  const directory = statements.find((s:any)=>s.Action==='cognito-idp:ListUsersInGroup');
  expect(directory.Resource).toBe('arn:aws:cognito-idp:us-east-1:123456789012:userpool/pool');
  expect(statements.some((s:any)=>JSON.stringify(s.Action).includes('AdminAddUserToGroup'))).toBe(false);
  const lambda = Object.values(template.Resources).find((r:any)=>r.Type==='AWS::Lambda::Function'&&r.Properties.Environment?.Variables.COMMISSION_PAYROLL_FROM) as any;
  expect(template.Outputs?.CommissionPayrollStart?.Value).toBe(enabled ? '2027-01-01T05:00:00Z' : undefined);
  expect(lambda.Properties.Environment.Variables.COMMISSION_PAYROLL_FIRST_MONTH).toBe(enabled ? '2027-01' : undefined);
  expect(lambda.Properties.Environment.Variables.USER_POOL_ID).toBe('pool');
  expect(lambda.Properties.ReservedConcurrentExecutions).toBe(1);
  const sourceTemplate=Template.fromStack(accessStack).toJSON();
  const grants=(Object.values(sourceTemplate.Resources).find((r:any)=>r.Type==='AWS::IAM::Policy') as any).Properties;
  expect(grants.Roles).toHaveLength(1);
  const sourceStatements=grants.PolicyDocument.Statement;
  expect(sourceStatements).toHaveLength(7);
  const sourceWrites=sourceStatements.filter((s:any)=>!s.Condition && s.Action.includes('dynamodb:PutItem'));
  expect(sourceWrites).toHaveLength(1);
  expect(sourceWrites[0].Resource).toHaveLength(3);
  const writeResources=JSON.stringify(sourceWrites[0].Resource);
  for (const model of ['Account','Quote','Policy']) expect(writeResources).toContain(model+'-test-api-NONE');
  expect(writeResources).not.toContain('Carrier');
  const resolver=(Object.values(Template.fromStack(stack).findResources('AWS::Lambda::Function')) as any[]).find(r=>r.Properties.Environment?.Variables?.QUOTE_TABLE);
  expect(resolver.Properties.Environment.Variables).toMatchObject({QUOTE_TABLE:'Quote-test-api-NONE',ACTIVITY_TABLE:'Activity-test-api-NONE'});
  const keyed=(prefix:string)=>sourceStatements.find((s:any)=>s.Condition?.['ForAllValues:StringLike']?.['dynamodb:LeadingKeys']?.includes(prefix));
  expect(keyed('commercial:*').Action).toBe('dynamodb:UpdateItem');
  expect(keyed('commercial:*').Resource).toEqual(keyed('handoff:*').Resource);
  expect(keyed('communication:*').Action).toBe('dynamodb:PutItem');
  expect(JSON.stringify(keyed('communication:*').Resource)).toContain('Activity-test-api-NONE');
  const taskWrite = sourceStatements.find((s:any)=>s.Condition?.['ForAllValues:StringLike']?.['dynamodb:LeadingKeys']?.includes('handoff:*'));
  expect(taskWrite.Action).toBe('dynamodb:PutItem');
  expect(taskWrite.Condition['ForAllValues:StringLike']['dynamodb:LeadingKeys']).toEqual(['handoff:*','policy-number:*']);
  expect(sourceStatements.filter((s:any)=>s.Action.includes('dynamodb:PutItem'))).toHaveLength(3);
  expect(sourceStatements.some((s:any)=>s.Action==='dynamodb:Query')).toBe(true);
  expect(JSON.stringify(sourceStatements)).not.toContain('dynamodb:DeleteItem');
}, 30_000);
