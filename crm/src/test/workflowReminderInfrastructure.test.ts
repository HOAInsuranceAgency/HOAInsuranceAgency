// @vitest-environment node
import {expect,it,vi} from 'vitest';
import {App,Stack} from 'aws-cdk-lib';
import {Template} from 'aws-cdk-lib/assertions';
import {Code,Function,Runtime} from 'aws-cdk-lib/aws-lambda';
import {Table,AttributeType} from 'aws-cdk-lib/aws-dynamodb';
import {Topic} from 'aws-cdk-lib/aws-sns';
vi.mock('../../amplify/migration-config',()=>({businessBranch:'main',migrationPreview:false,migrationExecution:{holdBusinessExecution:false}}));
import {installSalesWorkflowReminders} from '../../amplify/sales-workflow-reminders';
it('defaults reminders off and prevents writes to payroll and policy records',()=>{
 const app=new App(),stack=new Stack(app,'WorkflowReminders');
 const table=(id:string)=>new Table(stack,id,{partitionKey:{name:'id',type:AttributeType.STRING}});
 const communication=table('Communication'),commission=table('Commission'),access=table('UserAccess'),account=table('Account');
 const lambda=new Function(stack,'Worker',{code:Code.fromInline('exports.handler=async()=>{}'),handler:'index.handler',runtime:Runtime.NODEJS_22_X});
 const fn={resources:{lambda},addEnvironment:(key:string,value:string)=>lambda.addEnvironment(key,value)};
 const backend:any={stack,salesWorkflowReminders:fn,communications:{addEnvironment:vi.fn()},data:{resources:{tables:{Account:account}}},auth:{resources:{userPool:{userPoolId:'pool',userPoolArn:'arn:aws:cognito-idp:us-east-1:123456789012:userpool/pool'}}}};
 vi.stubEnv('HOA_SALES_REMINDERS_RELEASE','false');
 try{installSalesWorkflowReminders(backend,communication,commission,access,new Topic(stack,'Alerts'),'sender@example.invalid','https://crm.example.invalid');
 const template=Template.fromStack(stack);template.hasResourceProperties('AWS::Scheduler::Schedule',{State:'DISABLED'});
 const document=JSON.stringify(template.toJSON());expect(document).toContain('sales-reminder:*');expect(document).toContain('PAYROLL_CYCLE');
 const statements=Object.values(template.toJSON().Resources).filter((r:any)=>r.Type==='AWS::IAM::Policy').flatMap((r:any)=>r.Properties.PolicyDocument.Statement);
 const writes=statements.filter((s:any)=>[].concat(s.Action).some((a:string)=>a.startsWith('dynamodb:')&&/Put|Update|Delete/.test(a)));
 expect(writes).toHaveLength(1);expect(writes[0].Condition['ForAllValues:StringLike']['dynamodb:LeadingKeys']).toEqual(['sales-reminder:*']);
 }finally{vi.unstubAllEnvs();}
},30_000);
