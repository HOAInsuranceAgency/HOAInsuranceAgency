import { randomUUID } from 'node:crypto';
import { GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import type { Schema } from '../../data/resource';
import type { LeadWorkflow } from '../../../../shared/leadWorkflow';
import { isUSStateCode } from '../../../../shared/usStates';
import { validCalendarDate } from '../../../../shared/renewalPolicy';
import { relationshipCurrent } from '../../../../shared/relationships';
import { contactKey, priorCarrierKey } from '../../../../shared/extractionKeys';
import { validateAccountFields } from '../../../../shared/accountValidation';
import { parseAccessIndexes, resolveAccessIndex } from '../storage/index-config';
import { resolveModelTable } from '../storage/models';
import { modelPut } from '../lead-intake/handler';
import { absent, audit, check, commit, db, get, put, row, type Write } from './store';
import type { Identity } from '../crm-access/policy';
import type { RoleRequest } from '../crm-access/active-role';
import { changesFrontIdentity, isIndividualThread, sidebarLinkKey } from '../../../../shared/frontLead';
import { conversationLinkWrites, sidebarThread } from './conversationLink';
import type { ConversationLink } from './events';

type Input = Record<string, unknown>;
const changed = 'The lead or conversation changed. Reload the details before saving.';

const storageError = () => new Error('Account lookup is not configured.');
function frontTable(model: 'Contact' | 'PriorCarrier' | 'Quote') {
  return resolveModelTable(model, {
    envNames: [model === 'PriorCarrier' ? 'PRIOR_CARRIER_TABLE' : model.toUpperCase() + '_TABLE'],
    useTableMap: false, error: storageError,
  });
}
const summaryFields = {
  Contact: ['id', 'accountId', 'name', 'email', 'phone', 'validFrom', 'validUntil'],
  Quote: ['id', 'accountId', 'status', 'lines'],
} as const;

/** The generated hasMany cursor can refer to other accounts. Read one extra
 * matching row to distinguish a full sidebar page from a truncated one. */
export async function frontAccountRows<M extends keyof typeof summaryFields>(
  model: M, accountId: string, limit: 25 | 100 = 25,
) {
  type Item = Pick<Schema[M]['type'], (typeof summaryFields)[M][number] & keyof Schema[M]['type']>;
  if (!accountId) throw storageError();
  const TableName = frontTable(model);
  const IndexName = resolveAccessIndex(parseAccessIndexes(process.env.ACCESS_INDEXES, storageError),
    model === 'Contact' ? 'Contact.accountId' : 'Quote.accountId', { error: storageError });
  const fields = summaryFields[model];
  const data: Item[] = [];
  let cursor: Record<string, unknown> | undefined;
  do {
    const page = await db.send(new QueryCommand({
      TableName, IndexName, KeyConditionExpression: 'accountId = :account',
      ExpressionAttributeValues: { ':account': accountId },
      ProjectionExpression: fields.map((_, i) => '#f' + i).join(', '),
      ExpressionAttributeNames: Object.fromEntries(fields.map((name, i) => ['#f' + i, name])),
      ExclusiveStartKey: cursor, Limit: limit + 1 - data.length,
    }));
    if (!page.Items || page.Items.some(item => item.accountId !== accountId || !item.id) ||
        page.LastEvaluatedKey && !page.Items.length) throw new Error('Could not verify the account records.');
    data.push(...page.Items as Item[]);
    cursor = page.LastEvaluatedKey;
  } while (cursor && data.length <= limit);
  return { data: data.slice(0, limit), more: data.length > limit };
}

function record(value: unknown): Input {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Review the lead details.');
  return value as Input;
}

function text(value: unknown, label: string, limit: number, required = false): string {
  if (value == null && !required) return '';
  if (typeof value !== 'string' || required && !value.trim() || value.trim().length > limit) {
    throw new Error(`Enter a valid ${label} of up to ${limit} characters.`);
  }
  return value.trim();
}

function accountChanges(fields: Input) {
  const values: Input = {};
  if ('name' in fields) values.name = text(fields.name, 'name', 200, true);
  for (const key of ['address', 'city', 'state', 'zip', 'currentPolicyExpiration']) {
    if (key in fields) values[key] = text(fields[key], key, 500) || null;
  }
  if (values.state && !isUSStateCode(values.state)) throw new Error('Choose a US state.');
  if (values.currentPolicyExpiration && !validCalendarDate(String(values.currentPolicyExpiration))) {
    throw new Error('Enter a valid expiration date.');
  }
  if ('unitCount' in fields) {
    if (fields.unitCount !== null && !Number.isInteger(fields.unitCount)) throw new Error('Enter a whole number of units.');
    values.unitCount = fields.unitCount;
  }
  const errors = validateAccountFields({ zip: String(values.zip ?? ''), unitCount: String(values.unitCount ?? '') });
  if (errors.length) throw new Error(errors.join(' '));
  return values;
}

function contactFields(input: Input) {
  const name = text(input.name, 'contact name', 200, true);
  const email = text(input.email, 'contact email', 254);
  const phone = text(input.phone, 'phone number', 80);
  const errors = validateAccountFields({ contactEmail: email });
  if (errors.length) throw new Error(errors.join(' '));
  return { name, email: email || null, phone: phone || null };
}

export async function frontCreation(raw: unknown, fields: Input, wf: LeadWorkflow, actor: string) {
  const front = record(raw);
  accountChanges(fields);
  const accountId = wf.accountId;
  const conversation = await sidebarThread(text(front.conversationId, 'conversation', 100, true));
  const conversationId = conversation.id;
  if (await get(sidebarLinkKey(actor, conversationId))) throw new Error('This conversation is already linked. Refresh to see the account.');
  if (!isIndividualThread(conversationId)) wf.conversationId = conversationId;
  const writes = await conversationLinkWrites({
    accountId, conversationId, purpose: 'PROSPECT', context: 'LEAD',
  }, undefined, wf.salespersonId, actor);
  if (front.contact !== undefined) {
    const contact = contactFields(record(front.contact));
    writes.push(modelPut('Contact', randomUUID(), {
      accountId, ...contact, isPrimary: true, extractionSourceKey: contactKey(contact), lastWriteBy: actor,
    }, frontTable('Contact')));
  }
  if (front.carrierName !== undefined) {
    const carrierName = text(front.carrierName, 'carrier name', 200, true);
    writes.push(modelPut('PriorCarrier', randomUUID(), {
      accountId, carrierName, extractionSourceKey: priorCarrierKey({ carrierName }), lastWriteBy: actor,
    }, frontTable('PriorCarrier')));
  }
  return writes;
}

// The update only writes allowlisted fields. Every changed row retains its
// original parent and revision through the final transaction.
function update(table: string, id: string, updatedAt: string, changes: Input, accountId?: string): Write {
  const names: Record<string, string> = { '#parent': accountId ? 'accountId' : 'stage' };
  const values: Input = { ':parent': accountId ?? 'LEAD', ':previous': updatedAt };
  const setters = Object.entries(changes).map(([key, value], index) => {
    names['#f' + index] = key;
    values[':v' + index] = value;
    return `#f${index} = :v${index}`;
  });
  return { Update: {
    TableName: table, Key: { id }, ConditionExpression: '#parent = :parent AND updatedAt = :previous',
    UpdateExpression: 'SET ' + setters.join(', '), ExpressionAttributeNames: names, ExpressionAttributeValues: values,
  } };
}

async function childChange(model: 'Contact' | 'PriorCarrier', input: Input, accountId: string, actor: string, at: string) {
  const table = frontTable(model);
  const id = text(input.id, 'record', 128);
  const old = id ? (await db.send(new GetCommand({
    TableName: table, Key: { id }, ConsistentRead: true,
  }))).Item : undefined;
  if (id && (!old || old.accountId !== accountId || !old.updatedAt || old.updatedAt !== input.updatedAt)) {
    throw new Error(changed);
  }
  const changes: Input = { lastWriteBy: actor, updatedAt: at };
  if (model === 'Contact') {
    if (input.addContact && old) throw new Error('Choose whether to add or edit a contact.');
    if (old && !relationshipCurrent(old)) throw new Error('Choose a current contact.');
    const contact = contactFields(input);
    Object.assign(changes, contact);
    if (!old) {
      const existing = await frontAccountRows('Contact', accountId, 100);
      if (existing.more ||
          (existing.data.length && (input.addContact !== true || !existing.data.some(c => relationshipCurrent(c)))))
        throw new Error('Review existing contacts in the CRM before adding another.');
      if (input.addContact && !contact.email) throw new Error('A new email contact needs an email address.');
      if (contact.email && existing.data.some(c => c.email?.trim().toLowerCase() === contact.email?.toLowerCase()))
        throw new Error('This email is already on the account. Review existing contacts in the CRM.');
      Object.assign(changes, { isPrimary: existing.data.length === 0, extractionSourceKey: contactKey(contact) });
    }
  } else {
    const carrierName = text(input.carrierName, 'carrier name', 200, true);
    changes.carrierName = carrierName;
    if (!old) changes.extractionSourceKey = priorCarrierKey({ carrierName });
  }
  return old ? update(table, id, old.updatedAt, changes, accountId)
    : modelPut(model, randomUUID(), { ...changes, accountId }, table);
}

export async function updateFrontLead(input: Input, identity: Identity, admin: boolean, request?: RoleRequest) {
  const actor = identity.sub;
  if (!actor) throw new Error(changed);
  const accountId = text(input.accountId, 'account', 128, true);
  const updatedAt = text(input.updatedAt, 'account revision', 64, true);
  if (!Number.isFinite(Date.parse(updatedAt))) throw new Error(changed);
  const fields = accountChanges(record(input.fields));
  const conversation = await sidebarThread(text(input.conversationId, 'conversation', 100, true));
  const [link, workflow] = await Promise.all([
    get<ConversationLink>(sidebarLinkKey(actor, conversation.id)), get<LeadWorkflow>(`workflow:${accountId}`),
  ]);
  if (!link || link.data.accountId !== accountId || link.accountId !== accountId ||
      !workflow || workflow.data.accountId !== accountId || workflow.data.disposition === 'BOUND' ||
      (!admin && workflow.data.salespersonId !== actor)) throw new Error(changed);

  const at = new Date(Math.max(Date.now(), Date.parse(updatedAt) + 1)).toISOString();
  const writes: Write[] = [
    check(link), absent(`deleted-account:${accountId}`),
    update(process.env.ACCOUNT_TABLE!, accountId, updatedAt, { ...fields, updatedAt: at, lastWriteBy: actor }),
    fields.name ? put(row('WORKFLOW', workflow.id, {
      ...workflow.data, name: fields.name, updatedAt: at, version: workflow.version + 1,
    }, { accountId, previous: workflow }), workflow) : check(workflow),
  ];
  const changedFields = Object.keys(fields);
  if (input.contact !== undefined) {
    writes.push(await childChange('Contact', record(input.contact), accountId, actor, at));
    changedFields.push('contact');
  }
  if (input.carrier !== undefined) {
    writes.push(await childChange('PriorCarrier', record(input.carrier), accountId, actor, at));
    changedFields.push('carrier');
  }
  if (!changedFields.length) throw new Error('Make a change before saving.');
  writes.push(audit(accountId, actor, 'Lead updated from Front', { fields: changedFields }));
  if (changesFrontIdentity(fields)) {
    const { commitFrontEdit } = await import('./duplicates');
    await commitFrontEdit(identity, request, accountId, updatedAt, fields, record(input.duplicateCheck ?? {}), writes);
  } else {
    await commit(writes);
  }
}
