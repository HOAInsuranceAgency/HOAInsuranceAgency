import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Evidence } from '../../../shared/duplicateRules';
import type { Account } from '../../src/features/duplicates/model';
import { directory, protect } from './private';
import type { Snapshot } from './snapshot';

export type Lookup = (a: Account, b: Account) => Evidence | undefined;
export type Observations = { captured: string; digest: string; pairs: [string, string, Evidence][] };
export const evidenceFile = join(directory, 'match-observations.dpapi');
export const inquiryFile = join(directory, 'match-observations-v3.dpapi');
export const digest = (input: Snapshot) =>
  createHash('sha256').update(JSON.stringify(input.rows)).digest('hex');
export function loadEvidence(data: Snapshot, accounts: Account[]) {
  const file = existsSync(inquiryFile) ? inquiryFile : evidenceFile;
  if (!existsSync(file)) return;
  const observations: Observations = JSON.parse(protect(readFileSync(file), true).toString('utf8'));
  if (observations.captured !== data.asOf || observations.digest !== digest(data))
    throw new Error('Contact observations belong to a different snapshot.');
  return evidenceLookup(accounts, observations.pairs);
}

// Keep the comparison facts on the server. Never infer contact equality from missing data.
export function evidenceLookup(accounts: Account[], pairs: Observations['pairs']): Lookup {
  const key = (a: string, b: string) => [a, b].sort().join('/');
  const originals = new Map(accounts.map((a) => [a.id, a]));
  const map = new Map<string, Evidence>();
  for (const [left, right, facts] of pairs) {
    if (
      !originals.has(left) ||
      !originals.has(right) ||
      left === right ||
      map.has(key(left, right)) ||
      [facts.contactName, facts.email, facts.phone, facts.webContact].some((x) => typeof x !== 'boolean') ||
      (facts.minutesApart !== undefined &&
        (!Number.isFinite(facts.minutesApart) || facts.minutesApart < 0)) ||
      (facts.bothWeb !== undefined && typeof facts.bothWeb !== 'boolean') ||
      [facts.units, facts.expiration].some((x) => x !== undefined && typeof x !== 'boolean')
    )
      throw new Error('Invalid comparison observations.');
    map.set(key(left, right), facts);
  }
  function unchanged(a: Account) {
    const original = originals.get(a.id);
    return (
      original &&
      (
        [
          'type',
          'name',
          'legalName',
          'address',
          'city',
          'state',
          'zip',
          'fein',
          'unitCount',
          'contactName',
          'contactEmail',
          'contactPhone',
          'currentPolicyExpiration',
        ] as const
      ).every((k) => a[k] === original[k])
    );
  }
  return (a, b) => {
    const facts = map.get(key(a.id, b.id));
    return facts && unchanged(a) && unchanged(b) ? facts : undefined;
  };
}
