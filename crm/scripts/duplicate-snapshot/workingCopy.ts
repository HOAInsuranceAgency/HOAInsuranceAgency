import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import type { PrivateCopy } from '../duplicate-preview/store';
import { seed } from '../duplicate-preview/examples';
import { people, type Account } from '../../src/features/duplicates/model';
import { directory, protect, readSnapshot, writeProtected } from './private';
import { analyze, encode, importRows } from './snapshot';
import { loadEvidence, type Lookup } from './evidence';
import { loadDetails } from './details';
import { policyHistory } from '../../src/features/duplicates/master';
import { categories, type Retention } from '../../src/features/duplicates/model';

// Only changes, receipts, review history and metadata are saved here. The
// original Windows-protected snapshot stays intact for reproducible counts.
const columns = {
  metadata: 'id,secret',
  accounts: 'id,body',
  reviews: 'id,pair,fingerprint,body',
  receipts: 'id,signature,body',
  audit: 'seq,time,actor,role,action,subject,detail,onceKey',
};
type State = Record<keyof typeof columns, SQLInputValue[][]>;
export function encryptedChanges(dir: string, key: Buffer, captured: string) {
  const file = join(dir, 'local-changes.sealed');
  const tables = Object.keys(columns) as (keyof typeof columns)[];
  function restore(db: DatabaseSync) {
    if (!existsSync(file)) return;
    const data = readFileSync(file);
    const decrypt = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12));
    decrypt.setAAD(Buffer.from(captured));
    decrypt.setAuthTag(data.subarray(12, 28));
    const state: State = JSON.parse(
      Buffer.concat([decrypt.update(data.subarray(28)), decrypt.final()]).toString('utf8'),
    );
    for (const name of tables) {
      const fields = columns[name],
        params = fields
          .split(',')
          .map(() => '?')
          .join(',');
      const put = db.prepare('INSERT INTO ' + name + ' (' + fields + ') VALUES (' + params + ')');
      for (const row of state[name]) put.run(...row);
    }
    copyFileSync(file, join(dir, 'changes-before-' + Date.now() + '.sealed'));
  }
  function persist(db: DatabaseSync) {
    const state = Object.fromEntries(
      tables.map((name) => {
        const keys = columns[name].split(',');
        return [
          name,
          db
            .prepare('SELECT ' + columns[name] + ' FROM ' + name)
            .all()
            .map((row) => keys.map((k) => row[k])),
        ];
      }),
    );
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(Buffer.from(captured));
    const payload = Buffer.concat([cipher.update(JSON.stringify(state), 'utf8'), cipher.final()]);
    writeFileSync(file + '.next', Buffer.concat([iv, cipher.getAuthTag(), payload]), { flush: true });
    renameSync(file + '.next', file);
  }
  return { restore, persist };
}
export function workingCopy(testing: boolean) {
  let lookup: Lookup | undefined;
  let retention: PrivateCopy['retention'];
  let accounts: Account[], captured: string, pepper: string;
  let journal: Pick<PrivateCopy, 'persist' | 'restore'> = { persist: () => {}, restore: () => {} };
  if (testing) {
    pepper = randomBytes(32).toString('hex');
    captured = new Date().toISOString();
    accounts = seed.map((a, i) => ({
      ...a,
      id: 'local-' + String(i + 1).padStart(3, '0'),
      producer: '',
      source: 'Local copy',
      fein: a.fein ? encode(pepper, a.fein) : '',
    }));
    // Exercise the same review controls in an isolated test session without a private snapshot.
    accounts[0].currentPolicyExpiration = '2027-02-01';
    accounts[1].contactEmail = 'old-jordan@example.test';
    const records: Record<string, Retention> = {};
    for (const [index, a] of accounts.slice(0, 2).entries()) {
      const items: Retention = {
        Contacts: [a.contactName],
        Policies: index ? [] : ['Sample · ACTIVE · 2026-03-01 · 2027-03-01 · Property'],
        Quotes: index ? [] : ['Property · BOUND · 2026-03-01 · 2027-03-01'],
        Activities: [],
        Documents: [
          index
            ? 'Sample Declaration (1).pdf · OTHER · 2026-03-02'
            : 'Sample Declaration.pdf · POLICY_DOC · 2026-03-01',
        ],
        Invoices: [],
        Commissions: [],
      };
      records[a.id] = items;
      a.detailDate = captured;
      a.history = policyHistory(items);
      a.retained = Object.fromEntries(
        categories.map((k) => [k, items[k].length]),
      ) as Required<Account>['retained'];
    }
    retention = {
      asOf: captured,
      records,
      totals: {
        Contacts: 2,
        Policies: 1,
        Quotes: 1,
        Documents: 2,
        Activities: 0,
        Invoices: 0,
        Commissions: 0,
      },
    };
  } else {
    const data = readSnapshot();
    captured = data.asOf;
    pepper = data.key;
    accounts = importRows(data).accounts;
    retention = loadDetails(data, accounts);
    lookup = loadEvidence(data, accounts);
    const keyFile = join(directory, 'change-key.dpapi');
    if (!existsSync(keyFile)) {
      if (existsSync(join(directory, 'local-changes.sealed'))) throw new Error('Missing local changes key.');
      writeProtected(keyFile, randomBytes(32));
    }
    journal = encryptedChanges(directory, protect(readFileSync(keyFile), true), captured);
  }
  people.owner.name = 'Local reviewer';
  const report = analyze(accounts, lookup);
  const copy: PrivateCopy = {
    retention,
    lookup,
    scan: report,
    baseline: new Map(accounts.map((a) => [a.id, a])),
    captured,
    encode: (digits) => encode(pepper, digits),
    ...journal,
  };
  const matched = new Set(report.pairs.flatMap((p) => [p.left, p.right]));
  const originals = accounts
    .filter((a) => matched.has(a.id))
    .map((a) => ({ ...a, fein: a.fein ? '••-•••' + a.fein.slice(-4) : '' }));
  return { copy, report: { ...report, captured, originals } };
}
