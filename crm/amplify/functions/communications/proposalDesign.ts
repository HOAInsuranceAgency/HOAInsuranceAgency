import { proposalTable } from './proposalTables';
import {quotePropertyScheduleChecks} from './quotePropertySchedule';
import { readWorkflowSettings } from './salesWorkflowSettings';
import { SALES_WORKFLOW_SETTINGS_KEY } from '../../../../shared/salesWorkflowSettings';
import { loadOptionalProposalQuotes, resolveProposalInformation } from './proposalPreparation';
import {loadProposalComparison} from './proposalComparison';
import { randomUUID } from 'node:crypto';
import { currentProposalDraft, assignedProposalContact, assertProposalContactCurrent, DEFAULT_PROPOSAL_TEMPLATE, resolveProposalContact, parseProposalCustomization, parseProposalTemplate, type ProposalCustomization, type ProposalTemplate } from '../../../../shared/proposalDesign';
import type { LeadWorkflow } from '../../../../shared/leadWorkflow';
import { get, row, put, commit, check, absent, audit } from './store';
import { dataClient } from './data';
import { readCompleteModels } from './completeReads';
import { deliveryAccount, deliveryId, deliverySourceChecks } from './businessDeliverySources';
import { createBusinessProposalPdf } from './businessProposalPdf';
const TEMPLATE_KEY='proposal-template:published';
export async function proposalTemplateOperation(operation:string,input:Record<string,unknown>,actor:string,admin:boolean) {
  if(!admin)throw new Error('Only administrators can publish proposal templates.');
  const previous=await get<{template:ProposalTemplate}>(TEMPLATE_KEY);
  if(operation==='proposalTemplate')return {template:previous?.data.template ?? DEFAULT_PROPOSAL_TEMPLATE,version:previous?.version ?? 0};
  if(operation!=='publishProposalTemplate' || input.version!==(previous?.version ?? 0))throw new Error('The template changed. Refresh before publishing.');
  const template=parseProposalTemplate(input.template), next=row('PROPOSAL_TEMPLATE',TEMPLATE_KEY,{template,actor},{previous});
  await commit([put(next,previous),put(row('PROPOSAL_TEMPLATE_VERSION',`proposal-template-version:${next.version}`,{template,actor,publishedAt:next.updatedAt}))]);
  return {template,version:next.version};
}
export async function readProposalDesign(accountId:string,optionId:string) {
  deliveryId(accountId,'account');deliveryId(optionId,'option');
  const [templateRow,customRow,workflow]=await Promise.all([get<{template:ProposalTemplate}>(TEMPLATE_KEY),get<{customization:ProposalCustomization}>(`proposal-design:${accountId}:${optionId}`),get<LeadWorkflow>(`workflow:${accountId}`)]);
  const template=templateRow?.data.template ?? DEFAULT_PROPOSAL_TEMPLATE;
  let contactProfile:{id:string;updatedAt?:string}|undefined;
  let contact=assignedProposalContact();
  if(workflow?.data.salespersonId){
    const client=await dataClient();
    const profiles=await readCompleteModels(nextToken=>client.models.UserProfile.listUserProfileByUserId({userId:workflow.data.salespersonId!},{nextToken,limit:100}), 'team','Could not load the assigned representative');
    if(profiles.length===1){
      contactProfile=profiles[0];
      contact=assignedProposalContact({name:[profiles[0].firstName,profiles[0].lastName].filter(Boolean).join(' '),email:profiles[0].email});
    }
  }
  const draft=currentProposalDraft(template,customRow?.data.customization);
  const design={template,templateVersion:templateRow?.version ?? 0,...draft,version:customRow?.version ?? 0,contact:resolveProposalContact(draft.customization,contact),defaultContact:contact};
  return {design,templateRow,customRow,workflow,contactProfile};
}
export async function proposalDesignOperation(operation:string,input:Record<string,unknown>,actor:string) {
  const accountId=deliveryId(input.accountId,'account'),optionId=deliveryId(input.optionId,'package');
  await deliveryAccount(accountId);
  const state=await readProposalDesign(accountId,optionId);
  const {design,templateRow,customRow}=state;
  if(operation==='proposalDesign')return {design};
  if(input.templateVersion!==design.templateVersion || input.version!==design.version)throw new Error('Proposal settings changed. Refresh before saving or previewing.');
  assertProposalContactCurrent(input.reviewedContact,design);
  if(operation==='saveProposalDesign'){
    const customization=parseProposalCustomization(input.customization,design.template);
    const next=row('PROPOSAL_DESIGN',`proposal-design:${accountId}:${optionId}`,{customization},{accountId,previous:customRow});
    await commit([put(next,customRow),templateRow?check(templateRow):absent(TEMPLATE_KEY),...contactChecks(accountId,state),audit(accountId,actor,'Updated proposal sections',{optionId,templateVersion:design.templateVersion,contactOverride:customization.contactOverride ? {email:customization.contactOverride.email,reason:customization.contactOverride.reason} : null})]);
    return {design:{...design,customization,contentTemplateUnavailable:false,contact:resolveProposalContact(customization,design.defaultContact),version:next.version}};
  }
  if(operation!=='previewProposalPdf')throw new Error('Unknown proposal action.');
  parseProposalCustomization(design.customization,design.template);
  const {source,alternatives}=await loadProposalComparison(accountId,optionId,input.alternativeOptionIds);
  const prepared=await resolveProposalInformation(source,design.customization.preparation,alternatives.map(a=>a.id));
  const optional=await loadOptionalProposalQuotes(source,design.customization.preparation?.optionalQuoteIds);
  const mappingChecks=await quotePropertyScheduleChecks(accountId,[...source.quotes,...optional.optionalQuotes],prepared.checks);
  const calendar=await readWorkflowSettings();
  const reference=`HOA-${randomUUID().slice(0,8).toUpperCase()}`;
  const pdf=await createBusinessProposalPdf({account:source.account,packageName:source.packageName!,requiredLines:source.requiredLines,quotes:source.quotes,alternatives,optionalQuotes:optional.optionalQuotes,information:prepared.information,timezone:calendar.settings.timezone,reference,preparedAt:new Date().toISOString(),design});
  await commit([calendar.saved?check(calendar.saved):absent(SALES_WORKFLOW_SETTINGS_KEY),...deliverySourceChecks(source),...prepared.checks,...optional.checks,...mappingChecks,...proposalDesignChecks(accountId,optionId,state)]);
  return {filename:pdf.filename,base64:Buffer.from(pdf.bytes).toString('base64'),reference};
}

export function proposalDesignChecks(accountId:string,optionId:string,state:Awaited<ReturnType<typeof readProposalDesign>>) {
  return [state.templateRow?check(state.templateRow):absent(TEMPLATE_KEY),state.customRow?check(state.customRow):absent(`proposal-design:${accountId}:${optionId}`),...contactChecks(accountId,state)];
}

function contactChecks(accountId:string,state:Awaited<ReturnType<typeof readProposalDesign>>) {
  return [state.workflow?check(state.workflow):absent(`workflow:${accountId}`),...(state.contactProfile?[{ConditionCheck:{TableName:proposalTable('UserProfile'),Key:{id:state.contactProfile.id},ConditionExpression:'updatedAt = :at',ExpressionAttributeValues:{':at':state.contactProfile.updatedAt}}}]:[])];
}
