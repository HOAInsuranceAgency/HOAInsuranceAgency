// @vitest-environment node
import {it,expect,vi} from 'vitest';
import {App,Stack} from 'aws-cdk-lib';
import {Template} from 'aws-cdk-lib/assertions';
import {Role,ServicePrincipal} from 'aws-cdk-lib/aws-iam';
import {Table,AttributeType} from 'aws-cdk-lib/aws-dynamodb';
import {Bucket} from 'aws-cdk-lib/aws-s3';
import {proposalTable} from '../../amplify/functions/communications/proposalTables';
import {installProposalClient} from '../../amplify/proposal-client';
it('limits the public signer to proposal storage and read-only quote verification',()=>{
 const stack=new Stack(new App(),'SigningPermissionTest');const table=(id:string)=>new Table(stack,id,{partitionKey:{name:'id',type:AttributeType.STRING}});
 const tables={Quote:table('Quote'),Policy:table('Policy'),UserProfile:table('UserProfile'),Building:table('Building'),PriorCarrier:table('PriorCarrier')},communications=table('Communication'),bucket=new Bucket(stack,'Bucket');
 const fn=(id:string)=>({addEnvironment:vi.fn(),resources:{lambda:{role:new Role(stack,id,{assumedBy:new ServicePrincipal('lambda.amazonaws.com')})}}});
 const publicFn=fn('Public'),internal=fn('Internal');installProposalClient({proposalClient:publicFn,communications:internal,data:{resources:{tables}},storage:{resources:{bucket}},createStack:()=>stack} as any,communications);
 const policies=Object.values(Template.fromStack(stack).findResources('AWS::IAM::ManagedPolicy'));
 const publicPolicy=policies.find((p:any)=>JSON.stringify(p.Properties.PolicyDocument).includes('proposal-token:*'))!;
 const statements=publicPolicy.Properties.PolicyDocument.Statement;
 expect(statements.some((s:any)=>JSON.stringify(s.Action).includes('UpdateItem')||JSON.stringify(s.Action).includes('DeleteItem'))).toBe(false);
 const put=statements.find((s:any)=>[s.Action].flat().includes('dynamodb:PutItem'));
 expect(put.Condition['ForAllValues:StringLike']['dynamodb:LeadingKeys']).toEqual(['proposal:*','proposal-token:*','proposal-session:*','proposal-challenge:*']);
 for(const s of statements.filter((s:any)=>[s.Action].flat().some((a:string)=>a.startsWith('dynamodb:'))))expect(JSON.stringify(s.Resource)).not.toContain('Policy');
 expect(publicFn.addEnvironment).toHaveBeenCalledWith('QUOTE_TABLE',tables.Quote.tableName);
 const env:NodeJS.ProcessEnv={ACCESS_API_ID:'testApi'};
 for(const [key,model] of [['BUILDING_TABLE','Building'],['PRIOR_CARRIER_TABLE','PriorCarrier'],['POLICY_TABLE','Policy'],['USER_PROFILE_TABLE','UserProfile'],['ACCOUNT_RELATIONSHIP_TABLE','AccountRelationship'],['PARTY_TABLE','Party']] as const){
   expect(proposalTable(model,env)).toBe(model+'-testApi-NONE');
   expect(internal.addEnvironment).not.toHaveBeenCalledWith(key,expect.anything());
   expect(publicFn.addEnvironment).not.toHaveBeenCalledWith(key,expect.anything());
 }
 expect(JSON.stringify(publicPolicy)).not.toContain('Building');expect(JSON.stringify(publicPolicy)).not.toContain('PriorCarrier');
 const inventoryPolicy=policies.find((p:any)=>JSON.stringify(p.Properties.PolicyDocument).includes('Building'))!;
 expect(inventoryPolicy.Properties.PolicyDocument.Statement[0].Resource).toEqual(expect.arrayContaining([
   stack.resolve(tables.Building.tableArn),stack.resolve(tables.PriorCarrier.tableArn),
 ]));
 expect(inventoryPolicy.Properties.PolicyDocument.Statement[0].Action).toBe('dynamodb:ConditionCheckItem');
},20000);
