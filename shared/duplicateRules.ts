/** Account identity comparisons only. Preserve the user's original values for the proposal. */
export interface Identity {
  name: string;
  legalName?: string;
  type?: string;
  fein?: string;
  address?: string;
  city?: string;
  state?: string;
  zip?: string;
  contactName?: string;
  contactEmail?: string;
  contactPhone?: string;
  unitCount?: string;
  source?: string;
}

export function normalizedFein(input = ''): string | null {
  const text = input.replace(/\s/g, '');
  if (!text) return '';
  return /^\d{2}-?\d{7}$/.test(text) ? text.replace('-', '') : null;
}

export function maskFein(value?: string) {
  const digits = normalizedFein(value);
  return digits ? '••-•••' + digits.slice(-4) : '';
}

function clean(value = '') {
  return value
    .normalize('NFD')
    .toLowerCase()
    .replace(/\p{M}/gu, '')
    .replace(/\b([hc])\.\s*o\.\s*a\.?/g, '$1oa')
    .replace(/['’]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const phases = ['', 'i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x'];
function nameKey(value?: string) {
  const name = clean(value);
  // Keep the street number and phase qualifiers when a street is the account's name.
  const core = (
    name.match(/^\d+\w? /)
      ? name.replace(/\b[a-z]+\b/g, (word) =>
          Object.hasOwn(aliases, word) && types.has(aliases[word]) ? aliases[word] : word,
        )
      : name
  )
    .replace(
      /\b(phase|section|building) (i|ii|iii|iv|v|vi|vii|viii|ix|x)\b/g,
      (_, label: string, roman: string) => label + ' ' + phases.indexOf(roman),
    )
    .replace(
      /\b(home ?owners?|condominium|condo|association|assoc|assn|hoa|coa|inc|incorporated|llc|the)\b/g,
      ' ',
    )
    .trim()
    .split(/\s+/);
  return {
    text: core.join(''),
    qualifiers: core
      .filter(
        (word) =>
          /\d/.test(word) || phases.includes(word) || /^(master|sub|north|south|east|west)$/.test(word),
      )
      .join('|'),
  };
}

const editLimit = (n: number) => (n < 5 ? 0 : n < 11 ? 1 : 2);
// Banded edit distance with adjacent transpositions. Avoid quadratic work for long addresses.
function close(a: string, b: string) {
  if (!a || !b) return false;
  if (a === b) return true;
  const length = Math.min(a.length, b.length);
  const limit = editLimit(length);
  if (!limit || Math.abs(a.length - b.length) > limit) return false;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  let older = previous;
  for (let i = 1; i <= a.length; i++) {
    const row: number[] = [i];
    for (let j = Math.max(1, i - limit); j <= Math.min(b.length, i + limit); j++) {
      row[j] = Math.min(
        (previous[j] ?? Infinity) + 1,
        (row[j - 1] ?? Infinity) + 1,
        (previous[j - 1] ?? Infinity) + Number(a[i - 1] !== b[j - 1]),
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        row[j] = Math.min(row[j], (older[j - 2] ?? Infinity) + 1);
    }
    older = previous;
    previous = row;
  }
  return previous[b.length] <= limit;
}

const aliases: Record<string, string> = {
  north: 'n',
  south: 's',
  east: 'e',
  west: 'w',
  northeast: 'ne',
  northwest: 'nw',
  southeast: 'se',
  southwest: 'sw',
  street: 'st',
  road: 'rd',
  avenue: 'ave',
  lane: 'ln',
  drive: 'dr',
  court: 'ct',
  boulevard: 'blvd',
  highway: 'hwy',
  circle: 'cir',
  way: 'way',
  trail: 'trl',
  place: 'pl',
  terrace: 'ter',
  parkway: 'pkwy',
};
const compass = /^(n|s|w|e|ne|se|nw|sw)$/;
const types = new Set(Object.values(aliases).filter((token) => !compass.test(token)));
// A literal street in the name is weak evidence of the insured. Compare the
// organization words separately, so “12 Main St” and “12 Main St LLC” differ.
function streetTitle(value = '') {
  const words = clean(value)
    .replace(/\bl l c\b/g, 'llc')
    .split(' ');
  if (!/^\d+[a-z]?$/.test(words[0])) return;
  const end = words.findIndex((w, i) => i >= 2 && types.has(Object.hasOwn(aliases, w) ? aliases[w] : w));
  if (end < 0) return;
  const tail = words
    .slice(end + 1)
    .join(' ')
    .replace(/\b(home ?owners?|condominium|condo|assoc|assn|association|hoa|coa)\b/g, 'association')
    .replace(/(association\s+)+association/g, 'association')
    .replace(/\bincorporated\b/g, 'inc')
    .replace(/\blimited liability company\b/g, 'llc');
  return { street: words.slice(0, end + 1).join(' '), entity: tail };
}
function streetEvidence(a: Identity, b: Identity) {
  const title = (x: Identity) => streetTitle(x.legalName) ?? streetTitle(x.name);
  const left = title(a),
    right = title(b);
  if (!left || !right) return;
  if (!addressMatch({ ...a, address: left.street }, { ...b, address: right.street })) return;
  if (left.entity !== right.entity && !close(left.entity, right.entity)) return 'distinct';
  if (!left.entity && !right.entity) return 'bare';
}
function street(value = '') {
  const line = clean(value.replace(/#/g, ' unit '));
  const unit = line.match(/\b(?:apt|apartment|suite|ste|unit) (\w+)\b/)?.[1];
  const building = line.match(/\b(?:bldg|building) (\w+)\b/)?.[1];
  const words = line
    .split(/\s+(?:bldg|building|apt|apartment|suite|ste|unit)\b/)[0]
    .split(' ')
    .map((word) => (Object.hasOwn(aliases, word) ? aliases[word] : word));
  const number = words.shift() ?? '';
  const before = compass.test(words[0]) ? words.shift() : '';
  const after = compass.test(words.at(-1) ?? '') ? words.pop() : '';
  const suffix = types.has(words.at(-1) ?? '') ? words.pop() : '';
  const text = words.join('');
  return { number, before, after, suffix, text, unit, building, digits: text.match(/\d+/g)?.join('|') };
}

function addressMatch(a: Identity, b: Identity) {
  const state = clean(a.state),
    other = clean(b.state);
  if (state && other && state !== other) return false;
  const zip = a.zip?.trim().slice(0, 5);
  const sameZip = zip && /^\d{5}$/.test(zip) && zip === b.zip?.trim().slice(0, 5);
  if (!sameZip && !(state && state === other && clean(a.city) && clean(a.city) === clean(b.city)))
    return false;
  const x = street(a.address),
    y = street(b.address);
  if (
    !/^\d/.test(x.number) ||
    x.number !== y.number ||
    x.digits !== y.digits ||
    x.before !== y.before ||
    x.after !== y.after ||
    (x.suffix && y.suffix && x.suffix !== y.suffix) ||
    (x.building && y.building && x.building !== y.building) ||
    (x.unit && y.unit && x.unit !== y.unit)
  )
    return false;
  const shortSwap =
    sameZip &&
    x.suffix &&
    x.suffix === y.suffix &&
    x.text.length === 3 &&
    (x.text[1] + x.text[0] + x.text[2] === y.text || x.text[0] + x.text[2] + x.text[1] === y.text);
  return !!(close(x.text, y.text) || shortSwap);
}

export const reasons = {
  fein: 'FEIN already assigned',
  both: 'Similar name and address',
  name: 'Similar name',
  address: 'Similar property address',
  shared: 'Shared address',
  manual: 'Flagged manually',
};
export type Reason = keyof typeof reasons;
function feinKey(input = '') {
  // The private copy stores protected tokens. Neither blanks nor masked suffixes establish identity.
  return /^[a-f0-9]{64}:\d{4}$/.test(input) ? input : normalizedFein(input);
}
export function detect(a: Identity, b: Identity): Reason | undefined {
  const fein = feinKey(a.fein);
  if (fein && fein === feinKey(b.fein)) return 'fein';
  const left = [a.name, a.legalName].map(nameKey);
  const right = [b.name, b.legalName].map(nameKey);
  const name = left.some((x) => right.some((y) => x.qualifiers === y.qualifiers && close(x.text, y.text)));
  const address = addressMatch(a, b);
  if (name && streetEvidence(a, b) === 'distinct') return 'shared';
  if (name) return address ? 'both' : 'name';
  if (address) return a.type === 'PERSONAL' || b.type === 'PERSONAL' ? 'shared' : 'address';
}

export const priorities = {
  blocked: 'Blocked FEIN',
  likely: 'Likely duplicate',
  possible: 'Possible duplicate',
  info: 'Shared address',
} as const;
export type Priority = keyof typeof priorities;
export type Rating = { priority: Priority; basis: string; inquiry?: 'Repeat inquiry' | 'Contact inquiry' };
export type Evidence = {
  contactName: boolean;
  email: boolean;
  phone: boolean;
  webContact: boolean;
  units?: boolean;
  expiration?: boolean;
  bothWeb?: boolean;
  minutesApart?: number;
};

// A building is counted once per distinct legal entity. Suites may differ, buildings may not.
function site(a: Identity) {
  const s = street(a.address);
  const zip = a.zip?.trim().slice(0, 5);
  if (!zip || !/^\d{5}$/.test(zip) || !/^\d/.test(s.number) || !s.text) return '';
  return [zip, s.number, s.before, s.text, s.suffix, s.after, s.building].join('|');
}
export function sharedSites(accounts: Identity[]) {
  const locations = new Map<string, Set<string>>();
  for (const a of accounts) {
    if (a.type === 'PERSONAL' || !a.legalName) continue;
    const key = site(a);
    const legal = nameKey(a.legalName).text;
    if (!key || !legal) continue;
    const names = locations.get(key) ?? new Set<string>();
    names.add(legal);
    locations.set(key, names);
  }
  return new Set([...locations].filter(([, names]) => names.size >= 3).map(([key]) => key));
}

function contactEvidence(a: Identity, b: Identity): Evidence {
  const phone = (value = '') => value.replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
  const email = (value = '') => value.trim().toLowerCase();
  const website = (x: Identity) => /^(website(?:-contact|-quote)?|organic_website)$/i.test(x.source ?? '');
  const inquiry = (left: Identity, right: Identity) =>
    website(left) &&
    !!clean(left.name) &&
    (clean(left.name) === clean(right.contactName) ||
      (left.source === 'website-contact' && clean(left.name) === clean(left.contactName)));
  return {
    contactName: !!clean(a.contactName) && clean(a.contactName) === clean(b.contactName),
    phone: phone(a.contactPhone).length === 10 && phone(a.contactPhone) === phone(b.contactPhone),
    email: email(a.contactEmail).includes('@') && email(a.contactEmail) === email(b.contactEmail),
    webContact: inquiry(a, b) || inquiry(b, a),
    bothWeb: website(a) && website(b),
    units:
      Number(a.unitCount) > 0 && Number(b.unitCount) > 0
        ? Number(a.unitCount) === Number(b.unitCount)
        : undefined,
  };
}

/** Used by the offline scan and every form, including direct save requests. */
export function assess(
  a: Identity,
  b: Identity,
  sites: ReadonlySet<string>,
  evidence?: Evidence,
  manual = false,
): (Rating & { reason: Reason }) | undefined {
  let reason = detect(a, b) ?? (manual ? 'manual' : undefined);
  if (!reason) return;
  if (reason === 'fein')
    return {
      reason,
      priority: 'blocked',
      basis: 'This FEIN is already assigned. Only one account may use it.',
    };
  const facts = evidence ?? contactEvidence(a, b);
  const titleMatch = streetEvidence(a, b);
  const sharedContact = facts.contactName && facts.email && facts.phone;
  const aKey = feinKey(a.fein),
    bKey = feinKey(b.fein);
  const siteKey = reason === 'address' && site(a);
  const legalA = nameKey(a.legalName).text,
    legalB = nameKey(b.legalName).text;
  const distinct = legalA && legalB && !close(legalA, legalB);
  const differentEntity = titleMatch === 'distinct' || !!distinct;
  // Website contact forms can supply a person's name in place of an insured.
  // Matching a property manager alone never establishes a duplicate.
  const contactOnly = facts.webContact && reason === 'name' && !addressMatch(a, b);
  const repeat =
    facts.bothWeb &&
    sharedContact &&
    !differentEntity &&
    a.type === b.type &&
    (reason === 'both' ||
      (reason === 'name' && !contactOnly && (!a.address || !b.address)) ||
      (reason === 'address' && facts.webContact && facts.units));
  const inquiry = facts.webContact ? 'Contact inquiry' : repeat ? 'Repeat inquiry' : undefined;
  const named = (x: Identity) => x.legalName?.trim() || (x.type === 'COMMERCIAL_OTHER' && x.name.trim());
  if (siteKey && sites.has(siteKey) && siteKey === site(b) && named(a) && named(b)) reason = 'shared';
  if (reason === 'shared')
    return {
      reason,
      priority: 'info',
      basis:
        titleMatch === 'distinct'
          ? 'The names share a street, but their organization details differ. Verify the insured separately.'
          : siteKey
            ? 'Different organizations share this building. A shared office or manager alone is weak evidence.'
            : 'A unit owner can share the association’s property address. Verify the insured.',
    };
  let priority: Priority = 'possible';
  let basis: string;
  if (aKey && bKey && aKey !== bKey) basis = 'Different FEINs. Verify the legal entities.';
  else if (contactOnly)
    basis =
      'A website contact name matches. Check the named insured and coverage before treating these inquiries as duplicates.';
  else if (a.type !== b.type)
    basis = 'Different account types. Check whether the same person requested separate coverage.';
  else if (facts.units === false)
    basis = 'Unit counts differ. Check which property and insured each inquiry covers.';
  else if (differentEntity) basis = 'Different legal names. Verify the insured before confirming.';
  else if (titleMatch === 'bare' && !(repeat && facts.units))
    basis = 'The name is a street address. Check the insured and unit before confirming.';
  else if (repeat && !facts.webContact && (reason === 'both' || facts.units)) {
    priority = 'likely';
    basis = 'Repeated website submissions for the same insured and property details.';
  } else if (
    facts.webContact &&
    (reason === 'both' || reason === 'address') &&
    !(sharedContact && facts.units)
  )
    basis = 'The inquiry uses a contact name. Check the insured, property and units.';
  else if (reason === 'both') {
    priority = 'likely';
    basis = 'Name and property address match after normalization or minor spelling corrections.';
  } else if (
    reason === 'address' &&
    a.type === 'ASSOCIATION' &&
    facts.webContact &&
    sharedContact &&
    facts.units
  ) {
    priority = 'likely';
    basis =
      'The website inquiry is named for the association contact. Address, contact name, email, phone and units match.';
  } else if (reason === 'name') basis = 'Similar names. Verify the property address and insured.';
  else if (reason === 'address') basis = 'Similar address. Check the legal name and unit.';
  else basis = 'Manual comparison requested.';
  if (facts.bothWeb && facts.minutesApart !== undefined) {
    const m = facts.minutesApart;
    const time =
      m < 1
        ? 'less than a minute'
        : m < 60
          ? 'about ' + Math.round(m) + ' min'
          : m < 1440
            ? 'about ' + Math.round(m / 60) + ' hr'
            : 'about ' + Math.round(m / 1440) + ' days';
    basis += ' Website forms arrived ' + time + ' apart.';
  }
  if (sharedContact && !(reason === 'address' && priority === 'likely'))
    basis += ' Contact name, email and phone match.';
  if (facts.expiration) basis += ' Policy expiration matches.';
  return { reason, priority, basis, inquiry };
}

// Candidate lookup must include every possible result of detect(). Exact
// qualifiers are mandatory. Split a name into one more block than the allowed
// errors, leaving a gap between blocks so a transposition cannot spoil two.
// The ends stay anchored. The middle block can move by up to two characters.
export function duplicateBuckets(a: Identity, lookup = false): string[] {
  const keys = new Set<string>();
  const fein = normalizedFein(a.fein);
  if (fein) keys.add('fein:' + fein);
  const number = street(a.address).number;
  const zip = a.zip?.trim().slice(0, 5);
  if (/^\d/.test(number)) {
    if (zip && /^\d{5}$/.test(zip)) keys.add('zip:' + zip + ':' + number);
    if (clean(a.state) && clean(a.city))
      keys.add('city:' + clean(a.state) + ':' + clean(a.city) + ':' + number);
  }
  for (const value of [a.name, a.legalName]) {
    const { text, qualifiers } = nameKey(value);
    if (!text) continue;
    const n = text.length;
    const radius = lookup ? editLimit(n) : 0;
    for (let len = n - radius; len <= n + radius; len++) {
      if (Math.abs(n - len) > editLimit(Math.min(n, len))) continue;
      const limit = editLimit(len),
        width = Math.floor((len - limit) / (limit + 1));
      const group = 'name:' + qualifiers + ':' + len + ':';
      keys.add(group + 'left:' + text.slice(0, width));
      if (limit) keys.add(group + 'right:' + text.slice(-width));
      if (limit === 2)
        for (let delta = -radius; delta <= radius; delta++) {
          const offset = width + 1 + delta;
          keys.add(group + 'middle:' + text.slice(offset, offset + width));
        }
    }
  }
  return [...keys];
}
