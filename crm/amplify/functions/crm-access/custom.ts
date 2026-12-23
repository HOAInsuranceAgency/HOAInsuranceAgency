import { communicationOperationMode } from '../../../../shared/apiOperations';
import { isIndividualThread, sidebarLinkKey } from '../../../../shared/frontLead';
import { DIRECTORY_READS } from '../../../../shared/relationships';
import { AccountAccess } from "./access";
import { AccessDenied, id, type RecordData } from "./policy";
import { object } from '../api-input';
import { retiredTaskOperation } from "../../../../shared/retiredTaskOperations";
const adminCommunication = new Set(["proposalTemplate", "publishProposalTemplate", "salesWorkflowSettings", "salesWorkflowReminderPreview", "salesWorkflowReminderStatus", "saveSalesWorkflowSettings", "salespersonAccessSettings", "saveSalespersonAccessSettings", "dashboardOpenQuotesPage", "dashboardBoundPoliciesPage", "dashboardQuotesPage", "dashboardQuoteStates", "dashboardInvoiceAnchors", "dashboardAssignments", "dashboardInterestPage", "dashboardPolicyAnchors", "dashboardLeadPlansPage", "settings", "teamSettings", "prepareLeadDeletion", "setResponsibilities", "saveEligibility", "saveSettings", "restartReconciliation", "restartConversationHistory", "validateConnection", "activate", "reviewOperation", "backfill"]);
const accountOperations = new Set(["packageProgress", "handoffResources", "paperProposalContext", "preparePaperProposal", "verifyPaperProposal", "policyHandoffs", "updatePolicyHandoff", "bindingWorkflow", "bindingEvidenceDocument", "recordBindingRequest", "recordCarrierConfirmation", "proposalAcceptance", "proposalAcceptanceHistory", "proposalAcceptanceDocument", "sendProposalInvitation", "publishProposalAcceptance", "revokeProposalAcceptance", "proposalDesign", "saveProposalDesign", "previewProposalPdf", "quoteExtractionSource", "quoteExtractionHistory", "quoteExtraction", "confirmQuoteExtraction", "carrierWork", "updateCarrierWork", "documentUploadLink", "renewDocumentUploadLink", "leadProgress", "saveLeadProgress", "context", "accountSummary", "saveCommercial", "saveLeadSnooze", "prepareBusinessDraft", "initializeLead", "reopenLead", "setLeadDisposition", "cancelAi", "linkConversation", "linkActivity", "archive", "addNote"]);
const deliveryOperations = new Set(['businessDeliveryContext', 'previewBusinessDelivery', 'prepareBusinessDraft', 'historyBusinessDeliveries', 'reconcileBusinessDraft']);
async function filterAccountItems(access: AccountAccess, input: unknown) {
  const items = Array.isArray(input) ? input : [];
  await access.prefetchAccounts(items.map(value => id(object(value).accountId)));
  const permitted = await Promise.all(items.map(async value => await access.canAccount(id(object(value).accountId)) ? value : undefined));
  return permitted.filter(Boolean);
}
async function communicationAccount(access: AccountAccess, key: string, expected?: string) {
  const record = await access.get("Communication", key);
  const accountId = id(record?.accountId) || id(object(record?.data).accountId);
  await access.requireAccount(accountId);
  if (expected && expected !== accountId) throw new AccessDenied();
  return accountId;
}
export async function authorizeCustom(access: AccountAccess, field: string, args: RecordData) {
  if (field === 'communicationRead' || field === 'communicationWrite') {
    const operation = id(args.readOperation ?? args.operation);
    const mode = communicationOperationMode(operation);
    if (mode && mode !== (field === 'communicationRead' ? 'read' : 'write')) throw new AccessDenied();
    if (retiredTaskOperation(operation, object(args.input))) throw new AccessDenied();
  }
  // Write capability is independent of read visibility. Unknown cross-account
  // mutations remain denied, even when a future operation is added below.
  if (!access.admin) {
    const input = object(args.input), op = id(args.operation ?? args.readOperation);
    if (field === 'communicationWrite' && op !== 'createLead') {
      const accounts = new Set<string>();
      if (id(input.accountId)) accounts.add(id(input.accountId));
      if (input.quoteId) {
        const quote = await access.get('Quote',id(input.quoteId));
        if (quote?.accountId) accounts.add(id(quote.accountId));
      }
      const communicationIds = [input.communicationId, ...(['reviewIssue','refreshSeen','recordCallOutcome','linkActivity'].includes(op) ? [input.id] : [])];
      if (input.conversationId && input.conversationId !== 'NEW') communicationIds.push(sidebarLinkKey(access.actor, id(input.conversationId)));
      for (const key of communicationIds.filter(Boolean)) {
        const row = await access.get('Communication', id(key));
        const accountId = id(row?.accountId) || id(object(row?.data).accountId);
        if (accountId) accounts.add(accountId);
      }
      for (const accountId of accounts) {
        await access.requireCapability(accountId,
          ['addNote','saveAttachment'].includes(op) ? 'collaborate' :
          ['updatePolicyHandoff','saveProposalDesign','previewProposalPdf','confirmQuoteExtraction','updateCarrierWork','renewDocumentUploadLink','saveLeadProgress','saveCommercial','relationshipLink','relationshipEnd','relationshipChangeManagement'].includes(op) ? 'edit' :
          ['previewBusinessDelivery','prepareBusinessDraft','reconcileBusinessDraft','publishProposalAcceptance','revokeProposalAcceptance','sendProposalInvitation','preparePaperProposal'].includes(op) ? 'send' :
          ['authorizeBind','recordBindingRequest','recordCarrierConfirmation'].includes(op) ? 'bind' : 'restricted');
        if (op === 'addNote' && input.publishToFront === true) await access.requireCapability(accountId,'send');
      }
    }
    if (field === 'bindCommissionPolicy') await access.requireRecordCapability('Quote', id(input.quoteId), 'bind');
    if (['sendInvoice','voidInvoice'].includes(field)) await access.requireRecordCapability('Invoice', id(args.invoiceId), 'invoice');
    if (field === 'brokerFeeAction' && !['saveJurisdiction','status','packageList'].includes(String(input.op))) {
      if (input.invoiceId) await access.requireRecordCapability('Invoice', id(input.invoiceId), 'restricted');
      else await access.requireCapability(id(input.accountId), 'restricted');
    }
    if (['startLeadExtraction','suggestFormFields','startHoneycombSubmission'].includes(field)) await access.requireCapability(id(args.accountId), 'edit');
    const protectedModel = ({resolveHoneycombSubmission:['HoneycombSubmission','id'],servicePfLoan:['PfLoan','loanId']} as Record<string,string[]>)[field];
    if (protectedModel) await access.requireRecordCapability(protectedModel[0],id(args[protectedModel[1]]),'restricted');
  }
  if (field === "brokerFeeAction") {
    const input = object(args.input);
    if(input.op==='packageReport'){if(!access.admin)throw new AccessDenied();return;}
    if (input.op === "saveJurisdiction") { if (!access.admin) throw new AccessDenied(); return; }
    if (input.op === "confirmInvoicePayment") await access.requireRecord("Invoice", id(input.invoiceId));
    else await access.requireAccount(id(input.accountId));
    return;
  }
  if (field === "commissionOverview") return; // Handler returns only the caller’s own financial records.
  if (field === "carrierPaymentPreview") { await access.requireRecord("Quote", id(args.quoteId)); return; }
  if (field === "bindCommissionPolicy") { await access.requireRecord("Quote", id(object(args.input).quoteId)); return; }
  if (access.admin) return;
  if (["crmAccess", "crmFile", "honeycombSubmissionSettings", "reserveCertificateNumber", "reserveInvoiceNumber"].includes(field)) return;
  if (["startLeadExtraction", "suggestFormFields", "startHoneycombSubmission"].includes(field)) {
    await access.requireAccount(id(args.accountId));
    if (args.sourceEstimateId) {
      const estimate = await access.requireRecord("HoneycombEstimate", id(args.sourceEstimateId));
      if (estimate.accountId !== args.accountId) throw new AccessDenied();
    }
    return;
  }
  const model = ({ resolveHoneycombSubmission: ["HoneycombSubmission", "id"], sendInvoice: ["Invoice", "invoiceId"], voidInvoice: ["Invoice", "invoiceId"], servicePfLoan: ["PfLoan", "loanId"] } as Record<string, string[]>)[field];
  if (model) {
    const record = await access.requireRecord(model[0], id(args[model[1]]));
    for (const [key, target] of Object.entries({ policyId: "Policy", noticeId: "PfNotice", boardResolutionDocumentId: "Document" })) if (args[key]) {
      const related = await access.requireRecord(target, id(args[key]));
      if (await access.root(target, related) !== await access.root(model[0], record)) throw new AccessDenied();
    }
    return;
  }
  if (!["communicationRead", "communicationWrite"].includes(field)) throw new AccessDenied();
  const op = id(args.readOperation ?? args.operation), input = object(args.input);
  // Duplicate matching and review decisions are authorized per operation, role and account in the handler.
  if (field === 'communicationWrite' && op === 'duplicateReview') return;
  if ((field === 'communicationRead' && op === 'accountViews') || (field === 'communicationWrite' && op === 'saveAccountViews')) return; // Preferences use the verified caller identity and role.
  if (field === 'communicationRead' && op === 'accountPermissions') { await access.requireAccount(id(input.accountId)); return; }
  if (op === 'proposalFormData') {
    if (field !== 'communicationRead') throw new AccessDenied();
    await access.requireAccount(id(input.accountId)); return;
  }
  if (adminCommunication.has(op) || op === 'frontHandoffQueue') throw new AccessDenied();
  if (field === "communicationRead" && DIRECTORY_READS.has(op)) return;
  // Relationship handlers authorize again and bind mutations to current assignment.
  if (field === "communicationRead" && op === "relationshipContext") { await access.requireAccount(id(input.accountId)); return; }
  if (field === "communicationWrite" && ["relationshipSaveParty", "relationshipSaveAffiliation"].includes(op)) return;
  if (field === "communicationWrite" && ["relationshipLink", "relationshipEnd", "relationshipChangeManagement"].includes(op)) { await access.requireAccount(id(input.accountId)); return; }
  if (["team", "smsComposer", "searchAccounts"].includes(op) && field === "communicationRead") return;
  if (op === "work" && field === "communicationRead") {
    if (!["WORKFLOW", "TRIAGE"].includes(id(input.kind))) throw new AccessDenied();
    return; // Returned pages are filtered by current assignment below.
  }
  if (op === "commercialTable") {
    if (!Array.isArray(input.accountIds) || input.accountIds.length > 25) throw new AccessDenied();
    await access.prefetchAccounts(input.accountIds.map(id));
    await Promise.all(input.accountIds.map(key => access.requireAccount(id(key)))); return;
  }
  if (op === "lastContacts") {
    if (!Array.isArray(input.accounts) || input.accounts.length > 10) throw new AccessDenied();
    await access.prefetchAccounts(input.accounts.map(entry => id(object(entry).accountId)));
    await Promise.all(input.accounts.map(entry => access.requireAccount(id(object(entry).accountId)))); return;
  }
  if (op === "createLead") {
    await access.requireSalesperson(id(input.salespersonId) || access.actor);
    const previous = await access.get("Communication", `manual:${access.actor}:${id(input.requestId)}`);
    if (previous) await access.requireAccount(id(object(previous.data).accountId));
    return;
  }
  if (deliveryOperations.has(op)) {
    const expectedField = ['businessDeliveryContext', 'historyBusinessDeliveries'].includes(op) ? 'communicationRead' : 'communicationWrite';
    if (field !== expectedField) throw new AccessDenied();
    const accountId = id(input.accountId);
    await access.requireAccount(accountId);
    await access.requireRecord('Account', accountId);
    const conversationId = id(input.conversationId);
    if (conversationId && conversationId !== 'NEW') await communicationAccount(access, `front-link:${conversationId}`, accountId);
    if (op === 'previewBusinessDelivery') {
      const kind = id(input.kind), recordId = id(input.recordId);
      if (kind === 'PACKAGE') {
        const commercial = await access.get('Communication', `commercial:${accountId}`);
        const plan = object(commercial?.data);
        const option = (Array.isArray(plan.options) ? plan.options : []).map(object).find(value => id(value.id) === recordId);
        if (!option || !Array.isArray(option.quoteIds) || !option.quoteIds.length || option.quoteIds.length > 50) throw new AccessDenied();
        for (const key of option.quoteIds) {
          const quote = await access.requireRecord('Quote', id(key));
          if (await access.root('Quote', quote) !== accountId) throw new AccessDenied();
        }
      } else {
        const model = ({ CERTIFICATE: 'Certificate', DOCUMENT: 'Document' } as Record<string, string>)[kind];
        if (!model) throw new AccessDenied();
        const record = await access.requireRecord(model, recordId);
        if (await access.root(model, record) !== accountId) throw new AccessDenied();
      }
      if (input.documentIds !== undefined) {
        if (!Array.isArray(input.documentIds) || input.documentIds.length > 10) throw new AccessDenied();
        for (const key of input.documentIds) {
          const document = await access.requireRecord('Document', id(key));
          if (document.entityType !== 'ACCOUNT' || document.entityId !== accountId) throw new AccessDenied();
        }
      }
    } else if (op === 'prepareBusinessDraft') {
      const preview = await access.get('Communication', id(input.previewId)), data = object(preview?.data);
      if (preview?.kind !== 'BUSINESS_PREVIEW' || preview.accountId !== accountId || data.actor !== access.actor || object(object(data.preview).selection).accountId !== accountId) throw new AccessDenied();
    } else if (op === 'reconcileBusinessDraft') {
      const attempt = await access.get('Communication', id(input.attemptId)), data = object(attempt?.data);
      if (attempt?.kind !== 'BUSINESS_DELIVERY' || attempt.accountId !== accountId || data.accountId !== accountId || data.actor !== access.actor) throw new AccessDenied();
    }
    return;
  }
  let accountId = id(input.accountId);
  const threadId = id(input.conversationId);
  const sidebarKey = sidebarLinkKey(access.actor, threadId);
  if (isIndividualThread(threadId) && !['context', 'linkConversation', 'frontHandoff', 'updateFrontLead'].includes(op))
    throw new AccessDenied();
  if (op === 'updateFrontLead' || op === 'frontHandoff') {
    if (op === 'frontHandoff' && !['REQUEST', 'CANCEL'].includes(id(input.decision))) throw new AccessDenied();
    await access.requireAccount(accountId);
    await communicationAccount(access, sidebarKey, accountId);
    return;
  }
  if (accountOperations.has(op) && accountId) await access.requireAccount(accountId);
  // A permitted Front thread can be opened before its first CRM link. Never
  // treat an existing, inaccessible link as an empty conversation. The handler
  // verifies the inbox and rechecks the canonical link after any Front merge.
  if ((op === 'context' && !accountId || op === 'linkConversation' && accountId)
    && (/^cnv_[a-z0-9]+$/.test(threadId) || isIndividualThread(threadId))
    && !await access.get('Communication', sidebarKey)) {
    if (op === 'context') return;
    // Keep the usual policy-parent check for a first renewal link.
    if (input.policyId) {
      const policy = await access.requireRecord('Policy', id(input.policyId));
      if (policy.accountId !== accountId) throw new AccessDenied();
    }
    return;
  }
  if (input.conversationId) accountId = await communicationAccount(access, sidebarKey, accountId || undefined);
  if (op === "context" || op === "routeConversation") { if (!accountId) throw new AccessDenied(); return; }
  if (op === "reviewIssue") { await communicationAccount(access, id(input.id), accountId); return; }
  if (["activity", "refreshSeen", "recordCallOutcome", "linkActivity"].includes(op)) {
    await communicationAccount(access, id(input.id), accountId);
    if (input.taskId) await communicationAccount(access, id(input.taskId), accountId);
    return;
  }
  if (op === "saveAttachment") { await communicationAccount(access, id(input.communicationId), accountId); return; }
  if (op === "authorizeBind") { await access.requireRecord("Quote", id(input.quoteId)); return; }
  if (!accountOperations.has(op) || !accountId) throw new AccessDenied();
  if (input.policyId) {
    const policy = await access.requireRecord("Policy", id(input.policyId));
    if (policy.accountId !== accountId) throw new AccessDenied();
  }
  if (op === "prepareBusinessDraft") {
    const target = ({ QUOTE: "Quote", DOCUMENT: "Document", CERTIFICATE: "Certificate" } as Record<string, string>)[id(input.kind)];
    if (!target) throw new AccessDenied();
    const record = await access.requireRecord(target, id(input.recordId));
    if (await access.root(target, record) !== accountId) throw new AccessDenied();
  }
}
export async function filterCustom(access: AccountAccess, field: string, args: RecordData, original: unknown) {
  if (field !== "communicationRead") return original;
  const result = object(original), op = id(args.readOperation);
  if (retiredTaskOperation(op, object(args.input))) throw new AccessDenied();
  if (access.admin) return op === "team" ? { ...result, actorId: access.actor } : original;
  if (op === "searchAccounts") {
    // Candidates come from the stage index, not an authorization index. Keep
    // continuation even when every candidate is no longer assigned to this user.
    if (result.ok !== true) return original;
    if (!Array.isArray(result.items) || result.items.length > 25) throw new AccessDenied();
    const items = result.items.map(value => {
      const item = object(value);
      if (!id(item.id) || typeof item.name !== "string") throw new AccessDenied();
      return { id: id(item.id), name: item.name };
    });
    await access.prefetchAccounts(items.map(item => item.id));
    const permitted = await Promise.all(items.map(async item => await access.canAccount(item.id) ? item : undefined));
    return { ...result, items: permitted.filter(Boolean) };
  }
  if (op === "work") {
    return { ...result, items: await filterAccountItems(access, result.items) };
  }
  if (op === "team" || op === "context") {
    const allowed = await access.salespeople();
    const accountId = id(object(result.workflow).accountId);
    const team = await Promise.all((Array.isArray(result.team) ? result.team : []).map(async value => {
      const member = object(value), userId = id(member.userId);
      return { ...member, salesperson: member.salesperson === true && allowed.has(userId),
        ...(accountId && result.frontContext ? { handoffEligible: member.salesperson === true && member.enabled === true && member.available === true } : {}),
        ...(accountId ? { canAccessAccount: await new AccountAccess({ sub: userId }, (model, key) => access.get(model, key)).canAccount(accountId) } : {}) };
    }));
    return { ...result, actorId: access.actor, team };
  }
  return original;
}
