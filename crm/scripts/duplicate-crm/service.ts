import { accountPropertyType } from '../../../shared/propertyType';
import { isLeadSource } from '../../../shared/leadSource';
import type { Role } from '../../src/lib/auth';
import {
  attributes,
  blank,
  keys,
  people,
  type Account,
  type Call,
  type Check,
  type Request,
  type Result,
  type User,
} from '../../src/features/duplicates/model';

export const roleKey = 'duplicate-crm:role';
export const privateMode =
  typeof document !== 'undefined' && !!document.querySelector('meta[name="private-crm"]');
if (privateMode) people.owner.name = 'Local reviewer';
const saved = typeof window === 'undefined' ? '' : (localStorage.getItem(roleKey) ?? '');
export const user: User = !privateMode && Object.hasOwn(people, saved) ? (saved as User) : 'owner';
export const role = user.toUpperCase() as Role;
export const admin = user === 'owner' || user === 'admin';
export const team = Object.entries(people).map(([userId, person]) => ({
  userId,
  name: person.name,
  salesperson: true,
  enabled: true,
  available: admin || user === userId,
}));
export const changedEvent = 'duplicate-crm:changed';

export const privateRequest = async <T>(request: Request | { op: 'analysis' }): Promise<T> => {
  const response = await fetch(privateMode ? '/api/private-crm/review' : '/api/review', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Preview-User': user },
    body: JSON.stringify(request),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Unable to check duplicates. Try again.');
  if (
    typeof window !== 'undefined' &&
    !['check', 'summary', 'directory', 'analysis', 'audit'].includes(request.op)
  )
    window.dispatchEvent(new Event(changedEvent));
  return result as T;
};
export const directory = () => call<Account[]>({ op: 'directory' });
export async function findAccount(id: string) {
  const account = (await directory()).find((a) => a.id === id);
  if (!account) throw new Error('This local account is unavailable.');
  return account;
}

type Fields = Record<string, unknown>;
export function buildDraft(base: Account | undefined, values: Fields, salesperson?: string): Account {
  const draft = { ...(base ?? blank()) };
  for (const key of keys) if (key in values) draft[key] = String(values[key] ?? '').trim();
  const extra = { ...base?.attributes };
  for (const key of attributes) {
    if (!(key in values)) continue;
    const v = values[key];
    if (typeof v === 'string' || typeof v === 'boolean' || typeof v === 'number' || v === null)
      extra[key] = v === '' ? null : v;
  }
  draft.attributes = extra;
  if (!base) {
    draft.type = (values.type ?? 'ASSOCIATION') as Account['type'];
    draft.source = String(values.leadSource ?? '');
    draft.producer = team.find((t) => t.userId === salesperson)?.name ?? people[user].name;
    if (!draft.contactName && (draft.contactEmail || draft.contactPhone)) draft.contactName = draft.name;
  } else if ('legalEntityType' in values && !('legalName' in values)) {
    // The Overview form edits one name, which maps to two account columns.
    if (draft.name === (base.legalName || base.name)) draft.name = base.name;
    else draft.legalName = draft.name;
  }
  return draft;
}
export const call: Call = privateRequest;
const seeded = privateMode ? null : '2026-12-01T12:00:00.000Z';
export function toAccount(a: Account) {
  const { attributes: extra = {}, source } = a;
  const legacy: Record<string, string> = {
    Website: 'ORGANIC_WEBSITE',
    'website-quote': 'ORGANIC_WEBSITE',
    'website-contact': 'ORGANIC_WEBSITE',
    Phone: 'PHONE',
    'Property manager': 'PROPERTY_MANAGER',
    Email: 'EMAIL',
  };
  return {
    ...extra,
    id: a.id,
    name: a.name,
    stage: a.stage,
    type: a.type,
    legalName: a.legalName || null,
    fein: a.fein || null,
    address: a.address || null,
    city: a.city || null,
    state: a.state || null,
    zip: a.zip || null,
    unitCount: a.unitCount ? Number(a.unitCount) : null,
    totalInsuredValue: a.totalInsuredValue ? Number(a.totalInsuredValue) : null,
    currentAgent: a.currentAgent || null,
    currentPolicyExpiration: a.currentPolicyExpiration || null,
    notes: a.notes || null,
    leadSource: isLeadSource(source) ? source : (legacy[source] ?? null),
    source: source === 'Website' ? 'website-quote' : source.startsWith('website-') ? source : null,
    propertyType: accountPropertyType({ type: a.type, propertyType: extra.propertyType }),
    createdAt: a.createdAt ?? seeded,
    updatedAt: a.updatedAt ?? seeded,
    duplicateVersion: a.version,
  };
}
export type Pending = {
  draft: Account;
  check: Check;
  session: string;
  message?: string;
  resolve: (allow: boolean) => void;
};
let gate: ((pending: Pending) => void) | undefined;
export function attachGate(show: (pending: Pending) => void) {
  let active: Pending | undefined;
  gate = (pending) => {
    if (active) {
      pending.resolve(false);
      return;
    }
    active = pending;
    show({
      ...pending,
      resolve: (allow) => {
        active = undefined;
        pending.resolve(allow);
      },
    });
  };
  return () => {
    active?.resolve(false);
    gate = undefined;
  };
}
export async function prepare(draft: Account, session: string) {
  const check = await call<Check>({ op: 'check', draft, session });
  if (check.recoveredId) return { draft, recoveredId: check.recoveredId };
  const collision = check.matches.find((m) => m.reason === 'fein');
  const warning = check.changed && check.matches.some((m) => m.priority !== 'info');
  if (check.invalid || collision || warning) {
    if (!gate) throw new Error('Duplicate review is unavailable. Refresh before saving.');
    // Report server-side on a blocked save, including attempts made from list editors.
    const block =
      check.invalid || collision
        ? await call<Result>({ op: 'report', draft, token: collision?.token ?? '' })
        : undefined;
    const show = gate;
    const allow = await new Promise<boolean>((resolve) =>
      show({ draft, check, session, message: block?.message, resolve }),
    );
    if (!allow || block) return null;
  }
  return { draft, proof: check.proof };
}
export async function persist(input: { draft: Account; proof?: string }, requestId: string, channel: string) {
  const result = await call<Result>({ op: 'save', ...input, requestId, channel });
  if (result.blocked || !result.id) throw new Error(result.message);
  return result.id;
}
export async function updateAccount(values: Fields) {
  const base = await findAccount(String(values.id));
  if (values.duplicateVersion !== undefined && base.version !== values.duplicateVersion)
    throw new Error('This account changed. Reload it before editing.');
  const requestId = crypto.randomUUID();
  const prepared = await prepare(buildDraft(base, values), requestId);
  if (!prepared) throw new Error('Changes were not saved. Review the duplicate warning.');
  const channel = globalThis.location?.pathname.startsWith('/accounts/')
    ? 'Account detail'
    : 'Inline list edit';
  const id = await persist(prepared, requestId, channel);
  return toAccount(await findAccount(id));
}
