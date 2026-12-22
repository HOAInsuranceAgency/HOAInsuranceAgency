import { AccountAccess } from '../crm-access/access';
import { policyAllows } from '../../../../shared/salespersonAccess';
import { DEFAULT_SALESPERSON_ACCESS, SALESPERSON_ACCESS_KEY, parseSalespersonAccess } from '../../../../shared/salespersonAccess';
import { accountPath } from '../../../../shared/crmRoutes';
import { agencyDay } from '../../../../shared/agencyTime';
import { assertPreviewRead } from "../migration-readonly";
import { apiFailure, decodeAwsJson, isRecord } from '../../../../shared/apiResponse';
import { communicationOperationMode } from '../../../../shared/apiOperations';
import { currentContacts } from "../../../../shared/contacts";
import { RELATIONSHIP_READS, RELATIONSHIP_WRITES, relationshipOperation } from "./relationships";
import { receivesNewLeads, salespersonEligibility, salespersonWorkflow } from "../../../../shared/salespersonOwnership";
import { retiredTaskOperation } from "../../../../shared/retiredTaskOperations";
import { tasksRemoved, currentCommunicationIssues } from "./retiredTasks";
import { isLeadSource } from "../../../../shared/leadSource";
import { accountPropertyType, normalizePropertyType } from "../../../../shared/propertyType";
import { restartHistory, type HistoryJob } from "./history";
import { conversationLinkWrites, sidebarThread } from "./conversationLink";
import { isIndividualThread, sidebarLinkKey } from "../../../../shared/frontLead";
import { frontAccountRows, frontCreation, updateFrontLead } from "./frontLead";
import { frontHandoff, frontHandoffQueue, readFrontHandoff } from "./frontHandoff";
import { reviewOperation, recordCallOutcome, linkActivity } from "./review";
import { archiveAllowed } from "./cleanup";
import { randomUUID } from "node:crypto";
import type { AppSyncIdentityCognito } from "aws-lambda";
import type { Communication, IntegrationConfig, LeadWorkflow, TeamEligibility } from "../../../../shared/leadWorkflow";
import { normalizePhone } from "../../../../shared/leadWorkflow";
import { absent, batchGet, get, row, query, save, put, commit, audit, conflict, check, hash, canonical } from "./store";
import { authorizedQuoteTerms } from "../../../../shared/quoteAuthorization";
import { validCalendarDate } from "../../../../shared/renewalPolicy";
import { config, credentials, saveCredentials, saveConfig, type Credentials } from "./config";
import { dataClient } from "./data";
import { accountRows, defaultWorkflow, ensureWorkflow, expected, validRole, setResponsibilities, team, enabledUser, hasProducerRole } from "./workflow";
import { permittedConversation, verifySmsChannel } from "./providers";
import { operationRow } from "./outbox";
import { connectionChecks, activationChecks } from "./setup";
import { enqueueOperation } from "./operations";
import { modelPut } from "../lead-intake/handler";
import type { ConversationLink } from "./events";
import { activeRole, isActiveAdmin, type RoleRequest } from "../crm-access/active-role";
import { readLeadSnooze, saveLeadSnooze } from "./snooze";
import { currentTeamRoles } from "./teamAvailability";
import { activeTeamUserCheck } from "../crm-access/user-status";
import { readCompleteModels } from './completeReads';

type Input = Record<string, unknown>;
function object(value: unknown): Input {
  const parsed = decodeAwsJson(value);
  if (parsed == null) return {};
  if (!isRecord(parsed)) throw new Error("Invalid request");
  return parsed;
}
const text = (input: Input, key: string, max = 500) => typeof input[key] === "string" ? (input[key] as string).trim().slice(0, max) : "";
function version(input: Input) { if (!Number.isInteger(input.version)) throw new Error("Refresh this record before saving"); return Number(input.version); }
async function roster() {
  const client = await dataClient(), eligibility = await team();
  const profiles = await readCompleteModels(nextToken => client.models.UserProfile.list({ nextToken, limit: 100 }),
    'team', 'Could not load teammates');
  const { available, producers } = await currentTeamRoles(profiles.map(p => p.userId));
  return profiles.map(p => {
    const saved = eligibility.find(t => t.userId === p.userId), producer = producers.has(p.userId);
    return { ...saved, userId: p.userId, name: `${p.firstName} ${p.lastName}`, email: p.email, version: saved?.version ?? 0,
      enabled: available.has(p.userId), salesperson: producer, receiveNewLeads: receivesNewLeads(saved, producer), available: available.has(p.userId) };
  });
}
function safeCommunication(data: Communication): Communication {
  return { ...data, text: data.text?.replace(/([?&](?:t|token|uploadToken)=)[^\s&<>]+/gi, "$1[protected]") };
}
export const handler = async (event: { arguments: { operation?: string; readOperation?: string; input?: unknown }; identity?: AppSyncIdentityCognito; request?: RoleRequest }) => {
  try {
    const previewReads = new Set(["carrierWork", "accountPermissions", "salespersonAccessSettings", "leadProgress", "searchAccounts", "dashboardOpenQuotesPage", "dashboardBoundPoliciesPage", "dashboardQuotesPage", "dashboardQuoteStates", "dashboardInvoiceAnchors", "dashboardAssignments", "dashboardInterestPage", "dashboardPolicyAnchors", "dashboardLeadPlansPage", "commercialTable", "lastContacts", "accountSummary", "activity", "team", "teamSettings"]);
    assertPreviewRead(!!event.arguments.readOperation && previewReads.has(event.arguments.readOperation));
    const actor = event.identity?.sub;
    if (!actor) throw new Error("Sign in to the CRM to continue");
    const identity = { sub: actor, groups: event.identity?.groups ?? undefined, claims: event.identity?.claims };
    const admin = isActiveAdmin(event.identity, event.request);
    const input = object(event.arguments.input), op = event.arguments.readOperation ?? event.arguments.operation;
    const transport = communicationOperationMode(op);
    if (transport && transport !== (event.arguments.readOperation ? 'read' : 'write')) throw new Error('This operation uses a different API transport.');
    if (op === 'duplicateReview') {
      const { duplicateOperation } = await import('./duplicates');
      return { ok: true, result: await duplicateOperation(identity, event.request, input) };
    }
    if (retiredTaskOperation(op ?? "", input)) tasksRemoved();
    if ((event.arguments.readOperation ? RELATIONSHIP_READS : RELATIONSHIP_WRITES).has(op ?? "")) {
      return { ok: true, ...await relationshipOperation(op!, input, { sub: actor, groups: event.identity?.groups ?? undefined, claims: event.identity?.claims }, event.request) };
    }
    const requireAdmin = () => { if (!admin) throw new Error("Only an admin can change integration or team settings"); };
    if (op === 'salespersonAccessSettings' || op === 'saveSalespersonAccessSettings') {
      requireAdmin();
      const previous = await get(SALESPERSON_ACCESS_KEY);
      if (op === 'salespersonAccessSettings') return { ok: true, policy: previous ? parseSalespersonAccess(previous.data.policy) : DEFAULT_SALESPERSON_ACCESS, version: previous?.version ?? 0, updatedAt: previous?.updatedAt, updatedBy: previous?.data.updatedBy };
      const policy = parseSalespersonAccess(input.policy);
      if (version(input) !== (previous?.version ?? 0)) throw new Error('Access settings changed. Reload them before saving.');
      const next = row('ACCESS_SETTINGS', SALESPERSON_ACCESS_KEY, { policy, updatedBy: actor }, { previous });
      await commit([put(next, previous), put(row('ACCESS_SETTINGS_AUDIT', `access-settings-audit:${randomUUID()}`, { actor, before: previous?.data.policy ?? DEFAULT_SALESPERSON_ACCESS, after: policy }))]);
      return { ok: true, policy, version: next.version, updatedAt: next.updatedAt, updatedBy: actor };
    }
    if (op === 'quoteExtractionSource') return {ok:true,...await (await import('./quoteExtractionHistory')).quoteExtractionSource(input)};
    if (op === 'quoteExtractionHistory') return {ok:true,...await (await import('./quoteExtractionHistory')).quoteExtractionHistory(input)};
    if (op === 'quoteExtraction' || op === 'confirmQuoteExtraction') return {ok:true,...await (await import('./quoteExtraction')).quoteExtractionOperation(op,input,actor)};
    if (op === 'carrierWork' || op === 'updateCarrierWork') {
      return { ok: true, ...await (await import('./carrierWork')).carrierWorkOperation(op, input, actor) };
    }
    if (op === 'accountViews' || op === 'saveAccountViews') {
      return { ok: true, ...await (await import('./accountViews')).accountViewsOperation(op,input,actor,activeRole(event.identity,event.request) ?? 'NONE',admin) };
    }
    if (op === 'documentUploadLink' || op === 'renewDocumentUploadLink') {
      const { documentUploadLinkOperation } = await import('./documentUploadLink');
      return { ok: true, ...await documentUploadLinkOperation(op, input, actor) };
    }
    if (op === 'accountPermissions') {
      const accountId = text(input, 'accountId');
      const access = new AccountAccess(identity, async (model, key) => {
        if (model === 'Communication') return get(key);
        if (model === 'Account') {
          const result = await (await dataClient()).models.Account.get({ id: key });
          if (result.errors?.length) throw new Error('Could not load account permissions.');
          return result.data ?? undefined;
        }
        return undefined;
      }, event.request);
      await access.requireAccount(accountId);
      const assigned = admin || await access.ownsAccount(accountId), policy = await access.accessPolicy();
      return { ok: true, assigned, level: assigned ? 'OWN' : policy.level,
        ...Object.fromEntries((['edit','collaborate','send','invoice','bind'] as const).map(key => [key, assigned || policyAllows(policy,key)])) };
    }
    if (event.arguments.readOperation) {
      if (op === 'leadProgress') {
        const accountId = text(input, 'accountId');
        const workflow = await get<LeadWorkflow>(`workflow:${accountId}`);
        return { ok: true, workflow: workflow ? { ...salespersonWorkflow(workflow.data), version: workflow.version } : null, snooze: await readLeadSnooze(accountId) };
      }
      if (op === 'businessDeliveryContext') return { ok: true, context: await (await import('./businessDelivery')).businessDeliveryContext({ accountId: text(input, 'accountId') }, actor, { admin, identity, request: event.request }) };
      if (op === 'historyBusinessDeliveries') return { ok: true, ...await (await import('./businessDelivery')).historyBusinessDeliveries(input as unknown as Parameters<typeof import('./businessDelivery').historyBusinessDeliveries>[0], actor, { admin, identity, request: event.request }) };
      if (op === "searchAccounts") return { ok: true, ...await (await import("./accountSearch")).searchAccounts(input, { actor, role: activeRole(event.identity, event.request) }) };
      if (op === 'dashboardOpenQuotesPage') { requireAdmin(); return { ok: true, ...await (await import('./dashboardLeadQueries')).dashboardOpenQuotesPage(input) }; }
      if (op === 'dashboardBoundPoliciesPage') { requireAdmin(); return { ok: true, ...await (await import('./dashboardLeadQueries')).dashboardBoundPoliciesPage(input) }; }
      if (op === 'dashboardQuotesPage') { requireAdmin(); return { ok: true, ...await (await import('./dashboardLeadQueries')).dashboardQuotesPage(input) }; }
      if (op === 'dashboardQuoteStates') { requireAdmin(); return { ok: true, ...await (await import('./dashboardLeadQueries')).dashboardQuoteStates(input) }; }
      if (op === 'dashboardInvoiceAnchors') { requireAdmin(); return { ok: true, ...await (await import('./dashboardFinanceRead')).dashboardInvoiceAnchors(input) }; }
      if (op === 'dashboardAssignments') { requireAdmin(); return { ok: true, ...await (await import('./dashboardAssignments')).dashboardAssignments(input) }; }
      if (op === 'dashboardInterestPage') { requireAdmin(); return { ok: true, ...await (await import('./dashboardFinanceRead')).dashboardInterestPage(input) }; }
      if (op === 'dashboardPolicyAnchors') { requireAdmin(); return { ok: true, ...await (await import('./dashboardFinanceRead')).dashboardPolicyAnchors(input) }; }
      if (op === 'dashboardLeadPlansPage') { requireAdmin(); return { ok: true, ...await (await import('./dashboardLeadRead')).dashboardLeadPlansPage(input) }; }
      if (op === "commercialTable") return { ok: true, items: await (await import("./commercial")).commercialTable(input.accountIds, input.snoozeAccountIds) };
      if (op === "lastContacts") {
        const accounts = input.accounts;
        if (!Array.isArray(accounts) || accounts.length > 10) throw new Error("Choose up to 10 leads at a time");
        const { lastContactPage } = await import("./lastContact");
        const items = [];
        // Keep provider-free history reads bounded and below table bursts.
        for (const raw of accounts) {
          const entry = object(raw), id = text(entry, "accountId", 100);
          if (!/^[a-zA-Z0-9_-]{1,100}$/.test(id)) throw new Error("Choose a valid lead");
          items.push(await lastContactPage(id, text(entry, "nextToken", 4000) || undefined));
        }
        return { ok: true, items };
      }
      if (op === "frontHandoffQueue") {
        requireAdmin();
        const page = await frontHandoffQueue(text(input, 'nextToken', 4000) || undefined);
        if (page.items.some(row => row.review)) {
          const names = new Map((await roster()).map(user => [user.userId, user.name]));
          for (const row of page.items) if (row.review) {
            row.review.from = names.get(row.review.from) || 'Previous salesperson';
            row.review.to = names.get(row.review.to) || 'Unavailable salesperson';
          }
        }
        return { ok: true, ...page };
      }
      if (op === "accountSummary") {
        const id = text(input, "accountId"), client = await dataClient(), account = await client.models.Account.get({ id });
        if (account.errors?.length || !account.data) throw new Error("Could not load this account");
        const [contacts, quotes, documents] = await Promise.all([
          frontAccountRows('Contact', id), frontAccountRows('Quote', id),
          client.models.Document.listDocumentByEntityId({ entityId: id }, { limit: 25 }),
        ]);
        if (documents.errors?.length) throw new Error("Could not load account context");
        return { ok: true, summary: { name: account.data.name, source: account.data.source, leadSource: account.data.leadSource, notes: account.data.notes, currentPolicyExpiration: account.data.currentPolicyExpiration,
          type: account.data.type, updatedAt: account.data.updatedAt, address: account.data.address,
          city: account.data.city, state: account.data.state, zip: account.data.zip, unitCount: account.data.unitCount,
          moreDocuments: !!documents.nextToken, moreQuotes: quotes.more, moreContacts: contacts.more,
          contacts: currentContacts(contacts.data).map(c => ({ id: c.id, name: c.name, email: c.email, phone: c.phone })),
          quotes: quotes.data.map(q => ({ id: q.id, status: q.status, lines: q.lines })),
          documents: documents.data.filter(d => d.entityType === 'ACCOUNT' && d.entityId === id)
            .map(d => ({ id: d.id, name: d.name, status: d.ocrStatus, category: d.category })),
          more: contacts.more || quotes.more || !!documents.nextToken, url: `${process.env.CRM_BASE_URL}${accountPath(id)}` } };
      }
      if (op === "activity") { const r = await get<Communication>(text(input, "id")); if (!r || r.kind !== "COMMUNICATION") throw new Error("Communication not found"); return { ok: true, communication: safeCommunication({ ...r.data, version: r.version }) }; }
      if (op === "smsComposer") { const c = await config(); if (!c.frontSmsChannelId || !c.activatedAt || c.paused) throw new Error("Activate the shared-line text channel first"); await verifySmsChannel(); return { ok: true, channelId: c.frontSmsChannelId, sender: c.sharedSmsNumber }; }
      if (op === "team") return { ok: true, team: await roster() };
      if (op === "teamSettings") {
        requireAdmin();
        if (!Array.isArray(input.userIds) || input.userIds.length > 20 || input.userIds.some(id => typeof id !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(id))) {
          throw new Error("Choose up to 20 valid team members at a time");
        }
        // The paged team roster already supplies current roles, access and
        // profile details. Read only its saved preferences and connections.
        const ids = [...new Set(input.userIds as string[])];
        const settings = await batchGet<TeamEligibility>(ids.map(id => `eligibility:${id}`));
        return { ok: true, team: ids.flatMap(id => {
          const saved = settings.get(`eligibility:${id}`);
          return saved?.kind === "ELIGIBILITY" && saved.data.userId === id
            ? [{ ...salespersonEligibility(saved.data), version: saved.version }] : [];
        }) };
      }
      if (op === "settings") {
        requireAdmin(); const keys = await credentials();
        const recovery = Object.fromEntries(await Promise.all(["front", "dialpad"].map(async provider => {
          const cursor = await get(`cursor:${provider}`);
          return [provider, { version: cursor?.version ?? 0, checkedAt: cursor?.data.checkedAt, restartedAt: cursor?.data.restartedAt }];
        })));
        return { ok: true, recovery, config: await config(), webhookUrl: process.env.COMMUNICATION_WEBHOOK_URL, alertTopicArn: process.env.COMMUNICATION_ALERT_TOPIC, sidebarUrl: `${process.env.CRM_BASE_URL}/front-sidebar`, health: (await get("health:worker"))?.data, credentialStatus: Object.fromEntries(Object.entries(keys).filter(([k]) => k !== "installationKey").map(([k,v]) => [k, !!v])) };
      }
      if (op === "context") {
        let accountId = text(input, "accountId");
        let frontContext: import("../../../../shared/leadWorkflow").WorkflowContext["frontContext"] | undefined;
        const conversationId = text(input, "conversationId");
        if (conversationId) {
          const conversation = await sidebarThread(conversationId);
          const link = await get<ConversationLink>(sidebarLinkKey(actor, conversation.id));
          accountId = link?.data.accountId ?? "";
          frontContext = { conversationId: conversation.id, assigneeId: conversation.assignee?.id,
            routing: link?.data.routing, purpose: link?.data.purpose, context: link?.data.context, policyId: link?.data.policyId };
        }
        if (!accountId) return { ok: true, workflow: null, tasks: [], communications: [], issues: [], team: await roster() };
        const [wf, communications, issues, members, settings, health, monitor, syncGap, handoff, { account, snooze }] = await Promise.all([
          get<LeadWorkflow>(`workflow:${accountId}`),
          query<Communication>("account", accountId, text(input, "nextToken") || undefined, 50, "COMMUNICATION#"),
          accountRows<{ message: string; at: string; resolved?: boolean; sourceId?: string }>(accountId, "ISSUE"), roster(), config(),
          get("health:worker"), get("health:monitor"), get("issue:sync-gap"),
          conversationId ? readFrontHandoff(accountId) : undefined,
          (async () => {
            const result = await (await dataClient()).models.Account.get({ id: accountId });
            if (result.errors?.length || !result.data) throw new Error("Could not load this account");
            return { account: result.data, snooze: result.data.stage === "LEAD" ? await readLeadSnooze(accountId) : undefined };
          })(),
        ]);
        if (frontContext && !admin) {
          // The canonical link can differ from the id checked by the API guard.
          // Recheck the actual target using the same CRM visibility policy.
          const access = new AccountAccess(identity, async (model, key) => {
            if (model === 'Account' && key === accountId) return account;
            if (model === 'Communication') return key === 'workflow:' + accountId ? wf : get(key);
            return undefined;
          }, event.request);
          const assigned = wf?.data.salespersonId === actor;
          if ((!assigned && isIndividualThread(frontContext.conversationId)) || !await access.canAccount(accountId)) {
            throw new Error("This record is not available to your account. Contact an administrator if it needs to be assigned to you.");
          }
          if (!assigned) {
            const policy = await access.accessPolicy();
            frontContext.sharedAccess = { collaborate: policyAllows(policy, 'collaborate'), send: policy.send };
          }
        }
        const recent = (value: unknown, maxAge: number) => {
          const age = typeof value === "string" ? Date.now() - Date.parse(value) : NaN;
          return age >= 0 && age <= maxAge;
        };
        const issueVisibility = await currentCommunicationIssues(issues, batchGet);
        const trackingHealthy = !!settings.activatedAt && !settings.paused
          && health?.data.lagging === false && recent(health.data.at, 300_000)
          && Array.isArray(monitor?.data.errors) && monitor.data.errors.length === 0 && recent(monitor.data.at, 600_000)
          && (!syncGap || syncGap.data.resolved === true);
        return { ok: true, actorId: actor, trackingHealthy, frontContext, ...(account.stage === "LEAD" ? { snooze } : {}), workflow: wf ? { ...salespersonWorkflow(wf.data), version: wf.version } : null,
          ...(handoff && !frontContext?.sharedAccess && account.stage === 'LEAD' ? { frontHandoff: handoff } : {}),
          tasks: [], communications: communications.items.filter(r => r.data.status !== "DRAFT").map(r => safeCommunication({ ...r.data, version: r.version })),
          communicationNextToken: communications.nextToken, issues: issues.filter((_, i) => issueVisibility[i]).map(r => ({ id: r.id, ...r.data })), team: members };
      }
      if (op === "work") {
        const kind = text(input, "kind") || "TASK";
        if (!["WORKFLOW", "ISSUE", "TRIAGE", "OPERATION", "EVENT"].includes(kind)) throw new Error("Unknown work view");
        if (["ISSUE", "OPERATION", "EVENT"].includes(kind)) requireAdmin();
        const responsibility = text(input, "responsibility");
        if (responsibility && responsibility !== "SALESPERSON") throw new Error("Choose a valid responsibility");
        const { workPage } = await import("./work");
        const p = await workPage({ kind, view: text(input, "view"), responsibility, mine: input.mine === true, actor, nextToken: text(input, "nextToken", 4000) || undefined });
        const items = p.items.map(r => kind === "EVENT" ? { id: r.id, version: r.version, provider: r.data.provider, error: r.data.error, attempts: r.data.attempts, processedAt: r.data.processedAt, dueAt: r.dueAt } : kind === "OPERATION" ? { id: r.id, accountId: r.accountId, version: r.version, type: r.data.type, state: r.data.state, error: r.data.error, uid: r.data.uid, messageId: r.data.messageId, conversationId: r.data.conversationId } : { ...r.data, id: r.id, version: r.version, accountId: r.accountId });
        const workflows = new Map((await Promise.all([...new Set(p.items.map(r => r.accountId).filter((id): id is string => !!id))].map(id => get<LeadWorkflow>(`workflow:${id}`)))).filter((w): w is NonNullable<typeof w> => !!w).map(w => [w.data.accountId, w.data]));
        return { ok: true, items: items.map(item => { const wf = workflows.get((item as { accountId?: string }).accountId ?? ""); return { ...item, ...(wf ? { name: wf.name, salespersonId: wf.salespersonId } : {}) }; }), nextToken: p.nextToken };
      }
      throw new Error("Unknown read operation");
    }
    if (op === "saveCommercial") return { ok: true, plan: await (await import("./commercial")).saveCommercial(input, actor) };
    if (op === 'saveLeadProgress') {
      const { saveLeadProgress } = await import('./leadProgress');
      const accountId = text(input, 'accountId');
      const workflow = await saveLeadProgress(accountId, input.leadProgress, input.version, actor, { followUpOn: input.followUpOn, snoozeVersion: input.snoozeVersion, note: input.note, admin });
      return { ok: true, workflow, snooze: await readLeadSnooze(accountId) };
    }
    if (op === "saveLeadSnooze") return { ok: true, snooze: await saveLeadSnooze(input, actor, admin) };
    if (op === 'prepareLeadDeletion') { requireAdmin(); await (await import('./deletion')).prepareLeadDeletion(text(input, 'accountId'), text(input, 'name'), actor); return { ok: true }; }
    if (op === 'previewBusinessDelivery') return { ok: true, preview: await (await import('./businessDelivery')).previewBusinessDelivery(input as unknown as Parameters<typeof import('./businessDelivery').previewBusinessDelivery>[0], actor, { admin, identity, request: event.request }) };
    if (op === 'prepareBusinessDraft') return { ok: true, attempt: await (await import('./businessDelivery')).prepareBusinessDraft(input as unknown as Parameters<typeof import('./businessDelivery').prepareBusinessDraft>[0], actor, { admin, identity, request: event.request }) };
    if (op === 'reconcileBusinessDraft') return { ok: true, attempt: await (await import('./businessDelivery')).reconcileBusinessDraft({ accountId: text(input, 'accountId'), attemptId: text(input, 'attemptId'), recoveryMessageId: text(input, 'recoveryMessageId') || undefined }, actor, { admin, identity, request: event.request }) };
    if (op === "authorizeBind") {
      if (input.clientAuthorized !== true) throw new Error("Client authorization is required before requesting binding");
      const q = await (await dataClient()).models.Quote.get({ id: text(input, "quoteId") });
      if (q.errors?.length || !q.data) throw new Error("Could not load the quote");
      const terms = authorizedQuoteTerms(q.data);
      const commercial = await get<import('../../../../shared/quotePackages').CommercialPlan>(`commercial:${q.data.accountId}`);
      if (commercial?.data.selectedOptionId && !q.data.renewalPolicyId) {
        const selected = commercial.data.options.find(o => o.id === commercial.data.selectedOptionId);
        if (!selected?.quoteIds.includes(q.data.id) || commercial.data.selectedTerms?.[q.data.id] !== (await import('../../../../shared/quotePackages')).packageTerms(q.data)) throw new Error('Review the client-selected package before requesting binding of this quote');
      }
      if (q.data.bindAuthorizedAt && q.data.bindAuthorizedTerms === terms) return { ok: true };
      if (!["QUOTED", "PRESENTED"].includes(q.data.status) || !q.data.carrierId || !validCalendarDate(q.data.effectiveDate) || !validCalendarDate(q.data.expirationDate) || q.data.expirationDate <= q.data.effectiveDate || !(q.data.premium != null && q.data.premium > 0) || !q.data.lines?.filter(Boolean).length) throw new Error("Finish the usable quote before recording client authorization");
      const today = agencyDay(new Date());
      if (q.data.offerExpiresAt && (!validCalendarDate(q.data.offerExpiresAt) || q.data.offerExpiresAt < today)) throw new Error("The carrier offer has expired. Obtain current terms before requesting binding.");
      if (q.data.updatedAt !== text(input, "updatedAt")) throw new Error("The quote changed. Review its current terms before authorizing binding.");
      const now = new Date().toISOString();
      await commit([...(commercial ? [check(commercial)] : []), { Update: { TableName: process.env.QUOTE_TABLE!, Key: { id: q.data.id }, UpdateExpression: "SET bindAuthorizedAt = :at, bindAuthorizedBy = :actor, bindAuthorizedTerms = :terms, updatedAt = :at, lastWriteBy = :actor", ConditionExpression: "updatedAt = :old", ExpressionAttributeValues: { ":at": now, ":actor": actor, ":terms": terms, ":old": q.data.updatedAt } } },
        put(row("LIFECYCLE", `lifecycle:bind-authorization:${q.data.id}:${hash(`${terms}:${q.data.updatedAt}`).slice(0,16)}`, { accountId: q.data.accountId }, { accountId: q.data.accountId, dueAt: now })), audit(q.data.accountId, actor, "Client authorized binding of quoted terms", { quoteId: q.data.id })]);
      return { ok: true };
    }
    if (op === "refreshSeen") {
      const comm = await get<Communication>(text(input, "id"));
      if (!comm?.accountId || comm.kind !== "COMMUNICATION" || comm.data.provider !== "front" || comm.data.channel !== "EMAIL" || comm.data.direction !== "OUTBOUND" || comm.data.status === "DRAFT") throw new Error("Choose a sent Front email");
      const last = Math.max(Date.parse(comm.data.seenRequestedAt ?? "") || 0, Date.parse(comm.data.seenCheckedAt ?? "") || 0);
      if (Date.now() - last < 60_000) return { ok: true, notice: "Seen status was recently checked or queued. Refresh the history shortly." };
      const now = new Date().toISOString();
      await save(row("COMMUNICATION", comm.id, { ...comm.data, seenRequestedAt: now, attempts: 0 }, { accountId: comm.accountId, previous: comm, dueAt: now }), comm);
      return { ok: true, notice: "Seen refresh queued. Refresh the history shortly; provider limits may delay the result." };
    }
    if (op === "saveAttachment") {
      const source = await get<Communication>(text(input, "communicationId")), attachmentId = text(input, "attachmentId");
      if (!source?.accountId || source.kind !== "COMMUNICATION" || source.data.provider !== "front" || !source.data.attachments?.some(a => a.id === attachmentId)) throw new Error("Choose an attachment on a linked Front message");
      await enqueueOperation(`op:attachment:${source.id}:${attachmentId}`, { type: "ATTACHMENT", accountId: source.accountId, sourceMessageId: source.data.providerId, attachmentId, requestedBy: actor });
      return { ok: true };
    }
    if (op === "initializeLead") return { ok: true, workflow: (await ensureWorkflow(text(input, "accountId"))).data };
    if (op === "setResponsibilities") {
      if (!admin) throw new Error("Only an admin can change the salesperson");
      return { ok: true, workflow: await setResponsibilities(text(input, "accountId"), text(input, "salespersonId"), version(input), actor) };
    }
    if (op === "reopenLead") {
      const accountId = text(input, "accountId"), wf = await ensureWorkflow(accountId); expected(wf, version(input));
      if (!["LOST", "DISQUALIFIED"].includes(wf.data.disposition)) throw new Error("Only lost or disqualified leads can be reopened here");
      const reason = text(input, "reason"); if (!reason) throw new Error("Record the reopening reason");
      await commit([put(row("WORKFLOW", wf.id, { ...wf.data, disposition: "ACTIVE", humanTakeover: true, version: wf.version + 1 }, { accountId, previous: wf }), wf), audit(accountId, actor, "Lead reopened", { reason })]);
      return { ok: true };
    }
    if (op === "setLeadDisposition") { const { setLeadDisposition } = await import("./workflow"); await setLeadDisposition(text(input, "accountId"), text(input, "disposition"), Number(input.version), actor); return { ok: true }; }
    if (op === "saveEligibility") {
      requireAdmin(); const userId = text(input, "userId");
      const user = await enabledUser(userId);
      const old = await get<TeamEligibility>(`eligibility:${userId}`);
      if ((old?.version ?? 0) !== Number(input.version ?? 0)) throw new Error("Teammate settings changed. Refresh and try again.");
      const client = await dataClient();
      const [profiles, producer] = await Promise.all([
        client.models.UserProfile.listUserProfileByUserId({ userId }, { limit: 1, selectionSet: ["userId", "firstName", "lastName", "email"] }),
        hasProducerRole(userId, user),
      ]);
      if (profiles.errors?.length) throw new Error("Could not load teammate");
      const profile = profiles.data[0];
      if (!profile || profile.userId !== userId) throw new Error("Teammate not found");
      const member = { userId, name: `${profile.firstName} ${profile.lastName}`, email: profile.email,
        enabled: true, salesperson: producer, receiveNewLeads: receivesNewLeads(old?.data, producer), available: true };
      const connectionId = (key: "frontId" | "dialpadId" | "frontChannelId" | "frontSignatureId", previous?: string) => {
        if (input[key] === undefined) return previous;
        if (typeof input[key] !== "string") throw new Error("Connection IDs must be text");
        return text(input, key) || undefined;
      };
      const frontId = connectionId("frontId", old?.data.frontId), changedFront = frontId !== old?.data.frontId;
      if (input.salesperson !== undefined && input.salesperson !== member.salesperson) throw new Error("Assign or remove the Producer role to change salesperson eligibility");
      if (input.receiveNewLeads !== undefined && typeof input.receiveNewLeads !== "boolean") throw new Error("Choose whether this Producer receives new website leads");
      if (input.receiveNewLeads !== undefined && !member.salesperson) throw new Error("Only a teammate with the Producer role can receive new website leads");
      if (input.autoRepliesEnabled !== undefined && typeof input.autoRepliesEnabled !== "boolean") throw new Error("Choose whether autoreplies are enabled for this teammate");
      const next: TeamEligibility = { userId, name: member.name, email: member.email, enabled: member.enabled, salesperson: member.salesperson,
        receiveNewLeads: input.receiveNewLeads === undefined ? member.receiveNewLeads : input.receiveNewLeads,
        autoRepliesEnabled: input.autoRepliesEnabled === undefined ? old?.data.autoRepliesEnabled ?? true : input.autoRepliesEnabled,
        frontId, dialpadId: connectionId("dialpadId", old?.data.dialpadId),
        frontChannelId: connectionId("frontChannelId", changedFront ? undefined : old?.data.frontChannelId),
        frontSignatureId: connectionId("frontSignatureId", changedFront ? undefined : old?.data.frontSignatureId) };
      if (next.frontId && !/^tea_[a-z0-9]+$/.test(next.frontId)) throw new Error("Invalid Front teammate ID");
      if (next.dialpadId && !/^\d+$/.test(next.dialpadId)) throw new Error("Invalid Dialpad user ID");
      if (next.frontChannelId && !/^cha_[a-z0-9]+$/.test(next.frontChannelId)) throw new Error("Invalid Front email channel ID");
      if (next.frontSignatureId && !/^sig_[a-z0-9]+$/.test(next.frontSignatureId)) throw new Error("Invalid Front email signature ID");
      if (!next.frontId && (next.frontChannelId || next.frontSignatureId)) throw new Error("Link a Front teammate before choosing their email channel or signature");
      const saved = row("ELIGIBILITY", `eligibility:${userId}`, next, { previous: old });
      await commit([put(saved, old), activeTeamUserCheck(userId), audit("TEAM", actor, "Assignment eligibility changed", next)]);
      return { ok: true, member: { ...next, version: saved.version, available: member.available } };
    }
    if (op === "saveSettings") {
      requireAdmin(); const value = object(input.config) as unknown as IntegrationConfig;
      value.dialpadNumbers = (value.dialpadNumbers ?? []).map(n => { const phone = normalizePhone(n); if (!phone) throw new Error("Invalid business phone number"); return phone; });
      value.sharedSmsNumber = normalizePhone(value.sharedSmsNumber) ?? "";
      if (value.sharedSmsNumber !== "+15082332261") throw new Error("Prospect texts use the confirmed shared main line (508) 233-2261");
      for (const [id, role] of [[value.defaultSalespersonId ?? value.defaultUserId, "SALESPERSON"]] as const) {
        if (id) { if (!(await roster()).some(member => member.userId === id)) throw new Error("Choose a current CRM teammate as the default"); await validRole(id, role); }
      }
      if (input.credentials && Object.values(object(input.credentials)).some(v => typeof v === "string" && v.trim())) value.paused = true;
      const credentialFields = Object.entries(object(input.credentials)).filter(([key, value]) => ["frontToken", "frontSigningKey", "dialpadToken", "dialpadSigningKey"].includes(key) && typeof value === "string" && !!value.trim()).map(([key]) => key);
      const saved = await saveConfig(value, false, [audit("SETTINGS", actor, "Integration settings saved", { paused: value.paused, credentialUpdatesRequested: credentialFields })]);
      if (credentialFields.length) {
        await saveCredentials(object(input.credentials) as Credentials);
        await commit([audit("SETTINGS", actor, "Integration credentials updated", { fields: credentialFields })]);
      }
      return { ok: true, config: saved };
    }
    if (op === "restartReconciliation") {
      requireAdmin(); const provider = text(input, "provider"), reason = text(input, "reason", 2000);
      if (!["front", "dialpad"].includes(provider) || !reason) throw new Error("Choose a provider and record why history needs to restart");
      const c = await config(); if (!c.activatedAt) throw new Error("Activate capture before restarting reconciliation");
      const key = `cursor:${provider}`, old = await get(key);
      if (version(input) !== (old?.version ?? 0)) throw new Error("History progressed. Refresh settings before restarting it.");
      // Keep the unfinished time window; dropping only pagination cannot skip
      // uncaptured records. Existing receipts deduplicate pages already read.
      const data = { after: old?.data.after ?? Date.parse(c.activatedAt), through: old?.data.through,
        ...(provider === "front" ? { inbox: old?.data.inbox ?? 0 } : {}), restartedAt: new Date().toISOString() };
      await commit([put(row("CURSOR", key, data, { previous: old }), old), audit("SETTINGS", actor, "Provider history restarted", { provider, reason, after: data.after, through: data.through })]);
      return { ok: true };
    }
    if (op === "restartConversationHistory") {
      requireAdmin(); const reason = text(input, "reason", 2000);
      if (!reason) throw new Error("Record why this conversation's history needs to restart");
      const cnv = (await permittedConversation(text(input, "conversationId"))).id;
      const link = await get<ConversationLink>(`front-link:${cnv}`), writes = [];
      // Both the initial link walk and the periodic repair use this same reset
      // contract. Restart in place so an old failed row cannot latch capture off.
      for (const id of [`conversation-backfill:${cnv}`, `front-reconcile:${cnv}`]) {
        const old = await get<HistoryJob>(id);
        if (old?.dueAt) continue;
        if (id.startsWith("front-reconcile:") && !old) continue;
        writes.push(put(restartHistory(id, cnv, link?.data.accountId ?? old?.accountId, old), old));
      }
      if (writes.length) writes.push(audit(link?.data.accountId ?? "SETTINGS", actor, "Conversation history restarted", { cnv, reason }));
      await commit(writes); return { ok: true };
    }
    if (op === "validateConnection") { requireAdmin(); return { ok: true, checks: await connectionChecks() }; }
    if (op === "activate") {
      requireAdmin();
      if (input.nativeChecksConfirmed !== true) throw new Error("Verify the connected numbers and shared-line text sender before activation");
      const c = await config();
      const checks = await activationChecks();
      if (checks.some(c => !c.ok)) return { ok: false, error: checks.filter(c => !c.ok).map(c => `${c.name}: ${c.detail}`).join("; ") };
      const at = c.activatedAt ?? new Date().toISOString();
      const saved = await saveConfig({ ...c, activatedAt: at, paused: false }, true, [audit("SETTINGS", actor, "Integration activated after connection checks", { at })]);
      return { ok: true, config: saved };
    }
    if (op === "cancelAi") {
      const wf = await ensureWorkflow(text(input, "accountId")); expected(wf, version(input));
      await commit([put(row("WORKFLOW", wf.id, { ...wf.data, humanTakeover: true, version: wf.version + 1 }, { accountId: wf.accountId, previous: wf }), wf), audit(wf.data.accountId, actor, "Initial AI reply cancelled", {})]);
      // An eventually consistent account index cannot prove that no send has
      // already acquired its lease. Never promise recall from that snapshot.
      return { ok: true, notice: "The team has taken over and future AI sends are blocked. An email already dispatched may still arrive; this action cannot recall it. Check its delivery state in Front before replying." };
    }
    if (op === "linkConversation") {
      const accountId = text(input, "accountId"), cnv = (await sidebarThread(text(input, "conversationId"))).id;
      const wf = await ensureWorkflow(accountId), old = await get<ConversationLink>(sidebarLinkKey(actor, cnv));
      if (!admin && wf.data.salespersonId !== actor) throw new Error("This record is not available to your account. Contact an administrator if it needs to be assigned to you.");
      if (old && (old.accountId !== accountId || old.data.accountId !== accountId)) throw new Error("This conversation already belongs to another account. Review its link first.");
      const purpose = input.purpose === "CARRIER" ? "CARRIER" : input.purpose === "PROSPECT" ? "PROSPECT" : old?.data.purpose ?? "PROSPECT";
      const context = ["LEAD", "RENEWAL", "SERVICE"].includes(String(input.context)) ? input.context as Communication["context"] : old?.data.context ?? (wf.data.disposition === "BOUND" ? "SERVICE" : "LEAD");
      const policyId = context === "RENEWAL" ? text(input, "policyId") || old?.data.policyId : undefined;
      if (policyId) { const policy = await (await dataClient()).models.Policy.get({ id: policyId }); if (policy.errors?.length || policy.data?.accountId !== accountId) throw new Error("Choose a policy on this account"); }
      if (context === "RENEWAL" && !policyId) throw new Error("Choose the policy this renewal concerns");
      const makePrimary = !isIndividualThread(cnv) && !wf.data.conversationId && purpose === "PROSPECT";
      const writes = await conversationLinkWrites({ accountId, conversationId: cnv, purpose, context, policyId }, old, wf.data.salespersonId, actor, makePrimary);
      if (makePrimary) {
        writes.push(put(row("WORKFLOW", wf.id, { ...wf.data, conversationId: cnv, version: wf.version + 1 }, { accountId, previous: wf }), wf));
      } else if (writes.length) writes.push(check(wf));
      if (writes.length) writes.push(absent(`deleted-account:${accountId}`));
      await commit(writes); return { ok: true };
    }
    if (op === "linkActivity") { await linkActivity(input as unknown as Parameters<typeof linkActivity>[0], actor); return { ok: true }; }
    if (op === "recordCallOutcome") { await recordCallOutcome(input as unknown as Parameters<typeof recordCallOutcome>[0], actor); return { ok: true }; }
    if (op === "reviewOperation") { requireAdmin(); await reviewOperation(input as unknown as Parameters<typeof reviewOperation>[0], actor); return { ok: true }; }
    if (op === "reviewIssue") {
      const old = await get(text(input, "id")); if (!old || !["ISSUE", "TRIAGE", "NOTIFICATION", "EVENT"].includes(old.kind)) throw new Error("Review item not found"); expected(old, version(input));
      const reason = text(input, "reason", 2000); if (!reason) throw new Error("Record the review reason");
      if (["EVENT", "ISSUE"].includes(old.kind)) requireAdmin();
      if (old.kind === "NOTIFICATION" && old.data.recipient !== actor) throw new Error("This reminder belongs to another teammate");
      const replay = input.replay === true && old.kind === "EVENT";
      await commit([put(row(old.kind, old.id, { ...old.data, resolved: !replay, attempts: replay ? 0 : old.data.attempts, error: undefined }, { accountId: old.accountId, previous: old, dueAt: replay ? new Date().toISOString() : undefined }), old), audit(old.accountId ?? "TRIAGE", actor, replay ? "Event replay requested" : "Review item resolved", { id: old.id, reason })]);
      return { ok: true };
    }
    if (op === "archive") {
      const accountId = text(input, "accountId"), wf = await ensureWorkflow(accountId); expected(wf, version(input));
      const cnv = text(input, "conversationId") || wf.data.conversationId;
      if (!cnv || !await archiveAllowed(accountId, cnv)) throw new Error("Keep this conversation open until assignment, unresolved communication and sync health are clear");
      await enqueueOperation(`op:manual-cleanup:${accountId}:${randomUUID()}`, { type: "ARCHIVE", accountId, conversationId: cnv }); return { ok: true };
    }
    if (op === "routeConversation") {
      const cnv = (await permittedConversation(text(input, "conversationId"))).id, role = text(input, "role"), link = await get<ConversationLink>(`front-link:${cnv}`);
      if (!link || role !== "SALESPERSON") throw new Error("Link this conversation and select its handler role");
      const wf = await ensureWorkflow(link.data.accountId);
      const member = await get<TeamEligibility>(`eligibility:${wf.data.salespersonId}`);
      if (!member?.data.frontId) throw new Error("Map this teammate's Front identity in Team settings");
      await commit([put(row("LINK", link.id, { ...link.data, routing: role }, { accountId: link.accountId, previous: link }), link), put(operationRow(`op:route:${cnv}:${link.version}`, { type: "ASSIGN", accountId: wf.data.accountId, conversationId: cnv, assigneeId: member.data.frontId })), audit(wf.data.accountId, actor, "Conversation routing changed", { cnv, role })]);
      return { ok: true };
    }
    if (op === "addNote") {
      const accountId = text(input, "accountId"), body = text(input, "text", 10000), requestId = text(input, "requestId");
      if (!body || !/^[a-zA-Z0-9-]{20,100}$/.test(requestId)) throw new Error("Enter a note and valid request identity"); await ensureWorkflow(accountId);
      const id = `note:${actor}:${requestId}`; if (await get(id)) return { ok: true };
      const writes = [put(row("COMMUNICATION", id, { id, accountId, provider: "crm", providerId: id, channel: "NOTE", direction: "INTERNAL", at: new Date().toISOString(), text: body, actorId: actor, status: "SAVED", version: 1 }, { accountId })), audit(accountId, actor, "Internal note added", { id })];
      if (input.publishToFront === true) writes.push(put(operationRow(`op:${id}`, { type: "COMMENT", accountId, text: body })));
      await commit(writes); return { ok: true };
    }
    if (op === "frontHandoff") return { ok: true, ...await frontHandoff(input, actor, admin) };
    if (op === "updateFrontLead") {
      await updateFrontLead(input, identity, admin, event.request);
      return { ok: true };
    }
    if (op === "createLead") {
      const requestId = text(input, "requestId"), fields = object(input.fields), name = text(fields, "name", 200);
      if (!name || !/^[a-zA-Z0-9-]{20,100}$/.test(requestId)) throw new Error("A name and valid request ID are required");
      const key = `manual:${actor}:${requestId}`;
      type Receipt = { accountId: string; frontFingerprint?: string };
      const frontFingerprint = input.front === undefined ? undefined : hash(canonical({ fields, front: input.front, salespersonId: input.salespersonId }));
      function replay(receipt: Receipt) {
        if (receipt.frontFingerprint !== frontFingerprint) throw new Error("This request already created a different lead. Refresh the conversation before continuing.");
        return { ok: true, id: receipt.accountId };
      }
      const existing = await get<Receipt>(key);
      if (existing) return replay(existing.data);
      if (!isLeadSource(fields.leadSource)) throw new Error("Choose a lead source before creating the lead");
      if (fields.propertyType != null && fields.propertyType !== "" && !normalizePropertyType(fields.propertyType)) throw new Error("Choose a valid property type");
      const id = randomUUID(), wf = await defaultWorkflow(id, name);
      if (input.salespersonId || !admin) {
        const salespersonId = text(input, "salespersonId") || actor;
        await validRole(salespersonId, "SALESPERSON");
        Object.assign(wf, { salespersonId, assignmentIssue: undefined });
      }
      const account: Input = { name, leadSource: fields.leadSource, stage: "LEAD", type: ["ASSOCIATION", "PERSONAL", "COMMERCIAL_OTHER"].includes(String(fields.type)) ? fields.type : "ASSOCIATION", lastWriteBy: actor };
      const propertyType = accountPropertyType({ type: account.type, propertyType: fields.propertyType });
      if (propertyType) account.propertyType = propertyType;
      for (const field of ["address", "city", "state", "zip", "currentAgent", "currentPolicyExpiration", "notes"]) if (fields[field]) account[field] = text(fields, field, field === "notes" ? 10000 : 500);
      for (const field of ["unitCount", "totalInsuredValue"]) if (fields[field] != null && fields[field] !== "") {
        const value = Number(fields[field]); if (!Number.isFinite(value) || value < 0 || field === "unitCount" && !Number.isInteger(value)) throw new Error("Enter valid units and insured value"); account[field] = value;
      }
      const extra = input.front === undefined ? [] : await frontCreation(input.front, fields, wf, actor);
      const { duplicateCreate } = await import('./duplicates');
      const duplicateCheck = { ...object(input.duplicateCheck) };
      if (input.front !== undefined) {
        // Front has no FEIN field. Review the same contact the transaction saves.
        const contact = object(object(input.front).contact);
        duplicateCheck.draft = { contactName: contact.name, contactEmail: contact.email, contactPhone: contact.phone };
      }
      const reviewWrites = await duplicateCreate(identity, event.request, account, id, requestId, duplicateCheck);
      try {
        await commit([
          ...reviewWrites,
          modelPut("Account", id, account), put(row("WORKFLOW", `workflow:${id}`, wf, { accountId: id })),
          ...(wf.salespersonId && !wf.assignmentIssue ? [activeTeamUserCheck(wf.salespersonId)] : []),
          put(row("MANUAL_REQUEST", key, { accountId: id, frontFingerprint })), audit(id, actor, "Lead created", { name }),
          ...extra,
        ]);
      } catch (e) {
        if (conflict(e)) {
          const winner = await get<Receipt>(key);
          if (winner) return replay(winner.data);
        }
        throw e;
      }
      return { ok: true, id };
    }
    if (op === "backfill") {
      requireAdmin(); const client = await dataClient();
      // AppSync cursors are opaque and can exceed the text helper's 500-character limit.
      const nextToken = input.nextToken;
      if (nextToken != null && (typeof nextToken !== "string" || nextToken.length > 16_384)) throw new Error("Invalid pagination token. Refresh and try again.");
      const page = await client.models.Account.list({ filter: { stage: { eq: "LEAD" } }, nextToken: nextToken || undefined, limit: 25 });
      if (page.errors?.length) throw new Error("Could not load the next lead batch");
      let assigned = 0, exceptions = 0;
      for (const account of page.data) {
        const old = await ensureWorkflow(account.id);
        if (!old.data.salespersonId) {
          const defaults = await defaultWorkflow(account.id, account.name);
          if (defaults.assignmentIssue) { exceptions++; continue; }
          await commit([put(row("WORKFLOW", old.id, { ...old.data, salespersonId: old.data.salespersonId ?? defaults.salespersonId, assignmentIssue: undefined, version: old.version + 1 }, { accountId: account.id, previous: old }), old), ...(defaults.salespersonId ? [activeTeamUserCheck(defaults.salespersonId)] : [])]);
          assigned++;
        }
      }
      return { ok: true, assigned, exceptions, nextToken: page.nextToken };
    }
    throw new Error("Unknown operation");
  } catch (e) {
    return apiFailure({ message: conflict(e) ? "This record changed. Refresh and try again." : e instanceof Error ? e.message : "The change could not be saved",
      ...(e instanceof Error && e.name === 'Unauthorized' ? { errorType: 'Unauthorized' } : {}),
      ...(e instanceof Error && 'code' in e && typeof e.code === 'string' && e.code.startsWith('BUSINESS_DRAFT_') ? { code: e.code } : {}) }, 'The change could not be saved');
  }
};
