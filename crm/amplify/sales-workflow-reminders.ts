import {Duration,Names,Stack,TimeZone} from 'aws-cdk-lib';
import {Schedule,ScheduleExpression,ScheduleTargetInput,ContextAttribute} from 'aws-cdk-lib/aws-scheduler';
import {LambdaInvoke} from 'aws-cdk-lib/aws-scheduler-targets';
import {Queue,QueueEncryption} from 'aws-cdk-lib/aws-sqs';
import {Alarm,TreatMissingData} from 'aws-cdk-lib/aws-cloudwatch';
import {SnsAction} from 'aws-cdk-lib/aws-cloudwatch-actions';
import {PolicyStatement} from 'aws-cdk-lib/aws-iam';
import {CfnFunction} from 'aws-cdk-lib/aws-lambda';
import type {ITable} from 'aws-cdk-lib/aws-dynamodb';
import type {ITopic} from 'aws-cdk-lib/aws-sns';
import {businessBranch,migrationExecution,migrationPreview} from './migration-config';
import type {backend as Backend} from './backend';
export function installSalesWorkflowReminders(backend:typeof Backend,communication:ITable,commission:ITable,userAccess:ITable,alerts:ITopic,sender:string,crmUrl:string){
 const fn=backend.salesWorkflowReminders,stack=Stack.of(fn.resources.lambda);
 const enabled=process.env.HOA_SALES_REMINDERS_RELEASE==='true'&&businessBranch==='main'&&!migrationPreview&&!migrationExecution.holdBusinessExecution;
 backend.communications.addEnvironment('SALES_REMINDERS_ENABLED',String(enabled));
 // The administrator preview can read the calendar partition only.
 backend.communications.addEnvironment('COMMISSION_TABLE',commission.tableName);
 backend.communications.resources.lambda.addToRolePolicy(new PolicyStatement({
   actions:['dynamodb:Query'],resources:[commission.tableArn],
   conditions:{'ForAllValues:StringEquals':{'dynamodb:LeadingKeys':['PAYROLL_CYCLE']}},
 }));
 const scheduleName=`sales-workflow-${Names.uniqueId(backend.stack).slice(-40)}`;
 for(const [key,value] of Object.entries({COMMUNICATION_TABLE:communication.tableName,COMMISSION_TABLE:commission.tableName,ACCOUNT_TABLE:backend.data.resources.tables.Account.tableName,USER_ACCESS_TABLE:userAccess.tableName,USER_POOL_ID:backend.auth.resources.userPool.userPoolId,COMMUNICATION_ENV:businessBranch||'local',CRM_BASE_URL:crmUrl,SALES_REMINDER_FROM:sender,SALES_REMINDERS_ENABLED:String(enabled),HOA_MIGRATION_BUSINESS_HELD:String(migrationExecution.holdBusinessExecution),HOA_MIGRATION_PREVIEW:String(migrationPreview),SALES_REMINDER_SCHEDULE_ARN:stack.formatArn({service:'scheduler',resource:'schedule',resourceName:`default/${scheduleName}`})}))fn.addEnvironment(key,value);
 fn.resources.lambda.addToRolePolicy(new PolicyStatement({actions:['dynamodb:GetItem','dynamodb:BatchGetItem','dynamodb:Query','dynamodb:ConditionCheckItem'],resources:[communication.tableArn,`${communication.tableArn}/index/kind`,`${communication.tableArn}/index/work`]}));
 fn.resources.lambda.addToRolePolicy(new PolicyStatement({actions:['dynamodb:PutItem'],resources:[communication.tableArn],conditions:{'ForAllValues:StringLike':{'dynamodb:LeadingKeys':['sales-reminder:*']}}}));
 fn.resources.lambda.addToRolePolicy(new PolicyStatement({actions:['dynamodb:GetItem','dynamodb:ConditionCheckItem'],resources:[userAccess.tableArn,backend.data.resources.tables.Account.tableArn]}));
 fn.resources.lambda.addToRolePolicy(new PolicyStatement({actions:['dynamodb:Query'],resources:[commission.tableArn],conditions:{'ForAllValues:StringEquals':{'dynamodb:LeadingKeys':['PAYROLL_CYCLE']}}}));
 fn.resources.lambda.addToRolePolicy(new PolicyStatement({actions:['cognito-idp:ListUsers','cognito-idp:AdminListGroupsForUser'],resources:[backend.auth.resources.userPool.userPoolArn]}));
 const failed=new Queue(stack,'WorkflowReminderFailures',{encryption:QueueEncryption.SQS_MANAGED,retentionPeriod:Duration.days(14)});
 // Staging retains a fixed schedule inventory. Even a disabled addition
 // would violate the release contract. Keep the worker inert there.
 if (businessBranch !== 'staging') new Schedule(stack,'SalesWorkflowReminderSchedule',{scheduleName,enabled,description:'Business-calendar workflow follow-up. Release-gated; no payroll or coverage mutations.',schedule:ScheduleExpression.cron({minute:'*',timeZone:TimeZone.AMERICA_NEW_YORK}),target:new LambdaInvoke(fn.resources.lambda,{retryAttempts:2,maxEventAge:Duration.hours(1),deadLetterQueue:failed,input:ScheduleTargetInput.fromObject({trigger:'scheduled',scheduleArn:ContextAttribute.scheduleArn,scheduledAt:ContextAttribute.scheduledTime})})});
 (fn.resources.lambda.node.defaultChild as CfnFunction).reservedConcurrentExecutions=1;
 fn.resources.lambda.configureAsyncInvoke({retryAttempts:0,maxEventAge:Duration.minutes(5)});
 for(const [name,metric] of [['WorkflowReminderErrors',fn.resources.lambda.metricErrors({period:Duration.minutes(5),statistic:'Sum'})],['WorkflowReminderScheduleErrors',failed.metricApproximateNumberOfMessagesVisible({period:Duration.minutes(5),statistic:'Maximum'})]] as const){
  const alarm=new Alarm(stack,name,{metric,threshold:1,evaluationPeriods:1,treatMissingData:TreatMissingData.NOT_BREACHING,alarmDescription:'Workflow reminder ownership, access or delivery needs review. Check retained delivery records before resending.'});alarm.addAlarmAction(new SnsAction(alerts));
 }
}
