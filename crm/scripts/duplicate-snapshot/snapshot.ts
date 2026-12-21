import { createHash } from 'node:crypto';
import { blank, type Account } from '../../src/features/duplicates/model';
import { assess, sharedSites, type Rating, type Reason } from '../../../shared/duplicateRules';
import type { Lookup } from './evidence';

export type Snapshot = {
  source: 'main';
  asOf: string;
  key: string;
  unique: number;
  stats: {
    scanned: number;
    fetched: number;
    more: boolean;
    active: number;
    stage: Record<string, number>;
    valid: number;
    distinct: number;
    missing: number;
    invalid: number;
    reused: number;
    shared_pairs: number;
    affected: number;
  };
  rows: string[][];
};
export function encode(pepper: string, digits: string) {
  return (
    createHash('sha256')
      .update(pepper + digits, 'ascii')
      .digest('hex') +
    ':' +
    digits.slice(-4)
  );
}
export function importRows(input: Snapshot) {
  const { stats, rows } = input;
  if (
    input.source !== 'main' ||
    !Number.isFinite(Date.parse(input.asOf)) ||
    !/^[a-f0-9]{64}$/.test(input.key) ||
    stats.more ||
    stats.scanned !== stats.fetched ||
    stats.active !== rows.length ||
    input.unique !== rows.length ||
    !rows.length ||
    stats.invalid !== 0 ||
    stats.valid + stats.missing !== rows.length
  )
    throw new Error('Snapshot totals or source failed validation.');
  const accounts = rows.map((values, i): Account => {
    const [stage, type, name, legalName, address, city, state, zip, token, suffix] = values;
    if (
      values.length !== 10 ||
      values.some((v) => typeof v !== 'string') ||
      !['LEAD', 'CLIENT'].includes(stage) ||
      !['ASSOCIATION', 'COMMERCIAL_OTHER', 'PERSONAL'].includes(type) ||
      !name.trim() ||
      ((token || suffix) && !(/^[a-f0-9]{64}$/.test(token) && /^\d{4}$/.test(suffix)))
    )
      throw new Error('Invalid account at position ' + i);
    return {
      ...blank(),
      id: 'local-' + String(i + 1).padStart(3, '0'),
      version: 1,
      stage: stage as Account['stage'],
      type: type as Account['type'],
      name,
      legalName,
      address,
      city,
      state,
      zip,
      fein: token ? token + ':' + suffix : '',
      producer: '',
      source: 'Local copy',
    };
  });
  const report = analyze(accounts);
  if (
    report.leads !== (stats.stage.LEAD ?? 0) ||
    report.clients !== (stats.stage.CLIENT ?? 0) ||
    report.populated !== stats.valid ||
    report.distinct !== stats.distinct ||
    report.sharedNumbers !== stats.reused ||
    report.sharedAccounts !== stats.affected ||
    report.reasons.fein !== stats.shared_pairs
  )
    throw new Error('Local totals differ from the source scan.');
  return { accounts, report };
}
export type Candidate = Rating & {
  left: string;
  right: string;
  reason: Exclude<Reason, 'manual'>;
  conflict: boolean;
  locationDiffers: boolean;
};
export function analyze(accounts: Account[], lookup?: Lookup) {
  const pairs: Candidate[] = [];
  const sites = sharedSites(accounts);
  const priorities = { blocked: 0, likely: 0, possible: 0, info: 0 };
  let checkedContacts = 0;
  const reasons = { fein: 0, both: 0, name: 0, address: 0, shared: 0 };
  const group = new Map<string, number>();
  const matched = new Set<string>();
  const components = new Map<string, string>();
  function root(id: string) {
    while (components.has(id)) id = components.get(id)!;
    return id;
  }
  const counts = { leadLead: 0, leadClient: 0, clientClient: 0 };
  let leads = 0,
    populated = 0,
    withAddress = 0,
    leadFeins = 0,
    clientFeins = 0;
  for (const [i, a] of accounts.entries()) {
    if (a.stage === 'LEAD') leads++;
    if (a.address.trim()) withAddress++;
    if (a.fein) {
      populated++;
      if (a.stage === 'LEAD') leadFeins++;
      else clientFeins++;
      group.set(a.fein, (group.get(a.fein) ?? 0) + 1);
    }
    for (let j = 0; j < i; j++) {
      const b = accounts[j];
      const facts = lookup?.(a, b);
      const result = assess(a, b, sites, facts);
      if (!result || result.reason === 'manual') continue;
      if (facts) checkedContacts++;
      const { reason, priority, basis } = result;
      priorities[priority]++;
      const city = a.city.trim().toLowerCase(),
        other = b.city.trim().toLowerCase();
      const locationDiffers = !!(
        (a.state && b.state && a.state.toLowerCase() !== b.state.toLowerCase()) ||
        (a.zip && b.zip && a.zip.slice(0, 5) !== b.zip.slice(0, 5)) ||
        (city && other && city !== other)
      );
      pairs.push({
        left: a.id,
        right: b.id,
        reason,
        priority,
        basis,
        inquiry: result.inquiry,
        conflict: !!(a.fein && b.fein && a.fein !== b.fein),
        locationDiffers,
      });
      reasons[reason]++;
      if (reason === 'shared') continue;
      if (a.stage !== b.stage) counts.leadClient++;
      else if (a.stage === 'CLIENT') counts.clientClient++;
      else counts.leadLead++;
      matched.add(a.id);
      matched.add(b.id);
      if (root(a.id) !== root(b.id)) components.set(root(a.id), root(b.id));
    }
  }
  const shared = [...group.values()].filter((n) => n > 1);
  const size = new Map<string, number>();
  for (const id of matched) size.set(root(id), (size.get(root(id)) ?? 0) + 1);
  const candidates = pairs.filter((p) => p.reason !== 'shared');
  return {
    leads,
    clients: accounts.length - leads,
    populated,
    missing: accounts.length - populated,
    leadFeins,
    clientFeins,
    withAddress,
    distinct: group.size,
    sharedNumbers: shared.length,
    sharedAccounts: shared.reduce((a, b) => a + b, 0),
    reasons,
    priorities,
    checkedContacts,
    comparisons: (accounts.length * (accounts.length - 1)) / 2,
    potential: candidates.length,
    records: matched.size,
    candidateMissing: accounts.filter((a) => matched.has(a.id) && !a.fein).length,
    groups: size.size,
    largest: Math.max(0, ...size.values()),
    counts,
    conflicts: candidates.filter((p) => p.conflict).length,
    otherLocation: candidates.filter((p) => p.locationDiffers).length,
    pairs: pairs.map((p) => ({ ...p, group: p.reason === 'shared' ? p.left + '-' + p.right : root(p.left) })),
  };
}
