import {
  contactRelation,
  display,
  fields,
  type Account,
  type Field,
  type Summary,
  type Values,
} from './model';
import { masterRecommendation, policyHistory } from './master';

export type LinkedContact = {
  name?: string;
  email?: string;
  phone?: string;
  type?: string;
  isPrimary?: boolean;
  validUntil?: string;
};
export type Handling = 'review' | 'same' | 'separate';
export type FileHandling = 'unverified' | 'possible' | 'distinct';
export type ReviewChoices = {
  verified?: import('./safeguards').Gate[];
  identityNote?: string;
  people?: Record<string, Handling>;
  alternateEmail?: string;
  documents?: Record<string, FileHandling>;
  reviewed?: string[];
};
export const contactFields = ['contactName', 'contactEmail', 'contactPhone', 'contactType'] as const;
export type ContactField = (typeof contactFields)[number];
type ContactValues = Record<ContactField, string>;
type ContactRow = ContactValues & {
  key: string;
  account: string;
  historical: boolean;
  handling: Handling | 'primary';
};
type Attachment = { account: string; filename: string; category: string; date: string; original: string };
type Flag = {
  id: string;
  field?: Field;
  title: string;
  message: string;
  suggestedDate?: string;
  reviewed: boolean;
};
type EvidenceInput = {
  accounts: Account[];
  values: Values;
  sources: Record<Field, string>;
  checks?: ReviewChoices;
  retention?: Summary['retention'];
};
const normalized = (text: string) => text.trim().toLowerCase().replace(/\s+/g, ' ');
const phone = (s: string) => s.replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
const keyFor = (a: Account) => a.id || 'draft';
export function normalizeDocumentName(name: string) {
  // Retain extension, dates and numbers. A shared basename is only a reason to check the bytes.
  return name
    .normalize('NFKC')
    .toLowerCase()
    .trim()
    .replace(/\s*(?:\(\d+\)|[-_ ]+copy(?: \d+)?)\s*(?=\.[a-z0-9]{1,8}$)/, '')
    .replace(/[\s_\p{Pd}]+/gu, ' ')
    .trim();
}
function attachments({ accounts, retention, checks }: EvidenceInput) {
  const grouped = new Map<string, Attachment[]>();
  for (const a of accounts) {
    for (const original of retention?.records[a.id]?.Documents ?? []) {
      const parts = original.split(' · ');
      const date = parts.length >= 3 ? parts.pop()! : '';
      const category = parts.length >= 2 ? parts.pop()! : '';
      const filename = parts.join(' · ').trim();
      const key = normalizeDocumentName(filename);
      if (!key || /^(?:untitled|unknown|unnamed|document)(?:\.\w+)?$/.test(key)) continue;
      const list = grouped.get(key) ?? [];
      list.push({ account: a.id, filename, category, date, original });
      grouped.set(key, list);
    }
  }
  return [...grouped]
    .filter(([, list]) => list.length > 1)
    .sort(([a], [b]) => (a === b ? 0 : a < b ? -1 : 1))
    .map(([, list], i) => {
      const id = 'files-' + i;
      return {
        id,
        items: list,
        handling: checks?.documents?.[id] ?? 'unverified',
        contentVerified: false as const,
      };
    });
}
function contacts({ accounts, values, sources, checks, retention }: EvidenceInput) {
  const primary = sources.contactName;
  const primarySource = accounts.find((a) => keyFor(a) === primary) ?? values;
  const rows: ContactRow[] = [];
  const add = (a: Account, person: ContactValues, index?: number) => {
    if (!person.contactName && !person.contactEmail && !person.contactPhone) return;
    const account = keyFor(a),
      key = index === undefined ? account : account + '-linked-' + index;
    const suggested = contactRelation(person, primarySource);
    const handling = key === primary ? 'primary' : (checks?.people?.[key] ?? suggested);
    rows.push({ ...person, key, account, historical: index !== undefined, handling });
  };
  for (const a of accounts) {
    const { contactName = '', contactPhone = '', contactEmail = '', contactType = '' } = a;
    add(a, { contactName, contactPhone, contactEmail, contactType });
    const linked = retention?.contacts?.[a.id] ?? [];
    const primaryIndex = linked.length === 1 ? 0 : linked.findIndex((c) => c.isPrimary);
    linked.forEach((c, i) => {
      if (
        i === primaryIndex &&
        (c.name ?? '') === contactName &&
        (c.phone ?? '') === contactPhone &&
        (c.email ?? '') === contactEmail &&
        (c.type ?? '') === contactType
      )
        return;
      add(
        a,
        {
          contactName: c.name ?? '',
          contactPhone: c.phone ?? '',
          contactEmail: c.email ?? '',
          contactType: c.type ?? '',
        },
        i,
      );
    });
  }
  const same = rows.filter((r) => r.handling === 'same' || r.handling === 'primary');
  const alternatives = (field: ContactField, extra = '') => {
    const normalize = field === 'contactPhone' ? phone : normalized;
    const seen = new Set([normalize(values[field] || '')]);
    return [...same.map((r) => r[field]), extra].filter((v) => {
      const key = normalize(v);
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  };
  return {
    primary,
    rows,
    sourceOnly: contactFields
      .filter((k) => !values[k] && rows.some((r) => r.key === sources[k] && !!r[k]))
      .map((k) => fields[k]),
    otherEmails: alternatives('contactEmail', checks?.alternateEmail?.trim()),
    otherPhones: alternatives('contactPhone'),
    otherNames: alternatives('contactName'),
  };
}
function conflicts(input: EvidenceInput, people: ReturnType<typeof contacts>) {
  const { accounts, values, checks, retention, sources } = input;
  const flags: Flag[] = [];
  function flag(id: string, title: string, message: string, field?: Field, suggestedDate?: string) {
    flags.push({
      id,
      title,
      message,
      field,
      suggestedDate,
      reviewed: checks?.reviewed?.includes(id) ?? false,
    });
  }
  const distinct = (field: Field) => [...new Set(accounts.map((a) => a[field]?.trim()).filter(Boolean))];
  for (const field of [
    'unitCount',
    'currentPolicyExpiration',
    'totalInsuredValue',
    'legalName',
    'currentAgent',
    'contactName',
    'contactType',
    'contactEmail',
    'contactPhone',
    'propertyType',
    'legalEntityType',
  ] as const) {
    const normalize = field === 'contactPhone' ? phone : normalized;
    if (new Set(distinct(field).map(normalize)).size < 2) continue;
    flag(
      'different-' + field,
      field === 'unitCount' ? 'Unit counts differ' : fields[field] + ' differs',
      accounts
        .filter((a) => a[field])
        .map((a) => keyFor(a) + ' · ' + display(field, a[field]))
        .join(' / '),
      field,
    );
  }
  if (new Set(accounts.map((a) => a.type)).size > 1)
    flag(
      'type',
      'Different account types',
      accounts.map((a) => keyFor(a) + ' · ' + a.type).join(' / ') +
        '. Verify who is insured before confirming.',
    );
  const mixed = contactFields.filter(
    (k) =>
      k !== 'contactName' &&
      values[k] &&
      sources[k] !== people.primary &&
      sources[k] !== 'edit' &&
      people.rows.some((r) => r.key === sources[k] && r.handling !== 'same'),
  );
  if (mixed.length)
    flag(
      'mixed-contact',
      'Check the proposed primary contact',
      'These details come from a different contact. Verify ownership or select the correct source. ' +
        mixed.map((k) => fields[k]).join(', '),
    );
  const dates = new Map<string, string[]>();
  const amounts = new Map<string, string[]>();
  const noteWarnings = new Set<string>();
  for (const a of accounts) {
    const links = retention?.records[a.id];
    const history = links ? policyHistory(links) : a.history;
    for (const d of history?.through ?? []) dates.set(d, [...(dates.get(d) ?? []), keyFor(a)]);
    // Policy summaries have dates but no valuation field. Only surface explicitly
    // labeled amounts near a binder or bound policy as note evidence, never as TIV.
    const notes = a.notes || '';
    if (history?.active) {
      for (const line of notes.split(/\r?\n/)) {
        if (!/\b(?:binder|bound policy|issued policy)\b/i.test(line)) continue;
        for (const hit of line.matchAll(
          /\bproperty (?:limit|coverage)\s*(?:of|:|is)?\s*\$\s*([\d,]+(?:\.\d+)?)/gi,
        )) {
          const amount = Number(hit[1].replaceAll(',', ''));
          if (amount > 0) amounts.set(String(amount), [...(amounts.get(String(amount)) ?? []), keyFor(a)]);
        }
      }
    }
    if (/\b(date conflict|expiration (?:date )?(?:mismatch|conflict))\b/i.test(notes)) {
      const match = notes.match(
        /\b(?:date conflict|expiration (?:date )?(?:mismatch|conflict))\b[^.\n]{0,260}/i,
      )?.[0];
      const mentioned = match?.match(
        /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?) \d{1,2},? 20\d\d\b/gi,
      );
      flag(
        'date-note-' + keyFor(a),
        'Expiration discrepancy in notes',
        keyFor(a) +
          ' · ' +
          (mentioned?.join(' / ') || 'Conflicting dates reported') +
          '. Check the declarations against the saved date ' +
          (a.currentPolicyExpiration || 'on file') +
          '.',
        'currentPolicyExpiration',
      );
    }
    if (a.currentAgent && /ended (?:its |the )?agency relationship/i.test(notes)) noteWarnings.add(keyFor(a));
  }
  if (noteWarnings.size)
    flag(
      'previous-agent',
      'Former agency noted',
      [...noteWarnings].join(', ') +
        ' · The notes describe an ended agency relationship. Verify the current agent.',
      'currentAgent',
    );
  const allDates = [...dates.keys()];
  if (
    allDates.length &&
    (allDates.length > 1 ||
      accounts.some((a) => !!a.currentPolicyExpiration && a.currentPolicyExpiration !== allDates[0]) ||
      values.currentPolicyExpiration !== allDates[0])
  ) {
    flag(
      'active-expiry',
      'Active policy expiration',
      [...dates].map(([d, ids]) => ids.join(', ') + ' · ' + d).join(' / ') +
        ' · Account dates ' +
        (distinct('currentPolicyExpiration').join(', ') || 'missing') +
        '. ' +
        (dates.size > 1
          ? 'Check each policy term.'
          : 'Check the active policy before updating the proposal.'),
      'currentPolicyExpiration',
      dates.size === 1 ? allDates[0] : undefined,
    );
  }
  for (const [amount, ids] of amounts) {
    if (
      Number(values.totalInsuredValue) === Number(amount) &&
      distinct('totalInsuredValue').every((v) => Number(v) === Number(amount))
    )
      continue;
    flag(
      'limit-' + amount,
      'Insured value needs verification',
      ids.join(', ') +
        ' · Binder or policy notes show a ' +
        display('totalInsuredValue', amount) +
        ' property limit. Account TIV ' +
        (distinct('totalInsuredValue')
          .map((v) => display('totalInsuredValue', v))
          .join(', ') || 'missing') +
        '. A property limit may cover a different scope. Verify the valuation separately.',
      'totalInsuredValue',
    );
  }
  return flags;
}
export function reviewEvidence(input: EvidenceInput) {
  const people = contacts(input);
  return {
    recommendation: masterRecommendation(input.accounts),
    people,
    flags: conflicts(input, people),
    files: attachments(input),
    loaded: input.accounts.filter((a) => input.retention?.records[a.id]).length,
    total: input.accounts.length,
    asOf: input.retention?.asOf,
  };
}
export type ReviewEvidence = ReturnType<typeof reviewEvidence>;
export function reviewSources(accounts: Account[], choices: Record<Field, string>, edits?: Partial<Values>) {
  const result = { ...choices };
  for (const field of Object.keys(choices) as Field[]) {
    const value = choices[field];
    const id =
      accounts.length !== 2
        ? value
        : value === 'a'
          ? keyFor(accounts[0])
          : value === 'b'
            ? keyFor(accounts[1])
            : value;
    result[field] = edits?.[field] !== undefined && field !== 'contactName' ? 'edit' : id;
  }
  return result;
}
