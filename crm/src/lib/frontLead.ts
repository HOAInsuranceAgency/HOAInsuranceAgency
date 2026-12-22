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

const normalize = (s?: string | null) => (s ?? '').toLowerCase().replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
function associationKey(s?: string | null) {
  return normalize(s).replace(/^(the )/, '').replace(/ (?:inc|llc|incorporated)$/, '')
    .replace(/ (?:h o a|hoa|poa|(?:home ?owners|property owners|condo(?:minium)?)? ?association|condominiums?)$/, '');
}

export interface PossibleLead { id: string; name: string; location: string; reasons: string[] }

export async function findPossibleLeads(draft: LeadDraft): Promise<PossibleLead[]> {
  const email = draft.contactEmail.trim().toLowerCase();
  const phone = normalizePhone(draft.contactPhone);
  // Like CRM search, request only searchable columns through the user's scoped
  // model lists. Don't declare "no match" if any page of either list failed.
  const [accounts, contacts] = await Promise.all([
    listAllPages(nextToken => client.models.Account.list({
      nextToken, limit: 200, selectionSet: ['id', 'name', 'legalName', 'address', 'city', 'state', 'zip'],
    })),
    email || phone ? listAllPages(nextToken => client.models.Contact.list({
      nextToken, limit: 200, selectionSet: ['accountId', 'email', 'phone', 'validFrom', 'validUntil'],
    })) : [],
  ]);
  const active = currentContacts(contacts);
  const byEmail = new Set(active.filter(c => email && c.email?.trim().toLowerCase() === email).map(c => c.accountId));
  const byPhone = new Set(active.filter(c => phone && normalizePhone(c.phone ?? '') === phone).map(c => c.accountId));
  const name = associationKey(draft.name), address = normalize(draft.address);
  return accounts.flatMap(a => {
    const reasons: string[] = [];
    if (name && [a.name, a.legalName].some(value => associationKey(value) === name)) reasons.push('Name');
    if (address && address === normalize(a.address) && (!draft.state || !a.state || a.state === draft.state)) reasons.push('Address');
    if (byEmail.has(a.id)) reasons.push('Contact email');
    if (byPhone.has(a.id)) reasons.push('Contact phone');
    return reasons.length ? [{ id: a.id, name: a.name, reasons, location: [a.address, a.city, a.state, a.zip].filter(Boolean).join(', ') }] : [];
  }).sort((a, b) => b.reasons.length - a.reasons.length || a.name.localeCompare(b.name));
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
