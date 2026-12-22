import type { Account, Review, Values } from './model';
import type { ReviewChoices, ReviewEvidence } from './reviewEvidence';

export const checklist = {
  identity: 'Legal entity and named insured verified',
  fein: 'FEIN ownership or missing FEIN addressed',
  policies: 'Active policies, terms and expirations reconciled',
  contacts: 'Primary, alternate and historical contacts reconciled',
  documents: 'Document contents and retention verified',
  financial: 'Invoices, commissions and other financial links reviewed',
  fields: 'Conflicting field values resolved',
};
export type Gate = keyof typeof checklist;
export const gates = Object.keys(checklist) as Gate[];
export type Readiness = { open: Gate[]; reasons: Partial<Record<Gate, string>> };
export function readiness(
  evidence: ReviewEvidence | undefined,
  checks?: ReviewChoices,
  stale = false,
): Readiness {
  const reasons: Readiness['reasons'] = {};
  if (stale) reasons.identity = 'Source records changed. Review the latest records.';
  if (!evidence) reasons.fields = 'Review evidence unavailable.';
  if (evidence?.flags.some((f) => !f.reviewed)) reasons.fields = 'Review every flagged value below.';
  if (evidence?.people.rows.some((p) => p.handling === 'review'))
    reasons.contacts = 'Resolve contacts marked Needs review.';
  if (evidence?.files.some((f) => !f.contentVerified))
    reasons.documents = 'Repeated filenames require content verification. This copy has metadata only.';
  return { open: gates.filter((g) => !!reasons[g] || !checks?.verified?.includes(g)), reasons };
}
export function reviewLabel(r: Review) {
  if (r.status === 'Pending') return r.investigation ? 'Needs investigation' : 'Pending review';
  if (r.status !== 'Confirmed duplicate') return r.status;
  const source = r.group ?? r;
  return readiness(source.evidence, source.plan.checks, r.stale).open.length
    ? 'Confirmed — corrections required'
    : 'Ready for merger';
}
const canonical = (s: string) =>
  (s || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\bincorporated\b/g, 'inc')
    .replace(/\bcorporation\b/g, 'corp')
    .replace(/[^\p{L}\p{N}]/gu, '');
export function identityWarnings(accounts: Account[], values: Values) {
  const warnings: string[] = [];
  const differ = (list: string[]) => new Set(list.map(canonical).filter(Boolean)).size > 1;
  if (differ(accounts.map((a) => a.type))) warnings.push('Account types differ.');
  if (differ([...accounts.map((a) => a.legalEntityType), values.legalEntityType]))
    warnings.push('Legal entity types differ.');
  const insured = (a: Account) => a.legalName || (a.source === 'website-contact' ? '' : a.name);
  if (differ([...accounts.map(insured), values.legalName || values.name]))
    warnings.push('Insured names differ.');
  return warnings;
}

// Each confirmed connected component has one authoritative master. Separate
// decisions remain constraints even across later proposals or a changed name.
export type Constraints = { masters: string[]; separate?: string; connected?: string; related: string[] };
export function decisionConstraints(history: Review[], accounts: Account[]): Constraints {
  const parent = new Map<string, string>();
  function root(id: string): string {
    while (parent.has(id)) id = parent.get(id)!;
    return id;
  }
  const confirmed = history.filter((r) => r.status === 'Confirmed duplicate' && r.a.id && r.b.id);
  for (const r of confirmed) {
    const a = root(r.a.id),
      b = root(r.b.id);
    if (a !== b) parent.set(a, b);
  }
  const ids = new Set(accounts.map((a) => a.id).filter(Boolean));
  const roots = new Set([...ids].map(root));
  const linked = confirmed.filter((r) => roots.has(root(r.a.id)));
  const masters = [...new Set(linked.map((r) => r.group?.plan.master ?? r[r.plan.master].id))];
  const separate = history.find(
    (r) =>
      ['Related but separate', 'False positive', 'Kept separate', 'Shared entity'].includes(r.status) &&
      r.a.id &&
      r.b.id &&
      roots.has(root(r.a.id)) &&
      roots.has(root(r.b.id)),
  );
  const related = history
    .filter(
      (r) => r.status === 'Related but separate' && r.a.id && r.b.id && (ids.has(r.a.id) || ids.has(r.b.id)),
    )
    .map((r) => r.a.id + ' ↔ ' + r.b.id);
  return {
    masters,
    separate: separate?.id,
    connected: roots.size < ids.size ? linked[0]?.id : undefined,
    related,
  };
}
export function conflictMessage(links: Constraints | undefined, master: string, separating = false) {
  if (!links) return '';
  const hint = ' Reopen the earlier Owner decision in Reviewed to change it.';
  if (separating)
    return links.connected ? 'These accounts are already connected by a confirmed duplicate.' + hint : '';
  if (links.separate) return 'An earlier Owner decision keeps these accounts separate.' + hint;
  if (links.masters.some((id) => id !== master))
    return 'A prior decision requires master ' + links.masters.join(' or ') + '.' + hint;
  return '';
}

export function confirmationBlock(
  accounts: Account[],
  master: string,
  values: Values,
  checks: ReviewChoices | undefined,
  links?: Constraints,
  original?: Account,
) {
  const message = conflictMessage(links, master);
  if (message) return message;
  if (accounts.some((a) => a.id && a.fein && a.id !== master))
    return 'FEIN stays on its saved account. Choose that account as master or investigate separately.';
  if (
    identityWarnings(original ? [...accounts, original] : accounts, values).length &&
    (!checks?.verified?.includes('identity') || !checks.identityNote?.trim())
  )
    return 'Verify legal identity and describe your evidence before confirming.';
  return '';
}
