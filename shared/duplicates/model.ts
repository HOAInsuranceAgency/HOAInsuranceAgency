import type { Constraints } from './safeguards';
import type { Rating, Reason } from '../duplicateRules';
import { masterRecommendation, type History } from './master';
import type { ReviewChoices, ReviewEvidence, LinkedContact } from './reviewEvidence';

export const fields = {
  name: 'Account name',
  legalName: 'Legal name',
  fein: 'FEIN',
  address: 'Street address',
  city: 'City',
  state: 'State',
  zip: 'ZIP code',
  unitCount: 'Units',
  totalInsuredValue: 'Insured value',
  currentAgent: 'Current agent',
  currentPolicyExpiration: 'Policy expiration',
  contactName: 'Primary contact',
  contactType: 'Contact role',
  contactEmail: 'Contact email',
  contactPhone: 'Contact phone',
  propertyType: 'Property type',
  county: 'County',
  legalEntityType: 'Legal entity type',
  notes: 'Notes',
};
export type Field = keyof typeof fields;
export const keys = Object.keys(fields) as Field[];
export type Values = Record<Field, string>;
export const categories = [
  'Contacts',
  'Policies',
  'Quotes',
  'Activities',
  'Documents',
  'Invoices',
  'Commissions',
] as const;
export type Retention = Record<(typeof categories)[number], string[]>;
export type Account = Values & {
  id: string;
  version: number;
  stage: 'LEAD' | 'CLIENT';
  type: 'ASSOCIATION' | 'COMMERCIAL_OTHER' | 'PERSONAL';
  producer: string;
  source: string;
  related: string;
  detailDate?: string;
  history?: History;
  retained?: Record<keyof Retention, number>;
  attributes?: Partial<Record<Attribute, string | boolean | number | null>>;
  createdAt?: string;
  updatedAt?: string;
};
export const attributes = [
  'propertyType',
  'county',
  'sicCode',
  'naicsCode',
  'legalEntityType',
  'annualRevenue',
  'rentalPct',
  'firewallsVerified',
  'coastal',
  'milesToCoast',
  'otherUpdates',
  'fireDistrict',
  'contactType',
] as const;
type Attribute = (typeof attributes)[number];
export function blank(): Account {
  return {
    ...(Object.fromEntries(keys.map((k) => [k, ''])) as Values),
    id: '',
    version: 0,
    stage: 'LEAD',
    type: 'ASSOCIATION',
    producer: '',
    source: 'Phone',
    related: '',
  };
}
export const locationText = (a: Account) =>
  [a.address, a.city, [a.state, a.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');
export const label = (a: Account) => (a.stage === 'CLIENT' ? 'Client' : a.id ? 'Lead' : 'Draft');
export const display = (key: Field, value: string) =>
  key === 'totalInsuredValue' && value ? '$' + Number(value).toLocaleString('en-US') : value || '—';

export type Side = 'a' | 'b';
export type Pair = { a: Account; b: Account };
export type Overrides = Partial<Record<Field, string>>;
export type Proposal = {
  master: Side;
  choices: Record<Field, Side>;
  edits?: Overrides;
  checks?: ReviewChoices;
};
export function chooseAll(pair: Pair, side: Side, master = side): Proposal['choices'] {
  const other = side === 'a' ? 'b' : 'a';
  return Object.fromEntries(
    keys.map((k) => [k, k === 'fein' ? master : pair[side][k] || !pair[other][k] ? side : other]),
  ) as Proposal['choices'];
}
export function defaultProposal(pair: Pair): Proposal {
  const master = masterRecommendation([pair.a, pair.b])?.id === pair.a.id && pair.a.id ? 'a' : 'b';
  return { master, choices: chooseAll(pair, master) };
}
export function preview(pair: Pair, plan: Proposal): Values {
  const values = Object.fromEntries(
    keys.map((k) => [k, plan.edits?.[k] ?? pair[plan.choices[k]]?.[k] ?? '']),
  ) as Values;
  values.fein = pair[plan.master].fein;
  return contactPreview(values, plan, (k) => pair[plan.choices[k]]);
}
type ContactIdentity = Pick<Values, 'contactName' | 'contactPhone' | 'contactEmail'>;
export function contactRelation(left: ContactIdentity, right: ContactIdentity) {
  const norm = (s: string) => (s || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const phone = (s: string) => (s || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
  const sameName = !!norm(left.contactName) && norm(left.contactName) === norm(right.contactName);
  const sameEmail = !!norm(left.contactEmail) && norm(left.contactEmail) === norm(right.contactEmail);
  const samePhone = !!phone(left.contactPhone) && phone(left.contactPhone) === phone(right.contactPhone);
  if (
    sameName &&
    (sameEmail || samePhone) &&
    (!left.contactPhone || !right.contactPhone || samePhone) &&
    (!left.contactEmail || !right.contactEmail || sameEmail)
  )
    return 'same';
  return sameName || sameEmail || samePhone ? 'review' : 'separate';
}
// Preserve channels on separate contacts. They must not quietly become the
// primary person's email or phone just because that person's field is blank.
export function contactPreview(
  values: Values,
  plan: Proposal | GroupPlan,
  source: (k: Field) => Account | undefined,
) {
  const primary = source('contactName');
  for (const k of ['contactEmail', 'contactPhone', 'contactType'] as const) {
    const owner = source(k);
    if (!owner || !primary || !primary.contactName || owner === primary || plan.edits?.[k] !== undefined)
      continue;
    const disposition = plan.checks?.people?.[owner.id || 'draft'] ?? contactRelation(primary, owner);
    if (disposition !== 'same') values[k] = '';
  }
  return values;
}
export interface Match extends Rating {
  token: string;
  reason: Reason;
  record?: Account;
  conflict: boolean;
  alreadyPending: boolean;
  confirmed?: boolean;
}
export interface Check {
  recoveredId?: string;
  matches: Match[];
  changed: boolean;
  proof: string;
  invalid: boolean;
}
export const decisions = [
  'Confirmed duplicate',
  'Related but separate',
  'False positive',
  'Needs investigation',
  'Shared entity',
  'Declined',
] as const;
export type Decision = (typeof decisions)[number];
export type Status =
  | 'Pending'
  | Exclude<Decision, 'Needs investigation'>
  | 'Approved for preview'
  | 'Kept separate'
  | 'Reopened'
  | 'Reclassified';
export type Investigation = { date: string; note: string; by: string; at: string };
export type GroupPlan = {
  master: string;
  choices: Record<Field, string>;
  edits?: Overrides;
  checks?: ReviewChoices;
};
export type GroupDecision = {
  id: string;
  accounts: Account[];
  requests: string[];
  plan: GroupPlan;
  evidence?: ReviewEvidence;
};
export function decisionOptions(stale: boolean, conflict: boolean, reason: Reason): Decision[] {
  if (stale) return ['Declined'];
  if (reason === 'fein' && conflict) return ['Related but separate', 'Needs investigation'];
  if (reason === 'fein') return ['Shared entity', 'Confirmed duplicate', 'Needs investigation'];
  return [
    ...(conflict ? [] : ['Confirmed duplicate' as const]),
    'Related but separate',
    'False positive',
    'Needs investigation',
  ];
}
export const isSeparate = (status?: Status) =>
  status === 'Kept separate' || status === 'Related but separate' || status === 'False positive';
export type DraftInfo = { savedAt: string; note: string; followUp?: string };
export type Review = Pair &
  Partial<Rating> & {
    id: string;
    version: number;
    created: string;
    submittedBy: string;
    reason: Reason;
    conflict: boolean;
    plan: Proposal;
    note: string;
    status: Status;
    response: string;
    investigation?: Investigation;
    draft?: DraftInfo & { plan: Proposal };
    groupDraft?: DraftInfo & GroupDecision;
    reopened?: { at: string; note: string };
    savedA?: Account;
    changedFein?: boolean;
    links?: Constraints;
    groupLinks?: Constraints;
    manuallyGrouped?: boolean;
    evidence?: ReviewEvidence;
    group?: GroupDecision;
    stale?: boolean;
    unsaved?: boolean;
    revised?: boolean;
    decidedBy?: string;
    decidedAt?: string;
  };
export interface Audit {
  seq: number;
  time: string;
  actor: string;
  role: string;
  action: string;
  subject: string;
  detail: Record<string, unknown>;
}
export type AuditRequest = {
  op: 'audit';
  before?: number;
  actor?: string;
  action?: string;
  query?: string;
  export?: boolean;
};
export type AuditPage = {
  events: Audit[];
  nextBefore?: number;
  pageBefore?: number;
  filters?: { actors: string[]; actions: string[] };
};
export const people = {
  owner: { name: 'Alex Morgan', role: 'Owner' },
  admin: { name: 'Sam Ortiz', role: 'Admin' },
  producer: { name: 'Jamie Chen', role: 'Salesperson' },
  staff: { name: 'Casey Reed', role: 'Staff' },
};
export type User = keyof typeof people;
export type Summary = {
  nextBefore?: number;
  accounts: Account[];
  reviews: Review[];
  flagged: string[];
  retention?: {
    asOf: string;
    included?: (keyof Retention)[];
    records: Record<string, Retention>;
    totals: Record<keyof Retention, number>;
    contacts?: Record<string, LinkedContact[]>;
  };
};
export type Request =
  | AuditRequest
  | {
      op: 'extend';
      items: { id: string; version: number }[];
      accountId: string;
      accountVersion: number;
      note: string;
    }
  | { op: 'directory' }
  | { op: 'summary'; queue?: boolean; focus?: string[]; before?: number }
  | { op: 'flags'; ids: string[] }
  | { op: 'scan' }
  | { op: 'edit'; values: Record<string, unknown>; proof?: string; requestId: string }
  | { op: 'check'; draft: Account; compareId?: string; session?: string }
  | { op: 'report'; draft: Account; token: string }
  | { op: 'save' | 'website'; draft: Account; proof?: string; requestId: string; channel?: string }
  | {
      op: 'propose';
      draft: Account;
      token: string;
      compareId?: string;
      session?: string;
      plan?: Proposal;
      note: string;
    }
  | {
      op: 'reopen';
      id: string;
      version: number;
      note: string;
    }
  | {
      op: 'decide';
      id: string;
      version: number;
      status: Decision | 'Save draft';
      note: string;
      plan: Proposal;
      followUp?: string;
    }
  | {
      op: 'group';
      items: { id: string; version: number }[];
      status: 'Confirmed duplicate' | 'Needs investigation' | 'Save draft';
      note: string;
      followUp?: string;
      plan: GroupPlan;
    };
export type Result = { message: string; id?: string; blocked?: boolean; group?: Review[] };
export type Call = <T>(request: Request) => Promise<T>;
