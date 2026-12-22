import { emptyCommercialPlan } from '../../../shared/quotePackages';
import { emptyLeadSnooze } from '../../../shared/leadSnooze';
import { parseSavedAccountViews } from '../../../shared/accountViews';
import { liveUpdates } from '../../src/lib/liveUpdates';
import type { Account } from '../../src/features/duplicates/model';
import { admin, directory, findAccount, persist, team, toAccount, updateAccount, user } from './service';

type Row = Record<string, any>;
export async function unavailable(): Promise<never> {
  throw new Error('This action is disconnected in the local CRM.');
}
const contact = (a: Account) => ({
  id: 'primary-' + a.id,
  accountId: a.id,
  name: a.contactName,
  email: a.contactEmail || null,
  phone: a.contactPhone || null,
  isPrimary: true,
  type: a.attributes?.contactType || null,
});
const hasContact = (a: Account) => !!(a.contactName || a.contactEmail || a.contactPhone);

async function rows(name: string, args: Row = {}) {
  if (name === 'Account') return (await directory()).map(toAccount);
  if (name === 'Contact') {
    const id = args.accountId ?? args.filter?.accountId?.eq;
    return (await directory()).filter((a) => (!id || id === a.id) && hasContact(a)).map(contact);
  }
  return [];
}
function model(name: string) {
  const read = async (args: Row) => ({ data: await rows(name, args), nextToken: null });
  const methods: Row = {
    list: read,
    get: async ({ id }: Row) => ({ data: (await rows(name)).find((row) => row.id === id) ?? null }),
    create: unavailable,
    update: unavailable,
    delete: unavailable,
  };
  if (name === 'Account') methods.update = async (input: Row) => ({ data: await updateAccount(input) });
  if (name === 'Contact')
    methods.create = async (input: Row) => {
      // New Lead saved its primary contact atomically with the reviewed input.
      const a = await findAccount(input.accountId);
      if (
        input.isPrimary &&
        hasContact(a) &&
        a.contactName === input.name &&
        a.contactEmail === (input.email ?? '') &&
        a.contactPhone === (input.phone ?? '')
      )
        return { data: contact(a) };
      return unavailable();
    };
  if (name === 'AgencySettings')
    for (const action of ['onCreate', 'onUpdate', 'onDelete'])
      methods[action] = () => ({ subscribe: () => ({ unsubscribe() {} }) });
  return new Proxy(methods, {
    get: (target, key: string) => target[key] ?? (key.startsWith('list') ? read : undefined),
  });
}
const models = new Proxy<Record<string, Row>>(
  {},
  { get: (target, key: string) => target[key] ?? (target[key] = model(key)) },
);
export const client = {
  models,
  queries: new Proxy<Row>(
    { honeycombSubmissionSettings: async () => ({ data: { enabled: false, environment: 'disabled' } }) },
    { get: (target, key: string) => target[key] ?? unavailable },
  ),
  mutations: new Proxy({}, { get: () => unavailable }),
};

function entry(account: Account) {
  const accountId = account.id;
  return {
    accountId,
    plan: emptyCommercialPlan(accountId),
    salespersonId: team.find((t) => t.name === account.producer)?.userId,
    workflowVersion: 1,
    disposition: 'ACTIVE',
    leadProgress: account.stage === 'CLIENT' ? 'BOUND' : 'NEW',
    snooze: emptyLeadSnooze(accountId),
  };
}
export async function communicationRequest(operation: string, input: Row = {}) {
  const roster = { team, actorId: user };
  if (operation === 'team') return roster;
  if (operation === 'createLead') {
    if (!input.duplicateCheck || input.duplicateCheck.draft.id)
      throw new Error('Review the new lead before saving.');
    const id = await persist(input.duplicateCheck, input.requestId, 'New lead');
    liveUpdates.invalidate();
    return { id };
  }
  if (operation === 'commercialTable') {
    return { items: (await directory()).filter((a) => input.accountIds.includes(a.id)).map(entry) };
  }
  if (operation === 'accountViews' || operation === 'saveAccountViews') {
    const key = 'duplicate-crm:views:' + user + ':' + input.stage;
    const current = JSON.parse(localStorage.getItem(key) ?? '{"views":[],"version":0}');
    if (operation === 'accountViews') return current;
    if (current.version !== input.version) throw new Error('Refresh saved views before continuing.');
    const next = {
      views: parseSavedAccountViews(input.views, input.stage, admin),
      version: current.version + 1,
    };
    localStorage.setItem(key, JSON.stringify(next));
    return next;
  }
  if (
    [
      'relationshipProfiles',
      'relationshipSearch',
      'relationshipPortfolio',
      'relationshipAffiliations',
    ].includes(operation)
  )
    return { items: [] };
  if (!input.accountId) return unavailable();
  const a = await findAccount(input.accountId);
  const item = entry(a),
    accountId = a.id;
  switch (operation) {
    case 'accountPermissions':
      return {
        assigned: true,
        level: 'OWN',
        edit: true,
        collaborate: false,
        send: false,
        invoice: false,
        bind: false,
      };
    case 'leadProgress':
    case 'context':
      return {
        ...roster,
        workflow: { ...item, version: 1, name: a.name, updatedAt: toAccount(a).updatedAt },
        snooze: item.snooze,
        tasks: [],
        communications: [],
        issues: [],
      };
    case 'commercial':
      return { plan: item.plan, quotes: [], policies: [] };
    case 'carrierWork':
      return { work: { accountId, entries: [], version: 0 }, losses: [] };
    case 'relationshipContext':
      return { relationships: [], version: 0 };
    case 'documentUploadLink':
      return { version: 0, portal: null };
    default:
      return unavailable();
  }
}
export const getUrl = unavailable;
export const uploadData = () => ({ result: unavailable() });
export const downloadData = () => ({ result: unavailable() });
export const remove = unavailable;
export const list = async () => ({ items: [] });
