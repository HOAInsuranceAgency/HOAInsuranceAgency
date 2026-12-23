import { agencyDay } from '../../../../shared/agencyTime';
import { relationshipCurrent } from '../../../../shared/relationships';
import { client, listAllPages, type Carrier } from '../../lib/client';
import { communicationRequest } from '../../lib/communications';
import { loadAccountRelationships, loadPartyIds } from '../../lib/relationships';
import { uploadDocument } from '../../lib/storage';
import { letterSources, type Letter, type Source } from './letter';

export async function currentManager(accountId: string) {
  const links = await listAllPages(async nextToken => {
    const page = await loadAccountRelationships(accountId, nextToken);
    return { data: page.relationships, nextToken: page.nextToken };
  });
  // relationshipContext pins the current management link on every page.
  const unique = new Map(links.map(link => [link.id, link]));
  const active = [...unique.values()].filter(link => link.accountId === accountId && link.role === 'MANAGER' && relationshipCurrent(link));
  if (active.length !== 1) return '';
  const id = active[0].partyId;
  const parties = await loadPartyIds([id]);
  return parties.find(p => p.id === id && !p.archived)?.name.trim() || '';
}

/** The PDF preview can stay open across a cancellation, correction or reassignment. */
export async function saveLetter(accountId: string, sources: Source[], carriers: Carrier[], letter: Letter, file: File) {
  const [policies, { handoffs }, access] = await Promise.all([
    Promise.all(letter.policyIds.map(async id => {
      const source = sources.find(s => s.policy.id === id && s.policy.accountId === accountId);
      if (!source) throw new Error('A selected policy is unavailable on this account.');
      const { data, errors } = await client.models.Policy.get({ id });
      if (errors?.length || !data || data.id !== id || data.updatedAt !== source.policy.updatedAt) {
        throw new Error('A selected policy changed or could not be verified. Reopen the letter and review the latest terms.');
      }
      return data;
    })),
    communicationRequest('policyHandoffs', { accountId }),
    communicationRequest('accountPermissions', { accountId }),
  ]);
  if (!access.edit) throw new Error('You no longer have permission to save documents on this account.');
  const today = agencyDay(new Date());
  if (letter.expiresOn <= today) throw new Error('A policy on the letter has expired. Review its term before saving.');
  const current = letterSources(accountId, policies, carriers, today, handoffs);
  for (const policy of policies) {
    const before = sources.find(s => s.policy.id === policy.id);
    const after = current.find(s => s.policy.id === policy.id);
    if (!before || !after || before.number !== after.number) {
      throw new Error('A selected policy is unavailable or its number changed. Reopen the letter to review the latest terms.');
    }
  }
  return uploadDocument({
    entityType: 'ACCOUNT', entityId: accountId, policyId: policies[0].id, category: 'POLICY_DOC', file,
  });
}
