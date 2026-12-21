import {
  contactPreview,
  keys,
  locationText,
  type Account,
  type Review,
  type GroupPlan,
  type Values,
} from './model';

// A search result explains where the text appeared. It never changes the
// matching rules or automatically pulls another insured into a review.
export function additionalAccounts(accounts: Account[], exclude: Set<string>, query: string) {
  const search = query.toLowerCase().trim();
  if (!search) return [];
  const terms = search.split(/\s+/);
  const matches = (text: string) => terms.every((t) => text.toLowerCase().includes(t));
  const exactId = /^#(\d+)$/.exec(search);
  const found: { account: Account; basis: string; rank: number }[] = [];
  for (const account of accounts) {
    if (exclude.has(account.id)) continue;
    const id = account.id.toLowerCase();
    const address = locationText(account);
    if (id === search || (exactId && id === 'local-' + exactId[1].padStart(3, '0')))
      found.push({ account, basis: 'Account ID', rank: 0 });
    else if (exactId) continue;
    else if (matches(account.name)) found.push({ account, basis: 'Account name', rank: 1 });
    else if (matches(account.legalName)) found.push({ account, basis: 'Legal name', rank: 1 });
    else if (matches(address)) found.push({ account, basis: 'Address only', rank: 3 });
    else if (matches([account.name, account.legalName, address, id].join(' ')))
      found.push({ account, basis: matches(id) ? 'Account ID' : 'Multiple fields', rank: 2 });
  }
  return found.sort((a, b) => a.rank - b.rank || a.account.name.localeCompare(b.account.name));
}

// Only saved accounts with current values can participate. Drafts and hard
// blocks keep their own investigation. Never connect a group via a shared office.
export function reviewGroups(items: Review[]): Review[][] {
  const open = items.filter(
    (r) =>
      r.status === 'Pending' &&
      r.a.id &&
      r.b.id &&
      !r.stale &&
      !r.unsaved &&
      r.reason !== 'fein' &&
      (r.manuallyGrouped || (r.reason !== 'shared' && r.reason !== 'manual')),
  );
  const parent = new Map<string, string>();
  function root(id: string) {
    while (parent.has(id)) id = parent.get(id)!;
    return id;
  }
  for (const { a, b } of open) {
    const left = root(a.id),
      right = root(b.id);
    if (left !== right) parent.set(left, right);
  }
  const groups = new Map<string, Review[]>();
  for (const r of open) {
    const id = root(r.a.id);
    const list = groups.get(id) ?? [];
    list.push(r);
    groups.set(id, list);
  }
  return [...groups.values()].filter((list) => list.length > 1);
}
export function members(items: Review[]) {
  return [...new Map(items.flatMap((r) => [r.a, r.b]).map((a) => [a.id, a])).values()];
}
export function completeGroup(items: Review[]) {
  const accounts = members(items);
  return (
    accounts.length >= 3 &&
    !items.some((r) => r.conflict) &&
    items.length === (accounts.length * (accounts.length - 1)) / 2
  );
}
export function selectSources(
  accounts: Account[],
  preferred: Account,
  master = preferred.id,
): GroupPlan['choices'] {
  return Object.fromEntries(
    keys.map((k) => [
      k,
      k === 'fein' ? master : preferred[k] ? preferred.id : (accounts.find((a) => a[k])?.id ?? preferred.id),
    ]),
  ) as GroupPlan['choices'];
}
export function groupPreview(accounts: Account[], plan: GroupPlan): Values {
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const values = Object.fromEntries(
    keys.map((k) => [k, plan.edits?.[k] ?? byId.get(plan.choices[k])?.[k] ?? '']),
  ) as Values;
  values.fein = byId.get(plan.master)?.fein ?? '';
  return contactPreview(values, plan, (k) => byId.get(plan.choices[k]));
}
export function today(date = new Date()) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
}
export function dueLabel(date: string) {
  const current = today();
  return (
    (date < current ? 'Overdue' : date === current ? 'Due today' : 'Follow up') +
    ' · ' +
    new Date(date + 'T12:00:00').toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    })
  );
}
