import type { CfnFunctionConfiguration, CfnResolver } from 'aws-cdk-lib/aws-appsync';
export const QUOTE_DELETE_STASH = 'serverDeletedQuote';
export const QUOTE_DELETE_RESPONSE = `#if($ctx.result.committed != true)\n$util.error("Quote deletion was not committed.")\n#end\n$util.qr($ctx.stash.put("${QUOTE_DELETE_STASH}", $ctx.result.quote))\n$util.toJson($ctx.prev.result)`;
export function installQuoteDeleteStage(resolver:CfnResolver,data:CfnFunctionConfiguration,template:string,guardId:string) {
  if(resolver.typeName!=='Mutation'||resolver.fieldName!=='deleteQuote'||resolver.kind!=='PIPELINE'||data.name!=='MutationDeleteQuoteDataResolverFn')throw new Error('Invalid native Quote delete pipeline');
  const config=resolver.pipelineConfig as CfnResolver.PipelineConfigProperty, functions=[...config.functions??[]], position=functions.indexOf(data.attrFunctionId);
  if(position<1||functions.length>=10)throw new Error('Native Quote authorization must precede deletion');
  functions.splice(position,0,guardId);resolver.pipelineConfig={functions};
  data.requestMappingTemplate=`#if(!$util.isNull($ctx.stash.${QUOTE_DELETE_STASH}))\n#return($ctx.stash.${QUOTE_DELETE_STASH})\n#end\n${template}`;
  data.requestMappingTemplateS3Location=undefined;
}
