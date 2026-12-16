import { ManagedPolicy, PolicyStatement } from 'aws-cdk-lib/aws-iam';
import type { Table } from 'aws-cdk-lib/aws-dynamodb';
import type { backend as Backend } from './backend';
/** Public signing has no permission to change quotes, policies, invoices or payroll. */
export function installProposalClient(backend: typeof Backend, table: Table) {
  const fn=backend.proposalClient,permissions=backend.createStack('ProposalClientPermissions');
  fn.addEnvironment('COMMUNICATION_TABLE',table.tableName);
  fn.addEnvironment('QUOTE_TABLE',backend.data.resources.tables.Quote.tableName);
  fn.addEnvironment('DOCUMENT_BUCKET',backend.storage.resources.bucket.bucketName);
  backend.communications.addEnvironment('USER_PROFILE_TABLE',backend.data.resources.tables.UserProfile.tableName);
  backend.communications.addEnvironment('BUILDING_TABLE',backend.data.resources.tables.Building.tableName);
  backend.communications.addEnvironment('PRIOR_CARRIER_TABLE',backend.data.resources.tables.PriorCarrier.tableName);
  backend.communications.addEnvironment('POLICY_TABLE',backend.data.resources.tables.Policy.tableName);
  new ManagedPolicy(permissions,'HandoffPolicyChecks',{roles:[backend.communications.resources.lambda.role!],statements:[new PolicyStatement({actions:['dynamodb:ConditionCheckItem'],resources:[backend.data.resources.tables.Policy.tableArn,backend.data.resources.tables.UserProfile.tableArn,backend.data.resources.tables.Building.tableArn,backend.data.resources.tables.PriorCarrier.tableArn]})]});
  new ManagedPolicy(permissions,'PublicProposalAccess',{roles:[fn.resources.lambda.role!],statements:[
    new PolicyStatement({actions:['dynamodb:GetItem','dynamodb:PutItem','dynamodb:ConditionCheckItem'],resources:[table.tableArn],conditions:{'ForAllValues:StringLike':{'dynamodb:LeadingKeys':['proposal:*','proposal-token:*','proposal-session:*','proposal-challenge:*']}}}),
    new PolicyStatement({actions:['dynamodb:GetItem','dynamodb:ConditionCheckItem'],resources:[table.tableArn],conditions:{'ForAllValues:StringLike':{'dynamodb:LeadingKeys':['deleted-account:*']}}}),
    new PolicyStatement({actions:['dynamodb:GetItem','dynamodb:ConditionCheckItem'],resources:[backend.data.resources.tables.Quote.tableArn]}),
    new PolicyStatement({actions:['s3:GetObject','s3:PutObject'],resources:[backend.storage.resources.bucket.arnForObjects('proposals/*')]}),
  ]});
  new ManagedPolicy(permissions,'InternalProposalDocuments',{roles:[backend.communications.resources.lambda.role!],statements:[new PolicyStatement({actions:['s3:GetObject','s3:PutObject'],resources:[backend.storage.resources.bucket.arnForObjects('proposals/*'),backend.storage.resources.bucket.arnForObjects('private-evidence/*')]})]});
}
