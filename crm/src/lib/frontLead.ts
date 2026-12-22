import type { ApplicationRecipient } from '@frontapp/plugin-sdk';
import type { FrontLeadUpdate } from '../../../shared/frontLead';
import { DEFAULT_ACCOUNT_TYPE, type AccountType } from '../../../shared/enums';
import { isLeadSource } from '../../../shared/leadSource';
import { normalizePhone } from '../../../shared/leadWorkflow';
import { usStateCode } from '../../../shared/usStates';
import { validateAccountFields } from './accountValidation';
import { assertGraphqlErrors } from './apiResponse';
import { client } from './client';
import { currentContacts, primaryContact } from '../../../shared/contacts';
import { listAllPages } from '../../../shared/pagination';
import { reasons as duplicateReasons } from '../../../shared/duplicateRules';
import type { Check } from '../../../shared/duplicates/model';
import { buildDraft, call } from '../features/duplicates/service';
import type { CommunicationInput } from './communicationContracts';

export const blankLead = {
  name: '', type: DEFAULT_ACCOUNT_TYPE as AccountType, leadSource: '',
  address: '', city: '', state: '', zip: '', unitCount: '', currentPolicyExpiration: '',
  contactName: '', contactEmail: '', contactPhone: '', carrierName: '',
};
export type LeadDraft = typeof blankLead;
type Thread = { subject?: string; recipient?: ApplicationRecipient };

export function suggestedLead({ subject = '', recipient }: Thread): LeadDraft {
  const contact = recipient?.contact;
  const attribute = (pattern: RegExp) => {
    const field = contact?.customAttributes?.find(a => pattern.test(a.name.trim()));
    return typeof field?.value === 'string' || typeof field?.value === 'number' ? String(field.value).trim() : '';
  };
  const association = attribute(/^(association( name)?|hoa name|condominium name)$/i);
  // The sender can manage several HOAs. Don't use their own mailing address.
  const units = attribute(/^(association |property |hoa )?(units|unit count|number of units)$/i);
  // Only use an association-like part of a subject. A generic "quote request"
  // or the name of a property manager is not the name of the insured.
  const fromSubject = subject.replace(/^(?:(?:re|fw|fwd):\s*)+/i, '')
    .split(/\s+[|–—-]\s+|:\s+|\s+for\s+/i)
    .find(part => /\b(?:HOA|POA|condominiums?|(?:home\s*owners['’]?|condo(?:minium)?|property owners['’]?) association)(?:,? inc\.?)?$/i.test(part.trim()));
  const handle = recipient?.handle?.trim() ?? '';
  const contactHandle = (type: 'email' | 'phone') => contact?.handles?.find(h => h.type === type)?.handle.trim() ?? '';
  const email = handle.includes('@') ? handle : contactHandle('email');
  const phone = recipient?.type === 'phone' || /^\+?[()\d .-]{7,}$/.test(handle) ? handle : contactHandle('phone');
  const contactName = (contact?.name || recipient?.name || '').trim();
  return {
    ...blankLead,
    name: association || fromSubject?.trim() || '',
    address: attribute(/^(association|property|hoa) (street )?address$/i),
    city: attribute(/^(association|property|hoa) city$/i),
    state: usStateCode(attribute(/^(association|property|hoa) state$/i)),
    zip: attribute(/^(association|property|hoa) zip( code)?$/i),
    unitCount: /^\d+$/.test(units) ? units : '',
    contactName: contactName === handle ? '' : contactName,
    contactEmail: email, contactPhone: phone,
    leadSource: handle.includes('@') ? 'EMAIL' : phone && handle === phone ? 'PHONE' : '',
  };
}

export interface PossibleLead { id: string; name: string; location: string; reasons: string[] }
export interface LeadReview { matches: PossibleLead[]; nextToken?: string }

type Candidate = { id: string; name: string; address?: string | null; city?: string | null; state?: string | null; zip?: string | null };
function possibleLead(a: Candidate, reasons: string[]): PossibleLead {
  return { id: a.id, name: a.name, reasons, location: [a.address, a.city, a.state, a.zip].filter(Boolean).join(', ') };
}

export async function findPossibleLeads(draft: LeadDraft, session: string, previous?: LeadReview): Promise<LeadReview> {
  const matches = new Map(previous?.matches.map(m => [m.id, m]));
  if (!previous) {
    // Use the same indexed identity check as the save gate. A restricted
    // warning has no record and must never become a linkable account.
    const check = await call<Check>({ op: 'check', draft: buildDraft(undefined, draft), session });
    if (!Array.isArray(check?.matches) || check.invalid) throw new Error('Could not verify duplicate accounts. Try again.');
    for (const { record, reason } of check.matches) {
      if (record) matches.set(record.id, possibleLead(record, [duplicateReasons[reason]]));
    }
  }
  // Contact-only similarities are supplemental. Contact has an account index
  // but no normalized email/phone index. Read one authorized page per click.
  const email = draft.contactEmail.trim().toLowerCase();
  const phone = normalizePhone(draft.contactPhone);
  if (!email && !phone) return { matches: [...matches.values()] };
  const page = await client.models.Contact.list({ nextToken: previous?.nextToken, limit: 100,
    selectionSet: ['accountId', 'email', 'phone', 'validFrom', 'validUntil'] });
  assertGraphqlErrors(page);
  if (!Array.isArray(page.data) || page.nextToken && page.nextToken === previous?.nextToken)
    throw new Error('Could not verify more contacts. Try again.');
  const contacts = new Map<string, Set<string>>();
  for (const c of currentContacts(page.data)) {
    const reasons = contacts.get(c.accountId) ?? new Set<string>();
    if (email && c.email?.trim().toLowerCase() === email) reasons.add('Contact email');
    if (phone && normalizePhone(c.phone ?? '') === phone) reasons.add('Contact phone');
    if (reasons.size) contacts.set(c.accountId, reasons);
  }
  // Read account details only for actual contact hits, with bounded concurrency.
  const ids = [...contacts.keys()];
  for (let i = 0; i < ids.length; i += 5) {
    await Promise.all(ids.slice(i, i + 5).map(async id => {
      const reasons = contacts.get(id)!;
      const known = matches.get(id);
      if (known) {
        matches.set(id, { ...known, reasons: [...new Set([...known.reasons, ...reasons])] });
        return;
      }
      const result = await client.models.Account.get({ id }, { selectionSet: ['id', 'name', 'address', 'city', 'state', 'zip'] });
      assertGraphqlErrors(result);
      if (result.data?.id === id) matches.set(id, possibleLead(result.data, [...reasons]));
    }));
  }
  return { matches: [...matches.values()].sort((a, b) => b.reasons.length - a.reasons.length || a.name.localeCompare(b.name)),
    nextToken: page.nextToken ?? undefined };
}

export async function loadFrontLead(accountId: string) {
  const filter = { accountId: { eq: accountId } };
  const [result, contacts, carriers] = await Promise.all([
    client.models.Account.get({ id: accountId }, { selectionSet: [
      'id', 'stage', 'name', 'address', 'city', 'state', 'zip', 'unitCount', 'currentPolicyExpiration', 'updatedAt',
    ] }),
    listAllPages(nextToken => client.models.Contact.list({ filter, nextToken,
      selectionSet: ['id', 'accountId', 'name', 'email', 'phone', 'isPrimary', 'validFrom', 'validUntil', 'updatedAt'],
    })),
    listAllPages(nextToken => client.models.PriorCarrier.list({ filter, nextToken,
      selectionSet: ['id', 'accountId', 'carrierName', 'lineOfBusiness', 'policyNumber', 'expirationDate', 'updatedAt'],
    })),
  ]);
  assertGraphqlErrors(result);
  const account = result.data;
  if (!account || account.id !== accountId || account.stage !== 'LEAD') throw new Error('This lead is no longer available to edit.');
  const active = currentContacts(contacts.filter(c => c.accountId === accountId));
  const contact = primaryContact(active);
  const coverage = carriers.filter(c => c.accountId === accountId);
  const carrier = coverage.length === 1 ? coverage[0] : undefined;
  const draft: LeadDraft = {
    ...blankLead, name: account.name, address: account.address ?? '', city: account.city ?? '',
    state: account.state ?? '', zip: account.zip ?? '', unitCount: String(account.unitCount ?? ''),
    currentPolicyExpiration: account.currentPolicyExpiration ?? '',
    contactName: contact?.name ?? '', contactEmail: contact?.email ?? '', contactPhone: contact?.phone ?? '',
    carrierName: carrier?.carrierName ?? '',
  };
  return { draft, updatedAt: account.updatedAt, contacts: active, contact, carriers: coverage, carrier, hasHistory: contacts.length > 0 };
}
export type LeadDetails = Awaited<ReturnType<typeof loadFrontLead>>;

export function accountFields(draft: LeadDraft) {
  const name = draft.name.trim();
  if (!name) throw new Error('Enter the association or client name.');
  const errors = validateAccountFields(draft);
  if (errors.length) throw new Error(errors.join(' '));
  return {
    name, address: draft.address.trim() || null, city: draft.city.trim() || null,
    state: draft.state || null, zip: draft.zip.trim() || null,
    unitCount: draft.unitCount ? Number(draft.unitCount) : null,
    currentPolicyExpiration: draft.currentPolicyExpiration || null,
  };
}

function contactFields(draft: LeadDraft) {
  const name = draft.contactName.trim(), email = draft.contactEmail.trim(), phone = draft.contactPhone.trim();
  return name || email || phone ? { name: name || draft.name.trim(), email: email || undefined, phone: phone || undefined } : undefined;
}

export function newLeadRequest(draft: LeadDraft, conversationId: string, requestId: string, salespersonId?: string): CommunicationInput<'createLead'> {
  const account = accountFields(draft);
  if (!isLeadSource(draft.leadSource)) throw new Error('Choose a lead source.');
  const fields = {
    name: account.name, type: draft.type, leadSource: draft.leadSource, address: account.address ?? undefined,
    city: account.city ?? undefined, state: account.state ?? undefined, zip: account.zip ?? undefined,
    unitCount: account.unitCount ?? undefined, currentPolicyExpiration: account.currentPolicyExpiration ?? undefined,
  };
  return {
    fields, requestId, salespersonId,
    front: { conversationId, contact: contactFields(draft), carrierName: draft.carrierName.trim() || undefined },
  };
}

export function leadUpdate(
  draft: LeadDraft, saved: LeadDetails, accountId: string, conversationId: string, contactId: string, carrierId: string,
): FrontLeadUpdate {
  const values = accountFields(draft);
  const fields = Object.fromEntries(Object.entries(values).filter(([key, value]) =>
    String(value ?? '') !== saved.draft[key as keyof LeadDraft].trim()));
  const input: FrontLeadUpdate = { accountId, conversationId, updatedAt: saved.updatedAt, fields };
  const contact = saved.contacts.find(c => c.id === contactId);
  if (draft.contactName !== (contact?.name ?? '') || draft.contactEmail !== (contact?.email ?? '') || draft.contactPhone !== (contact?.phone ?? '')) {
    if (contact && !draft.contactName.trim()) throw new Error('Enter a contact name.');
    const next = contactFields(draft);
    if (next) input.contact = contact ? { id: contact.id, updatedAt: contact.updatedAt, ...next } : next;
  }
  const carrier = saved.carriers.find(c => c.id === carrierId);
  if (draft.carrierName !== (carrier?.carrierName ?? '')) {
    const carrierName = draft.carrierName.trim();
    if (!carrierName) throw new Error('Enter the carrier name. Use the CRM to remove coverage.');
    input.carrier = carrier ? { id: carrier.id, updatedAt: carrier.updatedAt, carrierName } : { carrierName };
  }
  if (!Object.keys(fields).length && !input.contact && !input.carrier) throw new Error('Make a change before saving.');
  return input;
}
