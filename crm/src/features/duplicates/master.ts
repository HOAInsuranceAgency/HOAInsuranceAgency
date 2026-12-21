import type { Account, Retention } from './model';

export type History = { active: number; through: string[]; bound: number; verifiedLegalName?: string };

// Read the protected summary columns, never an arbitrary date in the filename or policy number.
export function policyHistory(links: Retention): History {
  const active = links.Policies.map((row) => row.split(' · ')).filter((parts) => parts[1] === 'ACTIVE');
  const through = [
    ...new Set(active.map((parts) => parts[3]).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))),
  ].sort();
  return {
    active: active.length,
    through,
    bound: links.Quotes.filter((q) => q.split(' · ').includes('BOUND')).length,
  };
}

export function masterRecommendation(accounts: Account[]) {
  const ranked = accounts
    .filter((a) => a.id)
    .map((account) => {
      const a = account,
        h = a.history;
      const docs = a.retained?.Documents ?? 0,
        activities = a.retained?.Activities ?? 0;
      const verified = !!a.legalName && h?.verifiedLegalName === a.legalName;
      const detailed = a.notes?.trim().length >= 250;
      const evidence = [
        ...(a.stage === 'CLIENT' ? ['Existing client'] : []),
        ...(h?.active ? ['Active policy'] : []),
        ...(h?.bound ? ['Bound quote'] : []),
        ...(verified ? ['Verified legal name'] : a.legalName ? ['Legal name on file'] : []),
        ...(detailed ? ['Detailed notes'] : []),
        ...(a.propertyType && a.propertyType !== 'NOT_RECORDED' ? ['Property type recorded'] : []),
        ...(docs ? [docs + ' document' + (docs === 1 ? '' : 's')] : []),
        ...(activities ? [activities + ' activities'] : []),
      ];
      const completeness = [
        a.legalName,
        a.unitCount,
        a.county,
        a.address,
        a.contactName,
        a.contactEmail,
        a.contactPhone,
        a.propertyType !== 'NOT_RECORDED' && a.propertyType,
        a.currentPolicyExpiration,
        a.legalEntityType,
        a.totalInsuredValue,
      ].filter(Boolean).length;
      // Coverage and established client relationships outrank volume. Cap the history
      // contribution so repeated automatic activity cannot eclipse substantive records.
      const history = Number(detailed) * 3 + Math.min(4, docs) + Math.min(3, Math.floor(activities / 15));
      const rank = [
        Number(!!h?.active),
        Number(!!h?.bound),
        Number(a.stage === 'CLIENT'),
        Number(verified),
        history,
        Number(!!a.legalName),
        completeness,
      ];
      return { account, evidence, rank };
    });
  ranked.sort((a, b) => {
    for (let i = 0; i < a.rank.length; i++) if (a.rank[i] !== b.rank[i]) return b.rank[i] - a.rank[i];
    return a.account.id === b.account.id ? 0 : a.account.id < b.account.id ? -1 : 1;
  });
  const best = ranked[0];
  if (!best) return;
  const tied = ranked.length > 1 && best.rank.every((n, i) => ranked[1].rank[i] === n);
  return {
    id: best.account.id,
    name: best.account.name,
    reasons: best.evidence.length ? best.evidence : ['Available account details'],
    tied,
  };
}
