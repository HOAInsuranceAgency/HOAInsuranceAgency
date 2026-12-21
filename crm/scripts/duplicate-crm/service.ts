import { createWarningFlow } from '../../src/features/duplicates/warningFlow';
export type { Pending } from '../../src/features/duplicates/warningFlow';
import { accountPropertyType } from '../../../shared/propertyType';
import { isLeadSource } from '../../../shared/leadSource';
import type { Role } from '../../src/lib/auth';
import {
  people,
  type Account,
  type Call,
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
export const { buildDraft, attachGate, prepare } = createWarningFlow(
  call,
  (id) => team.find((t) => t.userId === id)?.name ?? people[user].name,
);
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
