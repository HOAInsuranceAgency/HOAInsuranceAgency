// @vitest-environment node
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import type { Communication, IntegrationConfig, LeadWorkflow } from "../../../shared/leadWorkflow";
const h = vi.hoisted(() => ({ records: new Map<string, Record<string, any>>(), transactions: [] as any[][], inFlight: 0, maxInFlight: 0, fail: false, failAt: undefined as number | undefined, writeError: undefined as Error | undefined, writeErrors: [] as Error[], accountError: false, userEnabled: true, disabledUsers: new Set<string>(), nonProducers: new Set<string>(), deactivatedUsers: new Set<string>(),
  reads: [] as string[], readFailureId: undefined as string | undefined, beforeWrite: undefined as (() => void) | undefined, userReads: [] as string[], groupReads: [] as string[], userError: undefined as Error | undefined, queries: [] as any[], queryError: undefined as Error | undefined, completeQuery: vi.fn(), dueQueryDelayMs: 0, cognitoList: vi.fn(), deletionQuery: vi.fn(), batch: vi.fn(), producerEmail: vi.fn(), front: vi.fn(), dialpad: vi.fn(), update: vi.fn(), accountList: vi.fn(), profileList: vi.fn(), profileByUser: vi.fn(), c: {} as IntegrationConfig }));
vi.mock("@aws-sdk/lib-dynamodb", async importOriginal => {
  const actual = await importOriginal<typeof import("@aws-sdk/lib-dynamodb")>();
  return { ...actual, DynamoDBDocumentClient: { from: () => ({ send: async (command: any) => {
    const p = command.input;
    if (command.constructor.name === "GetCommand") { h.reads.push(p.Key.id); if (h.readFailureId === p.Key.id) { h.readFailureId = undefined; throw new Error("Temporary read failure"); } return { Item: h.records.get(`${p.TableName}:${p.Key.id}`) }; }
    if (command.constructor.name === "ScanCommand" && ["Account", "Contact"].includes(p.TableName)) {
      return { Items: [...h.records.entries()].filter(([key]) => key.startsWith(p.TableName + ":")).map(([,record]) => structuredClone(record)) };
    }
    if (command.constructor.name === "BatchGetCommand") return h.batch(p);
    if (command.constructor.name === "QueryCommand") {
      h.queries.push(p);
      const completePage = await h.completeQuery(p);
      if (completePage !== undefined) return completePage;
      if (p.IndexName === "due" && h.dueQueryDelayMs) vi.setSystemTime(new Date(Date.now() + h.dueQueryDelayMs));
      if (p.Select === 'COUNT') {
        const override = await h.deletionQuery(p);
        if (override !== undefined) return override;
        const matches = [...h.records.entries()].filter(([key, value]) => key.startsWith(`${p.TableName}:`) && value.accountId === p.ExpressionAttributeValues[':accountId']);
        return { Count: Math.min(matches.length, p.Limit) };
      }
      if (p.IndexName === "website-producers" && h.queryError) throw h.queryError;
      if (p.IndexName === 'gsi-Account.contacts' && p.ExpressionAttributeValues[':id']) {
        return { Items: [...h.records.entries()].filter(([key,row]) =>
          key.startsWith(p.TableName + ':') && row.accountId === p.ExpressionAttributeValues[':id']).map(([, row]) => structuredClone(row)) };
      }
      if (p.ExpressionAttributeValues[':account']) return { Items: [...h.records.entries()].filter(([key,row]) => key.startsWith(`${p.TableName}:`) && row.accountId === p.ExpressionAttributeValues[':account']).map(([,row])=>row) };
      const v = p.ExpressionAttributeValues;
      let items = [...h.records.entries()].filter(([k,r]) => k.startsWith(`${p.TableName}:`) && r[p.ExpressionAttributeNames["#k"] ?? p.ExpressionAttributeNames["#group"]] === (v[":k"] ?? v[":group"]) && (!v[":after"] || r.id > v[":after"]) && (!v[":through"] || r.id <= v[":through"]) && (!v[":prefix"] || r.accountSort?.startsWith(v[":prefix"])) && (!v[":now"] || r.dueAt <= v[":now"])).map(([,r]) => r);
      const sort = p.IndexName === "account" ? "accountSort" : p.IndexName === "due" ? "dueAt" : p.IndexName === "work" ? "workAt" : "id";
      items.sort((a,b) => String(a[sort]).localeCompare(String(b[sort])) * (p.ScanIndexForward === false ? -1 : 1));
      if (p.ExclusiveStartKey) items = items.slice(items.findIndex(r => r.id === p.ExclusiveStartKey.id) + 1);
      const selected = items.slice(0, p.Limit ?? 100);
      return { Items: selected, LastEvaluatedKey: items.length > selected.length ? { id: selected.at(-1)!.id } : undefined };
    }
    if (command.constructor.name === "TransactWriteCommand") {
      h.inFlight++; h.maxInFlight = Math.max(h.maxInFlight, h.inFlight);
      await Promise.resolve(); h.inFlight--;
      if (h.fail) throw new Error("Simulated storage outage");
      if (h.failAt === h.transactions.length) { h.failAt = undefined; throw new Error("Interrupted contact progress"); }
      if (h.writeError) { const error = h.writeError; h.writeError = undefined; throw error; }
      if (h.writeErrors.length) throw h.writeErrors.shift();
      const beforeWrite = h.beforeWrite; h.beforeWrite = undefined; beforeWrite?.();
      const writes = p.TransactItems;
      for (const entry of writes) {
        const w = entry.Put ?? entry.ConditionCheck ?? entry.Update;
        if (entry.ConditionCheck && w.Key?.userId) {
          if (h.deactivatedUsers.has(w.Key.userId)) throw Object.assign(new Error("Team access changed"), { name: "TransactionCanceledException", CancellationReasons: [{ Code: "ConditionalCheckFailed" }] });
          continue;
        }
        const old = h.records.get(`${w.TableName}:${w.Item?.id ?? w.Key?.id}`);
        if (entry.ConditionCheck && w.ConditionExpression === 'attribute_not_exists(brokerFeeHistory) OR brokerFeeHistory = :clear') {
          if (old?.brokerFeeHistory && old.brokerFeeHistory !== w.ExpressionAttributeValues[':clear']) throw Object.assign(new Error('Signed fee history must be retained'), { name: 'TransactionCanceledException' });
          continue;
        }
        if (entry.ConditionCheck && w.ConditionExpression === '#stage = :lead') {
          if (old?.stage !== w.ExpressionAttributeValues[':lead']) throw Object.assign(new Error('Lead stage changed'), { name: 'TransactionCanceledException', CancellationReasons: [{ Code: 'ConditionalCheckFailed' }] });
          continue;
        }
        if (entry.ConditionCheck && w.ConditionExpression === 'updatedAt = :at') {
          if (old?.updatedAt !== w.ExpressionAttributeValues[':at']) throw Object.assign(new Error('Source record changed'), { name: 'TransactionCanceledException', CancellationReasons: [{ Code: 'ConditionalCheckFailed' }] });
          continue;
        }
        if (entry.Update) {
          const v = w.ExpressionAttributeValues;
          if (v[':previous'] !== undefined && v[':parent'] !== undefined) {
            if (old?.updatedAt !== v[':previous'] || old?.[w.ExpressionAttributeNames['#parent']] !== v[':parent'])
              throw Object.assign(new Error('Lead record changed'), { name: 'TransactionCanceledException', CancellationReasons: [{ Code: 'ConditionalCheckFailed' }] });
            continue;
          }
          const changed = v[":before"] != null ? old?.currentPolicyExpiration !== v[":before"] || old?.updatedAt !== v[":version"] || old?.stage !== v[":lead"] : old?.updatedAt !== v[":old"] || v[":quoted"] && old?.status !== v[":quoted"];
          if (changed) throw Object.assign(new Error("Source record changed"), { name: "TransactionCanceledException", CancellationReasons: [{ Code: "ConditionalCheckFailed" }] });
          continue;
        }
        if (w.ConditionExpression === "attribute_not_exists(id)" ? !!old : old?.version !== w.ExpressionAttributeValues[":v"]) throw Object.assign(new Error("Conflict"), { name: "TransactionCanceledException", CancellationReasons: [{ Code: "ConditionalCheckFailed" }] });
      }
      h.transactions.push(writes);
      for (const { Put: w } of writes.filter((w: any) => w.Put)) h.records.set(`${w.TableName}:${w.Item.id}`, structuredClone(w.Item));
      for (const { Update: u } of writes.filter((w: any) => w.Update)) {
        const key = `${u.TableName}:${u.Key.id}`, record = { ...h.records.get(key) };
        for (const assignment of u.UpdateExpression.replace(/^SET /, "").split(/, (?![^()]*\))/)) {
          const [raw, variable] = assignment.split(" = "), field = u.ExpressionAttributeNames?.[raw] ?? raw;
          const fallback = /^if_not_exists\(([^,]+), (:[^)]+)\)$/.exec(variable);
          record[field] = fallback ? record[fallback[1]] ?? u.ExpressionAttributeValues[fallback[2]] : u.ExpressionAttributeValues[variable];
        }
        h.records.set(key, record);
      }
      return {};
    }
    throw new Error(`Unexpected storage command ${command.constructor.name}`);
  } }) } };
});
vi.mock("../../amplify/functions/crm-access/user-status", async importOriginal => ({ ...(await importOriginal<typeof import("../../amplify/functions/crm-access/user-status")>()), teamUserDisabled: async (id: string) => h.deactivatedUsers.has(id) }));
vi.mock("@aws-sdk/client-cognito-identity-provider", async importOriginal => ({
  ...(await importOriginal<typeof import("@aws-sdk/client-cognito-identity-provider")>()),
  CognitoIdentityProviderClient: class { send = async (command: any) => {
    if (command.constructor.name === "AdminListGroupsForUserCommand") {
      h.groupReads.push(command.input.Username);
      if (h.userError) throw h.userError;
      return { Groups: h.nonProducers.has(command.input.Username) ? [{ GroupName: "STAFF" }] : [{ GroupName: "PRODUCER" }] };
    }
    if (command.constructor.name === "ListUsersInGroupCommand") return { Users: [] };
    if (!command.input.Filter) throw new Error('Unfiltered user-pool scans are not allowed');
    const id = /"([^"]+)"/.exec(command.input.Filter)?.[1] ?? "brian";
    h.userReads.push(id); if (h.userError) throw h.userError;
    const override = await h.cognitoList(command.input); if (override !== undefined) return override;
    return { Users: [{ Username: id, Enabled: h.userEnabled && !h.disabledUsers.has(id), Attributes: [{ Name: "sub", Value: id }, { Name: "email", Value: `${id}@example.com` }, { Name: "email_verified", Value: "true" }] }] };
  }; },
}));
vi.mock("../../amplify/functions/communications/config", async importOriginal => ({ ...(await importOriginal<typeof import("../../amplify/functions/communications/config")>()), saveCredentials: vi.fn(), config: async () => h.c, credentials: async () => ({ frontSigningKey: "test-signing-key", dialpadSigningKey: "test-dialpad-signing-key" }) }));
vi.mock("../../amplify/functions/communications/data", () => ({ dataClient: async () => ({ models: {
  Account: { list: h.accountList, get: async ({ id }: { id: string }) => (h.accountError ? { data: null, errors: [{ message: "Simulated account read failure" }] } : { data: { id, name: "Willow HOA", stage: "LEAD", createdAt: "2026-09-08T14:00:00.000Z", updatedAt: "2026-09-08T14:00:00.000Z", ...Object.fromEntries([["quotes", "Quote"], ["policies", "Policy"], ["priorCarriers", "PriorCarrier"], ["certificates", "Certificate"], ["invoices", "Invoice"]].map(([name, model]) => [name, async () => ({ data: [...h.records.entries()].filter(([key, r]) => key.startsWith(`${model}:`) && r.accountId === id).map(([, r]) => r) })])), contacts: async () => ({ data: [...h.records.entries()].filter(([key, c]) => key.startsWith("Contact:") && c.accountId === id).map(([,c]) => c) }), ...h.records.get(`Account:${id}`) } }) },
  Quote: { get: async ({ id }: { id: string }) => ({ data: h.records.get(`Quote:${id}`) ?? null }), list: async () => ({ data: [...h.records.entries()].filter(([key]) => key.startsWith("Quote:")).map(([,r]) => r) }) },
  Policy: { get: async ({ id }: { id: string }) => ({ data: h.records.get(`Policy:${id}`) ?? null }), list: async () => ({ data: [...h.records.entries()].filter(([key]) => key.startsWith("Policy:")).map(([,r]) => r) }) },
  MarketingTask: { list: async () => ({ data: [] }), listMarketingTaskByAccountId: async () => ({ data: [] }) },
  PriorCarrier: { list: async () => ({ data: [] }) },
  PfLoan: { list: async () => ({data:[...h.records.entries()].filter(([key])=>key.startsWith('PfLoan:')).map(([,r])=>r)}) },
  Carrier: { get: async ({ id }: { id: string }) => ({ data: h.records.get(`Carrier:${id}`) ?? null }) },
  Certificate: { list: async () => ({ data: [...h.records.entries()].filter(([key]) => key.startsWith("Certificate:")).map(([,d]) => d) }) },
  Document: { listDocumentByEntityId: async () => ({ data: [...h.records.entries()].filter(([key]) => key.startsWith("Document:")).map(([,d]) => d) }) },
  LeadReply: { update: h.update },
  UserProfile: { list: h.profileList, listUserProfileByUserId: h.profileByUser },
} }) }));
vi.mock("../../amplify/functions/communications/providers", async importOriginal => {
  const actual = await importOriginal<typeof import("../../amplify/functions/communications/providers")>();
  return { ...actual, front: h.front, dialpad: h.dialpad, permittedConversation: vi.fn(async (id: string) => ({ id, status: "open" })), verifyEmailChannel: vi.fn() };
});
vi.mock("../../amplify/functions/communications/producerEmail", async importOriginal => ({ ...(await importOriginal<typeof import("../../amplify/functions/communications/producerEmail")>()), resolveProducerEmail: h.producerEmail }));
import { get, row, save, type Row } from "../../amplify/functions/communications/store";
import { handler as capture } from "../../amplify/functions/lead-intake/handler";
import { runWebLeadAssignment } from "../../amplify/functions/lead-intake/assignment";
import { defaultWorkflow, makeTask, saveTask as retiredSaveTask, recordInbound, recordOutbound, completeTask, setResponsibilities, mergeTasks } from "../../amplify/functions/communications/workflow";
import { archiveAllowed } from "../../amplify/functions/communications/cleanup";
import { remainingDelay, rememberBudget } from "../../amplify/functions/communications/budget";
import { assignedEmailProducer, enqueueOperation, runOperation, type Operation } from "../../amplify/functions/communications/operations";
import { ProducerEmailSetupError } from "../../amplify/functions/communications/producerEmail";
import { permittedConversation, FrontScopeError, FrontPersonalAccessError, FrontSeenAccessError } from "../../amplify/functions/communications/providers";
import { dialpadEvent, processEvent, ingestFrontMessage } from "../../amplify/functions/communications/events";
import { renderIntakeBrief } from "../../amplify/functions/lead-intake/brief";
const emailIdentity = (id = "brian") => ({ frontId: `tea_${id}`, channelId: `cha_${id}`, senderEmail: `${id}@protectmyhoa.com`, signatureId: `sig_${id}`, signatureMode: "FRONT" as const });
const NOW = "2026-09-08T14:00:00.000Z";
const record = (id: string) => h.records.get(`comms:${id}`)!;
const entries = (kind: string) => [...h.records.values()].filter(r => r.kind === kind);
async function lead() { const wf = await defaultWorkflow("a1", "Willow HOA"); return save(row("WORKFLOW", "workflow:a1", { ...wf, conversationId: "cnv_a" }, { accountId: "a1" })); }
async function inbound(id = "m1", at = NOW, extra: Partial<Communication> = {}) { const c: Communication = { id: `comm:${id}`, providerId: id, provider: "front", frontDraft: false, channel: "EMAIL", direction: "INBOUND", accountId: "a1", conversationId: "cnv_a", at, status: extra.direction === "OUTBOUND" ? "SENT" : "RECEIVED", text: "A message about the policy", version: 1, ...extra }; await save(row("COMMUNICATION", c.id, c, { accountId: c.accountId })); return c; }
/** Import a historical row as it existed before task retirement. */
async function seedLegacyPromise(input: any, actor: string) {
  void actor;
  const data = { id: input.id ?? "historical-task", status: "OPEN", version: 1, ...input };
  const historical = { ...row("TASK", data.id, data, { accountId: data.accountId }), dueAt: data.dueAt, dueGroup: "DUE", workKind: "TASK", workAt: data.dueAt };
  h.records.set(`comms:${data.id}`, historical);
  return data;
}
beforeEach(async () => {
  vi.useFakeTimers(); vi.setSystemTime(NOW); h.records.clear(); h.transactions.length = 0; h.inFlight = 0; h.maxInFlight = 0; h.fail = false; h.failAt = undefined; h.accountError = false; h.userEnabled = true; h.writeError = undefined; h.dueQueryDelayMs = 0; vi.clearAllMocks();
  h.disabledUsers.clear(); h.nonProducers.clear(); h.deactivatedUsers.clear();
  h.groupReads.length = 0;
  h.writeErrors.length = 0;
  h.reads.length = 0; h.readFailureId = undefined; h.beforeWrite = undefined; h.userReads.length = 0; h.queries.length = 0; h.userError = undefined; h.queryError = undefined;
  h.producerEmail.mockReset().mockImplementation(async member => emailIdentity(member.userId));
  h.deletionQuery.mockReset();
  h.completeQuery.mockReset();
  delete process.env.ACCESS_API_ID;
  h.cognitoList.mockReset().mockResolvedValue(undefined);
  h.batch.mockReset().mockImplementation((p: { RequestItems: Record<string, { Keys: { id: string }[] }> }) => ({
    Responses: Object.fromEntries(Object.entries(p.RequestItems).map(([name, request]) => [name,
      request.Keys.map(key => h.records.get(`${name}:${key.id}`)).filter(Boolean).map(item => structuredClone(item)).reverse(),
    ])),
  }));
  Object.assign(process.env, { USER_ACCESS_TABLE: "access", COMMUNICATION_TABLE: "comms", ACTIVITY_TABLE: "Activity", ACCOUNT_TABLE: "Account", CONTACT_TABLE: "Contact", PRIOR_CARRIER_TABLE: "PriorCarrier", LEAD_REPLY_TABLE: "LeadReply", USER_POOL_ID: "pool", CRM_BASE_URL: "https://crm.example.test", QUOTE_TABLE: "Quote", CERTIFICATE_TABLE: "Certificate", DOCUMENT_TABLE: "Document", LEAD_DELETION_POLICY_TABLE: 'Policy', LEAD_DELETION_POLICY_INDEX: 'gsi-Account.policies', LEAD_DELETION_INVOICE_TABLE: 'Invoice', LEAD_DELETION_INVOICE_INDEX: 'gsi-Account.invoices' });
  h.c = { frontCompanyId: "cmp_a", environment: "main", defaultUserId: "brian", frontSender: "sales@protectmyhoa.com", frontInboxId: "inb_a", frontChannelId: "cha_a", holidays: [], paused: false, activatedAt: "2026-09-01T00:00:00Z", allowedInboxIds: [], testRecipients: [], dialpadNumbers: ["+15082332261", "+16175550123"], sharedSmsNumber: "+15082332261", version: 1 };
  await save(row("ELIGIBILITY", "eligibility:brian", { userId: "brian", name: "Brian Cole", email: "brian@example.com", salesperson: true, champion: true, enabled: true }));
  await save(row("TEAM_ROUTING", "team-routing", { ownerId: "brian", members: [] }));
  h.records.set("comms:migration:website-producers:v2", row("MIGRATION", "migration:website-producers:v2", { complete: true }));
  h.update.mockResolvedValue({ data: {} });
  h.accountList.mockReset().mockResolvedValue({ data: [] });
  h.profileList.mockReset().mockImplementation(async () => ({ data: [...h.records.entries()].filter(([key]) => key.startsWith("UserProfile:")).map(([, profile]) => profile) }));
  h.profileByUser.mockReset().mockImplementation(async ({ userId }: { userId: string }) => ({ data: h.records.has(`UserProfile:${userId}`) ? [h.records.get(`UserProfile:${userId}`)] : [] }));
  h.front.mockImplementation(async (path: string) => path.includes("/messages") && path.includes("/conversations") ? { _results: [] } : {});
});
afterEach(() => vi.useRealTimers());
describe('complete communications reads', () => {
  const accountReadError = 'Account communication records could not be loaded completely';
  const teamReadError = 'Team eligibility records could not be loaded completely';
  function repeatedPrivatePages(index: string) {
    let calls = 0;
    h.completeQuery.mockImplementation(async request => {
      if (request.IndexName !== index) return;
      calls++;
      if (calls > 2) throw new Error('An unsafe third page was fetched');
      return { Items: [], LastEvaluatedKey: { id: 'repeated' } };
    });
  }
  function repeatedRelation() {
    return vi.fn().mockResolvedValueOnce({ data: [], nextToken: 'repeated' })
      .mockResolvedValueOnce({ data: [], nextToken: 'repeated' })
      .mockRejectedValue(new Error('An unsafe third page was fetched'));
  }
  it('rejects a repeated private-account cursor without returning a partial history', async () => {
    repeatedPrivatePages('account');
    const { accountRows } = await import('../../amplify/functions/communications/workflow');
    await expect(accountRows('a1', 'COMMUNICATION')).rejects.toThrow(accountReadError);
    expect(h.completeQuery).toHaveBeenCalledTimes(2);
    expect(h.queries.every(query => query.ExpressionAttributeValues[':k'] === 'a1' && query.ExpressionAttributeValues[':prefix'] === 'COMMUNICATION#' && query.Limit === 100)).toBe(true);
  });
  it('rejects a repeated eligibility cursor instead of routing with an incomplete team', async () => {
    repeatedPrivatePages('kind');
    const { team } = await import('../../amplify/functions/communications/workflow');
    await expect(team()).rejects.toThrow(teamReadError);
    expect(h.completeQuery).toHaveBeenCalledTimes(2);
  });
  it('stops an advancing team cursor at the page budget', async () => {
    let calls = 0;
    h.completeQuery.mockImplementation(async () => {
      if (++calls > 20) throw new Error('An unsafe twenty-first page was fetched');
      return { Items: [], LastEvaluatedKey: { id: `page-${calls}` } };
    });
    const { team } = await import('../../amplify/functions/communications/workflow');
    await expect(team()).rejects.toThrow(teamReadError);
    expect(calls).toBe(20);
  });
  it('stops before another account page when its read deadline is exhausted', async () => {
    h.completeQuery.mockImplementationOnce(async () => {
      vi.setSystemTime(Date.now() + 8001);
      return { Items: [], LastEvaluatedKey: { id: 'next' } };
    }).mockRejectedValue(new Error('An unsafe page after the deadline was fetched'));
    const { accountRows } = await import('../../amplify/functions/communications/workflow');
    await expect(accountRows('a1', 'COMMUNICATION')).rejects.toThrow(accountReadError);
    expect(h.completeQuery).toHaveBeenCalledTimes(1);
  });
  it('keeps empty filtered pages and all subsequent contact data in order', async () => {
    const contacts = vi.fn().mockResolvedValueOnce({ data: [], nextToken: 'empty' })
      .mockResolvedValueOnce({ data: [{ email: 'first@example.com' }], nextToken: 'last' })
      .mockResolvedValueOnce({ data: [{ phone: '+15085550123' }] });
    h.records.set('Account:a1', { contacts });
    const { accountContactPairs } = await import('../../amplify/functions/communications/contactProgress');
    expect(await accountContactPairs('a1')).toEqual([{ email: 'first@example.com' }, { phone: '+15085550123' }]);
    expect(contacts.mock.calls).toEqual([[{ limit: 100, nextToken: undefined }], [{ limit: 100, nextToken: 'empty' }], [{ limit: 100, nextToken: 'last' }]]);
  });
  it('rejects repeated contact pages before they can become identity evidence', async () => {
    const contacts = repeatedRelation();
    h.records.set('Account:a1', { contacts });
    const { accountContactPairs } = await import('../../amplify/functions/communications/contactProgress');
    await expect(accountContactPairs('a1')).rejects.toThrow("The lead's contacts could not be loaded");
    expect(contacts).toHaveBeenCalledTimes(2);
  });
  it('preserves a late GraphQL page error instead of publishing partial contact evidence', async () => {
    const contacts = vi.fn().mockResolvedValueOnce({ data: [{ email: 'first@example.com' }], nextToken: 'next' })
      .mockResolvedValueOnce({ data: [], errors: [{ message: 'Unauthorized' }] });
    h.records.set('Account:a1', { contacts });
    const { accountContactPairs } = await import('../../amplify/functions/communications/contactProgress');
    await expect(accountContactPairs('a1')).rejects.toThrow("The lead's contacts could not be loaded");
  });
  it('refuses routing reconciliation when quote pagination repeats, without committing a partial quote state', async () => {
    const wf = await lead(), quotes = repeatedRelation();
    h.records.set('Account:a1', { quotes });
    const before = h.transactions.length;
    const { reconcileAccountWork } = await import('../../amplify/functions/communications/coverage');
    await expect(reconcileAccountWork({ id: 'a1', name: 'Willow HOA', createdAt: NOW, updatedAt: NOW }, wf)).rejects.toThrow('Account records could not be verified');
    expect(quotes).toHaveBeenCalledTimes(2);
    expect(h.transactions).toHaveLength(before);
  });
  it('refuses a commercial-package write when its complete quote read repeats', async () => {
    const quotes = repeatedRelation();
    h.records.set('Account:a1', { quotes });
    const before = h.transactions.length;
    const { saveCommercial } = await import('../../amplify/functions/communications/commercial');
    await expect(saveCommercial({ accountId: 'a1', version: 0, action: 'SAVE_OPTION', quoteIds: ['q1'], name: 'Property', requiredLines: ['Property'], reviewed: true }, 'brian')).rejects.toThrow('Could not load quotes');
    expect(quotes).toHaveBeenCalledTimes(2);
    expect(h.transactions).toHaveLength(before);
  });
  it('fails the team API without returning profiles from repeated pages', async () => {
    h.profileList.mockImplementation(repeatedRelation());
    const { handler } = await import('../../amplify/functions/communications/handler');
    expect(await handler({ arguments: { readOperation: 'team' }, identity: { sub: 'brian', groups: ['ADMIN'] } as never })).toMatchObject({ ok: false, error: 'Could not load teammates' });
    expect(h.profileList).toHaveBeenCalledTimes(2);
  });
});

describe('Front sidebar leads', () => {
  beforeEach(() => {
    vi.stubEnv('ACCESS_API_ID', 'fixture');
    vi.stubEnv('ACCESS_TABLES', JSON.stringify({ Account: 'Account', Contact: 'Contact', Quote: 'Quote' }));
    vi.stubEnv('ACCESS_INDEXES', JSON.stringify({ 'Contact.accountId': 'gsi-Account.contacts', 'Quote.accountId': 'gsi-Account.quotes' }));
    const key = 'duplicate-review:v1:state';
    h.records.set('comms:' + key, row('DUPLICATE_STATE', key, {
      ready: true, secret: 'fixture', seq: 0, actors: [], actions: [],
    }));
  });
  afterEach(() => vi.unstubAllEnvs());

  const account = { name: 'Maple Court HOA', leadSource: 'EMAIL', address: '10 Willow Ave', unitCount: 12 };
  const input = {
    requestId: 'front-create-lead-123456789', fields: account,
    front: { conversationId: 'cnv_maple', carrierName: 'Example Mutual', contact: { name: 'Pat', email: 'pat@example.test' } },
  };
  async function run(operation: string, values: unknown, actor = 'brian') {
    const { handler } = await import('../../amplify/functions/communications/handler');
    return handler({ arguments: { operation, input: values }, identity: { sub: actor, groups: ['PRODUCER'] } as never }) as Promise<{ ok: boolean; id: string; error?: string }>;
  }
  it('saves the reviewed lead, primary contact, coverage and link together, without sending a reply', async () => {
    const count = h.transactions.length;
    const result = await run('createLead', input);
    expect(result.ok, result.error).toBe(true);
    expect(h.transactions).toHaveLength(count + 1);
    expect(h.records.get('Account:' + result.id)).toMatchObject({ ...account, stage: 'LEAD', lastWriteBy: 'brian' });
    expect(record('workflow:' + result.id).data).toMatchObject({ salespersonId: 'brian', conversationId: 'cnv_maple' });
    expect(record('front-link:cnv_maple').data).toMatchObject({ accountId: result.id, purpose: 'PROSPECT', context: 'LEAD' });
    expect(record('conversation-backfill:cnv_maple').accountId).toBe(result.id);
    const created = [...h.records.values()].filter(item => item.accountId === result.id);
    expect(created).toContainEqual(expect.objectContaining({ __typename: 'Contact', name: 'Pat', isPrimary: true, email: 'pat@example.test' }));
    expect(created).toContainEqual(expect.objectContaining({ __typename: 'PriorCarrier', carrierName: 'Example Mutual' }));
    expect(entries('OPERATION').filter(entry => entry.data.type !== 'ASSIGN')).toEqual([]);
    expect(await run('createLead', input)).toEqual(result);
    expect(await run('createLead', { ...input, fields: { ...account, name: 'Other' } })).toMatchObject({ ok: false });
    expect(await run('createLead', { ...input, requestId: 'front-another-request-12345' })).toMatchObject({ ok: false });
    expect(h.transactions).toHaveLength(count + 1);
  });
  it('uses the production model bindings without separate contact or prior carrier variables', async () => {
    vi.stubEnv('CONTACT_TABLE', undefined);
    vi.stubEnv('PRIOR_CARRIER_TABLE', undefined);
    const created = await run('createLead', input);
    expect(created.ok, created.error).toBe(true);
    const keys = [...h.records.keys()];
    expect(keys.some(k => k.startsWith('Contact-fixture-NONE:'))).toBe(true);
    expect(keys.some(k => k.startsWith('PriorCarrier-fixture-NONE:'))).toBe(true);
    const { frontAccountRows } = await import('../../amplify/functions/communications/frontLead');
    const result = await frontAccountRows('Contact', created.id);
    expect(result.data).toMatchObject([{ name: 'Pat', accountId: created.id }]);
    vi.stubEnv('ACCESS_INDEXES', '{}');
    await expect(frontAccountRows('Contact', created.id)).rejects.toThrow('Account lookup is not configured.');
  });

  it('requires CRM duplicate review before linking a second conversation to a newly created copy', async () => {
    const created = await run('createLead', input);
    expect(created.ok, created.error).toBe(true);
    const duplicate = await run('createLead', {
      ...input, requestId: 'front-create-duplicate-12345',
      front: { ...input.front, conversationId: 'cnv_copy' },
    });
    expect(duplicate.ok, duplicate.error).toBe(false);
    expect(entries('MANUAL_REQUEST')).toHaveLength(1);
    expect(record('front-link:cnv_copy')).toBeUndefined();
    expect(h.records.has('Account:' + created.id)).toBe(true);
  });

  it('rejects invalid contacts, out-of-scope conversations and concurrent links without leaving a lead', async () => {
    expect((await run('createLead', { ...input, front: { ...input.front, contact: { name: 'Pat', email: 'broken' } } })).ok).toBe(false);
    vi.mocked(permittedConversation).mockRejectedValueOnce(new Error('Outside permitted inboxes'));
    expect((await run('createLead', input)).ok).toBe(false);
    h.beforeWrite = () => h.records.set('comms:front-link:cnv_maple', row('LINK', 'front-link:cnv_maple', { accountId: 'winner' }, { accountId: 'winner' }));
    expect((await run('createLead', input)).ok).toBe(false);
    expect(entries('MANUAL_REQUEST')).toEqual([]);
    expect([...h.records.keys()].some(key => /^(Account|Contact|PriorCarrier):/.test(key))).toBe(false);
    expect(record('front-link:cnv_maple').accountId).toBe('winner');
  });

  it('rechecks assignment when linking and leaves a newly deleted account untouched', async () => {
    await lead();
    const link = { accountId: 'a1', conversationId: 'cnv_a', purpose: 'PROSPECT' };
    expect((await run('linkConversation', link, 'sally')).ok).toBe(false);
    h.beforeWrite = () => h.records.set('comms:deleted-account:a1', row('DELETED_ACCOUNT', 'deleted-account:a1', { accountId: 'a1' }));
    expect((await run('linkConversation', link)).ok).toBe(false);
    expect(h.records.has('comms:front-link:cnv_a')).toBe(false);
  });
  async function editable() {
    await lead();
    await save(row('LINK', 'front-link:cnv_a', { accountId: 'a1', conversationId: 'cnv_a' }, { accountId: 'a1' }));
    h.records.set('Account:a1', { id: 'a1', ...account, updatedAt: NOW, stage: 'LEAD', notes: 'Existing notes' });
    h.records.set('Contact:c1', { id: 'c1', accountId: 'a1', updatedAt: NOW, name: 'Pat', phone: '6175550100', isPrimary: true });
    h.records.set('PriorCarrier:p1', { id: 'p1', accountId: 'a1', updatedAt: NOW, carrierName: 'Old', policyNumber: 'ABC123' });
    return {
      accountId: 'a1', conversationId: 'cnv_a', updatedAt: NOW,
      fields: { name: 'Maple Grove HOA', zip: '02110', currentPolicyExpiration: '2027-11-10', unitCount: 32, stage: 'CLIENT', leadSource: 'PHONE' },
      contact: { id: 'c1', updatedAt: NOW, name: 'Pat Lee', email: 'pat@example.test' },
      carrier: { id: 'p1', updatedAt: NOW, carrierName: 'Maple Insurance' },
    };
  }
  it('updates the selected current rows only, preserves unrelated fields and rejects a stale replay', async () => {
    const edit = await editable();
    const result = await run('updateFrontLead', edit);
    expect(result.ok, result.error).toBe(true);
    expect(entries('DUPLICATE_INDEX').length).toBeGreaterThan(0);
    expect(h.records.get('Account:a1')).toMatchObject({ name: 'Maple Grove HOA', unitCount: 32, zip: '02110', notes: 'Existing notes', stage: 'LEAD', leadSource: 'EMAIL', lastWriteBy: 'brian' });
    expect(record('workflow:a1').data.name).toBe('Maple Grove HOA');
    expect(h.records.get('Contact:c1')).toMatchObject({ name: 'Pat Lee', isPrimary: true, phone: null });
    expect(h.records.get('PriorCarrier:p1')).toMatchObject({ carrierName: 'Maple Insurance', policyNumber: 'ABC123' });
    expect((await run('updateFrontLead', edit)).ok).toBe(false);
  });
  it('refuses cross-account, former contact, reassigned, client and racing edits without partial writes', async () => {
    const edit = await editable();
    const count = h.transactions.length;
    expect((await run('updateFrontLead', edit, 'sally')).ok).toBe(false);
    expect((await run('updateFrontLead', { ...edit, conversationId: 'cnv_other' })).ok).toBe(false);
    h.records.get('Contact:c1')!.validUntil = '2026-08-27';
    expect((await run('updateFrontLead', edit)).ok).toBe(false);
    delete h.records.get('Contact:c1')!.validUntil;
    h.records.get('PriorCarrier:p1')!.accountId = 'unrelated';
    expect((await run('updateFrontLead', edit)).ok).toBe(false);
    h.records.get('PriorCarrier:p1')!.accountId = 'a1';
    h.records.get('Account:a1')!.stage = 'CLIENT';
    expect((await run('updateFrontLead', edit)).ok).toBe(false);
    h.records.get('Account:a1')!.stage = 'LEAD';
    h.beforeWrite = () => { h.records.get('Contact:c1')!.updatedAt = '2026-09-08T15:00:00Z'; };
    expect((await run('updateFrontLead', edit)).ok).toBe(false);
    expect(h.transactions).toHaveLength(count);
    expect(h.records.get('Account:a1')!.unitCount).toBe(12);
  });
  it('adds an approved email contact alongside the primary and rejects duplicate and stale updates', async () => {
    await editable();
    // A filtered hasMany scan can report a cursor for other accounts.
    h.records.get('Account:a1')!.contacts = async () => ({ data: [], nextToken: 'unrelated' });
    const changes = { accountId: 'a1', conversationId: 'cnv_a', updatedAt: NOW, fields: { currentPolicyExpiration: '2027-10-31' },
      contact: { addContact: true, name: 'Alex Rivera', email: 'alex@example.test' } };
    expect((await run('updateFrontLead', changes)).ok).toBe(true);
    expect(h.records.get('Contact:c1')).toMatchObject({ name: 'Pat', isPrimary: true });
    expect([...h.records.entries()].filter(([key]) => key.startsWith('Contact:')).map(([,v]) => v))
      .toContainEqual(expect.objectContaining({ name: 'Alex Rivera', isPrimary: false }));
    expect((await run('updateFrontLead', changes)).ok).toBe(false);
    const updatedAt = h.records.get('Account:a1')!.updatedAt;
    expect(await run('updateFrontLead', { ...changes, updatedAt, fields: { unitCount: 27 },
      contact: { ...changes.contact, email: 'ALEX@example.test' } })).toMatchObject({ ok: false, error: expect.stringMatching(/already/) });
    expect(h.records.get('Account:a1')!.unitCount).toBe(12);
  });
  const transfer = { accountId: 'a1', conversationId: 'cnv_a', version: 1, handoffVersion: 0,
    decision: 'REQUEST', details: { to: 'sally', summary: 'Renewal soon', outstanding: 'Loss runs', nextAction: 'Call Pat' } };
  async function access(operation: string, input: unknown, admin = true, read = false) {
    const { handler } = await import('../../amplify/functions/communications/handler');
    return handler({ arguments: read ? { readOperation: operation, input } : { operation, input },
      identity: { sub: admin ? 'admin' : 'brian', groups: [admin ? 'ADMIN' : 'PRODUCER'] } as never });
  }
  const bookmark = 'pvt_' + '1'.repeat(64);
  it('creates a personal bookmark without a shared Front link, history import, assignment or provider access', async () => {
    const { permittedConversation } = await import('../../amplify/functions/communications/providers');
    vi.mocked(permittedConversation).mockClear();
    const personal = { ...input, front: { ...input.front, conversationId: bookmark } };
    const created = await run('createLead', personal);
    expect(created.ok, created.error).toBe(true);
    expect(await run('createLead', personal)).toEqual(created);
    expect(record('front-bookmark:brian:' + bookmark)).toMatchObject({ kind: 'FRONT_BOOKMARK', accountId: created.id });
    expect(record('workflow:' + created.id).data.conversationId).toBeUndefined();
    expect(await access('context', { conversationId: bookmark }, false, true)).toMatchObject({ workflow: { accountId: created.id } });
    expect(await access('context', { conversationId: bookmark }, true, true)).toMatchObject({ workflow: null });
    expect((await run('createLead', { ...personal, requestId: 'duplicate-creation-in-front-1234' })).ok).toBe(false);
    expect(entries('LINK')).toHaveLength(0);
    expect(h.records.has('comms:conversation-backfill:' + bookmark)).toBe(false);
    expect(entries('OPERATION')).toHaveLength(0);
    expect(permittedConversation).not.toHaveBeenCalled();
  });
  it('keeps configured shared visibility without enabling transfers, private bookmarks or edits', async () => {
    await editable();
    const { handler } = await import('../../amplify/functions/communications/handler');
    const read = (conversationId: string) => handler({
      arguments: { readOperation: 'context', input: { conversationId } },
      identity: { sub: 'sally', groups: ['PRODUCER'] } as never,
    });
    expect(await read('cnv_a')).toMatchObject({ ok: false });
    const key = 'settings:salesperson-access:v1';
    h.records.set('comms:' + key, row('SETTINGS', key, {
      policy: { visibility: 'LEADS', level: 'READ', send: false, invoice: false, bind: false },
    }));
    expect(await read('cnv_a')).toMatchObject({
      ok: true, workflow: { accountId: 'a1' },
      frontContext: { sharedAccess: { collaborate: false, send: false } },
    });
    expect(await run('frontHandoff', transfer, 'sally')).toMatchObject({ ok: false });
    expect(await run('updateFrontLead', { accountId: 'a1', conversationId: 'cnv_a', updatedAt: NOW, fields: { unitCount: 29 } }, 'sally')).toMatchObject({ ok: false });
    const personal = 'front-bookmark:sally:' + bookmark;
    h.records.set('comms:' + personal, row('FRONT_BOOKMARK', personal, { accountId: 'a1' }, { accountId: 'a1' }));
    expect(await read(bookmark)).toMatchObject({ ok: false });
  });

  it('links an existing lead only for its owner and keeps private mail out of the admin transfer', async () => {
    const edit = await editable();
    const link = { accountId: 'a1', conversationId: bookmark };
    const primary = record('workflow:a1').data.conversationId;
    expect((await run('linkConversation', link, 'sally')).ok).toBe(false);
    expect((await run('linkConversation', link)).ok).toBe(true);
    expect(record('workflow:a1').data.conversationId).toEqual(primary);
    expect((await run('updateFrontLead', { ...edit, ...link, fields: { unitCount: 21 } }, 'sally')).ok).toBe(false);
    expect((await run('updateFrontLead', { ...edit, ...link, fields: { unitCount: 21 } })).ok).toBe(true);
    expect((await run('frontHandoff', { ...transfer, ...link })).ok).toBe(true);
    expect(await access('frontHandoffQueue', {}, true, true)).toMatchObject({ items: [
      { accountId: 'a1', conversationId: bookmark, review: { summary: 'Renewal soon', version: 1, handoffVersion: 1 } },
    ] });
    const approve = { ...transfer, ...link, decision: 'APPROVE', handoffVersion: 1 };
    expect(await access('frontHandoff', { ...approve, conversationId: 'pvt_' + '2'.repeat(64) })).toMatchObject({ ok: false });
    expect(await access('frontHandoff', approve)).toMatchObject({ ok: true });
    expect(record('workflow:a1').data.salespersonId).toBe('sally');
    expect(await access('context', { conversationId: bookmark }, false, true)).toMatchObject({ ok: false });
    expect(entries('COMMUNICATION').every(r => !r.data.conversationId)).toBe(true);
    expect(entries('OPERATION')).toHaveLength(0);
  });
  it('does not hide suggestions or imply more quotes when only unrelated scan results remain', async () => {
    await editable();
    const unrelated = async () => ({ data: [], nextToken: 'another-account' });
    Object.assign(h.records.get('Account:a1')!, { contacts: unrelated, quotes: unrelated });
    for (let i = 0; i < 30; i++) {
      h.records.set('Contact:other' + i, { id: 'other' + i, accountId: 'elsewhere' });
      h.records.set('Quote:other' + i, { id: 'other' + i, accountId: 'elsewhere' });
    }
    expect(await access('accountSummary', { accountId: 'a1' }, false, true)).toMatchObject({ ok: true, summary: {
      contacts: [{ id: 'c1', name: 'Pat' }], quotes: [], moreContacts: false, moreQuotes: false, more: false,
    } });
    for (const index of ['gsi-Account.contacts', 'gsi-Account.quotes']) {
      expect(h.queries).toContainEqual(expect.objectContaining({
        IndexName: index, KeyConditionExpression: 'accountId = :account',
        ExpressionAttributeValues: { ':account': 'a1' }, Limit: 26,
      }));
    }
  });
  it('summarizes only this account’s documents and reports incomplete pages', async () => {
    await editable();
    h.records.set('Document:d', { id: 'd', entityId: 'a1', entityType: 'ACCOUNT', name: 'Claims.pdf', category: 'LOSS_RUNS' });
    h.records.set('Document:e', { id: 'e', entityId: 'a2', entityType: 'ACCOUNT', name: 'Other.pdf', category: 'LOSS_RUNS' });
    for (let i = 0; i < 26; i++) h.records.set('Quote:q' + i, { id: 'q' + i, accountId: 'a1', status: 'QUOTED' });
    expect(await access('accountSummary', { accountId: 'a1' }, false, true)).toMatchObject({ ok: true, summary: {
      address: '10 Willow Ave', unitCount: 12, updatedAt: NOW, moreQuotes: true, moreDocuments: false,
      documents: [{ name: 'Claims.pdf', category: 'LOSS_RUNS' }],
    } });
  });
  it('requires admin approval, keeps the original briefing, and transfers ownership with a single internal note', async () => {
    await editable();
    expect(await run('frontHandoff', transfer)).toMatchObject({ ok: true });
    expect(record('workflow:a1').data.salespersonId).toBe('brian');
    expect(record('front-handoff:a1').data).toMatchObject({ status: 'PENDING', requestedBy: 'brian', ...transfer.details });
    expect(await access('frontHandoffQueue', {}, false, true)).toMatchObject({ ok: false });
    expect(await access('frontHandoffQueue', {}, true, true)).toMatchObject({ ok: true, items: [{ accountId: 'a1', conversationId: 'cnv_a' }] });
    expect(await access('context', { conversationId: 'cnv_a' }, true, true)).toMatchObject({ frontHandoff: { status: 'PENDING' } });
    const approval = { ...transfer, handoffVersion: 1, decision: 'APPROVE', details: { ...transfer.details, to: 'tampered' } };
    expect((await run('frontHandoff', approval)).ok).toBe(false);
    expect((await run('frontHandoff', { ...transfer, decision: 'TRANSFER' })).ok).toBe(false);
    expect(await access('frontHandoff', approval)).toMatchObject({ ok: true });
    expect(record('workflow:a1').data.salespersonId).toBe('sally');
    expect(record('front-handoff:a1').data).toMatchObject({ status: 'COMPLETED', to: 'sally', nextAction: 'Call Pat' });
    expect(entries('COMMUNICATION').filter(r => r.data.text.includes('Handoff completed'))).toHaveLength(1);
    expect(entries('OPERATION').filter(r => r.data.type !== 'ASSIGN')).toHaveLength(0);
    expect(await access('frontHandoffQueue', {}, true, true)).toMatchObject({ items: [] });
    expect(await access('frontHandoff', approval)).toMatchObject({ ok: false });
  });
  it('blocks wrong threads, ineligible recipients, stale requests and partial transfers', async () => {
    await editable();
    expect((await run('frontHandoff', { ...transfer, conversationId: 'cnv_x' })).ok).toBe(false);
    expect((await run('frontHandoff', transfer, 'unassigned')).ok).toBe(false);
    expect((await run('frontHandoff', { ...transfer, details: { ...transfer.details, nextAction: ' ' } })).ok).toBe(false);
    h.nonProducers.add('sally');
    expect((await run('frontHandoff', transfer)).ok).toBe(false);
    h.nonProducers.clear();
    h.beforeWrite = () => { record('front-link:cnv_a').version++; };
    expect(await access('frontHandoff', { ...transfer, decision: 'TRANSFER' })).toMatchObject({ ok: false });
    expect(record('workflow:a1').data.salespersonId).toBe('brian');
    expect(entries('COMMUNICATION')).toHaveLength(0);
    expect((await run('frontHandoff', transfer)).ok).toBe(true);
    expect((await run('frontHandoff', transfer)).ok).toBe(false);
    const approval = { ...transfer, handoffVersion: 1, decision: 'APPROVE' };
    h.disabledUsers.add('sally');
    expect(await access('frontHandoff', approval)).toMatchObject({ ok: false });
    expect(record('front-handoff:a1').data.status).toBe('PENDING');
    expect((await run('frontHandoff', { ...approval, decision: 'CANCEL' })).ok).toBe(true);
    expect(record('front-handoff:a1').data.status).toBe('CANCELLED');
    expect(record('workflow:a1').data.salespersonId).toBe('brian');
  });
  it('preserves next actions across CRM rescheduling and clears them on completion', async () => {
    await editable();
    const { saveLeadSnooze } = await import('../../amplify/functions/communications/snooze');
    const values = { accountId: 'a1', followUpOn: '2026-09-10', note: 'Ask about the renewal.' };
    await expect(saveLeadSnooze({ ...values, version: 0, action: ' ' }, 'brian', false)).rejects.toThrow(/action/);
    const saved = await saveLeadSnooze({ ...values, version: 0, action: ' Call Pat ' }, 'brian', false);
    expect(saved.action).toBe('Call Pat');
    const moved = await saveLeadSnooze({ ...values, version: 1, followUpOn: '2026-09-11' }, 'brian', false);
    expect(moved.action).toBe('Call Pat');
    const done = await saveLeadSnooze({ accountId: 'a1', version: 2, followUpOn: null, note: '' }, 'brian', false);
    expect(done.action).toBeUndefined();
    expect(done.note).toBe('');
  });
});

describe('producer lead snoozes', () => {
  const input = { accountId: 'a1', version: 0, followUpOn: '2026-09-10', note: '  Call after the board meeting  ' };
  async function setup() {
    await lead();
    h.records.set('Account:a1', { id: 'a1', stage: 'LEAD', name: 'Willow HOA', updatedAt: NOW });
    return (await import('../../amplify/functions/communications/snooze')).saveLeadSnooze;
  }
  it('saves and audits a date without creating tasks, deliveries or queue work', async () => {
    const write = await setup();
    expect(await write(input, 'brian', false)).toEqual({ ...input, version: 1, note: 'Call after the board meeting', updatedAt: NOW, updatedBy: 'brian' });
    expect(record('lead-snooze:a1')).toMatchObject({ kind: 'LEAD_SNOOZE', accountId: 'a1', version: 1, accountSort: expect.stringMatching(/^LEAD_SNOOZE#/) });
    for (const field of ['dueAt', 'dueGroup', 'workKind', 'workAt']) expect(record('lead-snooze:a1')).not.toHaveProperty(field);
    for (const kind of ['TASK', 'NOTIFICATION', 'OPERATION', 'LIFECYCLE']) expect(entries(kind)).toHaveLength(0);
    expect([...h.records.values()].filter(r => r.__typename === 'Activity')).toMatchObject([{ actor: 'brian', summary: 'Lead snoozed until follow-up' }]);
    expect(h.front).not.toHaveBeenCalled(); expect(h.dialpad).not.toHaveBeenCalled();
  });
  it('keeps a cleared row versioned and rejects stale changes without losing the clear', async () => {
    const write = await setup();
    await write(input, 'brian', false);
    expect(await write({ ...input, version: 1, followUpOn: null }, 'brian', false)).toMatchObject({ version: 2, followUpOn: null, note: '' });
    await expect(write(input, 'brian', false)).rejects.toThrow('Refresh before saving');
    await expect(write({ ...input, version: 1 }, 'brian', false)).rejects.toThrow('Refresh before saving');
    expect(record('lead-snooze:a1').data).toMatchObject({ version: 2, followUpOn: null });
  });
  it('allows one competing first save and tells the other editor to refresh', async () => {
    const write = await setup();
    const results = await Promise.allSettled([write(input, 'brian', false), write({ ...input, followUpOn: '2026-09-11' }, 'brian', false)]);
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter(r => r.status === 'rejected')).toMatchObject([{ reason: expect.objectContaining({ message: expect.stringContaining('Refresh before saving') }) }]);
    expect(record('lead-snooze:a1').version).toBe(1);
    expect([...h.records.values()].filter(r => r.__typename === 'Activity')).toHaveLength(1);
  });
  it.each(['assignment', 'binding', 'deletion', 'account removal'])('fences a concurrent %s before saving or auditing', async change => {
    const write = await setup();
    h.beforeWrite = () => {
      if (change === 'assignment') h.records.set('comms:workflow:a1', { ...record('workflow:a1'), version: 2, data: { ...record('workflow:a1').data, salespersonId: 'other' } });
      if (change === 'binding') h.records.get('Account:a1')!.stage = 'CLIENT';
      if (change === 'deletion') h.records.set('comms:deleted-account:a1', row('DELETED_ACCOUNT', 'deleted-account:a1', {}));
      if (change === 'account removal') h.records.delete('Account:a1');
    };
    await expect(write(input, 'brian', false)).rejects.toThrow('Refresh before saving');
    expect(record('lead-snooze:a1')).toBeUndefined();
    expect([...h.records.values()].filter(r => r.__typename === 'Activity')).toHaveLength(0);
  });
  it('rechecks ownership and permits an administrator to snooze a lead without initializing its workflow', async () => {
    const write = await setup();
    await expect(write(input, 'other', false)).rejects.toThrow('assigned leads');
    h.records.delete('comms:workflow:a1');
    await expect(write(input, 'brian', false)).rejects.toThrow('assigned leads');
    expect(await write(input, 'admin', true)).toMatchObject({ version: 1, updatedBy: 'admin' });
    expect(record('workflow:a1')).toBeUndefined();
  });
  it('requires a real, readable lead and rejects already deleted accounts', async () => {
    const write = await setup();
    h.accountError = true;
    await expect(write(input, 'brian', false)).rejects.toThrow('Could not load this lead');
    h.accountError = false; h.records.get('Account:a1')!.stage = 'CLIENT';
    await expect(write(input, 'brian', false)).rejects.toThrow('only available for leads');
    h.records.get('Account:a1')!.stage = 'LEAD';
    h.records.set('comms:deleted-account:a1', row('DELETED_ACCOUNT', 'deleted-account:a1', {}));
    await expect(write(input, 'admin', true)).rejects.toThrow('being deleted');
    expect(record('lead-snooze:a1')).toBeUndefined();
  });
  it('validates dates against the Eastern calendar rather than the UTC day', async () => {
    const write = await setup();
    vi.setSystemTime('2026-09-09T02:00:00.000Z');
    await expect(write({ ...input, followUpOn: '2026-09-08' }, 'brian', false)).rejects.toThrow('after today');
    expect(await write({ ...input, followUpOn: '2026-09-09' }, 'brian', false)).toMatchObject({ followUpOn: '2026-09-09' });
  });
  it.each([
    { followUpOn: '2026-09-31' }, { followUpOn: 'tomorrow' }, { followUpOn: undefined },
    { note: 'x'.repeat(1001) }, { note: undefined }, { version: -1 }, { version: 0.5 }, { accountId: '../other' },
  ])('rejects malformed input before storing a snooze: %j', async invalid => {
    const write = await setup();
    await expect(write({ ...input, ...invalid }, 'brian', false)).rejects.toThrow();
    expect(record('lead-snooze:a1')).toBeUndefined();
  });
  it('preserves storage failures instead of reporting success or an empty read', async () => {
    const write = await setup();
    h.fail = true;
    await expect(write(input, 'brian', false)).rejects.toThrow('storage outage');
    h.fail = false; h.batch.mockRejectedValueOnce(new Error('Temporary read failure'));
    const { commercialTable } = await import('../../amplify/functions/communications/commercial');
    await expect(commercialTable(['a1'], ['a1'])).rejects.toThrow('Temporary read failure');
  });
  it('exposes source-row versions in table/context reads, including leads without a workflow', async () => {
    const { commercialTable } = await import('../../amplify/functions/communications/commercial');
    const { handler } = await import('../../amplify/functions/communications/handler');
    const identity = { sub: 'brian', groups: ['ADMIN'] } as never;
    const empty = { accountId: 'a1', version: 0, followUpOn: null, note: '' };
    expect(await commercialTable(['a1'], ['a1'])).toMatchObject([{ snooze: empty }]);
    expect(await handler({ arguments: { readOperation: 'context', input: { accountId: 'a1' } }, identity })).toMatchObject({ ok: true, workflow: null, snooze: empty });
    h.records.set('comms:lead-snooze:a1', { ...row('LEAD_SNOOZE', 'lead-snooze:a1', { ...input, version: 1 }), version: 4 });
    expect(await commercialTable(['a1'], ['a1'])).toMatchObject([{ snooze: { ...input, version: 4 } }]);
    expect(await handler({ arguments: { readOperation: 'context', input: { accountId: 'a1' } }, identity })).toMatchObject({ ok: true, snooze: { ...input, version: 4 } });
    h.records.set('Account:a1', { id: 'a1', stage: 'CLIENT' });
    h.reads.length = 0;
    const client = await handler({ arguments: { readOperation: 'context', input: { accountId: 'a1' } }, identity });
    expect(client).toMatchObject({ ok: true }); expect(client).not.toHaveProperty('snooze');
    expect(h.reads).not.toContain('lead-snooze:a1');
  });
  it('routes writes through active-role ownership checks and returns the saved snooze', async () => {
    await setup();
    const { handler } = await import('../../amplify/functions/communications/handler');
    const identity = { sub: 'other', groups: ['ADMIN', 'PRODUCER'] } as never;
    const event = { arguments: { operation: 'saveLeadSnooze', input }, identity };
    expect(await handler({ ...event, request: { headers: { 'x-crm-role': 'PRODUCER' } } })).toMatchObject({ ok: false, error: expect.stringContaining('assigned leads') });
    expect(await handler({ ...event, request: { headers: { 'x-crm-role': 'ADMIN' } } })).toMatchObject({ ok: true, snooze: { version: 1, followUpOn: input.followUpOn, updatedBy: 'other' } });
  });
});
describe('commercial table batched reads', () => {
  it('reads a full 25-account batch including requested follow-ups with one storage request', async () => {
    const accounts = Array.from({ length: 25 }, (_, index) => `a${index}`);
    h.records.set('comms:commercial:a1', { ...row('COMMERCIAL_PLAN', 'commercial:a1', { accountId: 'a1', estimatedCents: 10000 }), version: 7 });
    h.records.set('comms:workflow:a1', { ...row('WORKFLOW', 'workflow:a1', { accountId: 'a1', salespersonId: 'brian', disposition: 'ACTIVE', version: 1 }), version: 6 });
    h.records.set('comms:lead-snooze:a1', { ...row('LEAD_SNOOZE', 'lead-snooze:a1', { accountId: 'a1', followUpOn: '2026-09-10', note: 'Call back', version: 1 }), version: 3 });
    const { commercialTable } = await import('../../amplify/functions/communications/commercial');
    const results = await commercialTable(accounts, accounts);
    expect(h.batch).toHaveBeenCalledTimes(1);
    const request = h.batch.mock.calls[0][0].RequestItems.comms;
    expect(request.ConsistentRead).toBe(true);
    expect(request.Keys).toHaveLength(75);
    expect(new Set(request.Keys.map((key: { id: string }) => key.id)).size).toBe(75);
    expect(h.reads).toEqual([]);
    expect(results.map(result => result.accountId)).toEqual(accounts);
    expect(results[1]).toMatchObject({ accountId: 'a1', plan: { estimatedCents: 10000, version: 7 }, salespersonId: 'brian', workflowVersion: 6, disposition: 'ACTIVE', snooze: { version: 3, followUpOn: '2026-09-10', note: 'Call back' } });
    expect(results[0]).toMatchObject({ workflowVersion: 0, snooze: { accountId: 'a0', version: 0, followUpOn: null, note: '' } });
  });
  it.each([undefined, []])('omits follow-up reads unless explicitly requested: %j', async requested => {
    h.records.set('comms:lead-snooze:a1', row('LEAD_SNOOZE', 'lead-snooze:a1', { accountId: 'a1', followUpOn: '2026-09-10' }));
    const { commercialTable } = await import('../../amplify/functions/communications/commercial');
    const result = await commercialTable(['a1'], requested);
    expect(result[0]).not.toHaveProperty('snooze');
    expect(h.batch.mock.calls[0][0].RequestItems.comms.Keys).toEqual([{ id: 'commercial:a1' }, { id: 'workflow:a1' }]);
    expect(h.reads).toEqual([]);
  });
  it('reads follow-ups only for the requested account subset through the API', async () => {
    const { handler } = await import('../../amplify/functions/communications/handler');
    const result = await handler({ arguments: { readOperation: 'commercialTable', input: { accountIds: ['lead', 'client'], snoozeAccountIds: ['lead'] } }, identity: { sub: 'admin', groups: ['ADMIN'] } as never });
    expect(result).toMatchObject({ ok: true, items: [{ accountId: 'lead', snooze: { accountId: 'lead', version: 0 } }, { accountId: 'client' }] });
    expect((result as { items: Record<string, unknown>[] }).items[1]).not.toHaveProperty('snooze');
    const keys = h.batch.mock.calls[0][0].RequestItems.comms.Keys;
    expect(keys).toHaveLength(5);
    expect(keys).toContainEqual({ id: 'lead-snooze:lead' });
    expect(keys).not.toContainEqual({ id: 'lead-snooze:client' });
  });
  it.each([null, 'a1', ['other-account'], ['a1', 'a1'], [1], Array.from({ length: 26 }, (_, index) => `a${index}`)])('rejects an invalid follow-up subset before storage access: %j', async requested => {
    const { commercialTable } = await import('../../amplify/functions/communications/commercial');
    await expect(commercialTable(['a1'], requested)).rejects.toThrow('requested accounts');
    expect(h.batch).not.toHaveBeenCalled();
    expect(h.reads).toEqual([]);
  });
  it('never treats repeatedly unprocessed follow-ups as an empty snooze', async () => {
    h.batch.mockImplementation(input => ({ UnprocessedKeys: input.RequestItems }));
    const { commercialTable } = await import('../../amplify/functions/communications/commercial');
    const result = expect(commercialTable(['a1'], ['a1'])).rejects.toThrow('Communication batch read remains incomplete');
    await vi.runAllTimersAsync();
    await result;
    expect(h.batch).toHaveBeenCalledTimes(4);
  });
});

describe("inline salesperson assignment", () => {
  async function eligible(userId = "chosen", overrides = {}) {
    await save(row("ELIGIBILITY", `eligibility:${userId}`, { userId, name: userId, enabled: true, salesperson: true, ...overrides }));
  }

  it.each(["STAFF", "PRODUCER"])("rejects assignment writes from an active %s role before any workflow changes", async activeRole => {
    const { handler } = await import("../../amplify/functions/communications/handler");
    const workflow = await lead();
    const before = h.transactions.length;
    const event = {
      arguments: { operation: "setResponsibilities", input: { accountId: "a1", salespersonId: "brian", version: workflow.version } },
      identity: { sub: "brian", groups: ["ADMIN", activeRole] } as never,
      request: { headers: { "x-crm-role": activeRole } },
    };
    expect(await handler(event)).toMatchObject({ ok: false, error: "Only an admin can change the salesperson" });
    expect(h.transactions).toHaveLength(before);
    expect(record(workflow.id)).toEqual(workflow);
    expect(entries("ROLE_SYNC")).toHaveLength(0);
  });

  it("allows an active administrator to assign another eligible salesperson", async () => {
    const { handler } = await import("../../amplify/functions/communications/handler");
    await eligible();
    const workflow = await lead();
    expect(await handler({
      arguments: { operation: "setResponsibilities", input: { accountId: "a1", salespersonId: "chosen", version: workflow.version } },
      identity: { sub: "brian", groups: ["ADMIN", "PRODUCER"] } as never,
      request: { headers: { "x-crm-role": "ADMIN" } },
    })).toMatchObject({ ok: true, workflow: { salespersonId: "chosen", version: workflow.version + 1 } });
    expect(record(workflow.id).data.salespersonId).toBe("chosen");
  });

  it("returns the stored workflow version and zero for accounts without a workflow", async () => {
    const workflow = row("WORKFLOW", "workflow:existing", { accountId: "existing", salespersonId: "brian", disposition: "ACTIVE", version: 2 });
    h.records.set("comms:workflow:existing", { ...workflow, version: 7 });
    const writes = h.transactions.length;
    const { commercialTable } = await import("../../amplify/functions/communications/commercial");
    expect(await commercialTable(["existing", "missing"])).toMatchObject([
      { accountId: "existing", salespersonId: "brian", workflowVersion: 7 },
      { accountId: "missing", workflowVersion: 0 },
    ]);
    expect(h.transactions).toHaveLength(writes);
    expect(record("workflow:missing")).toBeUndefined();
  });

  it.each(["LEAD", "CLIENT"])("atomically initializes a %s with the selected salesperson, audit and sync job", async stage => {
    await eligible();
    h.c.defaultUserId = "missing-default";
    h.records.set("Account:missing", { id: "missing", name: "Chosen Association", stage });
    const before = h.transactions.length;
    const workflow = await setResponsibilities("missing", "chosen", 0, "admin");
    expect(workflow).toMatchObject({ accountId: "missing", name: "Chosen Association", salespersonId: "chosen", ownershipModel: "SALESPERSON", disposition: stage === "CLIENT" ? "BOUND" : "ACTIVE", version: 1 });
    expect(record("workflow:missing")).toMatchObject({ version: 1, assignedSalespersonId: "chosen" });
    const writes = h.transactions[before];
    expect(writes.find(w => w.Put?.Item.kind === "WORKFLOW").Put).toMatchObject({ ConditionExpression: "attribute_not_exists(id)", Item: { data: { salespersonId: "chosen" } } });
    expect(writes.some(w => w.Put?.Item.kind === "ROLE_SYNC")).toBe(true);
    expect(writes.some(w => w.Put?.TableName === "Activity" && w.Put.Item.actor === "admin")).toBe(true);
    expect(writes.some(w => w.ConditionCheck?.Key.id === "deleted-account:missing")).toBe(true);
    expect(h.userReads).not.toContain("missing-default");
    expect(entries("OPERATION")).toHaveLength(0);
    expect(h.front).not.toHaveBeenCalled(); expect(h.dialpad).not.toHaveBeenCalled();
  });

  it("reassigns an existing bound client without changing its lifecycle and rejects stale saves", async () => {
    await eligible();
    h.records.set("Account:a1", { id: "a1", name: "Willow HOA", stage: "CLIENT" });
    const original = await save(row<LeadWorkflow>("WORKFLOW", "workflow:a1", {
      accountId: "a1", name: "Willow HOA", salespersonId: "brian", ownershipModel: "SALESPERSON", disposition: "BOUND", version: 1, updatedAt: NOW,
    }, { accountId: "a1" }));
    const before = h.transactions.length;
    const workflow = await setResponsibilities("a1", "chosen", original.version, "admin");
    expect(workflow).toMatchObject({ salespersonId: "chosen", disposition: "BOUND", version: 2 });
    expect(record(original.id)).toMatchObject({ assignedSalespersonId: "chosen", version: 2, data: workflow });
    expect(h.records.get("Account:a1")).toMatchObject({ stage: "CLIENT" });
    expect(h.transactions[before].some(w => w.Put?.Item.kind === "ROLE_SYNC")).toBe(true);
    expect(h.transactions[before].some(w => w.Put?.TableName === "Activity" && w.Put.Item.actor === "admin" && w.Put.Item.summary === "Salesperson changed")).toBe(true);
    const writes = h.transactions.length;
    await expect(setResponsibilities("a1", "brian", original.version, "admin")).rejects.toThrow("Refresh");
    expect(h.transactions).toHaveLength(writes);
    expect(record(original.id).data).toEqual(workflow);
  });

  it("lets only one concurrent first assignment commit", async () => {
    await eligible("first"); await eligible("second");
    const results = await Promise.allSettled([
      setResponsibilities("missing", "first", 0, "admin"),
      setResponsibilities("missing", "second", 0, "admin"),
    ]);
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter(result => result.status === "rejected")).toHaveLength(1);
    const winner = results.find(result => result.status === "fulfilled");
    if (winner?.status !== "fulfilled") throw new Error("Missing winner");
    expect(record("workflow:missing").data.salespersonId).toBe(winner.value.salespersonId);
    expect(record("workflow:missing").version).toBe(1);
    expect(entries("ROLE_SYNC")).toHaveLength(1);
    expect([...h.records.keys()].filter(key => key.startsWith("Activity:"))).toHaveLength(1);
  });

  it("rejects stale existing or missing workflow versions without writes", async () => {
    await eligible();
    const original = await lead();
    const writes = h.transactions.length;
    await expect(setResponsibilities("a1", "chosen", 0, "admin")).rejects.toThrow("Refresh");
    await expect(setResponsibilities("missing", "chosen", 1, "admin")).rejects.toThrow("Refresh");
    expect(h.transactions).toHaveLength(writes);
    expect(record(original.id)).toEqual(original);
    expect(record("workflow:missing")).toBeUndefined();
  });

  it.each(["deactivated user", "non-Producer", "disabled user"])("does not initialize a workflow for a %s salesperson", async reason => {
    await eligible("chosen");
    if (reason === "non-Producer") h.nonProducers.add("chosen");
    if (reason === "deactivated user") h.deactivatedUsers.add("chosen");
    if (reason === "disabled user") h.disabledUsers.add("chosen");
    const writes = h.transactions.length;
    await expect(setResponsibilities("missing", "chosen", 0, "admin")).rejects.toThrow();
    expect(h.transactions).toHaveLength(writes);
    expect(record("workflow:missing")).toBeUndefined();
  });

  it("prevents a manual assignment from committing after the selected Producer is deactivated", async () => {
    await eligible("chosen");
    h.beforeWrite = () => { h.deactivatedUsers.add("chosen"); };
    await expect(setResponsibilities("missing", "chosen", 0, "admin")).rejects.toThrow();
    expect(record("workflow:missing")).toBeUndefined();
  });

  it("does not initialize a workflow if the account cannot be loaded or is being deleted", async () => {
    await eligible();
    let writes = h.transactions.length;
    h.accountError = true;
    await expect(setResponsibilities("missing", "chosen", 0, "admin")).rejects.toThrow("account could not be loaded");
    expect(h.transactions).toHaveLength(writes);
    h.accountError = false;
    await save(row("DELETED_ACCOUNT", "deleted-account:missing", { accountId: "missing" }));
    writes = h.transactions.length;
    await expect(setResponsibilities("missing", "chosen", 0, "admin")).rejects.toThrow("being deleted");
    expect(h.transactions).toHaveLength(writes);
    expect(record("workflow:missing")).toBeUndefined();
  });
});

describe('commercial package persistence', () => {
  async function seedPackages() {
    await lead(); h.records.set('Account:a1', { id: 'a1', stage: 'LEAD', name: 'Willow HOA', createdAt: NOW, updatedAt: NOW });
    for (const [id, lines, premium] of [['bundle', ['Property','D&O'], 15000], ['property', ['Property'], 11000], ['do', ['D&O'], 2500]] as const) h.records.set(`Quote:${id}`, { id, accountId: 'a1', carrierId: id, status: 'QUOTED', lines: [...lines], premium, commissionPct: 10, effectiveDate: '2026-10-01', expirationDate: '2027-10-01', createdAt: NOW, updatedAt: NOW });
    return (await import('../../amplify/functions/communications/commercial')).saveCommercial;
  }
  it('persists and audits estimates with optimistic concurrency, without touching packages', async () => {
    const write = await seedPackages(); const p = await write({ accountId: 'a1', version: 0, action: 'ESTIMATE', amount: '1234.56' }, 'brian');
    expect(p).toMatchObject({ estimatedCents: 123456, options: [], version: 1 });
    await expect(write({ accountId: 'a1', version: 0, action: 'ESTIMATE', amount: '4' }, 'brian')).rejects.toThrow('changed');
    expect([...h.records.keys()].some(k => k.startsWith('Activity:'))).toBe(true);
  });
  it('saves complete reviewed options and records the selected package without sending or binding', async () => {
    const write = await seedPackages(); let p = await write({ accountId: 'a1', version: 0, action: 'SAVE_OPTION', name: 'Combined', requiredLines: ['Property','D&O'], quoteIds: ['property','do'], reviewed: true }, 'brian');
    p = await write({ accountId: 'a1', version: p.version, action: 'SELECT', optionId: p.options[0].id, clientSelected: true }, 'brian');
    expect(p.selectedOptionId).toBe(p.options[0].id); expect(p.selectedTerms?.property).toBeTruthy();
    expect(entries('LIFECYCLE')).toHaveLength(2); expect(entries('OPERATION')).toHaveLength(0); expect(h.records.get('Quote:property')!.status).toBe('QUOTED');
  });
  it('rejects incomplete reviewed options and quotes from another account', async () => {
    const write = await seedPackages();
    await expect(write({ accountId: 'a1', version: 0, action: 'SAVE_OPTION', name: 'Incomplete', requiredLines: ['Property','D&O'], quoteIds: ['do'], reviewed: true }, 'brian')).rejects.toThrow('Missing Property');
    h.records.get('Quote:do')!.accountId = 'other';
    await expect(write({ accountId: 'a1', version: 0, action: 'SAVE_OPTION', name: 'Wrong account', requiredLines: ['D&O'], quoteIds: ['do'] }, 'brian')).rejects.toThrow('this account');
  });
  it('does not accept changed quote terms without a new package review', async () => {
    const write = await seedPackages(); const p = await write({ accountId: 'a1', version: 0, action: 'SAVE_OPTION', name: 'Bundle', requiredLines: ['Property','D&O'], quoteIds: ['bundle'], reviewed: true }, 'brian');
    h.records.get('Quote:bundle')!.premium = 16000;
    await expect(write({ accountId: 'a1', version: p.version, action: 'SELECT', optionId: p.options[0].id, clientSelected: true }, 'brian')).rejects.toThrow('current terms');
  });
  it('keeps bound policies in a selected package and permits review of remaining terms', async () => {
    const write = await seedPackages(); let p = await write({ accountId: 'a1', version: 0, action: 'SAVE_OPTION', name: 'Combined', requiredLines: ['Property','D&O'], quoteIds: ['property','do'], reviewed: true }, 'brian');
    p = await write({ accountId: 'a1', version: p.version, action: 'SELECT', optionId: p.options[0].id, clientSelected: true }, 'brian');
    h.records.get('Quote:property')!.status = 'BOUND';
    await expect(write({ accountId: 'a1', version: p.version, action: 'CLEAR_SELECTION' }, 'brian')).rejects.toThrow('already in binding');
    await expect(write({ accountId: 'a1', version: p.version, action: 'SAVE_OPTION', optionId: p.selectedOptionId, name: 'Bad edit', quoteIds: ['do'], requiredLines: ['D&O'], reviewed: true }, 'brian')).rejects.toThrow('Keep bound');
    expect((await write({ accountId: 'a1', version: p.version, action: 'SAVE_OPTION', optionId: p.selectedOptionId, name: 'Updated combined', quoteIds: ['property','do'], requiredLines: ['Property','D&O'], reviewed: true }, 'brian')).options[0].reviewed).toBeTruthy();
  });
  it('requires renewed client selection when a selected package changes scope or membership', async () => {
    const write = await seedPackages(); let p = await write({ accountId: 'a1', version: 0, action: 'SAVE_OPTION', name: 'Combined', requiredLines: ['Property','D&O'], quoteIds: ['property','do'], reviewed: true }, 'brian');
    p = await write({ accountId: 'a1', version: p.version, action: 'SELECT', optionId: p.options[0].id, clientSelected: true }, 'brian');
    p = await write({ accountId: 'a1', version: p.version, action: 'SAVE_OPTION', optionId: p.selectedOptionId, name: 'Property only', requiredLines: ['Property'], quoteIds: ['property'], reviewed: true }, 'brian');
    const { pendingCommission } = await import('../../../shared/quotePackages');
    expect(pendingCommission(p, [h.records.get('Quote:property')!] as never, '2026-09-08')).toMatchObject({ cents: null, label: 'Selected package needs review' });
    p = await write({ accountId: 'a1', version: p.version, action: 'SELECT', optionId: p.selectedOptionId, clientSelected: true }, 'brian');
    expect(pendingCommission(p, [h.records.get('Quote:property')!] as never, '2026-09-08').cents).toBe(110000);
  });
  it('cannot switch away from a package that has started binding', async () => {
    const write = await seedPackages(); let p = await write({ accountId: 'a1', version: 0, action: 'SAVE_OPTION', name: 'Bundle', requiredLines: ['Property','D&O'], quoteIds: ['bundle'], reviewed: true }, 'brian');
    const bundle = p.options[0].id;
    p = await write({ accountId: 'a1', version: p.version, action: 'SAVE_OPTION', name: 'Combined', requiredLines: ['Property','D&O'], quoteIds: ['property','do'], reviewed: true }, 'brian');
    p = await write({ accountId: 'a1', version: p.version, action: 'SELECT', optionId: p.options[1].id, clientSelected: true }, 'brian');
    h.records.get('Quote:property')!.bindAuthorizedAt = NOW;
    await expect(write({ accountId: 'a1', version: p.version, action: 'SELECT', optionId: bundle, clientSelected: true }, 'brian')).rejects.toThrow('already in binding');
  });
  it('retains an unfinished package after first bind and retires alternatives from sales work', async () => {
    const write = await seedPackages(); let p = await write({ accountId: 'a1', version: 0, action: 'SAVE_OPTION', name: 'Bundle', requiredLines: ['Property','D&O'], quoteIds: ['bundle'], reviewed: true }, 'brian');
    p = await write({ accountId: 'a1', version: p.version, action: 'SAVE_OPTION', name: 'Combined', requiredLines: ['Property','D&O'], quoteIds: ['property','do'], reviewed: true }, 'brian');
    p = await write({ accountId: 'a1', version: p.version, action: 'SELECT', optionId: p.options[1].id, clientSelected: true }, 'brian');
    h.records.get('Quote:property')!.status = 'BOUND'; h.records.get('Account:a1')!.stage = 'CLIENT'; h.records.set('Policy:property', { id: 'property', accountId: 'a1', quoteId: 'property', status: 'ACTIVE', effectiveDate: '2026-10-01', expirationDate: '2027-10-01', lines: ['Property'], createdAt: NOW });
    await (await import('../../amplify/functions/communications/workflow')).syncAccountLifecycle('a1');
    expect(record('workflow:a1').data.openLeadQuoteIds).toEqual(['do']);
    expect(entries("TASK")).toEqual([]);
    h.records.get('Quote:do')!.status = 'DECLINED';
    await (await import('../../amplify/functions/communications/workflow')).syncAccountLifecycle('a1');
    expect(record('workflow:a1').data.openLeadQuoteIds).toEqual(['do']);
    expect(entries("TASK")).toEqual([]);
    h.records.get('Quote:do')!.status = 'BOUND'; h.records.set('Policy:do', { id: 'do', accountId: 'a1', quoteId: 'do', status: 'ACTIVE', expirationDate: '2027-10-01', lines: ['D&O'], createdAt: NOW });
    await (await import('../../amplify/functions/communications/workflow')).syncAccountLifecycle('a1');
    expect(record('workflow:a1').data.openLeadQuoteIds).toEqual([]);
    expect(entries("TASK")).toEqual([]);
  });
});
describe('deleted lead cleanup', () => {
  it.each(['document','finance','binding','proposal'])('checks %s dependencies before retiring a lead', async kind => {
    await lead();h.records.set('Quote:q1',{id:'q1',accountId:'a1',status:'DRAFT'});
    if(kind==='document')h.records.set('Document:d1',{id:'d1',entityType:'ACCOUNT',entityId:'a1',quoteIds:['q1']});
    if(kind==='finance')h.records.set('PfLoan:l1',{id:'l1',accountId:'a1',quoteId:'q1'});
    if(kind==='binding')await save(row('BINDING','binding:q1',{quoteId:'q1'},{accountId:'a1'}));
    if(kind==='proposal')await save(row('PROPOSAL_ACCEPTANCE','proposal:a1',{quotes:[{id:'q1'}]},{accountId:'a1'}));
    await expect((await import('../../amplify/functions/communications/deletion')).prepareLeadDeletion('a1','Willow HOA','admin')).rejects.toThrow();
    expect(record('deleted-account:a1')).toBeUndefined();expect(record('account-delete:a1')).toBeUndefined();
  });

  it('checks packaged quotes before retiring a lead and leaves the package editable', async () => {
    await lead(); await save(row('COMMERCIAL_PLAN','commercial:a1',{options:[{id:'option',quoteIds:['q1']}]},{accountId:'a1'}));
    await expect((await import('../../amplify/functions/communications/deletion')).prepareLeadDeletion('a1','Willow HOA','admin')).rejects.toThrow('package options');
    expect(record('deleted-account:a1')).toBeUndefined();expect(record('account-delete:a1')).toBeUndefined();expect(record('commercial:a1').data.options).toHaveLength(1);
  });
  it('fences a package added concurrently with lead deletion', async () => {
    await lead();h.beforeWrite=()=>h.records.set('comms:commercial:a1',{id:'commercial:a1',version:1,data:{options:[{quoteIds:['q1']}]}});
    await expect((await import('../../amplify/functions/communications/deletion')).prepareLeadDeletion('a1','Willow HOA','admin')).rejects.toThrow();
    expect(record('deleted-account:a1')).toBeUndefined();
  });
  it('checks presented quote history before retiring a lead', async () => {
    await lead();h.records.set('Quote:q1',{id:'q1',accountId:'a1',status:'PRESENTED'});
    await expect((await import('../../amplify/functions/communications/deletion')).prepareLeadDeletion('a1','Willow HOA','admin')).rejects.toThrow('proposal or binding history');expect(record('deleted-account:a1')).toBeUndefined();
  });
  it('rejects a signed-fee lead before writing a deletion tombstone', async () => {
    h.records.set('Account:a1', { id: 'a1', brokerFeeHistory: true });
    await expect((await import('../../amplify/functions/communications/deletion')).prepareLeadDeletion('a1', 'Willow HOA', 'admin')).rejects.toThrow('signed broker fee disclosure');
    expect(record('deleted-account:a1')).toBeUndefined(); expect(record('account-delete:a1')).toBeUndefined();
  });
  it('retains a fee signed concurrently after deletion preflight but before the tombstone commit', async () => {
    h.records.set('Account:a1', { id: 'a1' });
    h.beforeWrite = () => h.records.set('Account:a1', { id: 'a1', brokerFeeHistory: true });
    await expect((await import('../../amplify/functions/communications/deletion')).prepareLeadDeletion('a1', 'Willow HOA', 'admin')).rejects.toThrow('must be retained');
    expect(record('deleted-account:a1')).toBeUndefined(); expect(record('account-delete:a1')).toBeUndefined();
  });
  it('requires admin permission at the API', async () => {
    const { handler } = await import('../../amplify/functions/communications/handler');
    expect(await handler({ arguments: { operation: 'prepareLeadDeletion', input: { accountId: 'a1', name: 'Willow HOA' } }, identity: { sub: 'staff', groups: ['STAFF'] } as never })).toMatchObject({ ok: false, error: 'Only an admin can change integration or team settings' });
    expect(record('deleted-account:a1')).toBeUndefined();
  });
  it('preserves historical tasks while stopping their indexes and stale events or queued sends', async () => {
    await lead();
    for (let i = 0; i < 31; i++) await seedLegacyPromise({ accountId: 'a1', role: 'SALESPERSON', kind: 'FOLLOW_UP', title: 'Test task', dueAt: '2026-09-10T13:00:00.000Z', id: `task:delete:${i}` }, 'brian');
    const queued = await enqueueOperation('op:delete:queued', { type: 'COMMENT', accountId: 'a1', conversationId: 'cnv_a', text: 'No longer needed' });
    const { prepareLeadDeletion, retireAccountPage } = await import('../../amplify/functions/communications/deletion');
    await prepareLeadDeletion('a1', 'Willow HOA', 'admin');
    let passes = 0;
    while (record('account-delete:a1')?.dueAt && passes++ < 20) await retireAccountPage(record('account-delete:a1') as never);
    expect(passes).toBeLessThan(20);
    expect(entries('TASK')).toHaveLength(31);
    expect(entries('TASK').every(t => t.data.status === 'OPEN' && !t.dueAt && !t.workKind)).toBe(true);
    await runOperation(queued);
    expect(h.front).not.toHaveBeenCalled();
    expect(record(queued.id).data.state).toBe('SUPPRESSED');
    await recordInbound(await inbound('late'));
    expect(entries('TASK')).toHaveLength(31);
    expect(record('workflow:a1').data.disposition).toBe('DISQUALIFIED');
  });
  it.each(['LEASED','ACCEPTED','UNKNOWN'] as const)('blocks deletion while a delivery is %s', async state => {
    await lead(); await save(row('OPERATION', 'op:busy', { accountId: 'a1', type: 'EMAIL', state, attempts: 1 }, { accountId: 'a1' }));
    const { prepareLeadDeletion } = await import('../../amplify/functions/communications/deletion');
    await expect(prepareLeadDeletion('a1', 'Willow HOA', 'admin')).rejects.toThrow('delivery');
    expect(record('deleted-account:a1')).toBeUndefined();
  });
  it.each(['Policy','Invoice'])('preserves accounts with %s records', async model => {
    await lead(); h.records.set(`${model}:real`, { id: 'real', accountId: 'a1' });
    await expect((await import('../../amplify/functions/communications/deletion')).prepareLeadDeletion('a1', 'Willow HOA', 'admin')).rejects.toThrow(/cannot be deleted/);
    expect(record('deleted-account:a1')).toBeUndefined();
  });
  it('permits a lead with no policies or invoices despite unrelated table history and empty lazy-relation pages', async () => {
    const policies = vi.fn().mockResolvedValue({ data: [], nextToken: 'unrelated-policy-page' });
    const invoices = vi.fn().mockResolvedValue({ data: [], nextToken: 'unrelated-invoice-page' });
    h.records.set('Account:a1', { id: 'a1', policies, invoices });
    for (let i = 0; i < 25; i++) {
      h.records.set(`Policy:unrelated-${i}`, { id: `unrelated-${i}`, accountId: 'another-account' });
      h.records.set(`Invoice:unrelated-${i}`, { id: `unrelated-${i}`, accountId: 'another-account' });
    }
    await (await import('../../amplify/functions/communications/deletion')).prepareLeadDeletion('a1', 'Willow HOA', 'admin');
    expect(record('deleted-account:a1')?.data).toMatchObject({ accountId: 'a1', actor: 'admin' });
    expect(policies).not.toHaveBeenCalled();
    expect(invoices).not.toHaveBeenCalled();
    expect(h.queries.filter(query => query.Select === 'COUNT')).toEqual(['Policy', 'Invoice'].map(model => ({
      TableName: model,
      IndexName: `gsi-Account.${model === 'Policy' ? 'policies' : 'invoices'}`,
      KeyConditionExpression: '#accountId = :accountId',
      ExpressionAttributeNames: { '#accountId': 'accountId' },
      ExpressionAttributeValues: { ':accountId': 'a1' },
      Select: 'COUNT',
      Limit: 1,
    })));
  });
  it.each(['ACTIVE', 'CANCELLED', 'EXPIRED'])('preserves a lead with a real %s policy', async status => {
    h.records.set('Policy:real', { id: 'real', accountId: 'a1', status });
    await expect((await import('../../amplify/functions/communications/deletion')).prepareLeadDeletion('a1', 'Willow HOA', 'admin')).rejects.toThrow('An account with policies cannot be deleted as a lead');
    expect(record('deleted-account:a1')).toBeUndefined();
  });
  it.each(['Policy', 'Invoice'])('follows empty %s index pages before deciding that no records exist', async model => {
    const cursor = { id: 'continuation', accountId: 'a1' };
    let reads = 0;
    h.deletionQuery.mockImplementation((input: any) => input.TableName === model
      ? reads++ === 0 ? { Count: 0, LastEvaluatedKey: cursor } : { Count: 0, LastEvaluatedKey: {} }
      : undefined);
    await (await import('../../amplify/functions/communications/deletion')).prepareLeadDeletion('a1', 'Willow HOA', 'admin');
    expect(record('deleted-account:a1')).toBeDefined();
    const queries = h.queries.filter(query => query.TableName === model);
    expect(queries).toHaveLength(2);
    expect(queries[0].ExclusiveStartKey).toBeUndefined();
    expect(queries[1].ExclusiveStartKey).toEqual(cursor);
  });
  it.each(['Policy', 'Invoice'])('preserves a lead when a later %s index page contains a matching record', async model => {
    let reads = 0;
    h.deletionQuery.mockImplementation((input: any) => input.TableName === model
      ? reads++ === 0 ? { Count: 0, LastEvaluatedKey: { id: 'continuation', accountId: 'a1' } } : { Count: 1 }
      : undefined);
    await expect((await import('../../amplify/functions/communications/deletion')).prepareLeadDeletion('a1', 'Willow HOA', 'admin')).rejects.toThrow(/cannot be deleted/);
    expect(h.queries.filter(query => query.TableName === model)).toHaveLength(2);
    expect(record('deleted-account:a1')).toBeUndefined();
  });
  it.each(['Policy', 'Invoice'])('blocks deletion when the %s index cannot be read', async model => {
    h.deletionQuery.mockImplementation((input: any) => {
      if (input.TableName === model) throw new Error('Access denied');
    });
    await expect((await import('../../amplify/functions/communications/deletion')).prepareLeadDeletion('a1', 'Willow HOA', 'admin')).rejects.toThrow(new RegExp(`Could not verify this lead.s ${model === 'Policy' ? 'policies' : 'billing records'}`));
    expect(record('deleted-account:a1')).toBeUndefined();
  });
  it.each(['Policy', 'Invoice'])('preserves the identical indexed retention check when %s table aliases are derived', async model => {
    const run = async (explicit: boolean) => {
      process.env.ACCESS_API_ID = 'trusted-api';
      for (const name of ['Policy', 'Invoice']) {
        const key = `LEAD_DELETION_${name.toUpperCase()}_TABLE`;
        if (explicit) process.env[key] = `${name}-trusted-api-NONE`; else delete process.env[key];
      }
      h.queries.length = 0; let reads = 0;
      h.deletionQuery.mockImplementation((input: any) => input.TableName === `${model}-trusted-api-NONE`
        ? reads++ === 0 ? { Count: 0, LastEvaluatedKey: { id: 'continuation', accountId: 'a1' } } : { Count: 1 }
        : { Count: 0 });
      await expect((await import('../../amplify/functions/communications/deletion')).prepareLeadDeletion('a1', 'Willow HOA', 'admin')).rejects.toThrow(/cannot be deleted/);
      expect(record('deleted-account:a1')).toBeUndefined();
      return [...h.queries];
    };
    const explicit = await run(true), derived = await run(false);
    expect(derived).toEqual(explicit);
    expect(derived.filter(query => query.TableName === `${model}-trusted-api-NONE`)).toHaveLength(2);
    expect(derived.every(query => query.Select === 'COUNT' && query.Limit === 1 && query.IndexName === `gsi-Account.${query.TableName.startsWith('Policy-') ? 'policies' : 'invoices'}`)).toBe(true);
  });
  it('can delete a verified empty lead using derived Policy and Invoice tables', async () => {
    process.env.ACCESS_API_ID = 'trusted-api';
    delete process.env.LEAD_DELETION_POLICY_TABLE; delete process.env.LEAD_DELETION_INVOICE_TABLE;
    h.deletionQuery.mockResolvedValue({ Count: 0 });
    await (await import('../../amplify/functions/communications/deletion')).prepareLeadDeletion('a1', 'Willow HOA', 'admin');
    expect(h.queries.filter(query => query.Select === 'COUNT').map(query => query.TableName)).toEqual(['Policy-trusted-api-NONE', 'Invoice-trusted-api-NONE']);
    expect(record('deleted-account:a1')).toBeDefined();
  });
  it.each(['POLICY', 'INVOICE'])('still blocks deletion without the %s index even when table derivation is available', async model => {
    process.env.ACCESS_API_ID = 'trusted-api';
    delete process.env.LEAD_DELETION_POLICY_TABLE; delete process.env.LEAD_DELETION_INVOICE_TABLE;
    delete process.env[`LEAD_DELETION_${model}_INDEX`];
    h.deletionQuery.mockResolvedValue({ Count: 0 });
    await expect((await import('../../amplify/functions/communications/deletion')).prepareLeadDeletion('a1', 'Willow HOA', 'admin')).rejects.toThrow(/Could not verify this lead.s/);
    expect(record('deleted-account:a1')).toBeUndefined();
  });
  it.each(['LEAD_DELETION_POLICY_TABLE', 'LEAD_DELETION_POLICY_INDEX', 'LEAD_DELETION_INVOICE_TABLE', 'LEAD_DELETION_INVOICE_INDEX'])('blocks deletion if %s is not configured', async setting => {
    delete process.env[setting];
    await expect((await import('../../amplify/functions/communications/deletion')).prepareLeadDeletion('a1', 'Willow HOA', 'admin')).rejects.toThrow(/Could not verify this lead.s/);
    expect(record('deleted-account:a1')).toBeUndefined();
  });
  it.each([undefined, null, '0', -1, 0.5, Number.NaN])('blocks deletion for an invalid policy count %s', async Count => {
    h.deletionQuery.mockResolvedValueOnce({ Count });
    await expect((await import('../../amplify/functions/communications/deletion')).prepareLeadDeletion('a1', 'Willow HOA', 'admin')).rejects.toThrow(/Could not verify this lead.s policies/);
    expect(record('deleted-account:a1')).toBeUndefined();
  });
  it.each(['Policy', 'Invoice'])('blocks deletion when a %s index continuation repeats', async model => {
    h.deletionQuery.mockImplementation((input: any) => input.TableName === model
      ? { Count: 0, LastEvaluatedKey: { id: 'repeated', accountId: 'a1' } }
      : undefined);
    await expect((await import('../../amplify/functions/communications/deletion')).prepareLeadDeletion('a1', 'Willow HOA', 'admin')).rejects.toThrow(new RegExp(`Could not verify this lead.s ${model === 'Policy' ? 'policies' : 'billing records'}`));
    expect(h.queries.filter(query => query.TableName === model)).toHaveLength(2);
    expect(record('deleted-account:a1')).toBeUndefined();
  });
  it('fences a deletion that occurs during send preparation', async () => {
    await lead();
    const queued = await enqueueOperation('op:delete:race', { type: 'COMMENT', accountId: 'a1', conversationId: 'cnv_a', text: 'Should not send' });
    vi.mocked(permittedConversation).mockImplementationOnce(async id => { await save(row('DELETED_ACCOUNT', 'deleted-account:a1', { accountId: 'a1' })); return { id, status: 'open' } as never; });
    await runOperation(queued); expect(h.front).not.toHaveBeenCalled();
    await runOperation(queued); expect(record(queued.id).data.state).toBe('SUPPRESSED');
  });
  it('preserves delivery uncertainty when an account is deleted outside the normal flow', async () => {
    await lead(); await save(row('OPERATION', 'op:uncertain', { accountId: 'a1', type: 'EMAIL', state: 'UNKNOWN', attempts: 1 }, { accountId: 'a1' }));
    const { retireAccount, retireAccountPage } = await import('../../amplify/functions/communications/deletion');
    await retireAccount('a1', 'system');
    await retireAccountPage(record('account-delete:a1') as never);
    expect(record('op:uncertain').data.state).toBe('UNKNOWN');
  });
});
describe("existing lead assignment migration", () => {
  it("reaches later batches using the complete opaque AppSync continuation token", async () => {
    const token = "opaque-AppSync-cursor/+=_".repeat(80);
    h.accountList.mockImplementation(async ({ nextToken }) => !nextToken
      ? { data: [], nextToken: token }
      : nextToken === token ? { data: [{ id: "a1", name: "Willow HOA" }] }
        : { data: [], errors: [{ message: "Invalid pagination token" }] });
    const { handler } = await import("../../amplify/functions/communications/handler");
    const request = (nextToken?: string) => handler({ arguments: { operation: "backfill", input: { nextToken } }, identity: { sub: "admin", groups: ["ADMIN"] } as never });
    expect(await request()).toMatchObject({ ok: true, nextToken: token });
    expect(await request(token)).toMatchObject({ ok: true, exceptions: 0, nextToken: undefined });
    expect(record("workflow:a1").data).toMatchObject({ salespersonId: "brian" });
    expect(entries("OPERATION")).toHaveLength(0);
  });

  it.each([123, "x".repeat(16_385)])("rejects invalid migration cursors before querying accounts", async nextToken => {
    const { handler } = await import("../../amplify/functions/communications/handler");
    expect(await handler({ arguments: { operation: "backfill", input: { nextToken } }, identity: { sub: "admin", groups: ["ADMIN"] } as never })).toMatchObject({ ok: false, error: "Invalid pagination token. Refresh and try again." });
    expect(h.accountList).not.toHaveBeenCalled();
  });
});
describe("caught-up tracking confirmation", () => {
  it.each(["healthy", "paused", "missing monitor", "monitor failure", "stale worker", "invalid worker time", "stale census", "sync gap"])("reports %s accurately in the account context", async state => {
    await lead();
    await save(row("HEALTH", "health:worker", { at: NOW, lagging: false }));
    await save(row("HEALTH", "health:monitor", { at: NOW, errors: [] }));
    await save(row("HEALTH", "coverage:census", { completedAt: NOW }));
    if (state === "paused") h.c.paused = true;
    if (state === "missing monitor") h.records.delete("comms:health:monitor");
    if (state === "monitor failure") record("health:monitor").data.errors = ["Routing needs attention"];
    if (state === "stale worker") record("health:worker").data.at = "2026-09-08T13:00:00.000Z";
    if (state === "invalid worker time") record("health:worker").data.at = "invalid";
    if (state === "stale census") record("coverage:census").data.completedAt = "2026-09-06T14:00:00.000Z";
    if (state === "sync gap") await save(row("ISSUE", "issue:sync-gap", { resolved: false }));
    const { handler } = await import("../../amplify/functions/communications/handler");
    expect(await handler({ arguments: { readOperation: "context", input: { accountId: "a1" } }, identity: { sub: "brian", groups: [] } as never })).toMatchObject({ ok: true, trackingHealthy: state === "healthy" || state === "stale census" });
  });
});
describe("cleanup and combined requests", () => {
  it("keeps a conversation open while its last Front message is still a draft", async () => {
    await lead(); await save(row("HEALTH", "health:worker", { at: NOW, lagging: false }));
    const sent = await inbound("sent", NOW, { direction: "OUTBOUND" }); await recordOutbound(sent);
    expect(await archiveAllowed("a1", "cnv_a")).toBe(true);
    vi.mocked(permittedConversation).mockResolvedValueOnce({ id: "cnv_a", status: "open", last_message: { id: "msg_draft", is_draft: true, is_inbound: false, created_at: Date.parse(NOW) / 1000 } });
    expect(await archiveAllowed("a1", "cnv_a")).toBe(false);
  });
  it("archives without a task requirement but still blocks uncertain sends", async () => {
    await lead(); await save(row("HEALTH", "health:worker", { at: NOW, lagging: false }));
    expect(await archiveAllowed("a1", "cnv_a")).toBe(true);
    const comm = await inbound("out", NOW, { direction: "OUTBOUND" }); await recordOutbound(comm);
    expect(await archiveAllowed("a1", "cnv_a")).toBe(true);
    await save(row("OPERATION", "unknown", { type: "EMAIL", state: "UNKNOWN" }, { accountId: "a1" }));
    expect(await archiveAllowed("a1", "cnv_a")).toBe(false);
  });
  it("archives automatically and through manual Tidy despite an old disabled setting, preserving commitments", async () => {
    Object.assign(h.c, { cleanupEnabled: false });
    const wf = await lead(); await save(row("HEALTH", "health:worker", { at: NOW, lagging: false }));
    await recordOutbound(await inbound("out", NOW, { direction: "OUTBOUND" }));
    const commitments = structuredClone(entries("TASK"));
    await runOperation((await get<Operation>(entries("OPERATION").find(op => op.data.type === "ARCHIVE")!.id))!);
    expect(h.front).toHaveBeenCalledWith("/conversations/cnv_a", "PATCH", { status: "archived" });
    const { handler } = await import("../../amplify/functions/communications/handler");
    expect(await handler({ arguments: { operation: "archive", input: { accountId: "a1", version: wf.version } }, identity: { sub: "brian", groups: [] } as never })).toMatchObject({ ok: true });
    const manual = (await get<Operation>(entries("OPERATION").find(op => op.id.startsWith("op:manual-cleanup:"))!.id))!;
    await runOperation(manual);
    expect(record(manual.id).data.state).toBe("CONFIRMED");
    expect(entries("TASK")).toEqual(commitments);
  });
  it.each(["paused", "not activated", "unanswered request", "sync gap", "missing owner"])("still holds cleanup for %s", async condition => {
    const wf = await lead(); await save(row("HEALTH", "health:worker", { at: NOW, lagging: false }));
    await recordOutbound(await inbound("out", NOW, { direction: "OUTBOUND" }));
    if (condition === "paused") h.c.paused = true;
    if (condition === "not activated") h.c.activatedAt = undefined;
    if (condition === "unanswered request") await recordInbound(await inbound("reply", "2026-09-08T14:01:00Z"));
    if (condition === "sync gap") await save(row("ISSUE", "issue:sync-gap", { resolved: false }));
    if (condition === "missing owner") await save(row("WORKFLOW", wf.id, { ...wf.data, salespersonId: undefined }, { accountId: "a1", previous: wf }), wf);
    const commitments = structuredClone(entries("TASK"));
    expect(await archiveAllowed("a1", "cnv_a")).toBe(false);
    await runOperation((await get<Operation>(entries("OPERATION").find(op => op.data.type === "ARCHIVE")!.id))!);
    expect(h.front).not.toHaveBeenCalledWith("/conversations/cnv_a", "PATCH", { status: "archived" });
    expect(entries("TASK")).toEqual(commitments);
  });
  it("retires the old setting on reads and saves without changing delivery or requiring activation again", async () => {
    vi.stubEnv("COMMUNICATION_ENV", "main");
    try {
      const actual = await vi.importActual<typeof import("../../amplify/functions/communications/config")>("../../amplify/functions/communications/config");
      await save(row("CONFIG", "config", { ...h.c, cleanupEnabled: false }));
      const loaded = await actual.config();
      expect(loaded).not.toHaveProperty("cleanupEnabled");
      expect(loaded).toMatchObject({ paused: false, activatedAt: h.c.activatedAt });
      const staleClient = { ...loaded, cleanupEnabled: false };
      const saved = await actual.saveConfig(staleClient);
      expect(saved).not.toHaveProperty("cleanupEnabled");
      expect(record("config").data).not.toHaveProperty("cleanupEnabled");
      expect(saved).toMatchObject({ paused: false, activatedAt: h.c.activatedAt });
    } finally { vi.unstubAllEnvs(); }
  });
  it("reserves API capacity for sends and honors the longest retry window", async () => {
    await rememberBudget("front", new Response("", { status: 200, headers: { "x-ratelimit-remaining": "4", "x-ratelimit-reset": String(Date.now() / 1000 + 30) } }));
    expect(await remainingDelay("front", true)).toBe(30); expect(await remainingDelay("front", false)).toBe(0);
    await rememberBudget("front", new Response("", { status: 429, headers: { "retry-after": "90" } }));
    await rememberBudget("front", new Response("", { status: 429, headers: { "retry-after": "10" } }));
    expect(await remainingDelay("front", false)).toBe(90);
  });
});

describe("durable public capture", () => {
  const args = { submissionId: "submission-12345678901234567890", retryProof: "p".repeat(64), name: "Willow HOA", contactEmail: "prospect@example.com", contactFirstName: "Mary", contactPhone: "6175550100", answerSnapshot: '{"coverages":["D&O"]}' };
  const submit = (overrides = {}) => capture({ arguments: { ...args, ...overrides } } as never, {} as never, () => {});
  it("atomically queues one carrier estimate and replays its receipt across concurrent retries", async () => {
    vi.stubEnv("HONEYCOMB_ENABLED", "true"); vi.stubEnv("HONEYCOMB_ESTIMATE_TABLE", "HoneycombEstimate");
    try {
      const property = { type: "ASSOCIATION", propertyKind: "condominium", address: "1 Main St", city: "Juneau", state: "AK", grossSquareFeet: "10000", replacementValue: "2500000" };
      const [a, b] = await Promise.all([submit(property), submit(property)]) as any[];
      expect(a.ok).toBe(true); expect(a.estimateToken).toMatch(/^[A-Za-z0-9_-]{43}$/); expect(b.estimateToken).toBe(a.estimateToken);
      const estimates = [...h.records.entries()].filter(([key]) => key.startsWith("HoneycombEstimate:"));
      expect(estimates).toHaveLength(1); expect(estimates[0][1]).toMatchObject({ accountId: a.id, status: "PENDING" });
      expect(JSON.parse(estimates[0][1].input).address).toContain("AK");
      const writes = h.transactions.find(items => items.some(w => w.Put?.TableName === "HoneycombEstimate"))!;
      expect(writes.some(w => w.Put?.TableName === "Account")).toBe(true);
      expect(await submit({ ...property, retryProof: "z".repeat(64) })).toMatchObject({ ok: false });
    } finally { vi.unstubAllEnvs(); }
  });
  it("preserves leads without inventing missing carrier inputs, and disables estimates outside staging", async () => {
    vi.stubEnv("HONEYCOMB_ESTIMATE_TABLE", "HoneycombEstimate"); vi.stubEnv("HONEYCOMB_ENABLED", "true");
    try {
      const captured = await submit() as any;
      expect(captured.ok).toBe(true); expect(captured.estimateToken).toBeUndefined();
      expect([...h.records.values()].some(r => r.__typename === "HoneycombEstimate" && r.status === "NEEDS_DETAILS")).toBe(true);
      vi.stubEnv("HONEYCOMB_ENABLED", "false");
      await submit({ submissionId: "another-submission-12345678901234567890" });
      expect([...h.records.values()].filter(r => r.__typename === "HoneycombEstimate")).toHaveLength(1);
    } finally { vi.unstubAllEnvs(); }
  });
  it("captures one lead, intake and AI reply across concurrent browser retries", async () => {
    const [a,b] = await Promise.all([submit(), submit()]); expect(a).toMatchObject({ ok: true }); expect(b).toMatchObject({ ok: true }); expect((a as any).id).toBe((b as any).id);
    expect([...h.records.keys()].filter(k => k.startsWith("Account:"))).toHaveLength(1); expect(entries("OPERATION").filter(o => o.data.type === "IMPORT")).toHaveLength(1); expect(entries("WORKFLOW")[0].data).toMatchObject({ assignmentIssue: "Website lead assignment is pending." });
    expect(entries("WEB_LEAD_ASSIGNMENT")).toHaveLength(1);
    await runWebLeadAssignment(entries("WEB_LEAD_ASSIGNMENT")[0] as never);
    expect(entries("WORKFLOW")[0].data).toMatchObject({ salespersonId: "brian" });
    expect(h.front).not.toHaveBeenCalled();
  });
  it.each(["website-blog-briefing", " website-blog-briefing "])("captures briefing signup %s without queuing a sales document-request reply", async source => {
    const result = await submit({ source }) as any;
    expect(result.ok).toBe(true);
    expect(h.records.get(`Account:${result.id}`)).toMatchObject({ stage: "LEAD", source: "website-blog-briefing", name: args.name });
    expect([...h.records.values()].filter(r => r.__typename === "Contact")).toMatchObject([{ accountId: result.id, email: args.contactEmail, isPrimary: true }]);
    expect(entries("SUBMISSION")).toHaveLength(1);
    expect(entries("OPERATION").filter(o => o.data.type === "IMPORT")).toHaveLength(1);
    expect(entries("WEB_LEAD_ASSIGNMENT")).toHaveLength(1);
    expect([...h.records.values()].filter(r => r.__typename === "LeadReply")).toHaveLength(0);
    expect(await submit({ source })).toMatchObject({ ok: true, duplicate: true, id: result.id });
    expect([...h.records.keys()].filter(k => k.startsWith("Account:"))).toHaveLength(1);
    expect([...h.records.values()].filter(r => r.__typename === "LeadReply")).toHaveLength(0);
    expect(h.front).not.toHaveBeenCalled();
  });
  it.each(["website-blog", "website-quote", "website-contact"])("keeps the sales reply for %s enquiries", async source => {
    const result = await submit({ source }) as any;
    expect(result.ok).toBe(true);
    expect(h.records.get(`LeadReply:reply:${args.submissionId}`)).toMatchObject({
      accountId: result.id, contactEmail: args.contactEmail, status: "WAITING", uploadToken: result.uploadToken,
      dueAt: "2026-09-08T14:08:00.000Z", uploadCount: 0,
    });
  });
  it("cleans cached quote-page assignment metadata without changing its original answers or replay identity", async () => {
    const notes = "Role: Board Member / Trustee\nAssigned agent: Brian Cole\nBrian Cole previously helped us.\nAssigned agent: Daniel Rocha";
    const answerSnapshot = JSON.stringify({ "Website Agent": "Brian Cole", Role: "Board Member / Trustee" });
    const input = { source: "website-quote", notes, answerSnapshot };
    const result = await submit(input) as any;
    expect(result.ok).toBe(true);
    expect(h.records.get(`Account:${result.id}`)?.notes).toBe("Role: Board Member / Trustee\nBrian Cole previously helped us.\nAssigned agent: Daniel Rocha");
    expect(entries("SUBMISSION")[0].data.snapshot).toMatchObject({ notes, answerSnapshot, answers: JSON.parse(answerSnapshot) });
    expect(await submit(input)).toMatchObject({ ok: true, duplicate: true, id: result.id });
    expect(await submit({ ...input, notes: h.records.get(`Account:${result.id}`)?.notes })).toMatchObject({ ok: false });
    expect(entries("SUBMISSION")).toHaveLength(1);
  });
  it.each([
    { source: "website-contact", answers: { "Website Agent": "Brian Cole" } },
    { source: "website-quote", answers: {} },
    { source: "website-quote", answers: { "Website Agent": "Daniel Rocha" } },
    { source: "website-quote", answers: { "Website Agent": { name: "Brian Cole" } } },
    { source: "website-quote", answers: { "Website Agent": "Brian Cole\n" } },
    { source: "website-quote", answers: null },
    { source: "website-quote", answers: ["Brian Cole"] },
  ])("preserves notes when legacy quote assignment metadata cannot be matched: %j", async ({ source, answers }) => {
    const notes = "Assigned agent: Brian Cole\nPlease keep Brian Cole informed.";
    const result = await submit({ source, notes, answerSnapshot: JSON.stringify(answers) }) as any;
    expect(result.ok).toBe(true); expect(h.records.get(`Account:${result.id}`)?.notes).toBe(notes);
  });
  it("does not return a bearer upload token to a guessed identity or changed payload", async () => {
    await submit(); expect(await submit({ retryProof: "q".repeat(64) })).toMatchObject({ ok: false }); expect(await submit({ name: "Different HOA" })).toMatchObject({ ok: false });
  });
  it("does not claim success or leave partial lead records when storage fails", async () => {
    h.fail = true; expect(await submit()).toMatchObject({ ok: false }); expect(entries("SUBMISSION")).toHaveLength(0); expect([...h.records.keys()].filter(k => k.startsWith("Account:"))).toHaveLength(0);
  });
});
describe("website producer rotation", () => {
  const submissionId = (index: number) => `rotation-submission-${String(index).padStart(20, "0")}`;
  const submit = (index: number, overrides = {}) => capture({ arguments: { submissionId: submissionId(index), retryProof: "r".repeat(64), name: `Association ${index}`, contactEmail: "prospect@example.com", ...overrides } } as never, {} as never, () => {});
  const assignedTo = (result: any) => {
    expect(result).toMatchObject({ ok: true });
    return record(`workflow:${result.id}`).data.salespersonId;
  };
  const jobFor = (result: any) => record(`web-assignment:${result.id}`);
  async function runJob(result: any) {
    const job = jobFor(result);
    if (job.dueAt && Date.parse(job.dueAt) > Date.now()) vi.setSystemTime(job.dueAt);
    await runWebLeadAssignment(job as never);
  }
  async function completeJob(result: any) {
    let attempts = 0;
    while (jobFor(result).dueAt && attempts++ < 10) await runJob(result);
    expect(jobFor(result).data.state).toBe("COMPLETE");
  }
  async function assign(index: number) { const result = await submit(index); await completeJob(result); return result; }
  async function roster(users: { userId: string; enabled?: boolean; salesperson?: boolean }[]) {
    for (const [key, value] of h.records) if (value.kind === "ELIGIBILITY") h.records.delete(key);
    for (const user of users) await save(row("ELIGIBILITY", `eligibility:${user.userId}`, { name: user.userId, email: `${user.userId}@example.com`, salesperson: true, enabled: true, ...user }));
  }
  it("durably captures the unassigned lead and delivery jobs before a separate atomic producer assignment", async () => {
    await roster([{ userId: "charlie" }, { userId: "alice" }, { userId: "bravo" }]);
    h.c.defaultSalespersonId = "charlie";
    const results = [];
    for (let i = 0; i < 4; i++) {
      const result = await submit(i) as any;
      expect(assignedTo(result)).toBeUndefined();
      expect(record(`workflow:${result.id}`).data.assignmentIssue).toBe("Website lead assignment is pending.");
      const captureWrites = h.transactions.find(items => items.some(write => write.Put?.TableName === "Account" && write.Put.Item.id === result.id))!;
      expect(captureWrites.some(write => write.Put?.Item.id === "rotation:web-leads")).toBe(false);
      expect(captureWrites.some(write => write.Put?.Item.id === `workflow:${result.id}`)).toBe(true);
      expect(captureWrites.some(write => write.Put?.Item.id === `web-assignment:${result.id}`)).toBe(true);
      expect(captureWrites.filter(write => write.Put?.Item.kind === "OPERATION").map(write => write.Put.Item.data.type).sort()).toEqual(["IMPORT", "SMS_ALERT"]);
      await completeJob(result); results.push(result);
      const assignmentWrites = h.transactions.find(items => items.some(write => write.Put?.Item.id === `web-assignment:${result.id}` && write.Put.Item.data.state === "COMPLETE"))!;
      expect(assignmentWrites.some(write => write.Put?.Item.id === "rotation:web-leads")).toBe(true);
      expect(assignmentWrites.some(write => write.ConditionCheck?.Key.id === `eligibility:${assignedTo(result)}`)).toBe(true);
      expect(assignmentWrites.some(write => write.Put?.Item.id === `workflow:${result.id}`)).toBe(true);
      expect(record(`workflow:${result.id}`).data.assignmentIssue).toBeUndefined();
      expect(jobFor(result).dueAt).toBeUndefined();
    }
    expect(results.map(assignedTo)).toEqual(["alice", "bravo", "charlie", "alice"]);
    expect(record("rotation:web-leads")).toMatchObject({ version: 4, data: { lastUserId: "alice" } });
    expect(h.front).not.toHaveBeenCalled(); expect(h.dialpad).not.toHaveBeenCalled();
  });
  it("assigns captured leads through the scheduled worker while provider delivery is paused", async () => {
    h.c.paused = true;
    const result = await submit(0) as any;
    const { handler: tick } = await import("../../amplify/functions/communications/worker");
    expect(await tick()).toMatchObject({ failed: 0 });
    expect(assignedTo(result)).toBe("brian"); expect(jobFor(result).data.state).toBe("COMPLETE");
    expect(jobFor(result).dueAt).toBeUndefined(); expect(entries("TASK")).toHaveLength(0);
    expect(h.front).not.toHaveBeenCalled(); expect(h.dialpad).not.toHaveBeenCalled();
  });
  it("keeps the scheduled assignment retryable after twelve failures even if the queue record read fails", async () => {
    h.c.paused = true;
    const result = await submit(0) as any, job = (await get<any>(jobFor(result).id))!;
    await save(row("WEB_LEAD_ASSIGNMENT", job.id, { ...job.data, attempts: 12 }, { accountId: result.id, previous: job, dueAt: NOW }), job);
    h.readFailureId = job.id;
    const { handler: tick } = await import("../../amplify/functions/communications/worker");
    expect(await tick()).toMatchObject({ failed: 1 });
    expect(jobFor(result)).toMatchObject({ data: { state: "READY", attempts: 13 }, dueAt: expect.any(String) });
    expect(assignedTo(result)).toBeUndefined(); expect(record("rotation:web-leads")).toBeUndefined();
    vi.setSystemTime(jobFor(result).dueAt);
    await tick();
    expect(assignedTo(result)).toBe("brian"); expect(jobFor(result).data.state).toBe("COMPLETE");
  });
  it("excludes disabled accounts and teammates who are not eligible producers", async () => {
    await roster([{ userId: "alice", enabled: false }, { userId: "bravo" }, { userId: "charlie", salesperson: false }, { userId: "delta" }, { userId: "echo" }]);
    h.disabledUsers.add("bravo");
    const results = [];
    for (let i = 0; i < 4; i++) results.push(await assign(i));
    expect(results.map(assignedTo)).toEqual(["delta", "echo", "delta", "echo"]);
    expect(h.userReads).not.toContain("alice"); expect(h.userReads).not.toContain("charlie");
  });
  it("retries an unavailable roster until a producer recovers without another website submission", async () => {
    await roster([{ userId: "alice" }]);
    expect(assignedTo(await assign(0))).toBe("alice");
    const cursor = structuredClone(record("rotation:web-leads"));
    h.disabledUsers.add("alice");
    const result = await submit(1) as any;
    for (let attempt = 0; attempt < 12; attempt++) await runJob(result);
    expect(assignedTo(result)).toBeUndefined();
    expect(record(`workflow:${result.id}`).data.assignmentIssue).toEqual(expect.any(String));
    expect(entries("ISSUE").some(issue => issue.accountId === result.id && !issue.data.resolved)).toBe(true);
    expect(jobFor(result)).toMatchObject({ data: { state: "READY" }, dueAt: expect.any(String) });
    expect(record("rotation:web-leads")).toEqual(cursor);
    h.disabledUsers.delete("alice");
    for (let attempt = 0; jobFor(result).dueAt && attempt < 4; attempt++) await runJob(result);
    expect(assignedTo(result)).toBe("alice");
    expect(jobFor(result)).toMatchObject({ data: { state: "COMPLETE" } });
    expect(record(`workflow:${result.id}`).data.assignmentIssue).toBeUndefined();
    expect(entries("SUBMISSION")).toHaveLength(2);
  });
  it("accepts 24 simultaneous distinct leads before any roster lookup or cursor update, then assigns fairly", async () => {
    await roster([{ userId: "alice" }, { userId: "bravo" }, { userId: "charlie" }]);
    const results = await Promise.all(Array.from({ length: 24 }, (_, index) => submit(index)));
    expect(results.every(result => (result as any).ok)).toBe(true);
    expect(new Set((results as { id: string }[]).map(result => result.id)).size).toBe(24);
    expect(entries("SUBMISSION")).toHaveLength(24); expect(entries("WEB_LEAD_ASSIGNMENT")).toHaveLength(24);
    expect(record("rotation:web-leads")).toBeUndefined(); expect(h.userReads).toEqual([]); expect(h.queries).toEqual([]);
    expect(results.map(assignedTo)).toEqual(Array(24).fill(undefined));
    for (const result of results) await completeJob(result);
    expect(results.map(assignedTo)).toEqual(Array.from({ length: 24 }, (_, index) => ["alice", "bravo", "charlie"][index % 3]));
    expect(record("rotation:web-leads").version).toBe(24);
    expect(h.maxInFlight).toBeGreaterThan(1);
  });
  it("keeps assignment contention in the durable queue and eventually balances concurrent workers", async () => {
    await roster([{ userId: "alice" }, { userId: "bravo" }, { userId: "charlie" }]);
    const results = await Promise.all(Array.from({ length: 24 }, (_, index) => submit(index)));
    let passes = 0;
    while (results.some(result => jobFor(result).dueAt) && passes++ < 50) {
      await Promise.all(results.filter(result => jobFor(result).dueAt).map(runJob));
    }
    expect(passes).toBeLessThan(50);
    expect(results.map(assignedTo).sort()).toEqual([...Array(8).fill("alice"), ...Array(8).fill("bravo"), ...Array(8).fill("charlie")]);
    expect(record("rotation:web-leads").version).toBe(24);
    expect(entries("SUBMISSION")).toHaveLength(24);
    expect(entries("WEB_LEAD_ASSIGNMENT").every(job => job.data.state === "COMPLETE" && !job.dueAt)).toBe(true);
  });
  it.each(["directory", "producer index"])("captures successfully through a transient %s failure and assigns after recovery", async failure => {
    await roster([{ userId: "alice" }]);
    const unavailable = Object.assign(new Error("Temporary service outage"), { name: "ServiceUnavailable" });
    if (failure === "directory") h.userError = unavailable; else h.queryError = unavailable;
    const result = await submit(0) as any;
    expect(result.ok).toBe(true); expect(h.userReads).toEqual([]); expect(h.queries).toEqual([]);
    await runJob(result);
    expect(assignedTo(result)).toBeUndefined(); expect(record("rotation:web-leads")).toBeUndefined();
    expect(jobFor(result)).toMatchObject({ data: { state: "READY" }, dueAt: expect.any(String) });
    h.userError = undefined; h.queryError = undefined;
    await runJob(result);
    expect(assignedTo(result)).toBe("alice"); expect(jobFor(result).data.state).toBe("COMPLETE");
    expect(entries("SUBMISSION")).toHaveLength(1);
  });
  it("keeps retrying after more than twelve transient failures without asking the prospect to submit again", async () => {
    const result = await submit(0) as any;
    h.userError = Object.assign(new Error("Directory temporarily unavailable"), { name: "ServiceUnavailable" });
    for (let attempt = 0; attempt < 14; attempt++) await runJob(result);
    expect(jobFor(result)).toMatchObject({ data: { state: "READY", attempts: 14 }, dueAt: expect.any(String) });
    expect(assignedTo(result)).toBeUndefined(); expect(record("rotation:web-leads")).toBeUndefined();
    h.userError = undefined;
    await completeJob(result);
    expect(assignedTo(result)).toBe("brian"); expect(entries("SUBMISSION")).toHaveLength(1);
    expect(record(`issue:web-assignment:${result.id}`).data.resolved).toBe(true);
  });
  it("preserves an unrelated invalid-email issue after assignment recovers", async () => {
    const result = await submit(0, { contactEmail: "not-an-email" }) as any;
    h.userError = new Error("Directory temporarily unavailable");
    await runJob(result);
    h.userError = undefined;
    await completeJob(result);
    expect(assignedTo(result)).toBe("brian");
    expect(record(`issue:intake:${result.id}`).data).toMatchObject({ message: "Correct the prospect email before sending" });
    expect(record(`issue:intake:${result.id}`).data.resolved).not.toBe(true);
    expect(record(`issue:web-assignment:${result.id}`).data.resolved).toBe(true);
  });
  it("waits durably for the producer index migration and resumes the captured lead once ready", async () => {
    h.records.delete("comms:migration:website-producers:v2");
    const result = await submit(0) as any;
    await runJob(result);
    expect(assignedTo(result)).toBeUndefined(); expect(jobFor(result).dueAt).toBeTruthy();
    expect(h.userReads).toEqual([]); expect(h.queries).toEqual([]);
    h.records.set("comms:migration:website-producers:v2", row("MIGRATION", "migration:website-producers:v2", { complete: true }));
    await runJob(result);
    expect(assignedTo(result)).toBe("brian"); expect(entries("SUBMISSION")).toHaveLength(1);
  });
  it.each(["TransactionConflictException", "TransactionCanceledException", "ConditionalCheckFailedException"])("retries queued assignment after %s without a partial assignment or lost producer turn", async name => {
    await roster([{ userId: "alice" }, { userId: "bravo" }]);
    expect(assignedTo(await assign(0))).toBe("alice");
    const cursor = structuredClone(record("rotation:web-leads"));
    const result = await submit(1) as any;
    h.writeError = Object.assign(new Error("Another transaction is in progress"), { name,
      ...(name === "TransactionCanceledException" ? { CancellationReasons: [{ Code: "TransactionConflict" }] } : {}),
    });
    await runJob(result);
    expect(assignedTo(result)).toBeUndefined(); expect(record("rotation:web-leads")).toEqual(cursor);
    expect(jobFor(result)).toMatchObject({ data: { state: "READY" }, dueAt: expect.any(String) });
    expect(entries("SUBMISSION")).toHaveLength(2); expect(entries("OPERATION")).toHaveLength(4);
    await runJob(result);
    expect(assignedTo(result)).toBe("bravo"); expect(record("rotation:web-leads").version).toBe(2);
  });
  it("consumes one turn for concurrent browser retries and none for receipt or completed job replay", async () => {
    await roster([{ userId: "alice" }, { userId: "bravo" }]);
    const results = await Promise.all([submit(0), submit(0), submit(0)]) as any[];
    expect(new Set(results.map(result => result.id)).size).toBe(1); expect(entries("WEB_LEAD_ASSIGNMENT")).toHaveLength(1);
    await Promise.all(results.map(runJob));
    expect(results.map(assignedTo)).toEqual(["alice", "alice", "alice"]);
    expect(record("rotation:web-leads").version).toBe(1);
    expect(await submit(0)).toMatchObject({ ok: true, duplicate: true, id: results[0].id });
    await runJob(results[0]); expect(record("rotation:web-leads").version).toBe(1);
    expect(assignedTo(await assign(1))).toBe("bravo");
  });
  it("does not consume a turn or create an assignment job when durable capture fails", async () => {
    await roster([{ userId: "alice" }, { userId: "bravo" }]);
    expect(assignedTo(await assign(0))).toBe("alice");
    const cursor = structuredClone(record("rotation:web-leads"));
    h.fail = true;
    expect(await submit(1)).toMatchObject({ ok: false });
    expect(record("rotation:web-leads")).toEqual(cursor); expect(entries("SUBMISSION")).toHaveLength(1);
    expect([...h.records.keys()].filter(key => key.startsWith("Account:"))).toHaveLength(1);
    expect(entries("WEB_LEAD_ASSIGNMENT")).toHaveLength(1);
    h.fail = false;
    expect(assignedTo(await assign(1))).toBe("bravo"); expect(record("rotation:web-leads").version).toBe(2);
  });
  it("continues with the next producer when the previously selected producer leaves the roster", async () => {
    await roster([{ userId: "alice" }, { userId: "bravo" }, { userId: "charlie" }]);
    expect(assignedTo(await assign(0))).toBe("alice"); expect(assignedTo(await assign(1))).toBe("bravo");
    h.records.delete("comms:eligibility:bravo");
    expect(assignedTo(await assign(2))).toBe("charlie"); expect(assignedTo(await assign(3))).toBe("alice");
  });
  it("bounds each worker pass while reaching an active producer beyond the first directory page", async () => {
    const unavailable = Array.from({ length: 19 }, (_, index) => ({ userId: `producer-${String(index).padStart(3, "0")}` }));
    await roster([...unavailable, { userId: "zeta" }]);
    for (const user of unavailable) h.disabledUsers.add(user.userId);
    const result = await submit(0) as any;
    let passes = 0;
    while (jobFor(result).dueAt && passes++ < 6) {
      const readsBefore = h.userReads.length, queriesBefore = h.queries.length;
      await runJob(result);
      expect(h.userReads.length - readsBefore).toBeLessThanOrEqual(8);
      expect(h.queries.length - queriesBefore).toBeLessThanOrEqual(1);
    }
    expect(passes).toBe(3); expect(assignedTo(result)).toBe("zeta");
    expect(h.queries.every(query => query.IndexName === "website-producers" && query.Limit === 8)).toBe(true);
    expect(h.batch).toHaveBeenCalledTimes(3);
  });
  it("restarts a partial roster page after another worker advances the rotation", async () => {
    const disabled = Array.from({ length: 9 }, (_, index) => ({ userId: `producer-${index}` }));
    await roster([...disabled, { userId: "yankee" }, { userId: "zeta" }]);
    for (const user of disabled) h.disabledUsers.add(user.userId);
    const result = await submit(0) as any;
    await runJob(result);
    expect(jobFor(result).data.nextToken).toEqual(expect.any(String)); expect(assignedTo(result)).toBeUndefined();
    await save(row("CURSOR", "rotation:web-leads", { lastUserId: "yankee" }));
    await runJob(result);
    expect(assignedTo(result)).toBe("zeta");
    expect(h.queries.at(-1)).toMatchObject({ ExpressionAttributeValues: { ":after": "eligibility:yankee" } });
    expect(h.queries.at(-1).ExclusiveStartKey).toBeUndefined();
  });
  it("keeps a manual assignment and completes its waiting job without advancing the rotation", async () => {
    await roster([{ userId: "alice" }, { userId: "bravo" }]);
    expect(assignedTo(await assign(0))).toBe("alice");
    const cursor = structuredClone(record("rotation:web-leads"));
    const result = await submit(1) as any;
    const old = record(`workflow:${result.id}`) as Row<LeadWorkflow>;
    await save(row("WORKFLOW", old.id, { ...old.data, salespersonId: "alice", assignmentIssue: undefined, version: old.version + 1 }, { accountId: result.id, previous: old }), old);
    await runJob(result);
    expect(assignedTo(result)).toBe("alice"); expect(jobFor(result).data.state).toBe("COMPLETE");
    expect(record("rotation:web-leads")).toEqual(cursor); expect(assignedTo(await assign(2))).toBe("bravo");
  });
  it("prevents a website assignment from committing after its Producer is deactivated", async () => {
    await roster([{ userId: "alice" }, { userId: "bravo" }]);
    const result = await submit(0) as any;
    h.beforeWrite = () => { h.deactivatedUsers.add("alice"); };
    await runJob(result);
    expect(assignedTo(result)).toBeUndefined();
    expect(record("rotation:web-leads")).toBeUndefined();
    await completeJob(result);
    expect(assignedTo(result)).toBe("bravo");
  });

  it.each(["manual assignment", "deletion"])("fences %s between producer selection and assignment commit", async change => {
    await roster([{ userId: "alice" }, { userId: "bravo" }]);
    expect(assignedTo(await assign(0))).toBe("alice");
    const cursor = structuredClone(record("rotation:web-leads")), result = await submit(1) as any;
    h.batch.mockImplementationOnce((p: { RequestItems: Record<string, { Keys: { id: string }[] }> }) => {
      if (change === "deletion") h.records.set(`comms:deleted-account:${result.id}`, row("DELETED_ACCOUNT", `deleted-account:${result.id}`, { accountId: result.id }));
      else {
        const old = record(`workflow:${result.id}`) as Row<LeadWorkflow>;
        h.records.set(`comms:${old.id}`, row("WORKFLOW", old.id, { ...old.data, salespersonId: "alice", assignmentIssue: undefined, version: old.version + 1 }, { accountId: result.id, previous: old }));
      }
      return { Responses: Object.fromEntries(Object.entries(p.RequestItems).map(([name, request]) => [name,
        request.Keys.map(key => h.records.get(`${name}:${key.id}`)).filter(Boolean).map(item => structuredClone(item)),
      ])) };
    });
    await runJob(result);
    expect(record("rotation:web-leads")).toEqual(cursor);
    expect(assignedTo(result)).toBe(change === "deletion" ? undefined : "alice");
    await runJob(result);
    expect(jobFor(result).data.state).toBe(change === "deletion" ? "SUPPRESSED" : "COMPLETE");
    expect(record("rotation:web-leads")).toEqual(cursor);
  });
  it("preserves a closed lead's disposition while completing its pending producer assignment", async () => {
    const result = await submit(0) as any, old = record(`workflow:${result.id}`) as Row<LeadWorkflow>;
    await save(row("WORKFLOW", old.id, { ...old.data, disposition: "LOST", version: old.version + 1 }, { accountId: result.id, previous: old }), old);
    await completeJob(result);
    expect(record(`workflow:${result.id}`).data).toMatchObject({ disposition: "LOST", salespersonId: "brian" });
  });
  it("suppresses assignment for a deleted lead without taking a producer's turn", async () => {
    const result = await submit(0) as any;
    await save(row("DELETED_ACCOUNT", `deleted-account:${result.id}`, { accountId: result.id }));
    await runJob(result);
    expect(assignedTo(result)).toBeUndefined(); expect(jobFor(result).data.state).toBe("SUPPRESSED");
    expect(jobFor(result).dueAt).toBeUndefined(); expect(record("rotation:web-leads")).toBeUndefined();
    expect(h.userReads).toEqual([]);
  });
});
describe("initial AI email handoff", () => {
  async function linkedLead() {
    await lead();
    await save(row("LINK", "front-link:cnv_a", { accountId: "a1", conversationId: "cnv_a", purpose: "PROSPECT" }, { accountId: "a1" }));
    await save(row("HEALTH", "health:worker", { at: NOW, lagging: false }));
  }
  const message = { id: "msg_initial", message_uid: "uid_initial", is_inbound: false, is_draft: false, created_at: Date.parse(NOW) / 1000,
    text: "Thanks for your enquiry", author: { id: "tea_brian" }, recipients: [{ role: "to", handle: "prospect@example.com" }] };
  it.each(["UID index", "operation UID", "confirmed message ID"].flatMap(evidence => [true, false].map(hasAuthor => ({ evidence, hasAuthor }))))("keeps webhook-first AI delivery open using $evidence, author present: $hasAuthor", async ({ evidence, hasAuthor }) => {
    await linkedLead();
    await save(row<Operation>("OPERATION", "op:ai:reply:s1", { type: "EMAIL", accountId: "a1", state: evidence === "confirmed message ID" ? "CONFIRMED" : "ACCEPTED", attempts: 1,
      ...(evidence === "confirmed message ID" ? { messageId: message.id } : { uid: message.message_uid }) }, { accountId: "a1" }));
    if (evidence === "UID index") await save(row("UID", `front-uid:${message.message_uid}`, { operationId: "op:ai:reply:s1", accountId: "a1" }));
    const webhook = { ...message, author: hasAuthor ? message.author : undefined, ...(evidence === "confirmed message ID" ? { message_uid: undefined } : {}) };
    await ingestFrontMessage(webhook, "cnv_a");
    expect(record("comm:front:msg_initial").data).toMatchObject({ actorId: "crm:initial-ai", contactAppliedKind: "CONTACT", status: "SENT" });
    await ingestFrontMessage(webhook, "cnv_a");
    await (await import("../../amplify/functions/communications/contactProgress")).repairContactWork("a1");
    expect(entries("OPERATION").filter(op => op.data.type === "ARCHIVE")).toEqual([]);
    expect(record("workflow:a1").data.humanTakeover).not.toBe(true);
  });
  it("holds cleanup while a webhook arrives before the send UID was saved", async () => {
    await linkedLead();
    await save(row<Operation>("OPERATION", "op:ai:reply:s1", { type: "EMAIL", accountId: "a1", state: "LEASED", attempts: 1 }, { accountId: "a1" }));
    await ingestFrontMessage(message, "cnv_a");
    expect(record("comm:front:msg_initial").data.actorId).toBe("tea_brian");
    const cleanup = entries("OPERATION").find(op => op.data.type === "ARCHIVE")!;
    await runOperation(cleanup as Row<Operation>);
    expect(record(cleanup.id).data.state).toBe("SUPPRESSED");
    expect(h.front.mock.calls.some(([, method, body]) => method === "PATCH" && body.status === "archived")).toBe(false);
    expect(record("workflow:a1").data.humanTakeover).not.toBe(true);
  });
  it("normalizes an earlier webhook when the durable UID becomes available and holds its queued cleanup", async () => {
    await linkedLead();
    const sending = await save(row<Operation>("OPERATION", "op:ai:reply:s1", { type: "EMAIL", accountId: "a1", state: "LEASED", attempts: 1 }, { accountId: "a1" }));
    await ingestFrontMessage(message, "cnv_a");
    const cleanup = entries("OPERATION").find(op => op.data.type === "ARCHIVE")!;
    expect(cleanup).toBeTruthy();
    await save(row("OPERATION", sending.id, { ...sending.data, state: "CONFIRMED", uid: message.message_uid, messageId: message.id }, { accountId: "a1", previous: sending }), sending);
    await ingestFrontMessage(message, "cnv_a");
    expect(record("comm:front:msg_initial").data.actorId).toBe("crm:initial-ai");
    await runOperation(cleanup as Row<Operation>);
    expect(record(cleanup.id).data.state).toBe("SUPPRESSED");
    expect(h.front.mock.calls.some(([, method, body]) => method === "PATCH" && body.status === "archived")).toBe(false);
  });
  it("keeps cleanup open when accepted delivery confirms during archive preflight", async () => {
    await linkedLead();
    const sending = await save(row<Operation>("OPERATION", "op:ai:reply:s1", { type: "EMAIL", accountId: "a1", state: "LEASED", attempts: 1, recipient: "prospect@example.com" }, { accountId: "a1" }));
    await ingestFrontMessage(message, "cnv_a");
    const cleanup = entries("OPERATION").find(op => op.data.type === "ARCHIVE")!;
    const accepted = await save(row<Operation>("OPERATION", sending.id, { ...sending.data, state: "ACCEPTED", uid: message.message_uid }, { accountId: "a1", previous: sending }), sending);
    h.front.mockImplementation(async path => path.startsWith("/messages/alt:uid:") ? { ...message, conversation: { id: "cnv_a" } } : { _results: [] });
    vi.mocked(permittedConversation).mockImplementationOnce(async id => {
      // The early AI check saw only the webhook author and an accepted UID.
      expect(record("comm:front:msg_initial").data.actorId).toBe("tea_brian");
      await runOperation(accepted);
      return { id, status: "open" };
    });
    await runOperation(cleanup as Row<Operation>);
    expect(record(accepted.id).data.state).toBe("CONFIRMED");
    expect(record("comm:front:msg_initial").data.actorId).toBe("crm:initial-ai");
    expect(record(cleanup.id).data.state).toBe("SUPPRESSED");
    expect(h.front.mock.calls.some(([, method]) => method === "PATCH")).toBe(false);
  });
  it("fences source normalization after the last cleanup check but before its lease", async () => {
    await linkedLead();
    await ingestFrontMessage(message, "cnv_a");
    const cleanup = entries("OPERATION").find(op => op.data.type === "ARCHIVE")!;
    const source = record("comm:front:msg_initial");
    h.beforeWrite = () => h.records.set(`comms:${source.id}`, { ...source, version: source.version + 1, data: { ...source.data, actorId: "crm:initial-ai" } });
    await runOperation(cleanup as Row<Operation>);
    expect(record(cleanup.id).data.state).toBe("READY");
    expect(h.front.mock.calls.some(([, method]) => method === "PATCH")).toBe(false);
    await runOperation(cleanup as Row<Operation>);
    expect(record(cleanup.id).data.state).toBe("SUPPRESSED");
    expect(h.front.mock.calls.some(([, method]) => method === "PATCH")).toBe(false);
  });
  it.each(["missing", "different account"])("holds automatic cleanup with a %s source", async reason => {
    await linkedLead();
    if (reason === "different account") await inbound("unverified", NOW, { accountId: "a2", direction: "OUTBOUND", actorId: "tea_human" });
    const cleanup = await enqueueOperation("op:contact-cleanup:comm:unverified:cnv_a", { type: "ARCHIVE", accountId: "a1", conversationId: "cnv_a" });
    await runOperation(cleanup);
    expect(record(cleanup.id).data).toMatchObject({ state: "SUPPRESSED", error: expect.stringContaining("source could not be verified") });
    expect(h.front.mock.calls.some(([, method]) => method === "PATCH")).toBe(false);
  });
  it.each(["READY", "RETRY_WAIT", "expired lease", "active lease"])("holds historical initial-AI cleanup in %s", async state => {
    await linkedLead();
    // Old webhook records can have a Front author rather than the AI marker.
    const sent = await inbound("front:msg_initial", NOW, { providerId: "msg_initial", direction: "OUTBOUND", actorId: "tea_brian" });
    await save(row<Operation>("OPERATION", "op:ai:reply:s1", { type: "EMAIL", accountId: "a1", state: "CONFIRMED", attempts: 1, messageId: sent.providerId }, { accountId: "a1" }));
    const cleanup = await save(row<Operation>("OPERATION", `op:contact-cleanup:${sent.id}:cnv_a`, { type: "ARCHIVE", accountId: "a1", conversationId: "cnv_a", attempts: 1,
      state: state.includes("lease") ? "LEASED" : state as "READY" | "RETRY_WAIT",
      ...(state.includes("lease") ? { leaseUntil: new Date(Date.now() + (state === "active lease" ? 60_000 : -60_000)).toISOString() } : {}) }, { accountId: "a1", dueAt: NOW }));
    await runOperation(cleanup);
    expect(record(cleanup.id).data.state).toBe(state === "active lease" ? "LEASED" : "SUPPRESSED");
    if (state === "active lease") expect(record(cleanup.id)).toEqual(cleanup);
    else expect(record(cleanup.id).dueAt).toBeUndefined();
    expect(h.front.mock.calls.some(([, method]) => method === "PATCH")).toBe(false);
  });
  it("preserves explicit manual archive after the initial AI email", async () => {
    await linkedLead();
    const sent = await inbound("front:msg_initial", NOW, { direction: "OUTBOUND", actorId: "crm:initial-ai" });
    await recordOutbound(sent);
    const cleanup = await enqueueOperation("op:manual-cleanup:a1:chosen", { type: "ARCHIVE", accountId: "a1", conversationId: "cnv_a" });
    await runOperation(cleanup);
    expect(record(cleanup.id).data.state).toBe("CONFIRMED");
    expect(h.front).toHaveBeenCalledWith("/conversations/cnv_a", "PATCH", { status: "archived" });
  });
  it("preserves ordinary human reply cleanup after an initial AI email", async () => {
    await linkedLead();
    await save(row<Operation>("OPERATION", "op:ai:reply:s1", { type: "EMAIL", accountId: "a1", state: "CONFIRMED", attempts: 1, uid: message.message_uid, messageId: message.id }, { accountId: "a1" }));
    await ingestFrontMessage(message, "cnv_a");
    await ingestFrontMessage({ ...message, id: "msg_human", message_uid: "uid_human", text: "I reviewed your request and will call you." }, "cnv_a");
    expect(record("comm:front:msg_human").data.actorId).toBe("tea_brian");
    const cleanup = entries("OPERATION").find(op => op.data.type === "ARCHIVE")!;
    expect(cleanup.id).toContain("msg_human");
    await runOperation(cleanup as Row<Operation>);
    expect(record(cleanup.id).data.state).toBe("CONFIRMED");
    expect(h.front).toHaveBeenCalledWith("/conversations/cnv_a", "PATCH", { status: "archived" });
  });
  it("does not label a human reply as AI using another account's UID", async () => {
    await linkedLead();
    await save(row<Operation>("OPERATION", "op:ai:other", { type: "EMAIL", accountId: "a2", state: "CONFIRMED", attempts: 1, uid: message.message_uid, messageId: message.id }, { accountId: "a2" }));
    await save(row("UID", `front-uid:${message.message_uid}`, { operationId: "op:ai:other", accountId: "a2" }));
    await ingestFrontMessage(message, "cnv_a");
    expect(record("comm:front:msg_initial").data.actorId).toBe("tea_brian");
    expect(entries("OPERATION").some(op => op.data.type === "ARCHIVE")).toBe(true);
  });
});
describe("initial email salesperson identity", () => {
  it("holds an email with a missing workflow without inventing a default assignment", async () => {
    const op = await enqueueOperation("op:ai:reply:missing-workflow", { type: "EMAIL", accountId: "a1", producerId: "brian", producerName: "Brian Cole", emailIdentity: emailIdentity(), recipient: "prospect@example.com" });
    await runOperation(op);
    expect(record("workflow:a1")).toBeUndefined();
    expect(record(op.id).data).toMatchObject({ state: "RETRY_WAIT", attempts: 0 });
    expect(record(op.id).dueAt).toBeTruthy();
    expect(h.front).not.toHaveBeenCalled();
  });
  it("sends through Jake’s verified mailbox with his Front author and signature", async () => {
    await save(row("ELIGIBILITY", "eligibility:jake", { userId: "jake", name: "Jake Greasley", enabled: true, salesperson: true }));
    h.c.defaultSalespersonId = "jake"; await lead();
    const op = await enqueueOperation("op:ai:reply:jake", { type: "EMAIL", accountId: "a1", producerId: "jake", producerName: "Jake Greasley", emailIdentity: emailIdentity("jake"), recipient: "prospect@example.com", text: "Thanks,\nJake Greasley", html: "<p>Thanks,<br>Jake Greasley</p>" });
    h.front.mockImplementation(async (_path, method) => method === "POST" ? { message_uid: "uid_jake" } : { _results: [] });
    await runOperation(op);
    expect(record(op.id).data.state).toBe("ACCEPTED");
    expect(h.front.mock.calls.find(([, method]) => method === "POST")?.[2]).toMatchObject({ channel_id: "cha_jake", author_id: "tea_jake", signature_id: "sig_jake", sender_name: "Jake Greasley", text: "Thanks,\nJake Greasley" });
    expect(h.c.frontSender).toBe("sales@protectmyhoa.com");
  });
  it.each(["missing owner", "ineligible owner", "disabled owner", "unnamed owner"])("rejects an email identity with a %s", async reason => {
    if (reason === "ineligible owner") h.nonProducers.add("brian");
    if (reason === "disabled owner") h.userEnabled = false;
    if (reason === "unnamed owner") record("eligibility:brian").data.name = "  ";
    await expect(assignedEmailProducer(reason === "missing owner" ? undefined : "brian")).rejects.toThrow();
  });
  it.each([
    { label: "legacy metadata missing", producerId: undefined, producerName: undefined },
    { label: "different salesperson", producerId: "jake", producerName: "Jake Greasley" },
    { label: "renamed salesperson", producerId: "brian", producerName: "Brian" },
  ])("holds $label without changing the signed body or sending", async ({ producerId, producerName }) => {
    await lead();
    const op = await enqueueOperation("op:ai:reply:held", { type: "EMAIL", accountId: "a1", producerId, producerName, replyId: "reply:held", recipient: "prospect@example.com", text: "Original signed body", html: "<p>Original signed body</p>" });
    await runOperation(op);
    expect(record(op.id).data).toMatchObject({ state: "RETRY_WAIT", attempts: 0, text: op.data.text, html: op.data.html, error: expect.stringContaining("Initial email held:") });
    expect(record(op.id).dueAt).toBeTruthy(); expect(record(`issue:${op.id}`).data.message).toContain("Initial email held:");
    expect(h.front.mock.calls.some(([, method]) => method === "POST")).toBe(false); expect(h.update).not.toHaveBeenCalled();
  });
  it.each(["workflow:a1", "eligibility:brian"])("fences a change to %s before claiming the send", async id => {
    await lead();
    const op = await enqueueOperation("op:ai:reply:race", { type: "EMAIL", accountId: "a1", producerId: "brian", producerName: "Brian Cole", emailIdentity: emailIdentity(), recipient: "prospect@example.com" });
    h.beforeWrite = () => { record(id).version++; if (id === "workflow:a1") record(id).data.salespersonId = "jake"; else record(id).data.enabled = false; };
    await runOperation(op);
    expect(record(op.id).data.state).toBe("READY");
    expect(h.front.mock.calls.some(([, method]) => method === "POST")).toBe(false);
  });
  it.each(["legacy signature body", "changed mailbox", "changed signature", "changed Front teammate"])("holds %s without falling back to the sales inbox", async reason => {
    await lead();
    const identity = reason === "legacy signature body" ? undefined : { ...emailIdentity(), ...(reason === "changed mailbox" ? { channelId: "cha_old" } : reason === "changed signature" ? { signatureId: "sig_old" } : { frontId: "tea_old" }) };
    const op = await enqueueOperation("op:ai:identity", { type: "EMAIL", accountId: "a1", producerId: "brian", producerName: "Brian Cole", emailIdentity: identity, recipient: "prospect@example.com", text: "Original body" });
    await runOperation(op);
    expect(record(op.id).data).toMatchObject({ state: "RETRY_WAIT", attempts: 0, error: expect.stringContaining("Initial email held:") });
    expect(h.front.mock.calls.some(([, method]) => method === "POST")).toBe(false);
  });
  it.each(["mailbox", "permission"])("holds and resumes a queued email after %s repair", async reason => {
    await lead();
    const op = await enqueueOperation("op:ai:setup", { type: "EMAIL", accountId: "a1", producerId: "brian", producerName: "Brian Cole", emailIdentity: emailIdentity(), recipient: "prospect@example.com" });
    h.producerEmail.mockRejectedValueOnce(reason === "mailbox" ? new ProducerEmailSetupError("Reconnect mailbox") : new FrontPersonalAccessError("Allow personal resources"));
    await runOperation(op);
    expect(record(op.id).data).toMatchObject({ state: "RETRY_WAIT", attempts: 0 });
    expect(record(`issue:${op.id}`)).toBeTruthy();
    expect(record("issue:provider-auth")).toBeUndefined();
    expect(h.front.mock.calls.some(([, method]) => method === "POST")).toBe(false);
    h.front.mockImplementation(async (_path, method) => method === "POST" ? { message_uid: "uid_repaired" } : { _results: [] });
    await runOperation(record(op.id) as Row<Operation>);
    expect(record(op.id).data.state).toBe("ACCEPTED");
  });
  it("records Front’s final signed body and actual sender after delivery", async () => {
    await lead();
    const op = await save(row<Operation>("OPERATION", "op:ai:signed", { type: "EMAIL", accountId: "a1", state: "ACCEPTED", attempts: 1, uid: "uid_signed", replyId: "reply:signed", recipient: "prospect@example.com", text: "Unsigned body", emailIdentity: emailIdentity() }, { accountId: "a1" }));
    h.front.mockResolvedValue({ id: "msg_signed", is_inbound: false, is_draft: false, created_at: Date.parse(NOW) / 1000, conversation: { id: "cnv_a" }, text: "Unsigned body\nBrian Cole\nbrian@protectmyhoa.com", recipients: [{ role: "from", handle: "brian@protectmyhoa.com" }] });
    await runOperation(op);
    expect(record("comm:front:msg_signed").data).toMatchObject({ text: "Unsigned body\nBrian Cole\nbrian@protectmyhoa.com", from: "brian@protectmyhoa.com", actorId: "crm:initial-ai" });
    expect(h.update).toHaveBeenCalledWith(expect.objectContaining({ status: "SENT", sentBody: "Unsigned body\nBrian Cole\nbrian@protectmyhoa.com" }));
    expect(h.producerEmail).not.toHaveBeenCalled();
  });
  it("reconciles already accepted legacy mail even after the producer becomes unavailable", async () => {
    await lead(); h.userEnabled = false;
    const op = await save(row<Operation>("OPERATION", "op:ai:reply:accepted", { type: "EMAIL", accountId: "a1", state: "ACCEPTED", attempts: 1, uid: "uid_accepted", replyId: "reply:accepted", recipient: "prospect@example.com" }, { accountId: "a1" }));
    h.front.mockResolvedValue({ id: "msg_accepted", is_inbound: false, is_draft: false, created_at: Date.parse(NOW) / 1000, conversation: { id: "cnv_a" } });
    await runOperation(op);
    expect(record(op.id).data.state).toBe("CONFIRMED"); expect(h.update).toHaveBeenCalledWith(expect.objectContaining({ status: "SENT" }));
    expect(h.front.mock.calls.some(([, method]) => method === "POST")).toBe(false);
  });
  it.each(["UNKNOWN", "CONFIRMED"] as const)("does not resend %s legacy mail without identity metadata", async state => {
    await lead();
    const op = await save(row<Operation>("OPERATION", "op:ai:reply:finished", { type: "EMAIL", accountId: "a1", state, attempts: 1 }, { accountId: "a1" }));
    await runOperation(op); expect(h.front).not.toHaveBeenCalled();
  });
});
describe("per-teammate automatic replies at delivery", () => {
  async function preference(userId: string, enabled: boolean) {
    const previous = (await get<any>(`eligibility:${userId}`))!;
    await save(row("ELIGIBILITY", previous.id, { ...previous.data, autoRepliesEnabled: enabled }, { previous }), previous);
  }
  async function queued() {
    await lead();
    return enqueueOperation("op:ai:preference", { type: "EMAIL", accountId: "a1", producerId: "brian", producerName: "Brian Cole", emailIdentity: emailIdentity(), replyId: "reply:preference", recipient: "prospect@example.com" });
  }
  it.each(["READY", "RETRY_WAIT"] as const)("suppresses %s before provider checks even when paused and the user is no longer a Producer", async state => {
    const initial = await queued();
    const op = state === "READY" ? initial : await save(row<Operation>("OPERATION", initial.id, { ...initial.data, state }, { accountId: "a1", previous: initial }), initial);
    await preference("brian", false);
    h.nonProducers.add("brian"); h.c.paused = true;
    h.producerEmail.mockRejectedValue(new ProducerEmailSetupError("No connected mailbox"));
    await runOperation(op);
    expect(record(op.id).data).toMatchObject({ state: "SUPPRESSED", attempts: 0, error: "Automatic replies are turned off for the assigned teammate." });
    expect(h.update).toHaveBeenCalledWith(expect.objectContaining({ id: "reply:preference", status: "SUPPRESSED", note: "Automatic replies are turned off for the assigned teammate." }));
    expect(h.front).not.toHaveBeenCalled(); expect(h.producerEmail).not.toHaveBeenCalled();
  });
  it("uses the current assigned user's preference after reassignment", async () => {
    const op = await queued();
    const wf = (await get<LeadWorkflow>("workflow:a1"))!;
    await save(row("WORKFLOW", wf.id, { ...wf.data, salespersonId: "holly" }, { accountId: "a1", previous: wf }), wf);
    await save(row("ELIGIBILITY", "eligibility:holly", { userId: "holly", name: "Holly Martin", autoRepliesEnabled: false }));
    await runOperation(op);
    expect(record(op.id).data.state).toBe("SUPPRESSED");
    expect(h.front).not.toHaveBeenCalled(); expect(h.producerEmail).not.toHaveBeenCalled();
  });
  it("keeps opted-in users sending when another user's automatic replies are off", async () => {
    const op = await queued();
    await save(row("ELIGIBILITY", "eligibility:holly", { userId: "holly", autoRepliesEnabled: false }));
    h.front.mockImplementation(async (_path, method) => method === "POST" ? { message_uid: "uid_enabled" } : { _results: [] });
    await runOperation(op);
    expect(record(op.id).data.state).toBe("ACCEPTED");
    expect(h.front.mock.calls.filter(([, method]) => method === "POST")).toHaveLength(1);
  });
  it("fences a concurrent opt-out before claiming delivery, then suppresses on retry", async () => {
    const op = await queued();
    h.beforeWrite = () => { record("eligibility:brian").version++; record("eligibility:brian").data.autoRepliesEnabled = false; };
    await runOperation(op);
    expect(record(op.id).data.state).toBe("READY");
    expect(h.front.mock.calls.some(([, method]) => method === "POST")).toBe(false);
    await runOperation(record(op.id) as Row<Operation>);
    expect(record(op.id).data.state).toBe("SUPPRESSED");
    expect(h.front.mock.calls.some(([, method]) => method === "POST")).toBe(false);
  });
  it("catches an opt-out while provider preflight is running", async () => {
    const op = await queued();
    h.front.mockImplementation(async (_path, method) => {
      if (!method) await preference("brian", false);
      return { _results: [] };
    });
    await runOperation(op);
    expect(record(op.id).data.state).toBe("SUPPRESSED");
    expect(h.front.mock.calls.some(([, method]) => method === "POST")).toBe(false);
  });
  it.each([
    ["initial preference", "thrown error"], ["initial preference", "errors array"],
    ["preflight preference", "thrown error"], ["preflight preference", "errors array"],
  ] as const)("retries %s cancellation after a projection %s without reviving the email", async (detection, failure) => {
    const op = await queued();
    if (detection === "initial preference") await preference("brian", false);
    else h.front.mockImplementation(async (_path, method) => {
      if (!method) await preference("brian", false);
      return { _results: [] };
    });
    h.update.mockImplementationOnce(async () => {
      expect(record(op.id).data).toMatchObject({ state: "RETRY_WAIT", autoReplySuppressionPending: true });
      if (failure === "thrown error") throw new Error("Projection unavailable");
      return { data: null, errors: [{ message: "Projection unavailable" }] };
    });
    await runOperation(op);
    expect(record(op.id).data).toMatchObject({ state: "RETRY_WAIT", autoReplySuppressionPending: true, attempts: 0 });
    expect(record(op.id).dueAt).toBe(new Date(Date.parse(NOW) + 60_000).toISOString());
    expect(h.front.mock.calls.some(([, method]) => method === "POST")).toBe(false);

    // Once cancellation is durable, neither a changed owner/preference nor an
    // integration pause may divert its retry back into the email send path.
    await preference("brian", true);
    const wf = (await get<LeadWorkflow>("workflow:a1"))!;
    await save(row("WORKFLOW", wf.id, { ...wf.data, salespersonId: "jake" }, { accountId: "a1", previous: wf }), wf);
    h.c.paused = true; h.readFailureId = "workflow:a1";
    h.front.mockClear(); h.producerEmail.mockClear(); h.reads.length = 0;
    h.update.mockRejectedValueOnce(new Error("Projection still unavailable"));
    vi.setSystemTime(new Date(Date.parse(NOW) + 60_000));
    await runOperation(record(op.id) as Row<Operation>);
    expect(record(op.id).data).toMatchObject({ state: "RETRY_WAIT", autoReplySuppressionPending: true });
    expect(record(op.id).dueAt).toBe(new Date(Date.parse(NOW) + 120_000).toISOString());

    vi.setSystemTime(new Date(Date.parse(NOW) + 120_000));
    await runOperation(record(op.id) as Row<Operation>);
    expect(record(op.id).data.state).toBe("SUPPRESSED");
    expect(record(op.id).data.autoReplySuppressionPending).toBeUndefined();
    expect(record(op.id).dueAt).toBeUndefined();
    expect(h.update).toHaveBeenCalledTimes(3);
    expect(h.reads).not.toContain("workflow:a1");
    expect(h.front).not.toHaveBeenCalled(); expect(h.producerEmail).not.toHaveBeenCalled();
  });
  it("finishes cancellation after projection succeeds but its terminal save is interrupted", async () => {
    const op = await queued(); await preference("brian", false);
    h.update.mockImplementationOnce(async () => { h.fail = true; return { data: {} }; });
    await runOperation(op);
    expect(record(op.id).data).toMatchObject({ state: "RETRY_WAIT", autoReplySuppressionPending: true });
    expect(h.update).toHaveBeenCalledWith(expect.objectContaining({ id: "reply:preference", status: "SUPPRESSED" }));

    h.fail = false;
    await preference("brian", true); h.records.delete("comms:workflow:a1"); h.c.paused = true;
    vi.setSystemTime(new Date(Date.parse(NOW) + 60_000));
    await runOperation(record(op.id) as Row<Operation>);
    expect(record(op.id).data.state).toBe("SUPPRESSED");
    expect(record(op.id).data.autoReplySuppressionPending).toBeUndefined();
    expect(h.update).toHaveBeenCalledTimes(2);
    expect(h.front).not.toHaveBeenCalled(); expect(h.producerEmail).not.toHaveBeenCalled();
  });
  it("does not revive a suppressed email after automatic replies are enabled again", async () => {
    const op = await queued(); await preference("brian", false);
    await runOperation(op); await preference("brian", true);
    await runOperation(record(op.id) as Row<Operation>);
    expect(record(op.id).data.state).toBe("SUPPRESSED"); expect(h.front).not.toHaveBeenCalled();
  });
  it("reconciles accepted mail as sent after an opt-out", async () => {
    const initial = await queued();
    const op = await save(row<Operation>("OPERATION", initial.id, { ...initial.data, state: "ACCEPTED", attempts: 1, uid: "uid_accepted" }, { accountId: "a1", previous: initial }), initial);
    await preference("brian", false);
    h.front.mockResolvedValue({ id: "msg_accepted", is_inbound: false, is_draft: false, created_at: Date.parse(NOW) / 1000, conversation: { id: "cnv_a" } });
    await runOperation(op);
    expect(record(op.id).data.state).toBe("CONFIRMED");
    expect(h.update).toHaveBeenCalledWith(expect.objectContaining({ status: "SENT" }));
    expect(h.front.mock.calls.some(([, method]) => method === "POST")).toBe(false);
  });
  it.each(["active lease", "expired lease", "unknown result"])("preserves delivery evidence for an %s after an opt-out", async situation => {
    const initial = await queued();
    const state = situation === "unknown result" ? "UNKNOWN" : "LEASED";
    const leaseUntil = new Date(Date.now() + (situation === "active lease" ? 60_000 : -60_000)).toISOString();
    const op = await save(row<Operation>("OPERATION", initial.id, { ...initial.data, state, attempts: 1, leaseUntil }, { accountId: "a1", previous: initial }), initial);
    await preference("brian", false); await runOperation(op);
    expect(record(op.id).data.state).toBe(situation === "active lease" ? "LEASED" : "UNKNOWN");
    expect(h.front).not.toHaveBeenCalled(); expect(h.update).not.toHaveBeenCalled();
  });
});
describe("Front durable delivery", () => {
  it.each(["<pre>Website submission\nReference: hoa:main:s1\nDetails</pre>", "Website submission\n\nChanged formatting"])("does not turn an imported form into a prospect reply: %s", async text => {
    await lead();
    await save(row("LINK", "front-link:cnv_a", { accountId: "a1", conversationId: "cnv_a", purpose: "PROSPECT" }, { accountId: "a1" }));
    await save(row("OPERATION", "op:intake:s1", { type: "IMPORT", uid: "uid_intake" }, { accountId: "a1" }));
    await save(row("UID", "front-uid:uid_intake", { operationId: "op:intake:s1", accountId: "a1" }));
    await ingestFrontMessage({ id: "msg_intake", message_uid: "uid_intake", is_inbound: true, created_at: Date.parse(NOW) / 1000, text }, "cnv_a");
    expect(entries("TASK")).toHaveLength(0); expect(entries("COMMUNICATION")).toHaveLength(0);
    await recordOutbound(await inbound("ai", NOW, { direction: "OUTBOUND", actorId: "crm:initial-ai", status: "SENT" }));
    expect(entries("TASK")).toHaveLength(0);
  });
  it("recognizes a verified import when its UID index write was interrupted", async () => {
    await lead();
    await save(row("OPERATION", "op:intake:s1", { type: "IMPORT", uid: "uid_intake" }, { accountId: "a1" }));
    await ingestFrontMessage({ id: "msg_intake", message_uid: "uid_intake", is_inbound: true, created_at: Date.parse(NOW) / 1000, text: "<pre>Website submission\nReference: hoa:main:s1\nDetails</pre>" }, "cnv_a");
    expect(entries("COMMUNICATION")).toHaveLength(0);
  });
  it("still captures a real reply quoting the intake reference", async () => {
    await lead();
    await save(row("LINK", "front-link:cnv_a", { accountId: "a1", conversationId: "cnv_a", purpose: "PROSPECT" }, { accountId: "a1" }));
    await save(row("OPERATION", "op:intake:s1", { type: "IMPORT", uid: "uid_intake" }, { accountId: "a1" }));
    await ingestFrontMessage({ id: "msg_reply", message_uid: "uid_reply", is_inbound: true, created_at: Date.parse(NOW) / 1000, text: "Website submission\nReference: hoa:main:s1\nPlease call me." }, "cnv_a");
    expect(entries("COMMUNICATION").some(c => c.data.direction === "INBOUND")).toBe(true); expect(entries("TASK")).toHaveLength(0);
  });
  it.each([true, false])("recognizes the new brief only when its import UID matches: %s", async matches => {
    await lead();
    vi.stubEnv("CRM_BASE_URL", "https://staging.example.com");
    try {
      await save(row("LINK", "front-link:cnv_a", { accountId: "a1", conversationId: "cnv_a", purpose: "PROSPECT" }, { accountId: "a1" }));
      await save(row("OPERATION", "op:intake:s1", { type: "IMPORT", uid: "uid_intake" }, { accountId: "a1" }));
      const { html } = renderIntakeBrief({ snapshot: {}, accountId: "a1", accountName: "Willow HOA", submissionId: "s1", receivedAt: NOW, environment: "main", crmBaseUrl: process.env.CRM_BASE_URL });
      await ingestFrontMessage({ id: "msg_brief", message_uid: matches ? "uid_intake" : "uid_reply", is_inbound: true, created_at: Date.parse(NOW) / 1000, body: html, text: "Please call me. New website lead Willow HOA" }, "cnv_a");
      expect(entries("COMMUNICATION")).toHaveLength(matches ? 0 : 1);
      if (!matches) expect(entries("COMMUNICATION").some(c => c.data.direction === "INBOUND")).toBe(true); expect(entries("TASK")).toHaveLength(0);
    } finally { vi.unstubAllEnvs(); }
  });
  it("clears only the recovered delivery warning when Front confirms an accepted email", async () => {
    await lead();
    const op = await save(row<Operation>("OPERATION", "op:recovered", { type: "EMAIL", accountId: "a1", state: "ACCEPTED", attempts: 1, uid: "uid_recovered", recipient: "prospect@example.com", error: "Waiting for the Front intake conversation", failures: 3 }, { accountId: "a1" }));
    await save(row("ISSUE", `issue:${op.id}`, { resolved: false, message: op.data.error }, { accountId: "a1" }));
    await save(row("ISSUE", "issue:sync-gap", { resolved: false, message: "Review missed SMS" }));
    h.front.mockResolvedValueOnce({ id: "msg_recovered", is_inbound: false, is_draft: false, created_at: Date.parse(NOW) / 1000, conversation: { id: "cnv_a" } });
    await runOperation(op);
    expect(record(op.id).data).toMatchObject({ state: "CONFIRMED", failures: 0 });
    expect(record(op.id).data.error).toBeUndefined();
    expect(record(`issue:${op.id}`).data.resolved).toBe(true);
    expect(record(`issue:${op.id}`).workKind).toBeUndefined();
    expect(record("issue:sync-gap").data.resolved).toBe(false);
    expect(h.transactions.some(writes => writes.some(w => w.Put?.Item.id === op.id && w.Put.Item.data.state === "CONFIRMED") && writes.some(w => w.Put?.Item.id === `issue:${op.id}` && w.Put.Item.data.resolved))).toBe(true);
    expect(h.front.mock.calls.some(c => c[1] === "POST")).toBe(false);
  });
  it("keeps a delivery warning open while its UID is still pending", async () => {
    await lead();
    const op = await save(row<Operation>("OPERATION", "op:pending", { type: "EMAIL", accountId: "a1", state: "ACCEPTED", attempts: 1, uid: "uid_pending" }, { accountId: "a1" }));
    await save(row("ISSUE", `issue:${op.id}`, { resolved: false }, { accountId: "a1" }));
    h.front.mockResolvedValue({ is_draft: true });
    await runOperation(op);
    expect(record(op.id).data.state).toBe("ACCEPTED");
    expect(record(`issue:${op.id}`).data.resolved).toBe(false);
  });
  it("imports escaped HTML using Front's explicit HTML body format", async () => {
    await lead();
    await save(row("SUBMISSION", "submission:html", { snapshot: { contactEmail: "prospect@example.com", notes: "<script>alert('test')</script>" }, receivedAt: NOW }));
    const op = await enqueueOperation("op:html", { type: "IMPORT", accountId: "a1", submissionId: "html" });
    h.front.mockResolvedValue({ message_uid: "uid_html" });
    await runOperation(op);
    const body = h.front.mock.calls.find(c => c[1] === "POST")![2];
    expect(body.body_format).toBe("html"); expect(body.body).toContain("&lt;script&gt;"); expect(body.body).not.toContain("<script>");
    expect(body.body).not.toContain("<pre>"); expect(body.external_id).toBe("hoa:main:html");
    expect(body.metadata.thread_ref).toBe(body.external_id);
  });
  it("imports the assigned CRM salesperson and keeps legacy greeter metadata only in the original snapshot", async () => {
    const wf = await lead();
    await save(row("ELIGIBILITY", "eligibility:jake", { userId: "jake", name: "Jake Greasley", enabled: true, salesperson: true }));
    await save(row("WORKFLOW", wf.id, { ...wf.data, salespersonId: "jake" }, { accountId: "a1", previous: wf }), wf);
    const snapshot = { source: "website-quote", contactEmail: "prospect@example.com", notes: "Assigned agent: Brian Cole", answers: { "Website Agent": "Brian Cole" } };
    await save(row("SUBMISSION", "submission:owner", { snapshot, receivedAt: NOW }));
    const op = await enqueueOperation("op:owner", { type: "IMPORT", accountId: "a1", submissionId: "owner" });
    h.front.mockResolvedValue({ message_uid: "uid_owner" });
    await runOperation(op);
    const body = h.front.mock.calls.find(c => c[1] === "POST")![2];
    expect(body.body).toContain("Salesperson at intake"); expect(body.body).toContain("Jake Greasley"); expect(body.body).not.toContain("Brian Cole");
    expect(record("submission:owner").data.snapshot).toEqual(snapshot);
    const lease = h.transactions.find(writes => writes.some(w => w.Put?.Item.id === op.id && w.Put.Item.data.state === "LEASED"))!;
    expect(lease.filter(w => w.ConditionCheck).map(w => w.ConditionCheck.Key.id)).toEqual(expect.arrayContaining(["workflow:a1", "eligibility:jake"]));
  });
  it.each(["workflow:a1", "eligibility:brian"])("does not import a stale salesperson name when %s changes before delivery", async changedId => {
    await lead();
    await save(row("SUBMISSION", "submission:changed", { snapshot: { contactEmail: "prospect@example.com" }, receivedAt: NOW }));
    const op = await enqueueOperation("op:changed", { type: "IMPORT", accountId: "a1", submissionId: "changed" });
    h.beforeWrite = () => { const current = record(changedId); h.records.set(`comms:${changedId}`, { ...current, version: current.version + 1 }); };
    await runOperation(op);
    expect(h.front).not.toHaveBeenCalled(); expect(record(op.id).data.state).toBe("READY");
  });
  it("treats accepted UID as pending until the outbound message resolves", async () => {
    await lead(); const op = await enqueueOperation("op:test", { type: "EMAIL", accountId: "a1", producerId: "brian", producerName: "Brian Cole", emailIdentity: emailIdentity(), replyId: "r1", recipient: "prospect@example.com", text: "Hello", html: "<p>Hello</p>" });
    h.front.mockImplementation(async (path: string, method?: string) => method === "POST" ? { message_uid: "uid_1" } : path.startsWith("/messages/alt") ? { id: "msg_1", message_uid: "uid_1", is_inbound: false, is_draft: false, created_at: Date.parse(NOW) / 1000, conversation: { id: "cnv_a" } } : { _results: [] });
    await runOperation(op); expect(record(op.id).data.state).toBe("ACCEPTED"); expect(h.update).not.toHaveBeenCalled(); expect(entries("TASK")).toHaveLength(0);
    await runOperation((await get<Operation>(op.id))!); expect(record(op.id).data.state).toBe("CONFIRMED"); expect(h.update).toHaveBeenCalledWith(expect.objectContaining({ status: "SENT" })); expect(entries("TASK")).toHaveLength(0);
    expect(entries("OPERATION").filter(operation => operation.data.type === "ARCHIVE")).toEqual([]);
    const body = h.front.mock.calls.find(c => c[1] === "POST")![2]; expect(body).toMatchObject({ sender_name: "Brian Cole", to: ["prospect@example.com"], cc: [], bcc: [], quote_body: "", channel_id: "cha_brian", author_id: "tea_brian", signature_id: "sig_brian", options: { archive: false } });
  });
  it("never automatically resends after a lost delivery response", async () => {
    await lead(); const op = await enqueueOperation("op:test", { type: "EMAIL", accountId: "a1", producerId: "brian", producerName: "Brian Cole", emailIdentity: emailIdentity(), recipient: "prospect@example.com" });
    h.front.mockImplementation(async (_p: string, method?: string) => { if (method === "POST") throw new Error("Connection closed after send"); return { _results: [] }; });
    await runOperation(op); expect(record(op.id).data.state).toBe("UNKNOWN"); await runOperation((await get<Operation>(op.id))!); expect(h.front.mock.calls.filter(c => c[1] === "POST")).toHaveLength(1);
  });
  it("confirms an accepted email after a verified Front merge without resending it", async () => {
    await lead();
    const op = await save(row<Operation>("OPERATION", "op:merged", { type: "EMAIL", accountId: "a1", state: "ACCEPTED", attempts: 1, uid: "uid_merged", replyId: "r1", recipient: "prospect@example.com", text: "Hello" }, { accountId: "a1" }));
    h.front.mockResolvedValue({ id: "msg_merged", is_inbound: false, is_draft: false, created_at: Date.parse(NOW) / 1000, conversation: { id: "cnv_b" } });
    vi.mocked(permittedConversation).mockResolvedValueOnce({ id: "cnv_b", status: "open" }).mockResolvedValueOnce({ id: "cnv_b", status: "open" });
    await runOperation(op);
    expect(record(op.id).data.state).toBe("CONFIRMED"); expect(record("workflow:a1").data.conversationId).toBe("cnv_b");
    expect(h.update).toHaveBeenCalledWith(expect.objectContaining({ status: "SENT" })); expect(h.front.mock.calls.some(c => c[1] === "POST")).toBe(false);
  });
  it("does not reconcile an accepted email into an unrelated conversation", async () => {
    await lead();
    const op = await save(row<Operation>("OPERATION", "op:unrelated", { type: "EMAIL", accountId: "a1", state: "ACCEPTED", attempts: 1, uid: "uid_wrong", recipient: "prospect@example.com" }, { accountId: "a1" }));
    h.front.mockResolvedValue({ id: "msg_wrong", is_inbound: false, is_draft: false, created_at: Date.parse(NOW) / 1000, conversation: { id: "cnv_b" } });
    await runOperation(op); expect(record(op.id).data.state).not.toBe("CONFIRMED"); expect(h.update).not.toHaveBeenCalled(); expect(entries("TASK")).toHaveLength(0);
  });
  it("rate-limits a requested Seen refresh, checks an older email once, and preserves its commitment", async () => {
    await lead(); await recordInbound(await inbound());
    const comm = await inbound("old", "2026-08-01T14:00:00Z", { direction: "OUTBOUND", status: "SENT" });
    const { handler } = await import("../../amplify/functions/communications/handler");
    const refresh = () => handler({ arguments: { operation: "refreshSeen", input: { id: comm.id } }, identity: { sub: "brian", groups: [] } as never });
    expect(await refresh()).toMatchObject({ ok: true }); const version = record(comm.id).version;
    expect(await refresh()).toMatchObject({ ok: true }); expect(record(comm.id).version).toBe(version);
    h.front.mockResolvedValue({ _results: [{ first_seen_at: String(Date.parse(NOW)) }] });
    const { refreshCommunication } = await import("../../amplify/functions/communications/worker");
    await refreshCommunication((await get<Communication>(comm.id))!);
    expect(record(comm.id).data.seenAt).toBe(NOW); expect(record(comm.id).data.seenRequestedAt).toBeUndefined(); expect(record(comm.id).dueAt).toBeUndefined();
    expect(entries("TASK")).toHaveLength(0); expect(h.front.mock.calls.some(c => c[1] === "POST")).toBe(false);
  });
  it("suppresses a queued AI send when a human already replied", async () => {
    await lead(); const op = await enqueueOperation("op:test", { type: "EMAIL", accountId: "a1", recipient: "prospect@example.com" }); h.front.mockResolvedValue({ _results: [{ is_inbound: false, is_draft: false, author: { id: "tea_b" } }] });
    await runOperation(op); expect(record(op.id).data.state).toBe("SUPPRESSED"); expect(h.front.mock.calls.filter(c => c[1] === "POST")).toHaveLength(0);
  });
});
describe("Dialpad event ordering", () => {
  const call = { call_id: 1001, entry_point_call_id: 1000, internal_number: "+15082332261", external_number: "+16175550111", target: { id: 5, type: "user" }, direction: "inbound", date_started: Date.parse(NOW) };
  it("records one answered customer call when one agent misses and another answers", async () => {
    await dialpadEvent({ ...call, state: "hangup" }); await dialpadEvent({ ...call, call_id: 1002, state: "connected", date_connected: Date.parse(NOW) + 10000 }); await dialpadEvent({ ...call, state: "hangup" });
    expect(entries("COMMUNICATION")).toHaveLength(1); expect(entries("COMMUNICATION")[0].data.status).toBe("CONNECTED"); expect(entries("TASK")).toHaveLength(0); expect(entries("TRIAGE")).toHaveLength(1);
  });
  it("keeps SMS delivery monotonic through duplicate and reordered receipts", async () => {
    const sms = { id: 222, direction: "outbound", created_date: Date.parse(NOW), target: { phone_number: "+15082332261" }, contact: { phone_number: "+16175550111" }, text: "Hello" };
    for (const message_status of ["delivered", "pending", "sent", "delivered"]) await dialpadEvent({ ...sms, message_status });
    expect(entries("COMMUNICATION")).toHaveLength(1); expect(entries("COMMUNICATION")[0].data.status).toBe("DELIVERED");
  });
});

describe("review regressions: provider capture and delivery", () => {
  it("discards signed outside-inbox traffic and persists only identifiers for eligible Front events", async () => {
    const { handler } = await import("../../amplify/functions/communications/webhook");
    const { createHmac } = await import("node:crypto");
    const send = async (inbox: string) => {
      const body = JSON.stringify({ authorization: { id: "cmp_a" }, type: "inbound_received", payload: { id: "evt_1", conversation: { id: "cnv_a", subject: "Private subject" }, target: { data: { id: "msg_a", text: "Private body" } }, source: { _meta: { type: "inboxes" }, data: [{ id: inbox }] } } }), stamp = String(Date.now());
      return handler({ rawPath: "/front", requestContext: { http: { method: "POST" } }, body, headers: { "x-front-request-timestamp": stamp, "x-front-signature": createHmac("sha256", "test-signing-key").update(`${stamp}:${body}`).digest("base64") } } as never);
    };
    expect(await send("inb_other")).toMatchObject({ statusCode: 202 }); expect(entries("EVENT")).toHaveLength(0);
    expect(await send("inb_a")).toMatchObject({ statusCode: 202 }); expect(entries("EVENT")).toHaveLength(1);
    expect(JSON.stringify(entries("EVENT"))).not.toContain("Private");
  });
  it("finishes an excluded Front event without fetching its message or blocking other work", async () => {
    vi.mocked(permittedConversation).mockRejectedValueOnce(new FrontScopeError("Conversation is outside the configured inboxes"));
    const event = await save(row("EVENT", "event:front-other", { provider: "front" as const, payload: { type: "inbound_received", payload: { conversation: { id: "cnv_other" }, target: { data: { id: "msg_other" } } } }, attempts: 0 }, { dueAt: NOW }));
    await processEvent(event);
    expect(h.front).not.toHaveBeenCalled(); expect(record(event.id).data.outcome.ignored).toContain("outside"); expect(record(event.id).dueAt).toBeUndefined(); expect(entries("COMMUNICATION")).toHaveLength(0);
  });
  it("acknowledges only a durable webhook receipt, never a throttled transaction", async () => {
    const { handler } = await import("../../amplify/functions/communications/webhook");
    const { createHmac } = await import("node:crypto");
    const body = JSON.stringify({ authorization: { id: "cmp_a" }, type: "inbound_received", payload: { id: "evt_1" } }), stamp = String(Date.now());
    const input = { rawPath: "/front", requestContext: { http: { method: "POST" } }, body, headers: { "x-front-request-timestamp": stamp, "x-front-signature": createHmac("sha256", "test-signing-key").update(`${stamp}:${body}`).digest("base64") } } as never;
    for (const Code of ["ThrottlingError", "TransactionConflict", "ProvisionedThroughputExceeded"]) {
      h.writeError = Object.assign(new Error(Code), { name: "TransactionCanceledException", CancellationReasons: [{ Code }] });
      expect(await handler(input)).toMatchObject({ statusCode: 503 }); expect(entries("EVENT")).toHaveLength(0);
    }
    expect(await handler(input)).toMatchObject({ statusCode: 202 }); expect(await handler(input)).toMatchObject({ statusCode: 202 }); expect(entries("EVENT")).toHaveLength(1);
  });
  it("deduplicates overlapping call windows but captures changed call details", async () => {
    h.c.frontInboxId = undefined; h.c.dialpadCompanyId = "1";
    const call = { call_id: 301, internal_number: "+15082332261", external_number: "+16175550111", date_started: Date.parse(NOW), direction: "inbound", date_ended: Date.parse(NOW) + 1000 };
    h.dialpad.mockResolvedValue({ items: [call] });
    const { reconcile } = await import("../../amplify/functions/communications/reconcile");
    for (let n = 0; n < 5; n++) { h.dialpad.mockResolvedValue({ items: [{ ...call, recording_url: `https://media.example/call?temporary=${n}` }] }); await reconcile(); vi.setSystemTime(new Date(Date.now() + 60_000)); }
    expect(entries("EVENT")).toHaveLength(1);
    h.dialpad.mockResolvedValue({ items: [{ ...call, transcription_text: "Please call me" }] }); await reconcile(); expect(entries("EVENT")).toHaveLength(2);
  });
  it("advances an empty Dialpad call window without a sync-gap issue", async () => {
    h.c.frontInboxId = undefined; h.c.dialpadCompanyId = "1"; h.dialpad.mockResolvedValue({});
    const { reconcile } = await import("../../amplify/functions/communications/reconcile");
    expect(await reconcile()).toEqual({ lagging: false });
    expect(record("cursor:dialpad").data.checkedAt).toBeTruthy(); expect(entries("EVENT")).toHaveLength(0); expect(entries("ISSUE")).toHaveLength(0);
  });
  it("excludes other business lines before storing call history and redacts unidentified records", async () => {
    h.c.frontInboxId = undefined; h.c.dialpadCompanyId = "1";
    h.dialpad.mockResolvedValue({ items: [
      { call_id: 800, direction: "inbound", internal_number: "+12125550000", transcription_text: "Unrelated private transcript" },
      { call_id: 801, direction: "inbound", transcription_text: "Unidentified private transcript", external_number: "+12125550001" },
      { call_id: 802, direction: "inbound", internal_number: "+15082332261", transcription_text: "Authorized HOA transcript" },
    ] });
    const { reconcile } = await import("../../amplify/functions/communications/reconcile"); await reconcile();
    expect(entries("EVENT")).toHaveLength(2);
    expect(JSON.stringify(entries("EVENT"))).not.toMatch(/private transcript|12125550001/);
    expect(entries("EVENT").filter(e => e.dueAt)).toHaveLength(1);
    expect(entries("EVENT").find(e => !e.dueAt)?.data.payload.call_id).toBe(801);
    expect(entries("ISSUE").some(e => e.data.message.includes("business line"))).toBe(true);
  });
  it("applies business-line scope before persisting signed Dialpad content", async () => {
    h.c.dialpadCompanyId = "1";
    const { handler } = await import("../../amplify/functions/communications/webhook");
    const { createHmac } = await import("node:crypto");
    const send = async (line?: string) => {
      const a = Buffer.from(JSON.stringify({ alg: "HS256" })).toString("base64url");
      const b = Buffer.from(JSON.stringify({ id: "100", company_id: "1", direction: "inbound", internal_number: line, text: "Private SMS content" })).toString("base64url");
      const body = `${a}.${b}.${createHmac("sha256", "test-dialpad-signing-key").update(`${a}.${b}`).digest("base64url")}`;
      return handler({ rawPath: "/dialpad", requestContext: { http: { method: "POST" } }, body, headers: {} } as never);
    };
    expect(await send("+12125550000")).toMatchObject({ statusCode: 202 }); expect(entries("EVENT")).toHaveLength(0);
    expect(await send()).toMatchObject({ statusCode: 202 }); expect(JSON.stringify(entries("EVENT"))).not.toContain("Private SMS content");
    expect(await send("+15082332261")).toMatchObject({ statusCode: 202 }); expect(entries("EVENT").some(e => e.data.payload.text === "Private SMS content")).toBe(true);
  });
  it("does not rearm an already checked missed call when history enriches it", async () => {
    const p = { call_id: 401, internal_number: "+15082332261", external_number: "+16175550111", date_started: Date.parse(NOW), direction: "inbound", state: "hangup" };
    await dialpadEvent(p); const comm = (await get<Communication>("comm:dialpad:call:401"))!;
    await save(row("COMMUNICATION", comm.id, comm.data, { previous: comm }), comm);
    await dialpadEvent({ ...p, transcription_text: "Late transcript" }); expect(record(comm.id).dueAt).toBeUndefined(); expect(record(comm.id).data.text).toBe("Late transcript");
  });
  it("uses the original master through a transfer and direction-aware fallback numbers", async () => {
    await dialpadEvent({ call_id: 100, from_number: "+16175550111", to_number: "+15082332261", direction: "inbound", date_started: Date.parse(NOW), state: "hangup" });
    await dialpadEvent({ call_id: 301, entry_point_call_id: 300, master_call_id: 100, internal_number: "+15082332261", external_number: "+16175550111", direction: "inbound", date_started: Date.parse(NOW), state: "connected" });
    await dialpadEvent({ call_id: 301, entry_point_call_id: 300, internal_number: "+15082332261", external_number: "+16175550111", direction: "inbound", date_started: Date.parse(NOW), state: "hangup" });
    expect(entries("COMMUNICATION")).toHaveLength(1); expect(entries("COMMUNICATION")[0].data.status).toBe("CONNECTED"); expect(entries("TRIAGE")).toHaveLength(1);
  });
  it("records why a signed event was excluded from the configured business lines", async () => {
    const event = await save(row<any>("EVENT", "event:other-line", { provider: "dialpad", payload: { call_id: 2, internal_number: "+12125550000", direction: "inbound" }, attempts: 0 }));
    await processEvent(event); expect(record(event.id).data.outcome.ignored).toContain("outside"); expect(entries("COMMUNICATION")).toHaveLength(0);
  });
  it("fences cancellation during Front preflight before claiming the outbound send", async () => {
    await lead(); const op = await enqueueOperation("op:cancel-race", { type: "EMAIL", accountId: "a1", producerId: "brian", producerName: "Brian Cole", emailIdentity: emailIdentity(), recipient: "prospect@example.com" });
    h.front.mockImplementation(async (_path: string, method?: string) => {
      if (!method) { const wf = (await get<any>("workflow:a1"))!; await save(row("WORKFLOW", wf.id, { ...wf.data, humanTakeover: true }, { accountId: "a1", previous: wf }), wf); }
      return { _results: [] };
    });
    await runOperation(op); expect(h.front.mock.calls.filter(c => c[1] === "POST")).toHaveLength(0);
    await runOperation((await get<Operation>(op.id))!); expect(record(op.id).data.state).toBe("SUPPRESSED");
  });
  it.each([401, 403])("holds a %s rejection for credential repair instead of failing queued delivery", async status => {
    await lead(); const op = await enqueueOperation("op:credential-rotation", { type: "EMAIL", accountId: "a1", producerId: "brian", producerName: "Brian Cole", emailIdentity: emailIdentity(), recipient: "prospect@example.com" });
    const { ProviderError } = await import("../../amplify/functions/communications/providers"); h.front.mockRejectedValue(new ProviderError("Credential rotation", status, false));
    await runOperation(op); expect(record(op.id).data.state).toBe("RETRY_WAIT"); expect(record(op.id).dueAt).toBeTruthy(); expect(record("issue:provider-auth").data.message).toContain("authorization");
  });
});

describe("review regressions: association and accountability", () => {
  it("associates previously captured Front mail without creating a task", async () => {
    await lead(); const { ingestFrontMessage, backfillConversation } = await import("../../amplify/functions/communications/events");
    const message = { id: "msg_before_link", is_inbound: true, type: "email", created_at: Date.parse(NOW) / 1000, text: "Please send a quote", conversation: { id: "cnv_a" } };
    await ingestFrontMessage(message); expect(record("comm:front:msg_before_link").accountId).toBeUndefined();
    await save(row("LINK", "front-link:cnv_a", { accountId: "a1", conversationId: "cnv_a", purpose: "PROSPECT" }, { accountId: "a1" }));
    const job = await save(row("CONVERSATION_BACKFILL", "backfill:test", { conversationId: "cnv_a" }, { accountId: "a1", dueAt: NOW }));
    vi.setSystemTime("2026-09-12T14:00:00Z"); h.front.mockResolvedValue({ _results: [message] });
    await backfillConversation(job); await ingestFrontMessage(message);
    expect(record("comm:front:msg_before_link").accountId).toBe("a1"); expect(record("comm:front:msg_before_link").accountSort).toMatch(/^COMMUNICATION#/);
    expect(entries("TASK")).toHaveLength(0); expect(record("comm:front:msg_before_link").data.at).toBe(NOW); expect(record("issue:comm:front:msg_before_link").data.resolved).toBe(true);
  });
  it("does not make an auto-reply into response work", async () => {
    await lead(); await save(row("LINK", "front-link:cnv_a", { accountId: "a1", purpose: "PROSPECT" }, { accountId: "a1" }));
    const { ingestFrontMessage, classifyEmail } = await import("../../amplify/functions/communications/events");
    expect(classifyEmail({ text: "Away", metadata: { auto_submitted: "auto-replied" } })).toBe("AUTOMATIC");
    await ingestFrontMessage({ id: "msg_auto", is_inbound: true, created_at: Date.parse(NOW) / 1000, subject: "Out of office", text: "Away" }, "cnv_a"); expect(entries("TASK")).toHaveLength(0);
  });
  it("saves actual call outcomes and notes without requiring a task", async () => {
    await lead(); const comm = await inbound("callback", NOW, { provider: "dialpad", providerId: "10", channel: "CALL", status: "MISSED" }); await recordInbound(comm, "CALLBACK");
    const { recordCallOutcome } = await import("../../amplify/functions/communications/review");
    await recordCallOutcome({ id: comm.id, version: record(comm.id).version, outcome: "NO_ANSWER", note: "Left voicemail" }, "brian");
    expect(entries("TASK")).toEqual([]); expect(record(comm.id).data.resolved).toBe(false);
    await recordCallOutcome({ id: comm.id, version: record(comm.id).version, outcome: "HANDLED", note: "Spoke with the manager" }, "brian");
    expect(record(comm.id).data.resolved).toBe(true); expect(entries("TASK")).toEqual([]);
    expect([...h.records.keys()].some(k => k.startsWith("Activity:"))).toBe(true);
  });
  it("requires an explicit absence check before retrying an ambiguous send", async () => {
    await lead(); const op = await save(row<Operation>("OPERATION", "op:review", { type: "EMAIL", accountId: "a1", state: "UNKNOWN", attempts: 1 }));
    const { reviewOperation } = await import("../../amplify/functions/communications/review");
    await expect(reviewOperation({ id: op.id, version: op.version, action: "retry", reason: "Retry" }, "admin")).rejects.toThrow("confirm");
    expect(record(op.id).data.state).toBe("UNKNOWN");
    await reviewOperation({ id: op.id, version: op.version, action: "retry", reason: "Verified in Front", verifiedNotSent: true }, "admin"); expect(record(op.id).data.state).toBe("READY");
  });
  it("retains a document-arrival comment while paused or waiting for its Front conversation", async () => {
    const wf = await lead(); await save(row("WORKFLOW", wf.id, { ...wf.data, conversationId: undefined }, { accountId: "a1", previous: wf }), wf);
    const op = await enqueueOperation("op:documents:portal:batch", { type: "COMMENT", accountId: "a1", text: "Documents arrived" });
    h.c.paused = true; await runOperation(op); expect(record(op.id).data.state).toBe("RETRY_WAIT");
    h.c.paused = false; await runOperation((await get<Operation>(op.id))!); expect(record(op.id).data.state).toBe("RETRY_WAIT"); expect(record(op.id).data.text).toBe("Documents arrived"); expect(h.front.mock.calls.some(c => c[1] === "POST")).toBe(false);
  });
});

it("classifies only explicit failed conditions as optimistic-write conflicts", async () => {
  const { conflict } = await import("../../amplify/functions/communications/store");
  const error = (codes?: string[]) => Object.assign(new Error("Transaction cancelled"), { name: "TransactionCanceledException", CancellationReasons: codes?.map(Code => ({ Code })) });
  expect(conflict(error(["None", "ConditionalCheckFailed"]))).toBe(true);
  for (const value of [error(), error(["TransactionConflict"]), error(["ThrottlingError"]), error(["ConditionalCheckFailed", "ThrottlingError"])]) expect(conflict(value)).toBe(false);
});

it("continues accepting cached website forms during the additive schema rollout", async () => {
  const result = await capture({ arguments: { name: "Legacy page enquiry", contactEmail: "test@example.com" } } as never, {} as never, () => {});
  expect(result).toMatchObject({ ok: true }); expect(entries("SUBMISSION")).toHaveLength(1); expect(entries("OPERATION").filter(r => r.data.type === "IMPORT")).toHaveLength(1);
});

it("readiness checks storage without creating a lead or dispatching communication", async () => {
  const before = h.transactions.length;
  expect(await capture({ arguments: { readinessContract: 2 }, identity: null, source: null, request: {}, prev: null } as never, {} as never, () => {})).toMatchObject({ ready: true, contractVersion: 2 });
  expect(h.transactions).toHaveLength(before); expect(entries("SUBMISSION")).toHaveLength(0); expect(h.front).not.toHaveBeenCalled();
});

describe("second review: adverse ordering and recovery", () => {
  const call = (call_id: number, patch: Record<string, unknown> = {}) => ({ call_id, internal_number: "+15082332261", external_number: "+16175550111", direction: "inbound", date_started: Date.parse(NOW), state: "hangup", ...patch });
  it("captures Dialpad independently of Front rate limiting and parks malformed call items", async () => {
    h.c.dialpadCompanyId = "1";
    const { ProviderError } = await import("../../amplify/functions/communications/providers");
    h.front.mockRejectedValue(new ProviderError("Front rate limit", 429, false));
    h.dialpad.mockResolvedValue({ items: [call(701), { broken: "provider record" }, call(702)], cursor: "next" });
    const { reconcile } = await import("../../amplify/functions/communications/reconcile");
    expect(await reconcile()).toMatchObject({ lagging: true });
    expect(entries("EVENT")).toHaveLength(3); expect(entries("EVENT").filter(e => e.dueAt)).toHaveLength(2);
    expect(record("cursor:dialpad").data.cursor).toBe("next"); expect(record("cursor:front")).toBeUndefined();
    expect(entries("ISSUE").some(i => i.data.message.includes("invalid call ID"))).toBe(true);
  });
  it("does not advance a history checkpoint past a failed durable write", async () => {
    h.c.frontInboxId = undefined; h.c.dialpadCompanyId = "1";
    h.dialpad.mockResolvedValue({ items: [call(701)], cursor: "next" });
    h.writeError = new Error("Capture failed");
    const { reconcile } = await import("../../amplify/functions/communications/reconcile"); await reconcile();
    expect(record("cursor:dialpad")).toBeUndefined(); expect(entries("EVENT")).toHaveLength(0);
    await reconcile(); expect(record("cursor:dialpad").data.cursor).toBe("next"); expect(entries("EVENT")).toHaveLength(1);
  });
  it("durably isolates a failing Front conversation from the next conversation", async () => {
    h.front.mockResolvedValue({ _results: [{ id: "cnv_bad" }, { id: "cnv_good" }] });
    const { reconcile } = await import("../../amplify/functions/communications/reconcile"); await reconcile();
    expect(entries("CONVERSATION_BACKFILL")).toHaveLength(2); expect(record("cursor:front")).toBeTruthy();
    expect(h.front.mock.calls.every(([path]) => path.includes("/search/"))).toBe(true);
  });
  it.each(["TransactionConflict", "ThrottlingError"])("retries %s before send without marking the reply failed", async Code => {
    await lead(); const op = await enqueueOperation("op:storage", { type: "EMAIL", accountId: "a1", producerId: "brian", producerName: "Brian Cole", emailIdentity: emailIdentity(), recipient: "test@example.com", replyId: "r1" });
    h.writeError = Object.assign(new Error(Code), { name: "TransactionCanceledException", CancellationReasons: [{ Code }] });
    await runOperation(op); expect(record(op.id).data.state).toBe("RETRY_WAIT"); expect(record(op.id).dueAt).toBeTruthy(); expect(h.update).not.toHaveBeenCalled();
    expect(h.front.mock.calls.some(([, method]) => method === "POST")).toBe(false);
  });
  it("does not turn a storage failure after an external send into a resend", async () => {
    await lead(); const op = await enqueueOperation("op:post-storage", { type: "COMMENT", accountId: "a1", text: "Documents arrived" });
    h.front.mockImplementation(async (_path, method) => {
      if (method === "POST") h.writeError = Object.assign(new Error("TransactionConflict"), { name: "TransactionCanceledException", CancellationReasons: [{ Code: "TransactionConflict" }] });
      return { id: "com_1" };
    });
    await runOperation(op); expect(record(op.id).data.state).toBe("UNKNOWN"); expect(record(op.id).dueAt).toBeUndefined();
    await runOperation((await get<Operation>(op.id))!); expect(h.front.mock.calls.filter(([, method]) => method === "POST")).toHaveLength(1);
  });
  it("backs off preflight auth errors independently of send attempts", async () => {
    await lead(); const op = await enqueueOperation("op:auth-backoff", { type: "EMAIL", accountId: "a1", producerId: "brian", producerName: "Brian Cole", emailIdentity: emailIdentity(), recipient: "test@example.com" });
    const { ProviderError } = await import("../../amplify/functions/communications/providers"); h.front.mockRejectedValue(new ProviderError("Repair authorization", 401, false));
    const delays = [];
    for (let n = 0; n < 4; n++) { await runOperation((await get<Operation>(op.id))!); delays.push(Date.parse(record(op.id).dueAt) - Date.now()); vi.setSystemTime(record(op.id).dueAt); }
    expect(delays).toEqual([60000, 120000, 240000, 480000]); expect(record(op.id).data.attempts).toBe(0);
  });
  it.each([401, 403])("keeps Seen polling scheduled through a prolonged %s authorization hold, then recovers with a read", async status => {
    await lead(); h.c.paused = true;
    const comm = await inbound("auth-held-seen", NOW, { direction: "OUTBOUND", status: "SENT" });
    const current = (await get<Communication>(comm.id))!;
    await save(row("COMMUNICATION", current.id, { ...current.data, attempts: 11 }, { accountId: current.accountId, previous: current, dueAt: NOW }), current);
    const { ProviderError } = await import("../../amplify/functions/communications/providers");
    const { handler: tick } = await import("../../amplify/functions/communications/worker");
    h.front.mockRejectedValue(new ProviderError("front authorization is waiting for repair", status, false, 120));
    for (let n = 0; n < 13; n++) {
      const at = Date.now();
      expect(await tick()).toMatchObject({ failed: 1 });
      expect(record(comm.id).data.attempts).toBe(11);
      expect(record(comm.id).dueAt).toBe(new Date(at + 120_000).toISOString());
      expect(record(comm.id).data.seenError).toContain("authorization");
      vi.setSystemTime(record(comm.id).dueAt);
    }
    expect(record(`issue:${comm.id}`).data.resolved).toBe(false);
    h.front.mockResolvedValue({ _results: [{ first_seen_at: Date.parse(NOW) / 1000 }] });
    const recoveredAt = new Date().toISOString();
    expect(await tick()).toMatchObject({ failed: 0 });
    expect(record(comm.id).data).toMatchObject({ status: "SENT", seenAt: NOW, seenCheckedAt: recoveredAt, attempts: 11 });
    expect(record(comm.id).data.seenError).toBeUndefined();
    expect(Date.parse(record(comm.id).dueAt)).toBe(Date.parse(recoveredAt) + 900_000);
    expect(h.front.mock.calls.every(([path, method]) => path === "/messages/auth-held-seen/seen" && method === undefined)).toBe(true);
    expect(entries("OPERATION")).toHaveLength(0); expect(entries("TASK")).toHaveLength(0);
  });
  it.each([0, 11])("keeps a local Seen403 visible beyond twelve cycles without spending attempts from %s", async attempts => {
    await lead(); h.c.paused = true;
    const comm = await inbound("msg_seen_denied", NOW, { direction: "OUTBOUND", status: "SENT", seenRequestedAt: NOW });
    const current = (await get<Communication>(comm.id))!;
    await save(row("COMMUNICATION", current.id, { ...current.data, attempts }, { accountId: current.accountId, previous: current, dueAt: NOW }), current);
    const denial = new FrontSeenAccessError(); h.front.mockRejectedValue(denial);
    const { handler: tick } = await import("../../amplify/functions/communications/worker");
    for (let n = 0; n < 13; n++) {
      const at = Date.now(); expect(await tick()).toMatchObject({ failed: 1 });
      expect(record(comm.id).data).toMatchObject({ attempts, seenError: denial.message, seenRequestedAt: NOW });
      expect(record(comm.id).data.seenCheckedAt).toBeUndefined(); expect(record(comm.id).data.seenAt).toBeUndefined();
      expect(record(comm.id).dueAt).toBe(new Date(at + 3600_000).toISOString());
      expect(record(`issue:${comm.id}`).data).toMatchObject({ message: denial.message, resolved: false });
      vi.setSystemTime(record(comm.id).dueAt);
    }
    const { handler } = await import("../../amplify/functions/communications/handler");
    const context = await handler({ arguments: { readOperation: "context", input: { accountId: "a1", includeTeam: false } }, identity: { sub: "brian", groups: [] } as never });
    expect(context).toMatchObject({ ok: true, trackingHealthy: false,
      communications: expect.arrayContaining([expect.objectContaining({ id: comm.id, seenError: denial.message })]),
      issues: expect.arrayContaining([expect.objectContaining({ id: `issue:${comm.id}`, message: denial.message, resolved: false })]) });
    h.front.mockResolvedValue({ _results: [] }); const recoveredAt = new Date().toISOString();
    expect(await tick()).toMatchObject({ failed: 0 });
    expect(record(comm.id).data).toMatchObject({ attempts, seenCheckedAt: recoveredAt });
    expect(record(comm.id).data.seenError).toBeUndefined(); expect(record(comm.id).data.seenRequestedAt).toBeUndefined();
    // Containment preserves the existing warning lifecycle; it does not claim
    // an unrelated issue was resolved just because a later read succeeded.
    expect(record(`issue:${comm.id}`).data.resolved).toBe(false);
    expect(h.front.mock.calls.every(([path, method]) => path === "/messages/msg_seen_denied/seen" && method === undefined)).toBe(true);
    expect(entries("OPERATION")).toHaveLength(0); expect(entries("TASK")).toHaveLength(0);
  });
  it("does not overwrite a concurrent manual requeue after a local Seen403", async () => {
    await lead(); h.c.paused = true;
    const comm = await inbound("msg_seen_race", NOW, { direction: "OUTBOUND", status: "SENT" });
    const current = (await get<Communication>(comm.id))!;
    await save(row("COMMUNICATION", current.id, { ...current.data, attempts: 0 }, { accountId: current.accountId, previous: current, dueAt: NOW }), current);
    let requeued: Row<Communication>;
    h.front.mockImplementationOnce(async () => {
      const latest = (await get<Communication>(comm.id))!;
      requeued = await save(row("COMMUNICATION", latest.id, { ...latest.data, seenRequestedAt: NOW, attempts: 0 },
        { accountId: latest.accountId, previous: latest, dueAt: new Date(Date.now() + 60_000).toISOString() }), latest);
      throw new FrontSeenAccessError();
    });
    const { handler: tick } = await import("../../amplify/functions/communications/worker");
    expect(await tick()).toMatchObject({ failed: 1 });
    expect(record(comm.id)).toEqual(requeued!);
    expect(record(comm.id).data.seenCheckedAt).toBeUndefined();
    expect(record(`issue:${comm.id}`)).toBeUndefined();
    expect(h.front).toHaveBeenCalledExactlyOnceWith("/messages/msg_seen_race/seen");
    expect(entries("OPERATION")).toHaveLength(0);
  });
  it("keeps captured history retryable through authorization repair without restarting its cursor", async () => {
    await lead(); h.c.paused = true;
    const job = await save(row("CONVERSATION_BACKFILL", "backfill:auth-held", { conversationId: "cnv_a", next: "https://api2.frontapp.com/conversations/cnv_a/messages?cursor=existing", attempts: 11 }, { accountId: "a1", dueAt: NOW }));
    const { ProviderError } = await import("../../amplify/functions/communications/providers");
    const { handler: tick } = await import("../../amplify/functions/communications/worker");
    h.front.mockRejectedValue(new ProviderError("front authorization needs repair", 401, false, 60));
    for (let n = 0; n < 13; n++) {
      expect(await tick()).toMatchObject({ failed: 1 });
      expect(record(job.id).data).toMatchObject({ next: job.data.next, attempts: 11 });
      expect(record(job.id).dueAt).toBeTruthy(); vi.setSystemTime(record(job.id).dueAt);
    }
    h.front.mockResolvedValue({ _results: [] });
    expect(await tick()).toMatchObject({ failed: 0 });
    expect(record(job.id).data.completedAt).toBe(new Date().toISOString());
    expect(record(job.id).data.attempts).toBe(0); expect(record(job.id).dueAt).toBeUndefined();
    expect(h.front.mock.calls.every(([path, method]) => path === job.data.next && method === undefined)).toBe(true);
    expect(entries("OPERATION")).toHaveLength(0);
  });
  it.each(["ordinary", "scope", "server"])("retains the ordinary retry cap for a %s Seen-read failure", async kind => {
    await lead(); h.c.paused = true;
    const comm = await inbound("capped-seen", NOW, { direction: "OUTBOUND", status: "SENT" });
    const current = (await get<Communication>(comm.id))!;
    await save(row("COMMUNICATION", current.id, { ...current.data, attempts: 11 }, { accountId: current.accountId, previous: current, dueAt: NOW }), current);
    const { ProviderError } = await import("../../amplify/functions/communications/providers");
    const error = kind === "scope" ? new FrontScopeError("Scoped access denied") : kind === "server" ? new ProviderError("front returned 502", 502, false) : new Error("Malformed Seen response");
    h.front.mockRejectedValue(error);
    const { handler: tick } = await import("../../amplify/functions/communications/worker");
    expect(await tick()).toMatchObject({ failed: 1 });
    expect(record(comm.id).data.attempts).toBe(12); expect(record(comm.id).dueAt).toBeUndefined();
    expect(record(`issue:${comm.id}`).data.resolved).toBe(false);
    expect(h.front.mock.calls.some(([, method]) => method === "POST")).toBe(false);
  });
  it("shares an authorization cooldown and releases it when credentials change", async () => {
    const { authorizationDelay, authorizationFailed, authorizationRestored } = await import("../../amplify/functions/communications/budget");
    expect(await authorizationFailed("front", "old-fingerprint")).toBe(60);
    expect(await authorizationDelay("front", "old-fingerprint")).toBe(60);
    expect(await authorizationDelay("front", "new-fingerprint")).toBe(0);
    vi.setSystemTime(new Date(Date.now() + 60000)); expect(await authorizationFailed("front", "old-fingerprint")).toBe(120);
    await authorizationRestored("front", "new-fingerprint"); expect(await authorizationDelay("front", "new-fingerprint")).toBe(0);
  });
  it("finalizes worker health and gives reconciliation a turn under a time-limited backlog", async () => {
    await lead(); for (let n = 0; n < 3; n++) await enqueueOperation(`op:slow:${n}`, { type: "EMAIL", accountId: "a1", producerId: "brian", producerName: "Brian Cole", emailIdentity: emailIdentity(), recipient: "test@example.com" });
    h.front.mockImplementation(async (path, method) => {
      if (path.includes("/search/")) return { _results: [] };
      if (!method) { vi.setSystemTime(new Date(Date.now() + 40000)); return { _results: [] }; }
      return { message_uid: `uid_${Date.now()}` };
    });
    const { handler } = await import("../../amplify/functions/communications/worker"); await handler();
    expect(record("health:worker").data.at).toBe(new Date().toISOString()); expect(record("issue:sync-gap")).toBeUndefined();
    expect(h.front.mock.calls.some(([path]) => path.includes("/search/"))).toBe(true);
    expect(entries("OPERATION").some(o => o.data.state === "READY")).toBe(true);
  });
  it("does not restart a completed history walk when the same conversation link is saved again", async () => {
    await lead(); const { handler } = await import("../../amplify/functions/communications/handler");
    const input = { arguments: { operation: "linkConversation", input: { accountId: "a1", conversationId: "cnv_a", purpose: "PROSPECT" } }, identity: { sub: "brian", groups: [] } as never };
    expect(await handler(input)).toMatchObject({ ok: true });
    const job = (await get<any>("conversation-backfill:cnv_a"))!; await save(row("CONVERSATION_BACKFILL", job.id, job.data, { previous: job }), job);
    const before = h.transactions.length; expect(await handler(input)).toMatchObject({ ok: true }); expect(h.transactions.length).toBe(before); expect(record(job.id).dueAt).toBeUndefined();
  });
});

it("keeps valid Front messages moving when a malformed history item needs review", async () => {
  await lead(); await save(row("LINK", "front-link:cnv_a", { accountId: "a1", purpose: "PROSPECT" }, { accountId: "a1" }));
  const { backfillConversation } = await import("../../amplify/functions/communications/events");
  const job = await save(row("CONVERSATION_BACKFILL", "backfill:malformed", { conversationId: "cnv_a" }, { accountId: "a1", dueAt: NOW }));
  h.front.mockResolvedValue({ _results: [null, { id: "msg_malformed", created_at: Date.parse(NOW) / 1000, text: 123 }, { id: "msg_good", created_at: Date.parse(NOW) / 1000, is_inbound: true, type: "email", text: "Please call me" }], _pagination: { next: "https://api2.frontapp.com/next" } });
  await backfillConversation(job);
  expect(record("comm:front:msg_good").accountId).toBe("a1"); expect(record(job.id).data.next).toContain("/next");
  expect(entries("ISSUE").some(i => i.data.message.includes("malformed message"))).toBe(true);
});

it("retains both association links for explicit review when related calls disagree", async () => {
  await lead();
  const base = { internal_number: "+15082332261", external_number: "+16175550111", direction: "inbound", date_started: Date.parse(NOW), state: "hangup" };
  for (const [id, accountId] of [[801, "a1"], [802, "a2"]] as const) {
    await save(row("LINK", `activity-link:comm:dialpad:call:${id}`, { accountId }, { accountId }));
    await dialpadEvent({ ...base, call_id: id });
  }
  await expect(dialpadEvent({ ...base, call_id: 802, master_call_id: 801 })).rejects.toThrow("conflicting association links");
  expect(record("comm:dialpad:call:801").accountId).toBe("a1"); expect(record("comm:dialpad:call:802").accountId).toBe("a2");
  expect(entries("ISSUE").some(i => i.data.message.includes("different associations"))).toBe(true);
});

it("saves settings and audit together and never copies credential values into activity", async () => {
  vi.stubEnv("COMMUNICATION_ENV", "main");
  try {
    await save(row("CONFIG", "config", h.c));
    const { handler } = await import("../../amplify/functions/communications/handler");
    const result = await handler({ arguments: { operation: "saveSettings", input: { config: { ...h.c, defaultUserId: undefined }, credentials: { frontToken: "private-test-token" } } }, identity: { sub: "admin", groups: ["ADMIN"] } as never });
    expect(result).toMatchObject({ ok: true }); expect(record("config").data.paused).toBe(true);
    const transaction = h.transactions.find(writes => writes.some(w => w.Put?.Item?.id === "config") && writes.some(w => w.Put?.TableName === "Activity"));
    expect(transaction).toBeTruthy(); expect(entries("AUDIT")).toHaveLength(0);
    expect(JSON.stringify([...h.records.values()])).not.toContain("private-test-token");
  } finally { vi.unstubAllEnvs(); }
});

describe("round three: recoverable history capture", () => {
  async function request(operation: string, input: Record<string, unknown>, admin = true) {
    const { handler } = await import("../../amplify/functions/communications/handler");
    return handler({ arguments: { operation, input }, identity: { sub: "brian", groups: admin ? ["ADMIN"] : [] } as never });
  }
  it("repairs an unchanged link created elsewhere without changing its manual routing", async () => {
    const wf = await lead(); await save(row("WORKFLOW", wf.id, { ...wf.data, conversationId: undefined }, { accountId: "a1", previous: wf }), wf);
    await save(row("LINK", "front-link:cnv_a", { accountId: "a1", conversationId: "cnv_a", purpose: "PROSPECT", routing: "MANUAL" }, { accountId: "a1" }));
    expect(await request("linkConversation", { accountId: "a1", conversationId: "cnv_a", purpose: "PROSPECT" }, false)).toMatchObject({ ok: true });
    expect(record("workflow:a1").data.conversationId).toBe("cnv_a"); expect(record("front-link:cnv_a").data.routing).toBe("MANUAL");
    expect(record("conversation-backfill:cnv_a").dueAt).toBeTruthy(); expect(entries("OPERATION")).toHaveLength(0);
  });
  it("re-arms a capped link-history job in place and completes it after provider recovery", async () => {
    await lead(); await request("linkConversation", { accountId: "a1", conversationId: "cnv_a" }, false); h.c.paused = true;
    h.front.mockRejectedValue(new Error("Mailbox unavailable"));
    const { handler: tick } = await import("../../amplify/functions/communications/worker");
    for (let n = 0; n < 12; n++) { const job = record("conversation-backfill:cnv_a"); vi.setSystemTime(job.dueAt); await tick(); }
    const stopped = record("conversation-backfill:cnv_a"); expect(stopped.dueAt).toBeUndefined(); expect(stopped.data.attempts).toBe(12);
    expect(await request("linkConversation", { accountId: "a1", conversationId: "cnv_a" }, false)).toMatchObject({ ok: true });
    const restarted = record(stopped.id); expect(restarted.dueAt).toBeTruthy(); expect(restarted.data.error).toBeUndefined(); expect(restarted.data.attempts).toBe(0);
    h.front.mockResolvedValue({ _results: [] }); await tick();
    expect(record(stopped.id).data.completedAt).toBeTruthy(); expect(record(stopped.id).dueAt).toBeUndefined(); expect(entries("CONVERSATION_BACKFILL")).toHaveLength(1);
  });
  it("offers a deliberate admin restart for failed pagination in either history job", async () => {
    await lead();
    for (const id of ["conversation-backfill:cnv_a", "front-reconcile:cnv_a"]) await save(row("CONVERSATION_BACKFILL", id, { conversationId: "cnv_a", next: "expired-page", attempts: 12, error: "Expired cursor" }, { accountId: "a1" }));
    expect(await request("restartConversationHistory", { conversationId: "cnv_a", reason: "Mailbox repaired" }, false)).toMatchObject({ ok: false });
    expect(await request("restartConversationHistory", { conversationId: "cnv_a", reason: "Mailbox repaired" })).toMatchObject({ ok: true });
    for (const job of entries("CONVERSATION_BACKFILL")) { expect(job.dueAt).toBeTruthy(); expect(job.data.next).toBeUndefined(); expect(job.data.error).toBeUndefined(); expect(job.data.attempts).toBe(0); }
    const before = h.transactions.length;
    await request("restartConversationHistory", { conversationId: "cnv_a", reason: "Already running" }); expect(h.transactions.length).toBe(before);
  });
  it.each(["front", "dialpad"])("restarts %s pagination without advancing the unfinished capture window", async provider => {
    const after = Date.parse(NOW) - 86400_000, through = Date.parse(NOW), key = `cursor:${provider}`;
    const old = await save(row("CURSOR", key, { after, through, inbox: 1, cursor: "expired", next: "expired", pending: ["cnv_a"], messageNext: "expired-message-page" }));
    expect(await request("restartReconciliation", { provider, version: old.version, reason: "Provider rejected pagination" }, false)).toMatchObject({ ok: false });
    expect(await request("restartReconciliation", { provider, version: old.version + 1, reason: "Stale view" })).toMatchObject({ ok: false });
    expect(await request("restartReconciliation", { provider, version: old.version, reason: "Provider rejected pagination" })).toMatchObject({ ok: true });
    expect(record(key).data).toMatchObject({ after, through });
    for (const field of ["cursor", "next", "pending", "messageNext"]) expect(record(key).data[field]).toBeUndefined();
    if (provider === "front") expect(record(key).data.inbox).toBe(1);
  });
  it("recovers an actually rejected Dialpad cursor and captures the next valid page", async () => {
    h.c.frontInboxId = undefined; h.c.dialpadCompanyId = "1";
    const { reconcile } = await import("../../amplify/functions/communications/reconcile"), { ProviderError } = await import("../../amplify/functions/communications/providers");
    const old = await save(row("CURSOR", "cursor:dialpad", { after: Date.parse(NOW) - 1000, through: Date.parse(NOW), cursor: "expired" }));
    h.dialpad.mockImplementation(async path => { if (path.includes("cursor=expired")) throw new ProviderError("Invalid cursor", 400, false); return { items: [{ call_id: 900, direction: "inbound", internal_number: "+15082332261", date_started: Date.parse(NOW) }] }; });
    expect(await reconcile()).toMatchObject({ lagging: true }); expect(entries("EVENT")).toHaveLength(0);
    await request("restartReconciliation", { provider: "dialpad", version: old.version, reason: "Expired provider pagination" });
    expect(await reconcile()).toMatchObject({ lagging: false }); expect(entries("EVENT")).toHaveLength(1);
    expect(record("issue:reconcile:dialpad").data.resolved).toBe(true);
  });
  it("caps unchanged Front history walks across completed reconciliation cycles", async () => {
    const { reconcile } = await import("../../amplify/functions/communications/reconcile"), { backfillConversation } = await import("../../amplify/functions/communications/events");
    h.front.mockImplementation(async path => ({ _results: path.includes("/search/") ? [{ id: "cnv_a" }] : [] }));
    for (let n = 0; n < 30; n++) {
      vi.setSystemTime(new Date(Date.parse(NOW) + n * 60000)); await reconcile();
      const job = await get<any>("front-reconcile:cnv_a"); if (job?.dueAt) await backfillConversation(job);
    }
    expect(h.front.mock.calls.filter(([path]) => path.includes("/conversations/cnv_a/messages"))).toHaveLength(1);
    vi.setSystemTime(new Date(Date.parse(NOW) + 30 * 60000)); await reconcile(); expect(record("front-reconcile:cnv_a").dueAt).toBeTruthy();
  });
  it("keeps failed history visible for deliberate repair instead of repeatedly resetting its attempts", async () => {
    const { reconcile } = await import("../../amplify/functions/communications/reconcile");
    const job = await save(row("CONVERSATION_BACKFILL", "front-reconcile:cnv_a", { conversationId: "cnv_a", attempts: 12, error: "Mailbox needs repair" }));
    h.front.mockResolvedValue({ _results: [{ id: "cnv_a" }] }); vi.setSystemTime(new Date(Date.parse(NOW) + 86400_000));
    await reconcile(); expect(record(job.id).version).toBe(job.version); expect(record(job.id).data.attempts).toBe(12);
  });
});


describe('shared team availability', () => {
  it('decorates team/context with current availability while preserving saved eligibility and versions', async () => {
    for (const id of ['active', 'disabled', 'deleted', 'staff', 'ineligible']) {
      h.records.set(`UserProfile:${id}`, { userId: id, firstName: id, lastName: 'Member', email: `${id}@example.com` });
      await save(row('ELIGIBILITY', `eligibility:${id}`, { userId: id, name: id, email: `${id}@example.com`, enabled: id !== 'ineligible', salesperson: id !== 'staff' }));
    }
    const before = structuredClone([...h.records]); h.nonProducers.add('staff');
    h.cognitoList.mockImplementation(async (input: { Filter: string }) => {
      const id = /"([^"]+)"/.exec(input.Filter)![1];
      return { Users: id === 'deleted' ? [] : [{ Enabled: id !== 'disabled', Attributes: [{ Name: 'sub', Value: id }] }] };
    });
    const { handler } = await import('../../amplify/functions/communications/handler');
    const identity = { sub: 'admin', groups: ['ADMIN'] } as never;
    for (const readOperation of ['team', 'context']) {
      const result = await handler({ arguments: { readOperation, input: { accountId: 'a1' } }, identity });
      expect(result).toMatchObject({ ok: true, team: [
        { userId: 'active', available: true, enabled: true, salesperson: true, version: 1 },
        { userId: 'disabled', available: false, enabled: false, salesperson: false, version: 1 },
        { userId: 'deleted', available: false, enabled: false, salesperson: false, version: 1 },
        { userId: 'staff', available: true, enabled: true, salesperson: false, version: 1 },
        { userId: 'ineligible', available: true, enabled: true, salesperson: true, version: 1 },
      ] });
    }
    expect([...h.records]).toEqual(before);
    expect(h.userReads).toEqual(['active', 'disabled', 'deleted', 'staff', 'ineligible', 'active', 'disabled', 'deleted', 'staff', 'ineligible']);
    expect(h.cognitoList.mock.calls.every(([input]) => input.Limit === 1 && input.Filter.startsWith('sub = ') && !input.PaginationToken)).toBe(true);
    h.cognitoList.mockRejectedValue(new Error('Cognito temporarily unavailable'));
    expect(await handler({ arguments: { readOperation: 'team' }, identity })).toMatchObject({ ok: false, error: 'Cognito temporarily unavailable' });
  });
});

describe("configured default lead owner", () => {
  async function prepareJake(flags = { enabled: true, salesperson: true, champion: true }) {
    h.records.set("UserProfile:jake", { userId: "jake", firstName: "Jake", lastName: "Greasley", email: "jake@example.com" });
    await save(row("ELIGIBILITY", "eligibility:jake", { userId: "jake", name: "Jake Greasley", email: "jake@example.com", ...flags }));
    await save(row("CONFIG", "config", h.c));
  }
  async function chooseJake() {
    const { handler } = await import("../../amplify/functions/communications/handler");
    return handler({ arguments: { operation: "saveSettings", input: { config: { ...h.c, defaultUserId: "jake" } } }, identity: { sub: "admin", groups: ["ADMIN"] } as never });
  }
  it.each(["staging", "main"])("accepts an eligible non-Brian default in %s and keeps existing assignments", async environment => {
    vi.stubEnv("COMMUNICATION_ENV", environment);
    try {
      h.c = { ...h.c, environment, frontSender: environment === "main" ? "sales@protectmyhoa.com" : "test@example.com" };
      await lead(); await prepareJake({ enabled: true, salesperson: true, champion: false });
      expect(await chooseJake()).toMatchObject({ ok: true, config: { defaultUserId: "jake" } });
      h.c = record("config").data;
      expect(await defaultWorkflow("new-lead", "New HOA")).toMatchObject({ salespersonId: "jake", assignmentIssue: undefined });
      expect(record("workflow:a1").data).toMatchObject({ salespersonId: "brian" });
      const { connectionChecks } = await import("../../amplify/functions/communications/setup");
      expect((await connectionChecks()).find(check => check.name === "Default responsibilities")).toMatchObject({ ok: true });
    } finally { vi.unstubAllEnvs(); }
  });
  it("rejects a legacy eligible Staff member as the default before saving", async () => {
    await prepareJake(); h.nonProducers.add("jake");
    expect(await chooseJake()).toMatchObject({ ok: false, error: expect.stringContaining("Producer") });
    expect(record("config").data.defaultUserId).toBe("brian");
  });
  it("allows a paused Producer as the manual/default owner", async () => {
    vi.stubEnv("COMMUNICATION_ENV", "main");
    await prepareJake({ enabled: false, salesperson: false, champion: false });
    expect(await chooseJake()).toMatchObject({ ok: true });
    h.c.defaultSalespersonId = "jake";
    expect(await defaultWorkflow("paused-owner", "Paused Producer HOA")).toMatchObject({ salespersonId: "jake", assignmentIssue: undefined });
    vi.unstubAllEnvs();
  });
  it("rejects a disabled sign-in account even when both eligibility flags remain enabled", async () => {
    await prepareJake(); h.userEnabled = false;
    expect(await chooseJake()).toMatchObject({ ok: false, error: expect.stringContaining("disabled") });
    expect(record("config").data.defaultUserId).toBe("brian");
  });
  it("rejects a stale eligibility record without a current CRM teammate", async () => {
    await prepareJake(); h.records.delete("UserProfile:jake");
    expect(await chooseJake()).toMatchObject({ ok: false, error: expect.stringContaining("current CRM teammate") });
    expect(record("config").data.defaultUserId).toBe("brian");
  });
});

it("returns the committed teammate version so the next edit does not depend on an index refresh", async () => {
  const profile = { userId: "jake", firstName: "Jake", lastName: "Greasley", email: "jake@example.com" };
  h.records.set("UserProfile:jake", profile);
  const initial = { userId: "jake", name: "Jake Greasley", email: profile.email, enabled: true, salesperson: true };
  await save(row("ELIGIBILITY", "eligibility:jake", initial));
  const { handler } = await import("../../amplify/functions/communications/handler");
  const write = (input: Record<string, unknown>) => handler({ arguments: { operation: "saveEligibility", input }, identity: { sub: "admin", groups: ["ADMIN"] } as never });
  const first = await write({ ...initial, version: 1, available: false, frontId: "tea_jake", dialpadId: "5655281245659136" });
  expect(first).toMatchObject({ ok: true, member: { ...initial, available: true, frontId: "tea_jake", dialpadId: "5655281245659136", version: 2 } });
  expect(record('eligibility:jake').data).not.toHaveProperty('available');
  const committed = (first as { member: Record<string, unknown> }).member;
  expect(await write({ userId: "jake", version: committed.version, receiveNewLeads: false })).toMatchObject({ ok: true, member: { version: 3, salesperson: true, receiveNewLeads: false, frontId: "tea_jake", dialpadId: "5655281245659136" } });
  expect(record('eligibility:jake').data).not.toHaveProperty('available');
});

describe("Front email selections in teammate settings", () => {
  const initial = { userId: "jake", name: "Jake Greasley", email: "jake@example.com", enabled: true, salesperson: true,
    frontId: "tea_jake", dialpadId: "123456", frontChannelId: "cha_jake", frontSignatureId: "sig_jake" };
  async function setup() {
    h.records.set("UserProfile:jake", { userId: "jake", firstName: "Jake", lastName: "Greasley", email: initial.email });
    await save(row("ELIGIBILITY", "eligibility:jake", initial));
    const { handler } = await import("../../amplify/functions/communications/handler");
    return (patch: Record<string, unknown>, groups = ["ADMIN"]) => handler({ arguments: { operation: "saveEligibility", input: { userId: "jake", enabled: true, salesperson: true, version: 1, ...patch } }, identity: { sub: "admin", groups } as never });
  }
  it("preserves omitted email selections when pausing automatic leads", async () => {
    const write = await setup();
    expect(await write({ receiveNewLeads: false })).toMatchObject({ ok: true, member: { ...initial, receiveNewLeads: false, version: 2 } });
    expect(record("eligibility:jake").data).toMatchObject({ frontChannelId: "cha_jake", frontSignatureId: "sig_jake" });
  });
  it("clears explicit blank overrides without removing the teammate connection", async () => {
    const write = await setup();
    expect(await write({ frontChannelId: " ", frontSignatureId: "" })).toMatchObject({ ok: true, member: { frontId: "tea_jake", version: 2 } });
    expect(record("eligibility:jake").data.frontChannelId).toBeUndefined();
    expect(record("eligibility:jake").data.frontSignatureId).toBeUndefined();
  });
  it("clears omitted old overrides when changing or removing the Front teammate", async () => {
    const write = await setup();
    expect(await write({ frontId: "tea_replacement" })).toMatchObject({ ok: true, member: { frontId: "tea_replacement" } });
    expect(record("eligibility:jake").data.frontChannelId).toBeUndefined();
    expect(record("eligibility:jake").data.frontSignatureId).toBeUndefined();
    expect(await write({ version: 2, frontId: "" })).toMatchObject({ ok: true });
    expect(record("eligibility:jake").data.frontId).toBeUndefined();
  });
  it("accepts explicit new choices with a changed Front teammate", async () => {
    const write = await setup();
    expect(await write({ frontId: "tea_new", frontChannelId: " cha_new ", frontSignatureId: " sig_new " })).toMatchObject({ ok: true, member: { frontId: "tea_new", frontChannelId: "cha_new", frontSignatureId: "sig_new", version: 2 } });
  });
  it.each([
    { frontChannelId: "tea_wrong" }, { frontSignatureId: "sig_bad-characters" },
    { frontChannelId: 123 }, { frontSignatureId: null },
    { frontId: "", frontChannelId: "cha_jake" },
  ])("rejects invalid email selections without writing: %j", async patch => {
    const write = await setup();
    expect(await write(patch)).toMatchObject({ ok: false });
    expect(record("eligibility:jake").data).toEqual(initial);
    expect(record("eligibility:jake").version).toBe(1);
  });
  it("retains admin and version protections for email changes", async () => {
    const write = await setup();
    expect(await write({ frontChannelId: "cha_new" }, ["SALESPERSON"])).toMatchObject({ ok: false, error: expect.stringContaining("Only an admin") });
    expect(await write({ frontChannelId: "cha_new", version: 0 })).toMatchObject({ ok: false, error: expect.stringContaining("settings changed") });
    expect(record("eligibility:jake").data).toEqual(initial);
  });
});

describe("per-user autoreply settings", () => {
  const initial = { userId: "holly", name: "Holly Martin", email: "holly@example.com", enabled: true, salesperson: true,
    receiveNewLeads: true, frontId: "tea_holly", dialpadId: "123456", frontChannelId: "cha_holly", frontSignatureId: "sig_holly" };
  async function setup(autoRepliesEnabled?: boolean) {
    h.records.set("UserProfile:holly", { userId: "holly", firstName: "Holly", lastName: "Martin", email: initial.email });
    await save(row("ELIGIBILITY", "eligibility:holly", { ...initial, ...(autoRepliesEnabled === undefined ? {} : { autoRepliesEnabled }) }));
    const { handler } = await import("../../amplify/functions/communications/handler");
    return (patch: Record<string, unknown>, groups = ["ADMIN"]) => handler({
      arguments: { operation: "saveEligibility", input: { userId: "holly", version: 1, ...patch } },
      identity: { sub: "admin", groups } as never,
    });
  }

  it("disables and re-enables only the selected teammate without changing routing or connections", async () => {
    const write = await setup();
    const other = structuredClone(record("eligibility:brian"));
    expect(await write({ autoRepliesEnabled: false })).toMatchObject({ ok: true, member: { ...initial, autoRepliesEnabled: false, version: 2 } });
    expect(record("eligibility:holly").data).toEqual({ ...initial, autoRepliesEnabled: false });
    expect(record("eligibility:brian")).toEqual(other);
    expect(await write({ version: 2, autoRepliesEnabled: true })).toMatchObject({ ok: true, member: { ...initial, autoRepliesEnabled: true, version: 3 } });
    expect(entries("OPERATION")).toHaveLength(0);
    expect(h.front).not.toHaveBeenCalled();
  });

  it("keeps existing users enabled and preserves an opt-out during unrelated edits", async () => {
    const write = await setup();
    expect(await write({ dialpadId: "654321" })).toMatchObject({ ok: true, member: { autoRepliesEnabled: true } });
    expect(await write({ version: 2, autoRepliesEnabled: false })).toMatchObject({ ok: true });
    expect(await write({ version: 3, receiveNewLeads: false, frontChannelId: "cha_new" })).toMatchObject({ ok: true, member: {
      autoRepliesEnabled: false, receiveNewLeads: false, frontChannelId: "cha_new", frontSignatureId: "sig_holly", version: 4,
    } });
  });

  it("lets an admin configure a teammate without a Producer role", async () => {
    const write = await setup();
    h.nonProducers.add("holly");
    expect(await write({ autoRepliesEnabled: false })).toMatchObject({ ok: true, member: { salesperson: false, autoRepliesEnabled: false } });
  });

  it.each([null, "false", 0, {}, []])("rejects a non-boolean autoreply preference: %j", async autoRepliesEnabled => {
    const write = await setup();
    expect(await write({ autoRepliesEnabled })).toMatchObject({ ok: false, error: expect.stringContaining("autoreplies") });
    expect(record("eligibility:holly").data).toEqual(initial);
    expect(record("eligibility:holly").version).toBe(1);
  });

  it("requires admin access and the current teammate version", async () => {
    const write = await setup(true);
    expect(await write({ autoRepliesEnabled: false }, ["PRODUCER"])).toMatchObject({ ok: false, error: expect.stringContaining("Only an admin") });
    expect(await write({ autoRepliesEnabled: false, version: 0 })).toMatchObject({ ok: false, error: expect.stringContaining("settings changed") });
    expect(record("eligibility:holly").data.autoRepliesEnabled).toBe(true);
    expect(record("eligibility:holly").version).toBe(1);
  });
});

describe("paged Team settings and targeted saves", () => {
  const identity = { sub: "admin", groups: ["ADMIN"] } as never;
  async function read(userIds: unknown, actor = identity) {
    const { handler } = await import("../../amplify/functions/communications/handler");
    return handler({ arguments: { readOperation: "teamSettings", input: { userIds } }, identity: actor });
  }
  async function setupTarget() {
    h.records.set("UserProfile:target", { userId: "target", firstName: "Target", lastName: "Producer", email: "target@example.com" });
    await save(row("ELIGIBILITY", "eligibility:target", { userId: "target", name: "Old name", email: "old@example.com", enabled: true, salesperson: true, receiveNewLeads: true, frontId: "tea_target" }));
    h.profileList.mockRejectedValue(new Error("A full roster read must never run"));
    const { handler } = await import("../../amplify/functions/communications/handler");
    return (patch: Record<string, unknown>) => handler({ arguments: { operation: "saveEligibility", input: { userId: "target", version: 1, ...patch } }, identity });
  }

  it("reads only a requested page through one consistent batch and reuses roster metadata", async () => {
    const ids = Array.from({ length: 20 }, (_, index) => `member_${index}`);
    for (const id of [...ids, "unrelated"]) {
      await save(row("ELIGIBILITY", `eligibility:${id}`, { userId: id, name: id, email: `${id}@example.com`, enabled: true, salesperson: true, frontId: `tea_${id}` }));
    }
    h.profileList.mockRejectedValue(new Error("Profiles already came from listTeamUsers"));
    h.userError = new Error("No repeated Cognito lookups are needed");
    const queriesBefore = h.queries.length;
    const result = await read(ids);
    expect(result).toMatchObject({ ok: true, team: ids.map(userId => ({ userId, version: 1, frontId: `tea_${userId}` })) });
    expect(h.batch).toHaveBeenCalledExactlyOnceWith({ RequestItems: { comms: { Keys: ids.map(id => ({ id: `eligibility:${id}` })), ConsistentRead: true } } });
    expect(h.queries).toHaveLength(queriesBefore);
    expect(h.profileList).not.toHaveBeenCalled();
    expect(h.profileByUser).not.toHaveBeenCalled();
    expect(h.userReads).toEqual([]);
    expect(h.groupReads).toEqual([]);
  });

  it("deduplicates a bounded page and omits missing settings so the roster can supply defaults", async () => {
    expect(await read(["brian", "new", "brian"])).toMatchObject({ ok: true, team: [{ userId: "brian", version: 1 }] });
    expect(h.batch.mock.calls[0][0].RequestItems.comms.Keys).toEqual([{ id: "eligibility:brian" }, { id: "eligibility:new" }]);
    expect(await read([])).toMatchObject({ ok: true, team: [] });
    expect(h.batch).toHaveBeenCalledTimes(1);
  });

  it.each([undefined, null, "brian", [""], ["brian/other"], [3], ["a".repeat(129)], Array.from({ length: 21 }, (_, index) => `user${index}`)].map(userIds => ({ userIds })))("rejects an invalid or oversized Team page before reading: $userIds", async ({ userIds }) => {
    expect(await read(userIds)).toMatchObject({ ok: false, error: expect.stringContaining("20 valid team members") });
    expect(h.batch).not.toHaveBeenCalled();
  });

  it("checks admin access before exposing any saved connections", async () => {
    expect(await read(["brian"], { sub: "staff", groups: ["STAFF"] } as never)).toMatchObject({ ok: false, error: expect.stringContaining("Only an admin") });
    expect(h.batch).not.toHaveBeenCalled();
  });

  it("saves only the target using its profile index and one live identity/role check", async () => {
    const write = await setupTarget();
    h.records.set("UserProfile:unrelated", { userId: "unrelated", firstName: "Other", lastName: "Member" });
    h.cognitoList.mockImplementation(async input => {
      if (!input.Filter.includes('"target"')) throw new Error("Unrelated teammate is unavailable");
    });
    const beforeQueries = h.queries.length;
    expect(await write({ receiveNewLeads: false })).toMatchObject({ ok: true, member: {
      userId: "target", name: "Target Producer", email: "target@example.com", receiveNewLeads: false, salesperson: true, frontId: "tea_target", version: 2,
    } });
    expect(h.profileByUser).toHaveBeenCalledExactlyOnceWith({ userId: "target" }, { limit: 1, selectionSet: ["userId", "firstName", "lastName", "email"] });
    expect(h.profileList).not.toHaveBeenCalled();
    expect(h.queries).toHaveLength(beforeQueries);
    expect(h.userReads).toEqual(["target"]);
    expect(h.groupReads).toEqual(["target"]);
    expect(h.reads.filter(id => id === "eligibility:target")).toHaveLength(1);
    expect(h.batch).not.toHaveBeenCalled();
  });

  it("uses the target's current role and rejects stale versions without scanning", async () => {
    const write = await setupTarget();
    h.nonProducers.add("target");
    expect(await write({ receiveNewLeads: true })).toMatchObject({ ok: false, error: expect.stringContaining("Producer role") });
    expect(record("eligibility:target").version).toBe(1);
    expect(await write({ version: 0, frontId: "tea_new" })).toMatchObject({ ok: false, error: expect.stringContaining("settings changed") });
    expect(h.profileByUser).toHaveBeenCalledTimes(1);
    expect(h.profileList).not.toHaveBeenCalled();
    expect(record("eligibility:target").version).toBe(1);
  });

  it("does not overwrite preferences if the target is deactivated before commit", async () => {
    const write = await setupTarget();
    h.beforeWrite = () => h.deactivatedUsers.add("target");
    expect(await write({ frontId: "tea_new" })).toMatchObject({ ok: false });
    expect(record("eligibility:target").version).toBe(1);
    expect(record("eligibility:target").data.frontId).toBe("tea_target");
  });

  it("does not save when the indexed target profile is missing or unavailable", async () => {
    const write = await setupTarget();
    h.profileByUser.mockResolvedValueOnce({ data: [], errors: [{ message: "Profile index unavailable" }] }).mockResolvedValueOnce({ data: [] });
    expect(await write({ frontId: "tea_new" })).toMatchObject({ ok: false, error: "Could not load teammate" });
    expect(await write({ frontId: "tea_new" })).toMatchObject({ ok: false, error: "Teammate not found" });
    expect(record("eligibility:target").version).toBe(1);
  });
});


describe("creation-only lead acquisition", () => {
  beforeEach(() => {
    vi.stubEnv("ACCESS_API_ID", "fictional-api");
    const state = "duplicate-review:v1:state";
    h.records.set("comms:" + state, { id: state, kind: "DUPLICATE_STATE", version: 1, data: { ready: true, seq: 0, secret: "test", actions: [], actors: [] } });
    vi.stubEnv("ACCESS_TABLES", JSON.stringify({ Account: "Account", Contact: "Contact" }));
  });
  afterEach(() => vi.unstubAllEnvs());
  it("persists a selected property group on manual creation and rejects unknown values", async () => {
    const { handler } = await import("../../amplify/functions/communications/handler");
    const create = (propertyType: unknown, requestId: string) => handler({ arguments: { operation: "createLead", input: { requestId, fields: { name: propertyType ? "Property group test" : "Second fictional association", type: "ASSOCIATION", leadSource: "PHONE", propertyType } } }, identity: { sub: "brian", groups: ["ADMIN"] } as never });
    expect(await create("apartment", "manual-property-bad-123456789")).toMatchObject({ ok: false, error: "Choose a valid property type" });
    const classified = await create("CONDO", "manual-property-good-123456789") as { id: string };
    expect(classified).toMatchObject({ ok: true, id: expect.any(String) });
    expect(h.records.get("Account:" + classified.id)).toMatchObject({ propertyType: "CONDO" });
    const unknown = await create(undefined, "manual-property-unknown-123456789") as { id: string };
    expect(unknown).toMatchObject({ ok: true, id: expect.any(String) });
    expect(h.records.get("Account:" + unknown.id)?.propertyType).toBeUndefined();
  });
  it.each([
    ["ASSOCIATION", "condominium", "CONDO"],
    ["ASSOCIATION", "other", "HOA_POA_POND_TOWNHOME"],
    ["ASSOCIATION", "unknown", undefined],
    ["PERSONAL", undefined, "INDIVIDUAL_UNIT_OWNER"],
  ])("preserves confirmed website property type %s / %s", async (type, propertyKind, expected) => {
    const result = await capture({ arguments: { name: "Condominium in a name is not evidence", type, propertyKind, unitCount: type === "PERSONAL" ? undefined : "24", source: "website-quote" } } as never, {} as never, () => {}) as { id: string };
    const stored = h.records.get(`Account:${result.id}`)!;
    expect(stored.propertyType).toBe(expected);
    expect(stored.unitCount).toBe(type === "PERSONAL" ? undefined : 24);
  });
  it("requires one of the six choices and ignores a free-text source", async () => {
    const { handler } = await import("../../amplify/functions/communications/handler");
    const create = (fields: Record<string, unknown>, requestId = "manual-source-test-123456789") => handler({ arguments: { operation: "createLead", input: { requestId, fields: { name: "Source test HOA", ...fields } } }, identity: { sub: "brian", groups: ["ADMIN"] } as never });
    expect(await create({ source: "anything" })).toMatchObject({ ok: false });
    expect(await create({ leadSource: "REFERRAL" })).toMatchObject({ ok: false });
    expect([...h.records.keys()].filter(k => k.startsWith("Account:"))).toHaveLength(0);
    const result = await create({ leadSource: "PHONE", source: "pretend-google" }) as { id: string };
    expect(result).toMatchObject({ ok: true, id: expect.any(String) });
    expect(h.records.get("Account:" + result.id)).toMatchObject({ leadSource: "PHONE" });
    expect(h.records.get(`Account:${result.id}`)?.source).toBeUndefined();
    // An idempotent retry never changes the already-created acquisition.
    expect(await create({ leadSource: "EMAIL" })).toMatchObject({ id: result.id });
    expect(h.records.get(`Account:${result.id}`)?.leadSource).toBe("PHONE");
  });
  it("assigns a salesperson's new lead to its creator instead of the agency default", async () => {
    await save(row("ELIGIBILITY", "eligibility:sally", { userId: "sally", name: "Sally", enabled: true, salesperson: true }));
    const { handler } = await import("../../amplify/functions/communications/handler");
    const result = await handler({ arguments: { operation: "createLead", input: { requestId: "manual-own-lead-123456789", fields: { name: "Sally's lead", leadSource: "PHONE" } } }, identity: { sub: "sally", groups: ["PRODUCER"] } as never }) as { ok: boolean; id: string };
    expect(result).toMatchObject({ ok: true, id: expect.any(String) });
    expect(record(`workflow:${result.id}`).data.salespersonId).toBe("sally");
  });
  it("assigns a dual-role administrator's new lead to them while using the producer view", async () => {
    await save(row("ELIGIBILITY", "eligibility:sally", { userId: "sally", name: "Sally", enabled: true, salesperson: true }));
    const { handler } = await import("../../amplify/functions/communications/handler");
    const result = await handler({ arguments: { operation: "createLead", input: { requestId: "dual-role-own-lead-123456789", fields: { name: "Sally's lead", leadSource: "PHONE" } } }, identity: { sub: "sally", groups: ["ADMIN", "PRODUCER"] } as never, request: { headers: { "x-crm-role": "PRODUCER" } } }) as { ok: boolean; id: string };
    expect(result).toMatchObject({ ok: true, id: expect.any(String) });
    expect(record(`workflow:${result.id}`).data.salespersonId).toBe("sally");
  });
  it("requires a dual-role user to select ADMIN before accessing integration settings", async () => {
    const { handler } = await import("../../amplify/functions/communications/handler");
    const identity = { sub: "brian", groups: ["ADMIN", "PRODUCER"] } as never;
    const reads = h.reads.length;
    expect(await handler({ arguments: { readOperation: "settings" }, identity, request: { headers: { "x-crm-role": "PRODUCER" } } })).toMatchObject({ ok: false, error: expect.stringContaining("admin") });
    expect(h.reads).toHaveLength(reads);
    expect(await handler({ arguments: { readOperation: "settings" }, identity, request: { headers: { "x-crm-role": "ADMIN" } } })).toMatchObject({ ok: true });
  });
  it.each([["gclid", "GOOGLE_AD_WEBSITE"], ["wbraid", "GOOGLE_AD_WEBSITE"], ["", "ORGANIC_WEBSITE"]])("classifies website creation from %s", async (key, expected) => {
    const { handler: capture } = await import("../../amplify/functions/lead-intake/handler");
    const result = await capture({ arguments: { name: "Campaign test", attribution: JSON.stringify(key ? { [key]: "test-click" } : {}), source: "website-quote" } } as never, {} as never, () => {}) as { id: string };
    expect(h.records.get(`Account:${result.id}`)).toMatchObject({ leadSource: expected, source: "website-quote" });
  });
});

describe("last prospect contact", () => {
  const stamp = "2026-09-08T14:00:00.000Z";
  async function link(purpose = "PROSPECT") { await save(row("LINK", "front-link:cnv_a", { accountId: "a1", purpose })); }
  it("includes either direction and keeps task updates, notes and Seen out of the clock", async () => {
    const { lastContactPage } = await import("../../amplify/functions/communications/lastContact");
    await link(); await inbound("reply", stamp);
    await inbound("sent", "2026-09-08T15:00:00.000Z", { direction: "OUTBOUND", seenAt: "2026-09-09T16:00:00.000Z" });
    await inbound("note", "2026-09-09T16:00:00.000Z", { channel: "NOTE", direction: "INTERNAL" });
    expect(await lastContactPage("a1")).toMatchObject({ complete: true, contact: { at: "2026-09-08T15:00:00.000Z", direction: "OUTBOUND" } });
  });
  it("excludes carrier conversations, automatic replies and unrelated or failed activity", async () => {
    const { lastContactPage } = await import("../../amplify/functions/communications/lastContact");
    await link("CARRIER"); await inbound("carrier", stamp);
    await inbound("auto", stamp, { classification: "AUTOMATIC" });
    await inbound("wrong", stamp, { channel: "CALL", outcome: "UNRELATED", conversationId: undefined });
    await inbound("failed", stamp, { channel: "SMS", status: "FAILED", conversationId: undefined });
    expect(await lastContactPage("a1")).toMatchObject({ complete: true, contact: null });
  });
  it("paginates past recent notes to find the historical call instead of reporting no contact", async () => {
    const { lastContactPage } = await import("../../amplify/functions/communications/lastContact");
    await inbound("call", stamp, { channel: "CALL", direction: "OUTBOUND", status: "CONNECTED", conversationId: undefined });
    for (let i = 0; i < 30; i++) await inbound(`note-${i}`, "2026-09-09T16:00:00.000Z", { channel: "NOTE", direction: "INTERNAL" });
    const first = await lastContactPage("a1"); expect(first).toMatchObject({ complete: false, contact: null });
    expect(first.nextToken).toBeTruthy();
    expect(await lastContactPage("a1", first.nextToken)).toMatchObject({ complete: true, contact: { at: stamp, channel: "CALL" } });
  });
  it("does not count another account's stale link", async () => {
    const { lastContactPage } = await import("../../amplify/functions/communications/lastContact");
    await save(row("LINK", "front-link:cnv_a", { accountId: "a2", purpose: "PROSPECT" })); await inbound("email", stamp);
    expect((await lastContactPage("a1")).contact).toBeNull();
  });
});

describe("approved sales and carrier revision: integration evidence", () => {
  async function routingSetup() {
    for (const id of ["manager", "marketing", "owner", "champion", "specialist"]) await save(row("ELIGIBILITY", `eligibility:${id}`, { userId: id, name: id, email: `${id}@example.com`, enabled: true, salesperson: false, champion: id === "champion" }));
    const r = (await get("team-routing"))!;
    await save(row("TEAM_ROUTING", r.id, { ownerId: "owner", marketingManagerId: "marketing", reportChannelId: "cha_reports", members: [{ userId: "brian", salesManagerId: "manager" }, { userId: "manager", salesManager: true }, { userId: "marketing", marketingManager: true }] }, { previous: r }), r);
  }
  it("does not turn a partial bind into completed acquisition", async () => {
    await lead(); await recordInbound(await inbound());
    h.records.set("Account:a1", { id: "a1", name: "Willow", stage: "CLIENT", createdAt: NOW, updatedAt: NOW });
    h.records.set("Quote:remaining", { id: "remaining", accountId: "a1", status: "DRAFT", effectiveDate: "2026-10-01", lines: ["Umbrella"] });
    const { syncAccountLifecycle } = await import("../../amplify/functions/communications/workflow"); await syncAccountLifecycle("a1");
    expect(record("workflow:a1").data.openLeadQuoteIds).toEqual(["remaining"]);
    expect(entries("TASK")).toHaveLength(0);
  });
  it("keeps the account salesperson on client correspondence after the final bind", async () => {
    await lead(); await save(row("LINK", "front-link:cnv_a", { accountId: "a1", conversationId: "cnv_a", purpose: "PROSPECT", context: "LEAD", routing: "SALESPERSON" }, { accountId: "a1" }));
    await recordInbound(await inbound()); h.records.set("Account:a1", { id: "a1", name: "Willow", stage: "CLIENT", createdAt: NOW, updatedAt: NOW });
    const { syncAccountLifecycle } = await import("../../amplify/functions/communications/workflow"); await syncAccountLifecycle("a1");
    expect(record("front-link:cnv_a").data).toMatchObject({ context: "SERVICE", routing: "SALESPERSON" });
    expect(entries("TASK")).toHaveLength(0);
  });
  it("does not resume historical daily report editions or touch provider delivery", async () => {
    await routingSetup();
    for (const state of ["READY", "LEASED", "ACCEPTED", "UNKNOWN"] as const) {
      const id = `report:main:2026-09-09:${state}`;
      await save(row("REPORT_EDITION", id, { recipientId: "brian", state, uid: "legacy-receipt", leaseUntil: NOW, body: "Historical staff report" }));
    }
    const prior = structuredClone([...h.records.entries()]);
    const writes = h.transactions.length;
    h.reads.length = 0; h.readFailureId = undefined; h.userReads.length = 0; h.queries.length = 0; h.userError = undefined; h.queryError = undefined;
    const { handler } = await import("../../amplify/functions/communications/reports");
    await expect(handler({ source: "aws.events", detail: { retry: true } })).resolves.toEqual({ retired: true, sent: false });
    await expect(handler()).resolves.toEqual({ retired: true, sent: false });
    expect(h.front).not.toHaveBeenCalled(); expect(h.batch).not.toHaveBeenCalled();
    expect(h.reads).toEqual([]); expect(h.transactions).toHaveLength(writes);
    expect([...h.records.entries()]).toEqual(prior);
  });

});

describe("native Front quote presentation", () => {
  async function prepare() {
    await lead(); await save(row("LINK", "front-link:cnv_a", { accountId: "a1", conversationId: "cnv_a", purpose: "PROSPECT" }, { accountId: "a1" }));
    h.records.set("Quote:q1", { id: "q1", accountId: "a1", carrierId: "c1", status: "QUOTED", premium: 1000, effectiveDate: "2026-10-01", expirationDate: "2027-10-01", lines: ["Property"], createdAt: NOW, updatedAt: NOW });
    h.records.set("Carrier:c1", { id: "c1", name: "Example Carrier" });
    h.front.mockResolvedValue({ _results: [{ id: "msg_original", is_inbound: true, recipients: [{ role: "from", handle: "jane@example.com" }] }] });
    // Legacy prepared proofs remain readable after new drafting moves to reviewed packages.
    const reference = "HOA-ABCDEF012345", facts = ["Carrier: Example Carrier", "Premium: $1,000.00", "Coverage: Property", "Term: 2026-10-01 to 2027-10-01"];
    await save(row("BUSINESS_DELIVERY", `delivery:${reference}`, { accountId: "a1", conversationId: "cnv_a", kind: "QUOTE", recordId: "q1", recordVersion: NOW, recipient: "jane@example.com", reference, facts, files: [], state: "PREPARED", preparedBy: "brian" }, { accountId: "a1" }));
    return { body: facts.map(f => `<p>${f}</p>`).join("") + `<p>Reference: ${reference}</p>` };
  }
  it("a draft is not presentation; the actual matching sent quote is", async () => {
    const draft = await prepare(); expect(h.records.get("Quote:q1")!.status).toBe("QUOTED");
    expect(h.front.mock.calls.some(([,method]) => method === "POST")).toBe(false);
    await ingestFrontMessage({ id: "msg_draft", is_inbound: false, is_draft: true, created_at: Date.parse(NOW) / 1000, text: draft.body }, "cnv_a");
    expect(h.records.get("Quote:q1")!.status).toBe("QUOTED");
    const comm = await inbound("presented", "2026-09-08T15:00:00Z", { direction: "OUTBOUND", actorId: "tea_brian", to: ["jane@example.com"], text: draft.body.replace(/<[^>]*>/g, "\n") });
    const { applyBusinessDelivery } = await import("../../amplify/functions/communications/businessDelivery");
    await applyBusinessDelivery(comm); await applyBusinessDelivery(comm);
    expect(h.records.get("Quote:q1")).toMatchObject({ status: "PRESENTED", presentedAt: comm.at });
    expect(entries("BUSINESS_DELIVERY")).toHaveLength(1); expect(entries("BUSINESS_DELIVERY")[0].data.state).toBe("SENT");
  });
  it("a copied reference without the quote or on another account cannot claim presentation", async () => {
    await prepare(); const proof = entries("BUSINESS_DELIVERY")[0];
    const { applyBusinessDelivery } = await import("../../amplify/functions/communications/businessDelivery");
    await applyBusinessDelivery(await inbound("copy", "2026-09-08T15:00:00Z", { direction: "OUTBOUND", to: ["jane@example.com"], text: `Thanks. Reference: ${proof.data.reference}` }));
    expect(h.records.get("Quote:q1")!.status).toBe("QUOTED");
    const text = `${proof.data.reference}\n${proof.data.facts.join("\n")}`;
    await applyBusinessDelivery(await inbound("foreign", "2026-09-08T15:00:00Z", { accountId: "a2", direction: "OUTBOUND", to: ["jane@example.com"], text }));
    expect(h.records.get("Quote:q1")!.status).toBe("QUOTED");
  });
  it("does not mark a changed quote presented using an old draft", async () => {
    const draft = await prepare(); h.records.set("Quote:q1", { ...h.records.get("Quote:q1"), premium: 2000, updatedAt: "2026-09-08T14:30:00Z" });
    const { applyBusinessDelivery } = await import("../../amplify/functions/communications/businessDelivery");
    const comm = await inbound("old-quote", "2026-09-08T15:00:00Z", { direction: "OUTBOUND", to: ["jane@example.com"], text: draft.body.replace(/<[^>]*>/g, "\n") });
    await expect(applyBusinessDelivery(comm)).rejects.toThrow("changed");
    expect(h.records.get("Quote:q1")).toMatchObject({ status: "QUOTED", premium: 2000 });
    expect(entries("ISSUE").some(i => String(i.data.message).includes("changed after"))).toBe(true);
  });
  it('preserves the first presentation time when reconciling a historical resend', async () => {
    const draft = await prepare(), original = '2026-09-07T15:00:00Z'; h.records.get('Quote:q1')!.presentedAt = original;
    const comm = await inbound('resend', '2026-09-08T15:00:00Z', { direction:'OUTBOUND', to:['jane@example.com'], text:draft.body.replace(/<[^>]*>/g,'\n') });
    await (await import('../../amplify/functions/communications/businessDelivery')).applyBusinessDelivery(comm);
    expect(h.records.get('Quote:q1')!.presentedAt).toBe(original); expect(entries('BUSINESS_DELIVERY')[0].data.sentAt).toBe(comm.at);
    expect(Date.parse(h.records.get('Quote:q1')!.updatedAt)).toBeGreaterThan(Date.parse(NOW));
  });
  it.each(['CERTIFICATE','DOCUMENT'])('records historical %s sending without asserting recipient delivery', async kind => {
    const draft=await prepare(),proof=entries('BUSINESS_DELIVERY')[0]; proof.data.kind=kind;
    const comm=await inbound('document-send','2026-09-08T15:00:00Z',{direction:'OUTBOUND',to:['jane@example.com'],text:draft.body.replace(/<[^>]*>/g,'\n')});
    await (await import('../../amplify/functions/communications/businessDelivery')).applyBusinessDelivery(comm);
    expect(entries('BUSINESS_DELIVERY')[0].data).toMatchObject({state:'SENT',sentAt:comm.at});
    expect(h.transactions.flat().filter(w=>w.Update && [process.env.CERTIFICATE_TABLE,process.env.DOCUMENT_TABLE].includes(w.Update.TableName))).toHaveLength(0);
  });
});

describe('routing repair and underlying business requirements', () => {
  it('preserves explicit client authorization and policy evidence without creating bind tasks', async () => {
    await lead();
    h.records.set('Quote:q1',{id:'q1',accountId:'a1',carrierId:'c1',status:'PRESENTED',premium:1200,lines:['Property'],effectiveDate:'2026-12-01',expirationDate:'2027-12-01',createdAt:NOW,updatedAt:NOW});
    const { handler } = await import('../../amplify/functions/communications/handler');
    const request = (clientAuthorized:boolean) => handler({arguments:{operation:'authorizeBind',input:{quoteId:'q1',updatedAt:NOW,clientAuthorized}},identity:{sub:'brian',groups:[]} as never});
    expect(await request(false)).toMatchObject({ok:false});
    expect(await request(true)).toMatchObject({ok:true}); expect(await request(true)).toMatchObject({ok:true});
    expect(h.records.get('Quote:q1')).toMatchObject({status:'PRESENTED',bindAuthorizedBy:'brian',bindAuthorizedAt:NOW});
    const { reconcileAccountWork } = await import('../../amplify/functions/communications/coverage');
    const account={id:'a1',name:'Willow HOA',stage:'LEAD',createdAt:NOW,updatedAt:NOW};
    await reconcileAccountWork(account);
    expect(entries("TASK")).toEqual([]);
    await recordOutbound(await inbound('bind-request','2026-09-08T15:00:00.000Z',{purpose:'CARRIER',direction:'OUTBOUND',actorId:'tea_brian',to:['underwriter@example.com']}));
    expect(entries("TASK")).toEqual([]);
    h.records.set('Policy:p1',{id:'p1',accountId:'a1',quoteId:'q1',status:'ACTIVE',lines:['Property'],expirationDate:'2027-12-01',createdAt:NOW});
    await reconcileAccountWork(account);
    expect(h.records.get("Policy:p1")?.quoteId).toBe("q1"); expect(entries("TASK")).toEqual([]);
  });
  it.each([{premium:-1200},{offerExpiresAt:'2026-01-01'},{expirationDate:'2026-11-01'}])('rejects unusable binding terms without recording client authorization: %j', async patch => {
    await lead();
    h.records.set('Quote:q1',{id:'q1',accountId:'a1',carrierId:'c1',status:'PRESENTED',premium:1200,lines:['Property'],effectiveDate:'2026-12-01',expirationDate:'2027-12-01',updatedAt:NOW,...patch});
    const { handler } = await import('../../amplify/functions/communications/handler');
    expect(await handler({arguments:{operation:'authorizeBind',input:{quoteId:'q1',updatedAt:NOW,clientAuthorized:true}},identity:{sub:'brian',groups:[]} as never})).toMatchObject({ok:false});
    expect(h.records.get('Quote:q1')?.bindAuthorizedAt).toBeUndefined();
    expect(entries('LIFECYCLE')).toHaveLength(0);
  });
});

describe("account conversation routing synchronization", () => {
  async function setup(automatic: boolean) {
    await lead();
    const previous = (await get<any>("eligibility:brian"))!;
    await save(row("ELIGIBILITY", previous.id, { ...previous.data, frontId: "tea_brian" }, { previous }), previous);
    for (let index = 0; index < 25; index++) {
      const conversationId = `cnv_${String(index).padStart(2, "0")}`;
      await save(row("LINK", `front-link:${conversationId}`, { conversationId, routing: automatic && index > 0 ? "SALESPERSON" : "MANUAL" }, { accountId: "a1" }));
    }
    const job = await save(row("ROLE_SYNC", "role-sync:many-links", { accountId: "a1", phase: "LINK" }, { accountId: "a1", dueAt: NOW }));
    h.userReads.length = 0; h.groupReads.length = 0; h.reads.length = 0;
    return job;
  }

  it("validates the Producer once for a full page of automatic links and verifies the role again before delivery", async () => {
    const job = await setup(true);
    const { syncResponsibilities } = await import("../../amplify/functions/communications/workflow");
    await syncResponsibilities(job);
    const queued = entries("OPERATION").filter(operation => operation.data.type === "ASSIGN");
    expect(queued).toHaveLength(24);
    expect(h.userReads).toEqual(["brian"]);
    expect(h.groupReads).toEqual(["brian"]);
    expect(h.reads.filter(id => id === "eligibility:brian")).toHaveLength(1);
    expect(record(job.id).dueAt).toBeUndefined();
    expect(record("front-link:cnv_00").data.routing).toBe("MANUAL");

    h.nonProducers.add("brian");
    await runOperation(queued[0] as Row<Operation>);
    expect(h.groupReads).toEqual(["brian", "brian"]);
    expect(h.front).not.toHaveBeenCalled();
    expect(record(queued[0].id).data.state).toBe("RETRY_WAIT");
  });

  it("does not load the Producer when every conversation has a manual handler", async () => {
    const job = await setup(false);
    h.userError = new Error("Identity service unavailable");
    const { syncResponsibilities } = await import("../../amplify/functions/communications/workflow");
    await syncResponsibilities(job);
    expect(h.userReads).toEqual([]);
    expect(h.groupReads).toEqual([]);
    expect(entries("OPERATION")).toHaveLength(0);
    expect(record(job.id).dueAt).toBeUndefined();
  });
});

// Pre-migration records deliberately retain the retired role fields.
describe("single salesperson ownership migration", () => {
  async function legacyAccount(id = "a1", salespersonId: string | undefined = "brian") {
    return save(row("WORKFLOW", `workflow:${id}`, { accountId: id, name: "Existing HOA", salespersonId, championId: "former-champ", disposition: "ACTIVE", version: 1, updatedAt: NOW }, { accountId: id }));
  }
  async function migrateAll() {
    const { migrateSalespersonOwnership } = await import("../../amplify/functions/communications/ownershipMigration");
    for (let n = 0; n < 30 && !record("migration:salesperson-ownership:v2")?.data.complete; n++) await migrateSalespersonOwnership();
    expect(record("migration:salesperson-ownership:v2").data.complete).toBe(true);
    const { syncResponsibilities } = await import("../../amplify/functions/communications/workflow");
    for (let n = 0; n < 80; n++) {
      const next = entries("ROLE_SYNC").find(r => r.dueAt); if (!next) break;
      await syncResponsibilities((await get<any>(next.id))!);
    }
    expect(entries("ROLE_SYNC").some(r => r.dueAt)).toBe(false);
  }
  it("resumes interrupted pages without changing existing salespeople or promoting champion-only teammates", async () => {
    for (let n = 0; n < 12; n++) await legacyAccount(`a${n}`);
    await save(row("ELIGIBILITY", "eligibility:former-champ", { userId: "former-champ", enabled: true, salesperson: false, champion: true }));
    const { migrateSalespersonOwnership } = await import("../../amplify/functions/communications/ownershipMigration");
    await migrateSalespersonOwnership(); // eligibility page commits independently
    h.failAt = h.transactions.length + 3;
    await expect(migrateSalespersonOwnership()).rejects.toThrow("Interrupted");
    await migrateAll();
    expect(entries("WORKFLOW")).toHaveLength(12);
    expect(entries("WORKFLOW").every(w => w.data.salespersonId === "brian" && !w.data.championId && w.data.ownershipModel === "SALESPERSON")).toBe(true);
    expect(entries("ROLE_SYNC")).toHaveLength(12);
    expect(record("eligibility:former-champ").data.salesperson).toBe(false);
  });
  it("uses the validated default for missing ownership and leaves invalid assignments visible", async () => {
    const missing = await legacyAccount("missing");
    await save(row("WORKFLOW", missing.id, { ...missing.data, salespersonId: undefined }, { accountId: "missing", previous: missing }), missing);
    const invalid = await legacyAccount("invalid", "former-champ"); h.nonProducers.add("former-champ");
    await save(row("WORKFLOW", invalid.id, { ...invalid.data, disposition: "BOUND" }, { accountId: "invalid", previous: invalid }), invalid);
    await save(row("ELIGIBILITY", "eligibility:former-champ", { userId: "former-champ", enabled: true, salesperson: false, champion: true }));
    await migrateAll();
    expect(record("workflow:missing").data).toMatchObject({ salespersonId: "brian", assignmentIssue: undefined });
    expect(record("workflow:invalid").data.assignmentIssue).toContain("eligible");
    expect(record("workflow:invalid").workKind).toBe("WORKFLOW");
    expect(record("eligibility:former-champ").data.salesperson).toBe(false);
  });
  it("skips deleted accounts and stops any pending assignment job for them", async () => {
    const old = await legacyAccount("deleted");
    await save(row("ACCOUNT_TOMBSTONE", "deleted-account:deleted", {}));
    await save(row("ROLE_SYNC", "role-sync:deleted", { accountId: "deleted", phase: "LINK" }, { accountId: "deleted", dueAt: NOW }));
    await migrateAll();
    expect(record(old.id)).toEqual(old);
    expect(entries("OPERATION")).toHaveLength(0);
  });
});

describe("assignment listing index rollout", () => {
  it("retries an interrupted page without publishing a partial index", async () => {
    const original = await lead(); delete record(original.id).assignedSalespersonId;
    const { migrateAssignmentIndex } = await import("../../amplify/functions/communications/assignmentIndex");
    h.failAt = h.transactions.length;
    await expect(migrateAssignmentIndex()).rejects.toThrow("Interrupted");
    expect(record("migration:assignment-index:v1")).toBeUndefined();
    await migrateAssignmentIndex();
    expect(record(original.id).assignedSalespersonId).toBe(original.data.salespersonId);
    expect(record("migration:assignment-index:v1").data.complete).toBe(true);
  });
  it("yields at the time budget and never overwrites a concurrent reassignment", async () => {
    const original = await lead(); delete record(original.id).assignedSalespersonId;
    const { migrateAssignmentIndex } = await import("../../amplify/functions/communications/assignmentIndex");
    await migrateAssignmentIndex({ budgetMs: 0 });
    expect(record("migration:assignment-index:v1")).toBeUndefined();
    expect(record(original.id).assignedSalespersonId).toBeUndefined();
    const read = h.batch.getMockImplementation()!;
    h.batch.mockImplementationOnce(input => {
      const current = read(input);
      h.records.set(`comms:${original.id}`, row("WORKFLOW", original.id, { ...original.data, salespersonId: "new-owner" }, { previous: original, accountId: "a1", dueAt: "2026-10-01T13:00:00.000Z" }));
      return current;
    });
    h.reads.length = 0; h.readFailureId = undefined; h.userReads.length = 0; h.queries.length = 0; h.userError = undefined; h.queryError = undefined;
    await migrateAssignmentIndex();
    expect(record(original.id)).toMatchObject({ assignedSalespersonId: "new-owner", data: { salespersonId: "new-owner" }, dueAt: "2026-10-01T13:00:00.000Z" });
    expect(h.reads.filter(id => id.startsWith("workflow:"))).toEqual([original.id]);
    expect(record("migration:assignment-index:v1").data.complete).toBe(true);
  });
  it("backfills bounded pages without changing account ownership or deadlines", async () => {
    const base = await lead();
    h.records.delete("comms:workflow:a1");
    for (let i = 0; i < 252; i++) {
      const accountId = `indexed-${String(i).padStart(2, "0")}`;
      const legacy = row("WORKFLOW", `workflow:${accountId}`, { ...base.data, accountId }, { accountId, dueAt: "2026-09-30T13:00:00.000Z" });
      delete legacy.assignedSalespersonId;
      h.records.set(`comms:${legacy.id}`, legacy);
    }
    const { migrateAssignmentIndex } = await import("../../amplify/functions/communications/assignmentIndex");
    h.reads.length = 0; h.readFailureId = undefined; h.userReads.length = 0; h.queries.length = 0; h.userError = undefined; h.queryError = undefined;
    await migrateAssignmentIndex({ maxPages: 1 });
    expect(record("migration:assignment-index:v1").data).toMatchObject({ complete: false, processed: 100 });
    expect(entries("WORKFLOW").filter(w => w.assignedSalespersonId)).toHaveLength(100);
    await migrateAssignmentIndex();
    expect(record("migration:assignment-index:v1").data).toMatchObject({ complete: true, processed: 252 });
    expect(h.batch.mock.calls.map(([input]) => input.RequestItems.comms.Keys.length)).toEqual([100, 100, 52]);
    expect(h.batch.mock.calls.every(([input]) => input.RequestItems.comms.ConsistentRead === true)).toBe(true);
    expect(h.reads.filter(id => id.startsWith("workflow:"))).toEqual([]);
    expect(h.maxInFlight).toBeGreaterThan(1); expect(h.maxInFlight).toBeLessThanOrEqual(25);
    for (const w of entries("WORKFLOW")) {
      expect(w.assignedSalespersonId).toBe(base.data.salespersonId);
      expect(w.data.salespersonId).toBe(base.data.salespersonId);
      expect(w.dueAt).toBe("2026-09-30T13:00:00.000Z");
    }
    const before = structuredClone(entries("WORKFLOW"));
    await migrateAssignmentIndex(); expect(entries("WORKFLOW")).toEqual(before);
  });
  it("retries only unprocessed rows and handles unordered or deleted batch results", async () => {
    const original = await lead(); delete record(original.id).assignedSalespersonId;
    const other = row("WORKFLOW", "workflow:a2", { ...original.data, accountId: "a2", salespersonId: "other-owner" }, { accountId: "a2", dueAt: "2026-10-02T13:00:00.000Z" });
    delete other.assignedSalespersonId;
    h.records.set(`comms:${other.id}`, other);
    h.records.set("comms:workflow:deleted", { ...other, id: "workflow:deleted" });
    const read = h.batch.getMockImplementation()!;
    h.batch.mockImplementationOnce(input => {
      h.records.delete("comms:workflow:deleted");
      const result = read(input);
      return { Responses: { comms: result.Responses.comms.filter((item: { id: string }) => item.id !== original.id) },
        UnprocessedKeys: { comms: { Keys: [{ id: original.id }] } } };
    }).mockImplementationOnce(input => {
      expect(record("migration:assignment-index:v1")).toBeUndefined();
      expect(record(other.id).assignedSalespersonId).toBeUndefined();
      return read(input);
    });
    const { migrateAssignmentIndex } = await import("../../amplify/functions/communications/assignmentIndex");
    const migration = migrateAssignmentIndex();
    await vi.runAllTimersAsync(); await migration;
    expect(h.batch.mock.calls.map(([input]) => input.RequestItems.comms.Keys)).toEqual([
      [{ id: original.id }, { id: other.id }, { id: "workflow:deleted" }], [{ id: original.id }],
    ]);
    expect(h.batch.mock.calls.every(([input]) => input.RequestItems.comms.ConsistentRead === true)).toBe(true);
    expect(record(original.id).assignedSalespersonId).toBe(original.data.salespersonId);
    expect(record(other.id)).toMatchObject({ assignedSalespersonId: "other-owner", dueAt: "2026-10-02T13:00:00.000Z" });
    expect(record("workflow:deleted")).toBeUndefined();
    expect(record("migration:assignment-index:v1").data).toMatchObject({ complete: true, processed: 3 });
  });
  it("bounds unprocessed-key retries and resumes the incomplete page on the next run", async () => {
    const original = await lead(); delete record(original.id).assignedSalespersonId;
    const read = h.batch.getMockImplementation()!;
    h.batch.mockImplementation(input => ({ UnprocessedKeys: input.RequestItems }));
    const { migrateAssignmentIndex } = await import("../../amplify/functions/communications/assignmentIndex");
    const failure = expect(migrateAssignmentIndex()).rejects.toThrow("batch read remains incomplete");
    await vi.runAllTimersAsync(); await failure;
    expect(h.batch).toHaveBeenCalledTimes(4);
    expect(record("migration:assignment-index:v1")).toBeUndefined();
    expect(record(original.id).assignedSalespersonId).toBeUndefined();
    h.batch.mockImplementation(read);
    await migrateAssignmentIndex();
    expect(record(original.id).assignedSalespersonId).toBe(original.data.salespersonId);
    expect(record("migration:assignment-index:v1").data).toMatchObject({ complete: true, processed: 1 });
  });
  it("yields without writes or a checkpoint when retrying a batch would exceed the time budget", async () => {
    const original = await lead(); delete record(original.id).assignedSalespersonId;
    h.batch.mockImplementationOnce(input => ({ UnprocessedKeys: input.RequestItems }));
    const { migrateAssignmentIndex } = await import("../../amplify/functions/communications/assignmentIndex");
    await migrateAssignmentIndex({ budgetMs: 20 });
    expect(h.batch).toHaveBeenCalledTimes(1);
    expect(record("migration:assignment-index:v1")).toBeUndefined();
    expect(record(original.id).assignedSalespersonId).toBeUndefined();
    await migrateAssignmentIndex();
    expect(record(original.id).assignedSalespersonId).toBe(original.data.salespersonId);
    expect(record("migration:assignment-index:v1").data).toMatchObject({ complete: true, processed: 1 });
  });
  it("updates the listing index in the same write as assignment changes", async () => {
    const original = await lead();
    expect(original.assignedSalespersonId).toBe(original.data.salespersonId);
    const reassigned = row("WORKFLOW", original.id, { ...original.data, salespersonId: "another" }, { previous: original, accountId: "a1" });
    expect(reassigned.assignedSalespersonId).toBe("another");
    expect(row("WORKFLOW", original.id, { ...original.data, salespersonId: undefined }, { previous: reassigned, accountId: "a1" }).assignedSalespersonId).toBeUndefined();
  });
});

describe("CRM task retirement", () => {
  it("rejects cached task operations for staff and administrators before reading or changing records", async () => {
    const { handler } = await import("../../amplify/functions/communications/handler");
    const { RETIRED_TASK_OPERATIONS } = await import("../../../shared/retiredTaskOperations");
    const before = structuredClone([...h.records.entries()]);
    for (const groups of [[], ["ADMIN"]]) for (const operation of RETIRED_TASK_OPERATIONS) {
      const writes = h.transactions.length; h.reads.length = 0;
      const result = await handler({ arguments: { operation, input: { taskId: "historical-task", accountId: "a1" } }, identity: { sub: "brian", groups } as never });
      expect(result).toMatchObject({ ok: false, error: expect.stringContaining("removed") });
      expect(h.reads).toEqual([]); expect(h.transactions).toHaveLength(writes);
    }
    for (const kind of [undefined, null, "", " ", "TASK", " TASK ", "NOTIFICATION"]) {
      expect(await handler({ arguments: { readOperation: "work", input: { kind } }, identity: { sub: "brian", groups: ["ADMIN"] } as never })).toMatchObject({ ok: false, error: expect.stringContaining("removed") });
    }
    expect([...h.records.entries()]).toEqual(before); expect(h.front).not.toHaveBeenCalled();
  });
  it("blocks direct task writes and task helpers while retaining historical records", async () => {
    await seedLegacyPromise({ id: "historical-task", accountId: "a1", dueAt: NOW, sourceIds: ["comm:original"], custom: true }, "brian");
    const historical = structuredClone(record("historical-task")) as Row<Record<string, unknown>>;
    await expect(makeTask({ accountId: "a1", title: "No new task", kind: "FOLLOW_UP" })).rejects.toThrow("removed");
    await expect(save(row("TASK", "new-task", { status: "OPEN" }))).rejects.toThrow("removed");
    await expect(save(row("NOTIFICATION", "new-notice", { recipient: "brian" }))).rejects.toThrow("removed");
    await expect(save(row("TASK", historical.id, { ...historical.data, status: "COMPLETE" }, { previous: historical }), historical)).rejects.toThrow("removed");
    await expect(retiredSaveTask({ accountId: "a1", title: "Old action", role: "SALESPERSON", kind: "FOLLOW_UP", dueAt: NOW, reason: "test" }, "brian")).rejects.toThrow("removed");
    await expect(completeTask({ id: historical.id, version: 1 }, "brian")).rejects.toThrow("removed");
    await expect(mergeTasks({ accountId: "a1", tasks: [], reason: "old action" }, "brian")).rejects.toThrow("removed");
    expect(record(historical.id)).toEqual(historical);
  });
  it("drains old task and notification schedules without changing their stored business data or sending", async () => {
    await seedLegacyPromise({ id: "historical-task", accountId: "a1", dueAt: NOW, sourceIds: ["original"], escalationAt: NOW, status: "OPEN" }, "brian");
    const notification = { ...record("historical-task"), id: "historical-notice", kind: "NOTIFICATION", data: { recipient: "former-manager", at: NOW, title: "Historical notice" }, workKind: "NOTIFICATION" };
    h.records.set("comms:historical-notice", notification);
    const original = [structuredClone(record("historical-task")), structuredClone(notification)];
    const { dispatchTask } = await import("../../amplify/functions/communications/worker");
    for (const item of original) {
      await dispatchTask(item as never); const first = structuredClone(record(item.id));
      await dispatchTask(item as never);
      expect(record(item.id)).toEqual(first); expect(first.data).toEqual(item.data);
      for (const key of ["workKind", "workAt", "dueGroup", "dueAt"]) expect(first).not.toHaveProperty(key);
    }
    expect(entries("TASK")).toHaveLength(1); expect(entries("NOTIFICATION")).toHaveLength(1);
    expect(h.front).not.toHaveBeenCalled(); expect(h.dialpad).not.toHaveBeenCalled();
  });
  it("makes renewal, reminder, contact-task and census entry points inert", async () => {
    const before = structuredClone([...h.records.entries()]), writes = h.transactions.length; h.reads.length = 0;
    await (await import("../../amplify/functions/renewal-tasks/handler")).handler();
    await (await import("../../amplify/functions/communications/reminders")).migrateReminderSchedules();
    await (await import("../../amplify/functions/communications/contactProgress")).migrateContactProgress();
    await (await import("../../amplify/functions/communications/coverage")).coverageSweep();
    expect(h.reads).toEqual([]); expect(h.transactions).toHaveLength(writes); expect([...h.records.entries()]).toEqual(before);
    expect(h.accountList).not.toHaveBeenCalled(); expect(h.front).not.toHaveBeenCalled();
  });
  it("captures inbound/outbound correspondence and contact evidence without touching historical tasks", async () => {
    await lead(); await seedLegacyPromise({ id: "historical-task", accountId: "a1", dueAt: NOW, sourceIds: ["request"] }, "brian");
    const historical = structuredClone(record("historical-task"));
    await recordInbound(await inbound("request"));
    await recordOutbound(await inbound("sent", "2026-09-08T15:00:00Z", { direction: "OUTBOUND", actorId: "tea_brian" }));
    expect(record("comm:request").data).toMatchObject({ resolved: true, resolvedByCommunicationId: "comm:sent" });
    expect(record("comm:sent").data).toMatchObject({ contactApplied: true, contactAppliedKind: "CONTACT" });
    expect(record(historical.id)).toEqual(historical); expect(entries("TASK")).toHaveLength(1); expect(entries("NOTIFICATION")).toEqual([]);
    expect(entries("OPERATION").some(op => op.data.type === "REOPEN")).toBe(true);
  });
  it("resolves delayed requests only against the correct contact and preserves newer unanswered correspondence", async () => {
    await lead();
    h.records.set("Contact:jane", { accountId: "a1", email: "jane@example.com", phone: "+16175550100" });
    h.records.set("Contact:other", { accountId: "a1", email: "other@example.com", phone: "+16175550200" });
    await recordOutbound(await inbound("sent", "2026-09-08T15:00:00Z", { direction: "OUTBOUND", to: ["jane@example.com"], conversationId: undefined }));
    await recordInbound(await inbound("older", NOW, { from: "+16175550100", provider: "dialpad", channel: "CALL", conversationId: undefined }));
    await recordInbound(await inbound("other", NOW, { from: "other@example.com", conversationId: undefined }));
    await recordInbound(await inbound("newer", "2026-09-08T16:00:00Z", { from: "jane@example.com", conversationId: undefined }));
    expect(record("comm:older").data.resolved).toBe(true);
    expect(record("comm:other").data.resolved).not.toBe(true); expect(record("comm:newer").data.resolved).not.toBe(true);
    expect(entries("TASK")).toEqual([]);
  });
  it("repairs a historical draft's false contact evidence without reviving old tasks", async () => {
    await lead(); await recordInbound(await inbound("request"));
    const draft = await inbound("draft", "2026-09-08T15:00:00Z", { direction: "OUTBOUND", frontDraft: undefined });
    const source = await get<Communication>("comm:request");
    await save(row("COMMUNICATION", source!.id, { ...source!.data, resolved: true, resolvedByCommunicationId: draft.id }, { accountId: "a1", previous: source }), source);
    await seedLegacyPromise({ id: "historical-task", accountId: "a1", status: "COMPLETE", dueAt: NOW, completedByCommunicationId: draft.id }, "brian");
    const history = structuredClone(record("historical-task"));
    await (await import("../../amplify/functions/communications/drafts")).repairMisclassifiedDraft(record(draft.id) as never);
    expect(record(draft.id).data).toMatchObject({ status: "DRAFT", contactApplied: false });
    expect(record("comm:request").data.resolved).toBe(false); expect(record("historical-task")).toEqual(history);
  });
  it("records unsuccessful attempts without marking inbound requests answered or creating a retry", async () => {
    await lead(); await recordInbound(await inbound("request"));
    await recordOutbound(await inbound("attempt", "2026-09-08T15:00:00Z", { direction: "OUTBOUND", provider: "dialpad", channel: "CALL", status: "MISSED", endedAt: "2026-09-08T15:01:00Z" }));
    expect(record("comm:request").data.resolved).not.toBe(true);
    expect(record("comm:attempt").data.contactAppliedKind).toBe("ATTEMPT"); expect(entries("TASK")).toEqual([]);
  });
  it("preserves lead status changes and reopening without requiring a follow-up date", async () => {
    const wf = await lead(); const { setLeadDisposition } = await import("../../amplify/functions/communications/workflow");
    await setLeadDisposition("a1", "LOST", wf.version, "brian");
    const { handler } = await import("../../amplify/functions/communications/handler");
    expect(await handler({ arguments: { operation: "reopenLead", input: { accountId: "a1", version: record(wf.id).version, reason: "Prospect returned" } }, identity: { sub: "brian", groups: [] } as never })).toMatchObject({ ok: true });
    expect(record(wf.id).data.disposition).toBe("ACTIVE"); expect(entries("TASK")).toEqual([]);
  });
  it("continues bounded Front assignment repair from old task phases without editing legacy tasks", async () => {
    const wf = await lead();
    await save(row("ELIGIBILITY", "eligibility:new", { userId: "new", enabled: true, salesperson: true, frontId: "tea_new" }));
    await seedLegacyPromise({ id: "historical-task", accountId: "a1", dueAt: NOW }, "brian"); const history = structuredClone(record("historical-task"));
    for (let i = 0; i < 31; i++) await save(row("LINK", `link:${i}`, { accountId: "a1", conversationId: `cnv_${i}`, routing: "SALESPERSON" }, { accountId: "a1" }));
    await setResponsibilities("a1", "new", wf.version, "admin");
    const { syncResponsibilities } = await import("../../amplify/functions/communications/workflow");
    for (let n = 0; n < 4; n++) for (const job of entries("ROLE_SYNC").filter(j => j.dueAt)) await syncResponsibilities(job as never);
    expect(entries("OPERATION").filter(o => o.data.type === "ASSIGN")).toHaveLength(31);
    expect(entries("OPERATION").every(o => o.data.assigneeId === "tea_new")).toBe(true); expect(record(history.id)).toEqual(history);
  });
  it("ignores retired task warnings for cleanup but still blocks real delivery failures", async () => {
    await lead(); await save(row("HEALTH", "health:worker", { at: NOW, lagging: false }));
    await seedLegacyPromise({ id: "historical-custom-id", accountId: "a1", dueAt: NOW }, "brian");
    await save(row("ISSUE", "issue:historical-custom-id", { sourceId: "historical-custom-id", message: "Old reminder failure" }, { accountId: "a1" }));
    await save(row("ISSUE", "issue:task:gone", { sourceId: "task:gone" }, { accountId: "a1" }));
    expect(await archiveAllowed("a1", "cnv_a")).toBe(true);
    await save(row("ISSUE", "issue:delivery:message", { sourceId: "delivery:message", message: "Actual message failed" }, { accountId: "a1" }));
    expect(await archiveAllowed("a1", "cnv_a")).toBe(false);
  });
  it("ignores terminal legacy reminder uncertainty but preserves ordinary comment uncertainty", async () => {
    await lead(); await save(row("HEALTH", "health:worker", { at: NOW, lagging: false }));
    for (const state of ["UNKNOWN", "FAILED"] as const) {
      await save(row<Operation>("OPERATION", `op:morning-summary:${state}`, { type: "COMMENT", accountId: "a1", state, attempts: 1 }, { accountId: "a1" }));
      await save(row<Operation>("OPERATION", `op:custom-reminder:${state}`, { type: "COMMENT", accountId: "a1", state, attempts: 1, reminder: { taskId: "task:legacy", noticeAt: NOW, recipientId: "brian", escalated: false } }, { accountId: "a1" }));
    }
    await save(row("ISSUE", "issue:op:custom-reminder:UNKNOWN", { sourceId: "op:custom-reminder:UNKNOWN", message: "Historical uncertain reminder" }, { accountId: "a1" }));
    const historical = structuredClone(entries("OPERATION"));
    expect(await archiveAllowed("a1", "cnv_a")).toBe(true);
    const { workPage } = await import("../../amplify/functions/communications/work");
    expect((await workPage({ kind: "OPERATION", actor: "brian" })).items).toEqual([]);
    expect((await workPage({ kind: "ISSUE", actor: "brian" })).items).toEqual([]);
    expect(entries("OPERATION")).toEqual(historical);
    await save(row<Operation>("OPERATION", "op:ordinary-comment", { type: "COMMENT", accountId: "a1", state: "UNKNOWN", attempts: 1 }, { accountId: "a1" }));
    expect(await archiveAllowed("a1", "cnv_a")).toBe(false);
    expect((await workPage({ kind: "OPERATION", actor: "brian" })).items.map(r => r.id)).toEqual(["op:ordinary-comment"]);
  });
  it("activates a fresh integration without retired report settings while retaining provider checks", async () => {
    const setup = await import("../../amplify/functions/communications/setup");
    const checks = vi.spyOn(setup, "activationChecks");
    const { handler } = await import("../../amplify/functions/communications/handler");
    vi.stubEnv("COMMUNICATION_ENV", "main");
    h.c = { ...h.c, paused: true, activatedAt: undefined };
    h.records.delete("comms:team-routing");
    await save(row("CONFIG", "config", h.c));
    const activate = () => handler({ arguments: { operation: "activate", input: { nativeChecksConfirmed: true } }, identity: { sub: "brian", groups: ["ADMIN"] } as never });
    try {
      checks.mockResolvedValue([{ name: "Front company", ok: false, detail: "Wrong company" }]);
      const writes = h.transactions.length;
      expect(await activate()).toMatchObject({ ok: false, error: "Front company: Wrong company" });
      expect(h.transactions).toHaveLength(writes); expect(record("config").data.paused).toBe(true);
      checks.mockResolvedValue([{ name: "Front company", ok: true, detail: "Verified" }]);
      h.reads.length = 0; h.readFailureId = undefined; h.userReads.length = 0; h.queries.length = 0; h.userError = undefined; h.queryError = undefined;
      expect(await activate()).toMatchObject({ ok: true, config: { activatedAt: NOW, paused: false } });
      expect(h.reads).not.toContain("team-routing");
      expect(record("config").data).toMatchObject({ paused: false, activatedAt: NOW });
    } finally { checks.mockRestore(); vi.unstubAllEnvs(); }
  });
  it("suppresses historical task reminders before delivery even when communications are paused", async () => {
    h.c.paused = true; h.c.activatedAt = undefined;
    for (const [id, type, extra] of [
      ["op:morning-summary:a1", "COMMENT", {}],
      ["op:morning-reopen:a1", "REOPEN", {}],
      ["op:reminder-comment:a1", "COMMENT", {}],
      ["op:reopen:notice:a1", "REOPEN", {}],
      ["op:legacy-custom", "COMMENT", { reminderGroup: { day: "2026-09-08", role: "SALESPERSON", recipientId: "brian", anchorTaskId: "task:historical" } }],
    ] as const) {
      const op = await save(row<Operation>("OPERATION", id, { type, accountId: "a1", state: "RETRY_WAIT", attempts: 1, ...extra }, { accountId: "a1", dueAt: NOW }));
      await runOperation(op);
      expect(record(id).data).toMatchObject({ state: "SUPPRESSED", error: expect.stringContaining("removed") });
      expect(record(id).dueAt).toBeUndefined();
    }
    expect(entries("WORKFLOW")).toEqual([]); expect(h.front).not.toHaveBeenCalled(); expect(h.dialpad).not.toHaveBeenCalled();
  });
  it("omits retired task/report issues from account context and paged diagnostics without hiding business warnings", async () => {
    await lead();
    const retiredIds = ["coverage:a1", "incumbent-date:a1", "annual-date:a1", "policy-handoff:a1", "renewal-facts:a1:lead", "expired-risk:lead:a1", "bind-authorization:quote1", "coverage-census", "contact-progress-repair", "report-setup", "report:main:day:brian", "op:morning-summary:a1"];
    for (const id of retiredIds) await save(row("ISSUE", `issue:${id}`, { sourceId: id, message: "Retired warning" }, { accountId: "a1" }));
    for (let i = 0; i < 60; i++) await save(row("ISSUE", `issue:task:${i}`, { sourceId: `task:${i}`, message: "Retired task warning", at: "2026-09-07T14:00:00.000Z" }, { accountId: "a1" }));
    await seedLegacyPromise({ id: "custom-legacy-task", accountId: "a1", dueAt: NOW }, "brian");
    await save(row("ISSUE", "issue:custom-legacy-task", { sourceId: "custom-legacy-task", message: "Retired custom warning" }, { accountId: "a1" }));
    const activeIds = ["renewal-context:a1", "delivery:mail1", "salesperson-ownership"];
    for (const id of activeIds) await save(row("ISSUE", `issue:${id}`, { sourceId: id, message: "Current business warning" }, { accountId: "a1" }));
    const stored = structuredClone(entries("ISSUE"));
    const { handler } = await import("../../amplify/functions/communications/handler");
    const context = await handler({ arguments: { readOperation: "context", input: { accountId: "a1" } }, identity: { sub: "brian", groups: [] } as never });
    expect(context.ok).toBe(true);
    if (!("issues" in context)) throw new Error("Expected an authorized workflow context");
    expect(context.issues?.map(r => r.id).sort()).toEqual(activeIds.map(id => `issue:${id}`).sort());
    const { workPage } = await import("../../amplify/functions/communications/work");
    const page = await workPage({ kind: "ISSUE", actor: "brian" });
    expect(page.items.map(r => r.id).sort()).toEqual(activeIds.map(id => `issue:${id}`).sort());
    expect(page.nextToken).toBeUndefined(); expect(entries("ISSUE")).toEqual(stored);
  });
  it("monitors actual processing without requiring a task census or daily staff delivery", async () => {
    vi.setSystemTime("2026-09-09T15:00:00Z");
    await save(row("HEALTH", "health:worker", { at: new Date().toISOString(), lagging: false }));
    const { handler } = await import("../../amplify/functions/communications/monitor");
    await expect(handler()).resolves.toEqual({ errors: [] });
    expect(record("health:monitor").data.errors).toEqual([]); expect(h.reads).not.toContain("coverage:census"); expect(h.reads).not.toContain("health:reports");
    record("health:worker").data.lagging = true;
    await expect(handler()).rejects.toThrow("Communication processing");
  });
});


describe("batched issue-source visibility", () => {
  const sourceBatches = () => h.batch.mock.calls.map(([input]) => input.RequestItems.comms);
  it("deduplicates sources within each diagnostics page and preserves pagination", async () => {
    await save(row("COMMUNICATION", "shared-source", { status: "FAILED" }));
    for (let i = 0; i < 60; i++) await save(row("ISSUE", `issue:delivery-${i}`, { sourceId: "shared-source" }, { accountId: "a1" }));
    h.reads.length = 0; h.readFailureId = undefined; h.userReads.length = 0; h.queries.length = 0; h.userError = undefined; h.queryError = undefined; h.batch.mockClear();
    const { workPage } = await import("../../amplify/functions/communications/work");
    const first = await workPage({ kind: "ISSUE", actor: "brian" });
    expect(first.items).toHaveLength(50); expect(first.nextToken).toBeTruthy();
    const second = await workPage({ kind: "ISSUE", actor: "brian", nextToken: first.nextToken });
    expect(second.items).toHaveLength(10); expect(second.nextToken).toBeUndefined();
    expect(new Set([...first.items, ...second.items].map(r => r.id)).size).toBe(60);
    expect(sourceBatches().map(batch => batch.Keys)).toEqual([[{ id: "shared-source" }], [{ id: "shared-source" }]]);
    expect(sourceBatches().every(batch => batch.ConsistentRead === true)).toBe(true);
    expect(h.reads).not.toContain("shared-source");
  });
  it.each(["context", "archive"])("chunks more than 100 unique sources for account %s without individual reads", async view => {
    await lead(); await save(row("HEALTH", "health:worker", { at: NOW, lagging: false }));
    const ids = Array.from({ length: 125 }, (_, i) => `historical-source-${i}`);
    for (const id of ids) {
      await seedLegacyPromise({ id, accountId: "a1", dueAt: NOW }, "brian");
      await save(row("ISSUE", `issue:${id}`, { sourceId: id }, { accountId: "a1" }));
    }
    await save(row("ISSUE", "issue:duplicate", { sourceId: ids[0] }, { accountId: "a1" }));
    await save(row("ISSUE", "issue:resolved", { sourceId: "unneeded-resolved", resolved: true }, { accountId: "a1" }));
    await save(row("ISSUE", "issue:task:retired", { sourceId: "unneeded-retired" }, { accountId: "a1" }));
    h.reads.length = 0; h.readFailureId = undefined; h.userReads.length = 0; h.queries.length = 0; h.userError = undefined; h.queryError = undefined; h.batch.mockClear();
    if (view === "archive") expect(await archiveAllowed("a1", "cnv_a")).toBe(true);
    else {
      const { handler } = await import("../../amplify/functions/communications/handler");
      const context = await handler({ arguments: { readOperation: "context", input: { accountId: "a1" } }, identity: { sub: "brian", groups: [] } as never });
      expect(context).toMatchObject({ ok: true, issues: [] });
    }
    expect(sourceBatches().map(batch => batch.Keys.length)).toEqual([100, 25]);
    expect(new Set(sourceBatches().flatMap(batch => batch.Keys.map((key: { id: string }) => key.id)))).toEqual(new Set(ids));
    expect(sourceBatches().every(batch => batch.ConsistentRead === true)).toBe(true);
    expect(h.reads.some(id => ids.includes(id) || id.startsWith("unneeded-"))).toBe(false);
  });
  it("keeps missing sources and real delivery warnings visible without aliasing absent IDs", async () => {
    const { currentCommunicationIssues } = await import("../../amplify/functions/communications/retiredTasks");
    const { batchGet } = await import("../../amplify/functions/communications/store");
    for (const [id, kind, data] of [
      ["undefined", "TASK", {}], ["notice", "NOTIFICATION", {}], ["edition", "REPORT_EDITION", {}],
      ["old-operation", "OPERATION", { type: "COMMENT", reminder: { taskId: "old" } }],
      ["real-operation", "OPERATION", { type: "COMMENT", state: "UNKNOWN" }],
      ["real-message", "COMMUNICATION", { status: "FAILED" }],
    ] as const) h.records.set(`comms:${id}`, row(kind, id, data));
    const sources = [undefined, null, 7, "", "missing", "undefined", "notice", "edition", "old-operation", "real-operation", "real-message"];
    const items = sources.map((sourceId, i) => ({ id: `issue:source-${i}`, data: { sourceId } }));
    expect(await currentCommunicationIssues(items, batchGet)).toEqual([true, true, true, true, true, false, false, false, false, true, true]);
    expect(sourceBatches().map(batch => batch.Keys.length)).toEqual([7]);
    h.batch.mockClear();
    expect(await currentCommunicationIssues([{ id: "issue:task:old", data: { sourceId: "old" } }, { id: "issue:resolved", data: { resolved: true, sourceId: "source" } }], batchGet)).toEqual([false, false]);
    expect(h.batch).not.toHaveBeenCalled();
  });
  it("retries unprocessed sources before deciding which warnings to show", async () => {
    const { workPage } = await import("../../amplify/functions/communications/work");
    await seedLegacyPromise({ id: "historical-source", accountId: "a1", dueAt: NOW }, "brian");
    await save(row("ISSUE", "issue:custom", { sourceId: "historical-source" }, { accountId: "a1" }));
    h.batch.mockImplementationOnce(input => ({ UnprocessedKeys: input.RequestItems }));
    const assertion = expect(workPage({ kind: "ISSUE", actor: "brian" })).resolves.toMatchObject({ items: [], nextToken: undefined });
    await vi.runAllTimersAsync(); await assertion;
    expect(sourceBatches().map(batch => batch.Keys)).toEqual([[{ id: "historical-source" }], [{ id: "historical-source" }]]);
    expect(sourceBatches().every(batch => batch.ConsistentRead === true)).toBe(true);
  });
  it.each(["outage", "incomplete"])("does not authorize archive when a source batch is %s", async failure => {
    await lead(); await save(row("HEALTH", "health:worker", { at: NOW, lagging: false }));
    await save(row("ISSUE", "issue:delivery", { sourceId: "uncertain-delivery" }, { accountId: "a1" }));
    if (failure === "outage") h.batch.mockRejectedValue(new Error("Database unavailable"));
    else h.batch.mockImplementation(input => ({ UnprocessedKeys: input.RequestItems }));
    const assertion = expect(archiveAllowed("a1", "cnv_a")).rejects.toThrow(failure === "outage" ? "Database unavailable" : "batch read remains incomplete");
    await vi.runAllTimersAsync(); await assertion;
    expect(h.front).not.toHaveBeenCalled();
    expect(sourceBatches()).toHaveLength(failure === "outage" ? 1 : 4);
  });
});

describe('destination inherited communications remain review-only', () => {
  const cutoff = '2026-09-08T13:59:00.000Z';
  beforeEach(() => {
    for (const [key,value] of Object.entries({ HOA_MIGRATION_APP_ID:'d1nuh9rw1hcuxo', HOA_MIGRATION_PENDING_ACCOUNT:'917680434255', AWS_REGION:'us-east-1', HOA_MIGRATION_BRANCH:'codex-hoa-account-migration', AWS_LAMBDA_FUNCTION_NAME:'amplify-d1nuh9rw1hcuxo-main-branch-worker', HOA_MIGRATION_PREVIEW:'false', HOA_MIGRATION_WORKERS_ENABLED:'true', HOA_MIGRATION_PENDING_CUTOFF:cutoff })) vi.stubEnv(key,value);
  });
  afterEach(() => vi.unstubAllEnvs());
  function inherited<T extends {id:string}>(r:T) { const old={...r,createdAt:cutoff,updatedAt:NOW};h.records.set('comms:'+r.id,structuredClone(old));return old; }
  it('drains a new unsupported Front receipt without provider access and recovers worker health on the next tick', async () => {
    h.c.paused = true;
    const payload = { type: 'conversation_merged', payload: {} };
    const event = await save(row('EVENT', 'event:front-control', { provider: 'front' as const, payload, attempts: 0 }, { dueAt: NOW }));
    vi.setSystemTime(Date.parse(NOW) + 600_000);
    const { handler } = await import('../../amplify/functions/communications/worker');
    expect(await handler()).toMatchObject({ handled: 1, failed: 0 });
    expect(record(event.id)).toMatchObject({ createdAt: event.createdAt, data: { payload, processedAt: new Date().toISOString(), attempts: 0 } });
    for (const field of ['dueAt', 'dueGroup', 'workKind', 'workAt']) expect(record(event.id)[field]).toBeUndefined();
    // This run saw the overdue receipt; the following run verifies recovery.
    expect(record('health:worker').data.lagging).toBe(true);
    await handler();
    expect(record('health:worker').data.lagging).toBe(false);
    expect(h.front).not.toHaveBeenCalled(); expect(h.dialpad).not.toHaveBeenCalled();
    expect(permittedConversation).not.toHaveBeenCalled(); expect(entries('COMMUNICATION')).toHaveLength(0);
  });
  it.each(['inbound_received', 'outbound_sent', 'assign'])('keeps a new supported %s receipt without provider provenance held and unhealthy', async type => {
    h.c.paused = true;
    const event = await save(row('EVENT', `event:front-held-${type}`, { provider: 'front' as const,
      payload: { type, payload: { conversation: { id: 'cnv_a' }, target: { data: { id: 'msg_a' } } } }, attempts: 0 }, { dueAt: NOW }));
    const before = structuredClone(event);
    vi.setSystemTime(Date.parse(NOW) + 600_000);
    const { handler } = await import('../../amplify/functions/communications/worker');
    await handler();
    expect(record(event.id)).toEqual(before);
    expect(record('health:worker').data.lagging).toBe(true);
    expect(h.front).not.toHaveBeenCalled(); expect(h.dialpad).not.toHaveBeenCalled();
    expect(permittedConversation).not.toHaveBeenCalled(); expect(entries('COMMUNICATION')).toHaveLength(0);
  });
  it('keeps inherited unsupported Front control receipts unchanged', async () => {
    const event = inherited(await save(row('EVENT', 'event:front-inherited-control', {
      provider: 'front' as const, payload: { type: 'conversation_merged', payload: {} }, attempts: 0 }, { dueAt: NOW })));
    h.transactions.length = 0;
    await processEvent(event);
    expect(record(event.id)).toEqual(event); expect(h.transactions).toHaveLength(0);
    expect(h.front).not.toHaveBeenCalled(); expect(h.dialpad).not.toHaveBeenCalled();
    expect(permittedConversation).not.toHaveBeenCalled(); expect(entries('COMMUNICATION')).toHaveLength(0);
  });
  it('resumes beyond held pages after the time budget without changing any held record', async () => {
    h.c.paused = true;
    const held = Array.from({length:120}, (_,i) => inherited(row('TRIAGE', `held:${String(i).padStart(3,'0')}`, { preserved: i }, {dueAt:NOW})));
    const fresh = await save(row('TRIAGE','fresh:after-held',{ fresh: true },{dueAt:NOW}));
    h.dueQueryDelayMs=25_000;
    const {handler}=await import('../../amplify/functions/communications/worker');
    expect((await handler() as {handled:number}).handled).toBe(0);
    const progress=entries('QUEUE_CURSOR')[0];
    h.queries.length=0;
    expect((await handler() as {handled:number}).handled).toBe(1);
    expect(progress.data.nextToken).toBeTruthy();
    expect(h.queries.find(q=>q.IndexName==='due').ExclusiveStartKey.id).toBe('held:089');
    expect(h.queries.find(q=>q.IndexName==='due').ExpressionAttributeValues[':now']).toBe(NOW);
    expect(record(fresh.id).dueAt).toBeUndefined(); expect(record('issue:'+fresh.id)).toBeTruthy();
    for(const r of held)expect(record(r.id)).toEqual(r);
    expect(h.front).not.toHaveBeenCalled(); expect(h.dialpad).not.toHaveBeenCalled();
  });
  it('does not let an overlapping tick overwrite another cursor checkpoint', async () => {
    const {openQueueCursor,saveQueueCursor}=await import('../../amplify/functions/communications/queueCursor');
    const first=await openQueueCursor('test',NOW), concurrent=await openQueueCursor('test',NOW);
    await saveQueueCursor(first,'page-one');
    await expect(saveQueueCursor(concurrent,'stale-page')).rejects.toThrow('Conflict');
    expect((await openQueueCursor('test',new Date(Date.parse(NOW)+60_000).toISOString()))).toMatchObject({nextToken:'page-one',through:NOW});
  });
  it('retains a fixed sweep window with seen first-page IDs and bounds that checkpoint', async () => {
    const {openQueueCursor,saveQueueCursor}=await import('../../amplify/functions/communications/queueCursor');
    const first=await openQueueCursor('seen-test',NOW);
    await saveQueueCursor(first,undefined,['ocr-pending']);
    const resumed=await openQueueCursor('seen-test',new Date(Date.parse(NOW)+60_000).toISOString());
    expect(resumed).toMatchObject({nextToken:undefined,through:NOW,seenIds:['ocr-pending']});
    const writes=h.transactions.length;
    await expect(saveQueueCursor(resumed,undefined,Array.from({length:101},(_,i)=>`row-${i}`))).rejects.toThrow('bound');
    await expect(saveQueueCursor(resumed,undefined,['duplicate','duplicate'])).rejects.toThrow('bound');
    expect(h.transactions).toHaveLength(writes);
    await saveQueueCursor(resumed);
    const nextNow=new Date(Date.parse(NOW)+120_000).toISOString();
    expect(await openQueueCursor('seen-test',nextNow)).toMatchObject({through:nextNow,seenIds:[]});
  });
  it('retries a partially processed page instead of advancing past untouched fresh work', async () => {
    h.c.paused=true;
    const fresh=await Promise.all(Array.from({length:31},(_,i)=>save(row('TRIAGE',`fresh:${i}`,{}, {dueAt:NOW}))));
    const slowFirstWrite=()=>{
      if(h.queries.some(q=>q.IndexName==='due'))vi.setSystemTime(new Date(Date.now()+76_000));
      else h.beforeWrite=slowFirstWrite;
    };
    h.beforeWrite=slowFirstWrite;
    const {handler}=await import('../../amplify/functions/communications/worker');
    expect((await handler() as {handled:number}).handled).toBe(1);
    expect(entries('QUEUE_CURSOR')[0].data.nextToken).toBeUndefined();
    expect((await handler() as {handled:number}).handled).toBe(30);
    for(const r of fresh)expect(record(r.id).dueAt).toBeUndefined();
  });
  it('rejects a cursor with inherited provenance instead of rewriting it', async () => {
    const {openQueueCursor,saveQueueCursor}=await import('../../amplify/functions/communications/queueCursor');
    const cursor=await openQueueCursor('test-held',NOW);const saved=await saveQueueCursor(cursor,'page-one');
    const old=inherited(saved);h.transactions.length=0;
    await expect(openQueueCursor('test-held',NOW)).rejects.toThrow('unreviewed migration provenance');
    expect(record(old.id)).toEqual(old);expect(h.transactions).toHaveLength(0);
  });
  it.each(['READY','RETRY_WAIT','ACCEPTED','UNKNOWN','LEASED'] as const)('does not mutate or send an inherited %s operation through direct dispatch', async state => {
    await lead();const op=inherited(await save(row<Operation>('OPERATION','op:old',{type:'COMMENT',state,accountId:'a1',attempts:1,uid:'existing-uid',text:'Preserved'},{accountId:'a1',dueAt:NOW})));const before=structuredClone(op);h.front.mockClear();h.transactions.length=0;
    await runOperation(op);expect(record(op.id)).toEqual(before);expect(h.transactions).toHaveLength(0);expect(h.front).not.toHaveBeenCalled();
  });
  it('holds old EVENT/TASK/TRIAGE and operations in the scheduled sweep', async () => {
    await lead();h.c.paused=true;
    const snapshots=['EVENT','TASK','TRIAGE','OPERATION'].map(kind=>inherited({...row(kind,'held:'+kind,{type:'COMMENT',state:'RETRY_WAIT',accountId:'a1',provider:'front',payload:{},attempts:0},{dueAt:NOW}),dueAt:NOW,dueGroup:'DUE'}));
    const worker=await import('../../amplify/functions/communications/worker');await worker.handler();
    for(const old of snapshots)expect(record(old.id)).toEqual(old);
    expect(h.front.mock.calls.filter(c=>c[1]==='POST'||c[1]==='PATCH')).toHaveLength(0);
    expect(h.queries.find(q=>q.IndexName==='due').KeyConditionExpression).toContain('BETWEEN');
  });
  it('does not let direct old events or newly captured old provider messages create actions', async () => {
    const event=inherited(await save(row('EVENT','event:old',{provider:'front' as const,payload:{type:'inbound_received'},attempts:0},{dueAt:NOW})));h.transactions.length=0;h.front.mockClear();
    await processEvent(event);await ingestFrontMessage({id:'msg_old',created_at:Date.parse(cutoff)/1000,is_inbound:true,text:'Old'},'cnv_a');
    await dialpadEvent({call_id:'1',date_started:Date.parse(cutoff),direction:'inbound'});
    expect(h.transactions).toHaveLength(0);expect(h.front).not.toHaveBeenCalled();expect(record(event.id)).toEqual(event);
  });
  it('leaves inherited backfill jobs and inherited event receipts untouched', async () => {
    const {backfillConversation}=await import('../../amplify/functions/communications/events');const old=inherited(await save(row('CONVERSATION_BACKFILL','history:old',{conversationId:'cnv_a'},{dueAt:NOW})));h.front.mockClear();await backfillConversation(old);expect(h.front).not.toHaveBeenCalled();expect(record(old.id)).toEqual(old);
    const fresh=await save(row('CONVERSATION_BACKFILL','history:new',{conversationId:'cnv_a'},{dueAt:NOW}));const message={id:'msg_new',created_at:Date.parse(NOW)/1000,is_inbound:true,text:'New'};const event=inherited(await save(row('EVENT','front-history:cnv_a:msg_new:0:draft-v2:sent',{provider:'front',payload:{},snapshot:{message,conversationId:'cnv_a'},attempts:0},{dueAt:NOW})));h.front.mockResolvedValue({_results:[message]});await backfillConversation(fresh);expect(record(event.id)).toEqual(event);expect(entries('COMMUNICATION')).toHaveLength(0);
  });
  it('allows fresh operations and requires explicit reviewed retry for an old one', async () => {
    await lead();h.front.mockResolvedValue({id:'comment_new'});const fresh=await enqueueOperation('op:new',{type:'COMMENT',accountId:'a1',text:'New deliberate comment'});await runOperation(fresh);expect(record(fresh.id).data.state).toBe('CONFIRMED');
    const old=inherited(await save(row<Operation>('OPERATION','op:review',{type:'COMMENT',state:'UNKNOWN',accountId:'a1',attempts:1,text:'Held'},{accountId:'a1'})));const {reviewOperation}=await import('../../amplify/functions/communications/review');await expect(reviewOperation({id:old.id,version:old.version,action:'retry',reason:'Reviewed'},'owner')).rejects.toThrow('confirm');
    await reviewOperation({id:old.id,version:old.version,action:'retry',reason:'Confirmed no send',verifiedNotSent:true},'owner');expect(record(old.id).data.migrationReview).toMatchObject({cutoff,actor:'owner',action:'retry',sourceVersion:old.version});await runOperation(record(old.id) as any);expect(record(old.id).data.state).toBe('CONFIRMED');
  });
});

it("sends the frozen California body without re-appending the non-California Front signature", async () => {
  await lead();
  const op = await enqueueOperation("op:ai:reply:california", { type: "EMAIL", accountId: "a1", producerId: "brian", producerName: "Brian Cole",
    emailIdentity: emailIdentity(), recipient: "prospect@example.com", customerEmailState: "CA",
    text: "Thanks,\nBrian Cole\nCondo Insurance Agency\nHOA Insurance Agency LLC does business in California as Condo Insurance Agency.",
    html: "<p>Brian Cole<br>Condo Insurance Agency</p>" });
  h.front.mockImplementation(async (_path, method) => method === "POST" ? { message_uid: "uid_ca" } : { _results: [] });
  await runOperation(op);
  const body = h.front.mock.calls.find(([, method]) => method === "POST")?.[2];
  expect(body).toMatchObject({ channel_id: "cha_brian", author_id: "tea_brian",
    sender_name: "Brian Cole | Condo Insurance Agency", should_add_default_signature: false, text: op.data.text });
  expect(body).not.toHaveProperty("signature_id");
  expect(record(op.id).data.state).toBe("ACCEPTED");
});

describe('salesperson access settings', () => {
  const policy = { visibility: 'LEADS', level: 'COLLABORATE', send: false, invoice: true, bind: false };
  const owner = { sub:'admin', groups:['ADMIN','PRODUCER'] } as never;
  it.each(['HOA_MIGRATION_PREVIEW','HOA_MIGRATION_BUSINESS_HELD'])('keeps permission reads available under %s', async flag => {
    const {handler} = await import('../../amplify/functions/communications/handler');
    const previous = process.env[flag];
    process.env[flag] = 'true';
    try {
      expect(await handler({identity:owner, arguments:{readOperation:'accountPermissions',input:{accountId:'a1'}}})).toMatchObject({ok:true,assigned:true});
      expect(await handler({identity:owner, arguments:{readOperation:'salespersonAccessSettings'}})).toMatchObject({ok:true,version:0});
      expect(await handler({identity:owner, arguments:{operation:'saveSalespersonAccessSettings',input:{version:0,policy}}})).toMatchObject({ok:false});
    } finally { if (previous === undefined) delete process.env[flag]; else process.env[flag] = previous; }
  });
  it('starts restrictive, records the administrator and history, and rejects stale saves', async () => {
    const {handler} = await import('../../amplify/functions/communications/handler');
    expect(await handler({identity:owner, arguments:{readOperation:'salespersonAccessSettings'}})).toMatchObject({ok:true,version:0,policy:{visibility:'ASSIGNED',level:'READ',send:false,invoice:false,bind:false}});
    expect(await handler({identity:owner, arguments:{operation:'saveSalespersonAccessSettings',input:{version:0,policy}}})).toMatchObject({ok:true,version:1,policy,updatedBy:'admin'});
    expect([...h.records.values()].filter(row=>row.kind==='ACCESS_SETTINGS_AUDIT')).toHaveLength(1);
    expect(await handler({identity:owner, arguments:{operation:'saveSalespersonAccessSettings',input:{version:0,policy}}})).toMatchObject({ok:false,error:expect.stringContaining('settings changed')});
    expect(await handler({identity:owner, arguments:{readOperation:'salespersonAccessSettings'}})).toMatchObject({ok:true,version:1,policy});
  });
  it('rejects writes from the Producer view even for an administrator and rejects malformed policy', async () => {
    const {handler} = await import('../../amplify/functions/communications/handler');
    expect(await handler({identity:owner,request:{headers:{'x-crm-role':'PRODUCER'}},arguments:{operation:'saveSalespersonAccessSettings',input:{version:0,policy}}})).toMatchObject({ok:false});
    expect(await handler({identity:owner,arguments:{operation:'saveSalespersonAccessSettings',input:{version:0,policy:{...policy,bind:'true'}}}})).toMatchObject({ok:false});
    expect([...h.records.values()].filter(row=>row.kind==='ACCESS_SETTINGS')).toHaveLength(0);
  });
});

describe('lead status during migration holds', () => {
  it.each(['HOA_MIGRATION_PREVIEW', 'HOA_MIGRATION_BUSINESS_HELD'])('allows status reads but no status writes under %s', async flag => {
    const original = await lead();
    const workflow = await save(row('WORKFLOW', original.id, { ...original.data, leadProgress: 'SUBMITTED' }, { accountId: 'a1', previous: original }), original);
    const snooze = await save(row('LEAD_SNOOZE', 'lead-snooze:a1', { accountId: 'a1', followUpOn: '2027-02-01', updatedBy: 'brian' }, { accountId: 'a1' }));
    const { handler } = await import('../../amplify/functions/communications/handler');
    const identity = { sub: 'brian', groups: ['PRODUCER'] } as never;
    const before = structuredClone([...h.records.entries()]);
    const transactions = h.transactions.length;
    const previous = process.env[flag];
    process.env[flag] = 'true';
    try {
      const result = await handler({ identity, arguments: { readOperation: 'leadProgress', input: { accountId: 'a1' } } });
      expect(result).toMatchObject({ ok: true, workflow: { accountId: 'a1', leadProgress: 'SUBMITTED', version: workflow.version }, snooze: { version: snooze.version, followUpOn: '2027-02-01' } });
      for (const transport of ['operation', 'readOperation']) {
        expect(await handler({ identity, arguments: { [transport]: 'saveLeadProgress', input: { accountId: 'a1', leadProgress: 'CONTACTED', version: workflow.version } } })).toMatchObject({ ok: false, error: expect.stringContaining('disabled in this migration preview') });
      }
      expect(h.transactions).toHaveLength(transactions);
      expect([...h.records.entries()]).toEqual(before);
      expect(h.front).not.toHaveBeenCalled();
      expect(h.dialpad).not.toHaveBeenCalled();
    } finally {
      if (previous === undefined) delete process.env[flag]; else process.env[flag] = previous;
    }
  });
});
