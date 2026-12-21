import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { directory, protect } from './private';
import { categories, type Account, type Retention, type Summary } from '../../src/features/duplicates/model';
import type { Snapshot } from './snapshot';
import { policyHistory } from '../../src/features/duplicates/master';

export const detailFile = join(directory, 'case-details.dpapi');
type Data = {
  capture: string;
  asOf: string;
  keys: Record<string, string>;
  profiles: Record<string, Record<string, string>>;
  contacts: Record<
    string,
    Array<{
      name?: string;
      phone?: string;
      email?: string;
      type?: string;
      isPrimary?: boolean;
      validUntil?: string;
    }>
  >;
  records: Record<string, Retention>;
  totals: Record<keyof Retention, number>;
};
export function applyDetails(data: Data, input: Snapshot, accounts: Account[]) {
  const ids = Object.keys(data.keys);
  if (
    !ids.length ||
    data.capture !== input.asOf ||
    !Number.isFinite(Date.parse(data.asOf)) ||
    [data.profiles, data.contacts, data.records].some((set) => Object.keys(set).length !== ids.length)
  )
    throw Error('Case detail coverage mismatch.');
  const totals = Object.fromEntries(categories.map((k) => [k, 0])) as Data['totals'];
  for (const id of ids) {
    const i = accounts.findIndex((a) => a.id === id);
    if (
      i < 0 ||
      createHash('sha256').update(input.rows[i].slice(0, 8).join('|')).digest('hex') !== data.keys[id]
    )
      throw Error('Account identity differs from the case details.');
    const profile = data.profiles[id],
      contacts = data.contacts[id],
      links = data.records[id];
    if (
      !profile ||
      !Array.isArray(contacts) ||
      !links ||
      contacts.length !== links.Contacts.length ||
      Object.values(profile).some((v) => typeof v !== 'string')
    )
      throw Error('Invalid account details.');
    for (const k of categories) {
      if (!Array.isArray(links[k]) || links[k].some((x) => typeof x !== 'string'))
        throw Error('Invalid retention metadata.');
      totals[k] += links[k].length;
    }
    const a = accounts[i];
    const primary = contacts.find((c) => c.isPrimary) ?? (contacts.length === 1 ? contacts[0] : undefined);
    a.contactName =
      primary?.name ?? [profile.contactFirstName, profile.contactLastName].filter(Boolean).join(' ');
    a.contactEmail = primary?.email ?? (!primary ? profile.contactEmail : '') ?? '';
    a.contactPhone = primary?.phone ?? (!primary ? profile.contactPhone : '') ?? '';
    a.contactType = primary?.type ?? '';
    for (const key of [
      'unitCount',
      'totalInsuredValue',
      'currentAgent',
      'currentPolicyExpiration',
      'notes',
      'county',
      'legalEntityType',
      'propertyType',
    ] as const)
      a[key] = profile[key] ?? '';
    a.attributes = {
      ...a.attributes,
      contactType: a.contactType,
      county: a.county,
      legalEntityType: a.legalEntityType,
      propertyType: a.propertyType,
    };
    a.source = profile.source || profile.leadSource || a.source;
    a.createdAt = profile.createdAt;
    a.detailDate = data.asOf;
    a.history = policyHistory(links);
    // A supplied name or an attachment title alone cannot verify a legal name.
    if (a.legalName && profile.verifiedLegalName === a.legalName) a.history.verifiedLegalName = a.legalName;
    a.retained = Object.fromEntries(categories.map((k) => [k, links[k].length])) as Data['totals'];
  }
  if (categories.some((k) => totals[k] !== data.totals[k])) throw Error('Incomplete related records.');
  return { asOf: data.asOf, records: data.records, contacts: data.contacts, totals } satisfies NonNullable<
    Summary['retention']
  >;
}
export function loadDetails(input: Snapshot, accounts: Account[]) {
  if (!existsSync(detailFile)) return;
  return applyDetails(JSON.parse(protect(readFileSync(detailFile), true).toString('utf8')), input, accounts);
}
