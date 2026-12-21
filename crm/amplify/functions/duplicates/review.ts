import {
  decisionConstraints,
  conflictMessage,
  gates,
  identityWarnings,
  readiness,
} from '../../../../shared/duplicates/safeguards';
import { DatabaseSync } from 'node:sqlite';
import { createHmac, randomUUID } from 'node:crypto';
import {
  blank,
  attributes,
  defaultProposal,
  keys,
  people,
  decisionOptions,
  isSeparate,
  preview,
  type User,
  type Match,
  type Check,
  type Account,
  type Request,
  type Result,
  type Pair,
  type GroupPlan,
  type GroupDecision,
  type Overrides,
  type Field,
  type Proposal,
  type Review,
  type Summary,
  type Audit,
  type AuditPage,
  type AuditRequest,
} from '../../../../shared/duplicates/model';
import {
  normalizedFein,
  maskFein,
  assess,
  sharedSites,
  priorities,
  type Reason,
  type Rating,
} from '../../../../shared/duplicateRules';
import type { Evidence } from '../../../../shared/duplicateRules';
import { validateAccountFields } from '../../../../shared/accountValidation';
import {
  reviewEvidence,
  reviewSources,
  type ReviewChoices,
} from '../../../../shared/duplicates/reviewEvidence';
import {
  completeGroup,
  groupPreview,
  members,
  reviewGroups,
  today,
} from '../../../../shared/duplicates/groups';

export class InputError extends Error {}
function requireInput(ok: unknown, message: string): asserts ok {
  if (!ok) throw new InputError(message);
}
function text(value: unknown, length = 500) {
  requireInput(typeof value === 'string' && value.length <= length, 'Check the field length and try again.');
  return value.trim();
}
const redact = (value: string) => value.replace(/\b\d{2}[\s-]*\d(?:[\s-]*\d){6}\b/g, '[masked]');
const masked = (fein: string) =>
  /^[a-f0-9]{64}:\d{4}$/.test(fein) ? '••-•••' + fein.slice(-4) : maskFein(fein);
const snapshot = (a: Account): Account => ({ ...a, fein: masked(a.fein) });
const identity = (a: Account) => [a.type, a.name, a.legalName, a.fein, a.address, a.city, a.state, a.zip];
const matchIdentity = (a: Account) => [
  ...identity(a),
  ...(a.legalEntityType ? [a.legalEntityType] : []),
  a.contactName,
  a.contactEmail,
  a.contactPhone,
  a.unitCount,
  a.currentPolicyExpiration,
];
const pairKey = (a: Account, b: Account) => [a.id, b.id].sort().join('/');
const conflict = (a: Account, b: Account) => !!(a.fein && b.fein && a.fein !== b.fein);
const privileged = (actor: User) => actor === 'owner' || actor === 'admin';
const allowed = (actor: User, a: Account) => privileged(actor) || people[actor].name === a.producer;
const parse = <T>(row: unknown) => JSON.parse((row as { body: string }).body) as T;
function validateOverrides(raw: Overrides | undefined) {
  if (raw === undefined) return;
  requireInput(raw && typeof raw === 'object' && !Array.isArray(raw), 'Check your edited values.');
  const edits: Overrides = {};
  for (const field of Object.keys(raw) as Field[]) {
    requireInput(
      keys.includes(field) && field !== 'fein',
      'FEIN and system fields cannot be manually overridden.',
    );
    const value = text(raw[field], field === 'notes' ? 10000 : field === 'name' ? 200 : 500);
    requireInput(value, 'Enter a value or revert to the selected source.');
    if (field === 'currentPolicyExpiration') {
      const date = new Date(value + 'T12:00:00');
      requireInput(!isNaN(date.getTime()) && today(date) === value, 'Enter a valid expiration date.');
    }
    edits[field] = value;
  }
  const issues = validateAccountFields(edits);
  requireInput(!issues.length, issues.join(' '));
  return Object.keys(edits).length ? edits : undefined;
}
function validatePlan(pair: Pair, plan: Proposal | undefined, ownerDecision = false) {
  requireInput(
    plan && ['a', 'b'].includes(plan.master) && plan.choices,
    'Choose a master and review the selected values.',
  );
  requireInput(pair[plan.master].id, 'A draft cannot be the master account.');
  const copy = defaultProposal(pair);
  requireInput(
    ownerDecision || (!plan.edits && !plan.checks),
    'Only the Owner can edit proposed values during review.',
  );
  if (plan.edits) copy.edits = validateOverrides(plan.edits);
  copy.master = plan.master;
  for (const key of keys) {
    if (key === 'fein') {
      requireInput(
        plan.choices.fein === plan.master || (!pair.a.fein && !pair.b.fein),
        'FEIN must stay with the selected master.',
      );
      copy.choices.fein = plan.master;
      continue;
    }
    const source = plan.choices[key] ?? (!pair.a[key] && !pair.b[key] ? 'a' : undefined);
    requireInput(source === 'a' || source === 'b', 'Choose one source for each field.');
    requireInput(
      pair[source][key] || (!pair.a[key] && !pair.b[key]),
      'A blank cannot replace a saved value.',
    );
    copy.choices[key] = source;
  }
  return copy;
}

type Scan = {
  pairs: (Rating & { left: string; right: string; reason: Reason })[];
  comparisons: number;
  priorities: Record<string, number>;
  checkedContacts: unknown;
};
export interface HostedData {
  kind: 'hosted';
  actor: string;
  displayName: string;
  canRead: (id: string) => boolean;
  accountId?: string;
  savedAt: string;
  retention?: Summary['retention'];
  baseline: ReadonlyMap<string, Account>;
  restore: (db: DatabaseSync) => void;
}

export interface PrivateCopy {
  kind?: 'private';
  retention?: Summary['retention'];
  lookup?: (a: Account, b: Account) => Evidence | undefined;
  scan?: Scan;
  baseline: ReadonlyMap<string, Account>;
  captured: string;
  encode: (digits: string) => string;
  restore: (db: DatabaseSync) => void;
  persist: (db: DatabaseSync) => void;
}

// Reconstruct evidence from server snapshots. The browser may submit choices,
// never contact snapshots, document metadata, verification results or policy values.
function checkedEvidence(
  accounts: Account[],
  plan: Proposal | GroupPlan,
  values: ReturnType<typeof preview>,
  retention: Summary['retention'],
  raw?: ReviewChoices,
) {
  const input = { accounts, values, retention, sources: reviewSources(accounts, plan.choices, plan.edits) };
  const initial = reviewEvidence(input);
  if (raw === undefined) return initial;
  const object = (x: unknown) => !!x && typeof x === 'object' && !Array.isArray(x);
  requireInput(
    object(raw) &&
      Object.keys(raw).every((k) =>
        ['people', 'alternateEmail', 'reviewed', 'documents', 'verified', 'identityNote'].includes(k),
      ),
    'Invalid review options.',
  );
  const checks: ReviewChoices = {};
  if (raw.verified !== undefined) {
    requireInput(
      Array.isArray(raw.verified) && raw.verified.every((v) => gates.includes(v)),
      'Invalid readiness check.',
    );
    checks.verified = [...new Set(raw.verified)];
  }
  if (raw.identityNote !== undefined) checks.identityNote = redact(text(raw.identityNote, 1000));
  if (raw.people !== undefined) {
    requireInput(object(raw.people), 'Check the proposed contacts.');
    checks.people = {};
    for (const [key, handling] of Object.entries(raw.people)) {
      requireInput(
        initial.people.rows.some((p) => p.key === key && p.handling !== 'primary') &&
          ['review', 'separate', 'same'].includes(handling),
        'Choose a valid source contact.',
      );
      checks.people[key] = handling;
    }
  }
  plan.checks = checks;
  input.values =
    accounts.length === 2
      ? preview({ a: accounts[0], b: accounts[1] }, plan as Proposal)
      : groupPreview(accounts, plan as GroupPlan);
  if (raw.alternateEmail !== undefined) {
    const email = text(raw.alternateEmail, 254);
    if (email) {
      requireInput(
        initial.people.rows.length > 0 && !validateAccountFields({ contactEmail: email }).length,
        'Enter a valid alternate email.',
      );
      requireInput(
        email.toLowerCase() !== input.values.contactEmail.toLowerCase(),
        'Alternate email must differ from the primary address.',
      );
      checks.alternateEmail = email;
    }
  }
  if (raw.documents !== undefined) {
    requireInput(object(raw.documents), 'Check document selections.');
    checks.documents = {};
    for (const [key, handling] of Object.entries(raw.documents)) {
      requireInput(
        initial.files.some((f) => f.id === key) && ['unverified', 'possible', 'distinct'].includes(handling),
        'Content verification and document removal are unavailable.',
      );
      checks.documents[key] = handling;
    }
  }
  if (raw.reviewed !== undefined) {
    const current = reviewEvidence({ ...input, checks });
    requireInput(
      Array.isArray(raw.reviewed) && raw.reviewed.every((id) => current.flags.some((f) => f.id === id)),
      'The field warnings changed. Review the current values.',
    );
    checks.reviewed = [...new Set(raw.reviewed)];
  }
  plan.checks = checks;
  return reviewEvidence({ ...input, checks });
}

// Select the pending decision first or the latest completed decision that wasn't reopened.
export const latestPairReviews = `
  SELECT r.pair, r.fingerprint, json_extract(r.body,'$.status') AS status
  FROM json_each(?) AS candidate
  JOIN reviews AS r ON r.rowid = (
    SELECT rowid FROM reviews WHERE pair=candidate.value AND json_extract(body,'$.status')!='Reopened'
    ORDER BY (json_extract(body,'$.status')='Pending') DESC, rowid DESC LIMIT 1
  )`;

export class ReviewEngine {
  private readonly live?: HostedData;
  private readonly local?: PrivateCopy;
  private readonly db: DatabaseSync;
  private readonly secret: string;
  constructor(
    path: string,
    private readonly copy?: PrivateCopy | HostedData,
    seed?: Account[],
  ) {
    if (copy?.kind === 'hosted') this.live = copy;
    else this.local = copy;
    if (copy && path !== ':memory:')
      throw new Error('A supplied directory requires an in-memory working database.');
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA busy_timeout=5000;
      PRAGMA journal_mode=WAL;
      PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS metadata (id INTEGER PRIMARY KEY, secret TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS accounts (id TEXT PRIMARY KEY, body TEXT NOT NULL,
        fein TEXT GENERATED ALWAYS AS (nullif(json_extract(body,'$.fein'),'')) STORED UNIQUE,
        CHECK (fein IS NULL OR (${this.local ? "length(fein)=69 AND substr(fein,65,1)=':'" : "length(fein)=9 AND fein NOT GLOB '*[^0-9]*'"})));
      CREATE TABLE IF NOT EXISTS reviews (id TEXT PRIMARY KEY, pair TEXT NOT NULL, fingerprint TEXT NOT NULL, body TEXT NOT NULL);
      CREATE UNIQUE INDEX IF NOT EXISTS one_pending ON reviews(pair) WHERE json_extract(body,'$.status')='Pending';
      CREATE INDEX IF NOT EXISTS reviews_by_pair ON reviews(pair);
      CREATE TABLE IF NOT EXISTS receipts (id TEXT PRIMARY KEY, signature TEXT, body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS audit (seq INTEGER PRIMARY KEY AUTOINCREMENT, time TEXT NOT NULL, actor TEXT NOT NULL,
        role TEXT NOT NULL, action TEXT NOT NULL, subject TEXT NOT NULL, detail TEXT NOT NULL, onceKey TEXT UNIQUE);
      CREATE INDEX IF NOT EXISTS audit_by_actor ON audit(actor);
      CREATE INDEX IF NOT EXISTS audit_by_action ON audit(action);
      CREATE TRIGGER IF NOT EXISTS audit_update BEFORE UPDATE ON audit BEGIN SELECT RAISE(ABORT,'Append only'); END;
      CREATE TRIGGER IF NOT EXISTS audit_delete BEFORE DELETE ON audit BEGIN SELECT RAISE(ABORT,'Append only'); END;
    `);
    copy?.restore(this.db);
    this.db.prepare('INSERT OR IGNORE INTO metadata VALUES (1,?)').run(randomUUID());
    this.secret = (
      this.db.prepare('SELECT secret FROM metadata WHERE id=1').get() as { secret: string }
    ).secret;
    this.transaction(() => {
      if (this.live) return;
      if (copy && copy.kind !== 'hosted') {
        if (!this.db.prepare('SELECT seq FROM audit LIMIT 1').get())
          this.log('system', 'Local snapshot loaded', 'CRM accounts', {
            captured: copy.captured,
            records: copy.baseline.size,
          });
        if (copy.retention) this.expandRequests(copy.retention);
        if (copy.scan) this.queueScan(copy.scan);
      } else if (!this.db.prepare('SELECT id FROM accounts LIMIT 1').get()) {
        requireInput(seed && seed.length >= 2, 'Missing account directory.');
        for (const a of seed) this.writeAccount(a);
        this.log('system', 'Sample records loaded', 'Local preview', { records: seed.map(snapshot) });
        this.submit('system', seed[1], seed[0], 'both', 'Website inquiry with a similar name and address.');
      }
    });
  }
  close() {
    this.db.close();
  }
  private expandRequests(retention: NonNullable<Summary['retention']>) {
    const once = this.key(['expanded', retention.asOf]);
    if (this.db.prepare('SELECT 1 FROM audit WHERE onceKey=?').get(once)) return;
    const rows = this.db
      .prepare("SELECT body FROM reviews WHERE json_extract(body,'$.status')='Pending'")
      .all()
      .map(parse<Review>);
    const refreshed: string[] = [];
    for (const before of rows) {
      if (
        before.submittedBy !== 'Snapshot scan' ||
        before.revised ||
        before.reopened ||
        before.draft ||
        before.groupDraft ||
        before.investigation ||
        before.stale ||
        !before.a.id
      )
        continue;
      const a = this.find(before.a.id),
        b = this.find(before.b.id);
      if (a.version !== before.a.version || b.version !== before.b.version || !(a.detailDate || b.detailDate))
        continue;
      const pair = { a: snapshot(a), b: snapshot(b) };
      const after: Review = { ...before, ...pair, plan: defaultProposal(pair), version: before.version + 1 };
      this.db
        .prepare('UPDATE reviews SET body=?,fingerprint=? WHERE id=?')
        .run(JSON.stringify(after), this.fingerprint(a, b), before.id);
      refreshed.push(before.id);
    }
    this.log(
      'system',
      'Case details loaded',
      'Protected CRM snapshot',
      { asOf: retention.asOf, accounts: Object.keys(retention.records), totals: retention.totals, refreshed },
      once,
    );
  }
  private queueScan(scan: Scan) {
    const ruleVersion = 'account-review-v5';
    const once = this.key([ruleVersion, this.local!.captured, scan.pairs]);
    if (this.db.prepare('SELECT seq FROM audit WHERE onceKey=?').get(once)) return;
    let queued = 0,
      refreshed = 0,
      reclassified = 0;
    const hits = new Map(scan.pairs.map((p) => [[p.left, p.right].sort().join('/'), p]));
    const pending = this.db
      .prepare("SELECT body FROM reviews WHERE json_extract(body,'$.status')='Pending'")
      .all()
      .map(parse<Review>);
    for (const old of pending) {
      // Recompute untouched, system-created suggestions only. All human work stays intact.
      if (
        old.submittedBy !== 'Snapshot scan' ||
        old.draft ||
        old.groupDraft ||
        old.reopened ||
        old.revised ||
        old.investigation ||
        old.manuallyGrouped ||
        old.plan.edits ||
        old.plan.checks ||
        this.current(old).unsaved ||
        this.current(old).stale
      )
        continue;
      const p = hits.get(pairKey(old.a, old.b));
      const retire = !p || p.priority === 'info';
      const pair = { a: snapshot(this.find(old.a.id)), b: snapshot(this.find(old.b.id)) };
      const suggested = defaultProposal(pair);
      const newHistory =
        JSON.stringify([old.a.history, old.b.history]) !== JSON.stringify([pair.a.history, pair.b.history]);
      const changedMaster =
        old.plan.master !== suggested.master || old.plan.choices.fein !== suggested.choices.fein;
      if (
        !retire &&
        !newHistory &&
        !changedMaster &&
        old.reason === p.reason &&
        old.priority === p.priority &&
        old.basis === p.basis &&
        old.inquiry === p.inquiry
      )
        continue;
      const after: Review = {
        ...old,
        ...(!retire ? { ...pair, plan: suggested } : {}),
        version: old.version + 1,
        status: retire ? 'Reclassified' : 'Pending',
        reason: p?.reason ?? old.reason,
        priority: p?.priority ?? old.priority,
        basis: p?.basis ?? 'No longer matched by current rules.',
        inquiry: p?.inquiry,
      };
      this.db.prepare('UPDATE reviews SET body=? WHERE id=?').run(JSON.stringify(after), old.id);
      this.log(
        'system',
        retire
          ? 'Warning reclassified'
          : changedMaster
            ? 'Master suggestion refreshed'
            : 'Match evidence refreshed',
        old.a.name + ' / ' + old.b.name,
        {
          ruleVersion,
          request: old.id,
          before: old,
          after,
          evidence: checkedEvidence(
            [after.a, after.b],
            after.plan,
            preview(after, after.plan),
            this.copy?.retention,
          ),
        },
      );
      if (retire) reclassified++;
      else refreshed++;
    }
    for (const p of scan.pairs) {
      if (p.priority === 'info') continue;
      const a = this.find(p.left),
        b = this.find(p.right);
      // Existing decisions, edits and proposals belong to the reviewer. Never replace them on startup.
      if (
        a.version !== this.copy!.baseline.get(a.id)?.version ||
        b.version !== this.copy!.baseline.get(b.id)?.version ||
        this.db
          .prepare("SELECT 1 FROM reviews WHERE pair=? AND json_extract(body,'$.status')!='Reclassified'")
          .get(pairKey(a, b))
      )
        continue;
      this.submit(
        'system',
        a,
        b,
        p.reason,
        'Flagged by the local snapshot scan.',
        undefined,
        undefined,
        p,
        'Snapshot scan',
      );
      queued++;
    }
    this.log(
      'system',
      'Snapshot scan completed',
      'CRM accounts',
      {
        ruleVersion,
        captured: this.local!.captured,
        comparisons: scan.comparisons,
        priorities: scan.priorities,
        checkedContacts: scan.checkedContacts,
        refreshed,
        reclassified,
        queued,
        pairs: scan.pairs,
      },
      once,
    );
  }
  private transaction<T>(work: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const changes = () => this.db.prepare('SELECT total_changes() AS n').get()?.n;
      const before = this.copy && changes();
      const result = work();
      if (this.local && changes() !== before) this.local.persist(this.db);
      this.db.exec('COMMIT');
      return result;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  private key(data: unknown) {
    return createHmac('sha256', this.secret).update(JSON.stringify(data)).digest('hex');
  }
  private person(user: User) {
    return this.live?.displayName ?? people[user].name;
  }
  private authorized(user: User, a: Account) {
    return this.live ? this.live.canRead(a.id) : allowed(user, a);
  }
  private log(user: User | 'system', action: string, subject: string, detail: object, once?: string) {
    const actor =
      user === 'system'
        ? { name: this.live ? 'Website intake' : 'Local intake', role: 'System' }
        : { name: this.person(user), role: people[user].role };
    this.db
      .prepare(
        'INSERT INTO audit(time,actor,role,action,subject,detail,onceKey) VALUES (?,?,?,?,?,?,?) ON CONFLICT(onceKey) DO NOTHING',
      )
      .run(
        new Date().toISOString(),
        actor.name,
        actor.role,
        action,
        redact(subject),
        JSON.stringify(detail, (key, value) =>
          key === 'fein' && typeof value === 'string' && /^\d/.test(value)
            ? maskFein(value)
            : typeof value === 'string'
              ? redact(value)
              : value,
        ),
        once ?? null,
      );
  }
  private writeAccount(account: Account) {
    this.db
      .prepare('INSERT INTO accounts(id,body) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body')
      .run(account.id, JSON.stringify(account));
  }
  private find(id: string) {
    const row = this.db.prepare('SELECT body FROM accounts WHERE id=?').get(id);
    const found = row ? { ...blank(), ...parse<Account>(row) } : this.copy?.baseline.get(id);
    requireInput(found, 'Record unavailable. Refresh and try again.');
    return found;
  }
  private all() {
    const edits = this.db
      .prepare('SELECT body FROM accounts ORDER BY rowid DESC')
      .all()
      .map((row) => ({ ...blank(), ...parse<Account>(row) }));
    if (!this.copy) return edits;
    const replaced = new Set(edits.map((a) => a.id));
    return [...edits, ...[...this.copy.baseline.values()].filter((a) => !replaced.has(a.id))];
  }
  private current(r: Review): Review {
    if (
      this.live &&
      [r.a, r.b, ...(r.group?.accounts ?? [])].some((a) => a.id && !this.live!.baseline.has(a.id))
    )
      return { ...r, stale: true };
    const a = r.a.id ? this.find(r.a.id) : undefined;
    const b = this.find(r.b.id);
    const stale =
      r.stale ||
      r.a.version !== (a?.version ?? 0) ||
      r.b.version !== b.version ||
      r.group?.accounts.some((account) => this.find(account.id).version !== account.version);
    const draftChanged =
      !!(r.draft || r.groupDraft) && (a?.detailDate !== r.a.detailDate || b.detailDate !== r.b.detailDate);
    if (stale || draftChanged) return { ...r, stale: true };
    if (!a) return r;
    const saved = snapshot(a);
    // A rejected edit may even have the same displayed last four digits.
    // Compare the full stored tokens. Never adopt the proposed identifier.
    const changed = r.changedFein || r.reason === 'fein' || saved.fein !== r.a.fein;
    const unsaved =
      changed || keys.some((k) => (saved[k] ?? '') !== (r.a[k] ?? '')) || saved.type !== r.a.type;
    return {
      ...r,
      ...(unsaved ? { unsaved: true, savedA: saved } : {}),
      ...(changed ? { changedFein: true, a: { ...r.a, fein: saved.fein } } : {}),
      conflict: r.conflict || conflict(a, b),
    };
  }
  private history() {
    return this.db
      .prepare('SELECT body FROM reviews ORDER BY rowid DESC')
      .all()
      .map(parse<Review>);
  }
  private annotated(reviews: Review[]) {
    const result: Review[] = reviews.map((item) => {
      const current = this.current(item);
      // Live related records are loaded when the Owner opens the queue. Leave the original snapshots and field choices intact.
      const details = (a: Account) => {
        const fresh = this.live?.baseline.get(a.id);
        return fresh?.retained
          ? { ...a, history: fresh.history, retained: fresh.retained, related: fresh.related }
          : a;
      };
      const r =
        current.status === 'Pending' && !current.stale
          ? { ...current, a: details(current.a), b: details(current.b) }
          : current;
      const links = decisionConstraints(reviews, [r.a, r.b]);
      return links.masters.length || links.related.length || links.separate ? { ...r, links } : r;
    });
    for (const group of reviewGroups(result)) {
      const constraints = decisionConstraints(reviews, members(group));
      if (constraints.masters.length || constraints.related.length || constraints.separate)
        for (const r of group) r.groupLinks = constraints;
    }
    return result;
  }
  private verifyIdentity(
    accounts: Account[],
    master: string,
    plan: Proposal | GroupPlan,
    values: ReturnType<typeof preview>,
    original?: Account,
  ) {
    const saved = accounts.filter((a) => a.id).map((a) => this.find(a.id));
    const holders = saved.filter((a) => a.fein);
    requireInput(
      new Set(holders.map((a) => a.fein)).size <= 1,
      'Resolve different FEINs before confirming a duplicate.',
    );
    requireInput(
      holders.every((a) => a.id === master),
      'A saved FEIN cannot move to another account. Choose its owner as master or investigate.',
    );
    const message = conflictMessage(decisionConstraints(this.history(), accounts), master);
    requireInput(!message, message);
    const warnings = identityWarnings(original ? [...accounts, original] : accounts, values);
    requireInput(
      !warnings.length || (plan.checks?.verified?.includes('identity') && plan.checks.identityNote),
      'Verify legal identity and record your evidence before confirming. ' + warnings.join(' '),
    );
  }
  scanAccounts(user: User, websiteOnly: boolean, targetIds: string[]) {
    requireInput(this.live && user === 'owner', 'Only Owners can scan accounts.');
    return this.transaction(() => {
      const accounts = this.all().sort((a, b) => a.id.localeCompare(b.id));
      const sites = sharedSites(accounts);
      const prior = this.db.prepare(
        "SELECT fingerprint,json_extract(body,'$.status') AS status FROM reviews WHERE pair=? AND json_extract(body,'$.status') NOT IN ('Reopened','Reclassified') ORDER BY rowid DESC LIMIT 1",
      );
      let added = 0;
      const targets = new Set(targetIds);
      for (const a of accounts.filter((a) => targets.has(a.id))) {
        if (added >= 12) break;
        for (const b of accounts) {
          if (a.id === b.id || (targets.has(b.id) && a.id > b.id)) continue;
          if (websiteOnly && ![a, b].some((x) => x.source.toLowerCase().includes('website'))) continue;
          const rating = assess(a, b, sites);
          if (!rating || rating.priority === 'info') continue;
          const old = prior.get(pairKey(a, b));
          if (
            old &&
            (old.status === 'Pending' ||
              old.fingerprint === this.fingerprint(a, b, old.status === 'Kept separate'))
          )
            continue;
          this.submit(
            websiteOnly ? 'system' : user,
            a,
            b,
            rating.reason,
            websiteOnly ? 'Website inquiry. Normal follow-up retained.' : 'Flagged by the account scan.',
            undefined,
            undefined,
            rating,
          );
          if (++added >= 12) break;
        }
      }
      if (!websiteOnly) this.log(user, 'Account scan', 'CRM accounts', { checked: targetIds.length, added });
      return {
        added,
        message:
          String(added) +
          (added === 1 ? ' new review pair. ' : ' new review pairs. ') +
          (added >= 12 ? 'Scan again to continue.' : 'All accounts checked.'),
      };
    });
  }
  private summary(user: User): Summary {
    const accounts = this.all().filter((a) => this.authorized(user, a));
    const pending = this.history();
    const flagged = new Set(pending.filter((r) => r.status === 'Pending').flatMap((r) => [r.a.id, r.b.id]));
    return {
      accounts: accounts.map(snapshot),
      retention: user === 'owner' ? this.copy?.retention : undefined,
      reviews: user === 'owner' ? this.annotated(pending) : [],
      flagged: accounts.filter((a) => flagged.has(a.id)).map((a) => a.id),
    };
  }

  private auditPage(user: User, req: AuditRequest): AuditPage {
    requireInput(privileged(user), 'Only Owners and Admins can read the duplicate audit log.');
    const before = req.before === undefined ? Number.MAX_SAFE_INTEGER : req.before;
    requireInput(Number.isSafeInteger(before) && before > 0, 'Invalid audit cursor.');
    const limit = req.export === true ? 200 : 30;
    const where = ['seq < ?'];
    const params: (number | string)[] = [before];
    for (const field of ['actor', 'action'] as const) {
      const value = text(req[field] ?? '');
      if (value) {
        where.push(field + ' = ?');
        params.push(value);
      }
    }
    const query = text(req.query ?? '').toLowerCase();
    if (query) {
      // Literal substring search includes request IDs and the masked detail JSON.
      where.push(
        "instr(lower(seq || ' ' || time || ' ' || actor || ' ' || role || ' ' || action || ' ' || subject || ' ' || detail), ?) > 0",
      );
      params.push(query);
    }
    const rows = this.db
      .prepare(
        `SELECT seq,time,actor,role,action,subject,detail FROM audit
        WHERE ${where.join(' AND ')} ORDER BY seq DESC LIMIT ?`,
      )
      .all(...params, limit + 1);
    const events = rows.slice(0, limit).map((r) => ({ ...r, detail: JSON.parse(String(r.detail)) }) as Audit);
    const page: AuditPage = { events };
    if (rows.length > limit) page.nextBefore = events[events.length - 1].seq;
    if (req.before === undefined && !req.export) {
      page.filters = {
        actors: this.db
          .prepare('SELECT DISTINCT actor FROM audit ORDER BY actor')
          .all()
          .map((r) => String(r.actor)),
        actions: this.db
          .prepare('SELECT DISTINCT action FROM audit ORDER BY action')
          .all()
          .map((r) => String(r.action)),
      };
    }
    return page;
  }

  private prepare(user: User, raw: Account) {
    requireInput(raw && typeof raw.id === 'string', 'Choose an account.');
    const old = raw.id ? this.find(raw.id) : undefined;
    requireInput(!old || this.authorized(user, old), 'Record unavailable.');
    requireInput(!old || raw.version === old.version, 'This record changed. Reopen it before continuing.');
    const a = old ? { ...old } : blank();
    for (const field of keys)
      a[field] =
        old && raw[field] === old[field]
          ? old[field]
          : text(raw[field] ?? '', field === 'notes' ? 10000 : field === 'name' ? 200 : 500);
    const retained = old?.fein && raw.fein === masked(old.fein);
    const digits = retained ? '' : normalizedFein(a.fein);
    a.fein = retained ? old.fein : digits ? (this.local?.encode(digits) ?? digits) : '';
    requireInput(
      ['ASSOCIATION', 'PERSONAL', 'COMMERCIAL_OTHER'].includes(raw.type),
      'Choose an account type.',
    );
    if (!old) {
      a.type = raw.type;
      a.source = text(raw.source, 100);
      a.producer = this.person(user);
      if (!this.live && privileged(user) && raw.producer) {
        requireInput(
          Object.values(people).some((person) => person.name === raw.producer),
          'Choose a local salesperson.',
        );
        a.producer = raw.producer;
      }
    }
    if (raw.attributes) {
      a.attributes = { ...old?.attributes };
      for (const field of attributes) {
        const value = raw.attributes[field];
        if (value === undefined) continue;
        requireInput(
          value === null ||
            typeof value === 'boolean' ||
            typeof value === 'number' ||
            typeof value === 'string',
          'Check the account fields.',
        );
        a.attributes[field] = typeof value === 'string' ? text(value, 5000) : value;
      }
    }
    return {
      a,
      old,
      invalid: digits === null,
      changed: !old || this.key(matchIdentity(a)) !== this.key(matchIdentity(old)),
    };
  }
  private fingerprint(a: Account, b: Account, legacy = false) {
    return this.key([a, b].sort((x, y) => x.id.localeCompare(y.id)).map(legacy ? identity : matchIdentity));
  }
  private pair(user: User | 'system', a: Account, b: Account, reason: Reason, session?: string) {
    if (a.id) return pairKey(a, b);
    // Keep distinct new-lead forms separate. Repeated hard blocks for one
    // entity still belong to a single investigation, even after reopening.
    return this.key([
      'draft',
      this.live?.actor ?? user,
      identity(a),
      b.id,
      ...(session && reason !== 'fein' ? [session] : []),
    ]);
  }
  private matches(user: User, a: Account, compareId?: string, session?: string) {
    const rank = Object.keys(priorities);
    const list: { b: Account; hit: Match }[] = [];
    const accounts = this.all();
    const sites = sharedSites(accounts);
    const candidates: { b: Account; explicit: boolean; rating: Rating & { reason: Reason }; pair: string }[] =
      [];
    for (const b of accounts) {
      if (a.id === b.id) continue;
      const explicit = compareId === b.id && this.authorized(user, b);
      const rating = assess(a, b, sites, this.local?.lookup?.(a, b), explicit);
      if (!rating) continue;
      candidates.push({ b, explicit, rating, pair: this.pair(user, a, b, rating.reason, session) });
    }
    if (!candidates.length) return [];
    const rows = this.db.prepare(latestPairReviews).all(JSON.stringify(candidates.map((c) => c.pair)));
    const decisions = new Map(rows.map((r) => [String(r.pair), r]));
    for (const { b, explicit, rating, pair } of candidates) {
      const { reason, priority, basis } = rating;
      const last = decisions.get(pair);
      const status = last?.status as Review['status'] | undefined;
      if (
        reason !== 'fein' &&
        !explicit &&
        isSeparate(status) &&
        last?.fingerprint === this.fingerprint(a, b, status === 'Kept separate')
      )
        continue;
      const token = this.key([
        this.live?.actor ?? user,
        a.id,
        identity(a),
        a.version,
        b.id,
        b.version,
        rating,
      ]);
      list.push({
        b,
        hit: {
          token,
          reason,
          priority,
          inquiry: this.authorized(user, b) ? rating.inquiry : undefined,
          basis: this.authorized(user, b) ? basis : 'Ask the Owner to check this restricted record.',
          record: this.authorized(user, b) ? snapshot(b) : undefined,
          conflict: this.authorized(user, b) && (conflict(a, b) || (!!a.id && conflict(this.find(a.id), b))),
          alreadyPending: status === 'Pending',
          confirmed: status === 'Confirmed duplicate' && last?.fingerprint === this.fingerprint(a, b),
        },
      });
    }
    return list.sort(
      (x, y) =>
        rank.indexOf(x.hit.priority) - rank.indexOf(y.hit.priority) ||
        Number(y.hit.record?.stage === 'CLIENT') - Number(x.hit.record?.stage === 'CLIENT'),
    );
  }
  private submit(
    user: User | 'system',
    a: Account,
    b: Account,
    reason: Reason,
    note: string,
    plan?: Proposal,
    session?: string,
    rating?: Rating,
    submittedBy?: string,
    manuallyGrouped?: boolean,
  ): Result {
    const assessment = rating ?? assess(a, b, sharedSites(this.all()), this.local?.lookup?.(a, b), true)!;
    const { priority, basis, inquiry } = assessment;
    const pair = this.pair(user, a, b, reason, session);
    const previous = this.db
      .prepare("SELECT body FROM reviews WHERE pair=? AND json_extract(body,'$.status')='Pending'")
      .get(pair);
    const original = a.id ? this.find(a.id) : undefined;
    const changedFein = !!original && original.fein !== a.fein;
    const records = {
      a: snapshot(original ? { ...a, fein: original.fein } : a),
      b: snapshot(b),
      changedFein,
      savedA: changedFein && original ? snapshot(original) : undefined,
    };
    const different = conflict(a, b) || (!!original && conflict(original, b));
    if (previous) {
      const prior = parse<Review>(previous);
      if (
        plan &&
        user !== 'system' &&
        !prior.changedFein &&
        !prior.draft &&
        !prior.groupDraft &&
        !prior.reopened &&
        !prior.investigation
      ) {
        // One queue item per pair. Preserve every earlier recommendation in the journal.
        const next: Review = {
          ...prior,
          ...records,
          reason,
          priority,
          basis,
          inquiry,
          note,
          plan,
          version: prior.version + 1,
          revised: true,
          stale: false,
          submittedBy: this.person(user),
          conflict: different,
          created: new Date().toISOString(),
        };
        this.db
          .prepare('UPDATE reviews SET body=?,fingerprint=? WHERE id=?')
          .run(JSON.stringify(next), this.fingerprint(a, b), prior.id);
        this.log(user, 'Proposal revised', a.name + ' / ' + b.name, {
          request: prior.id,
          before: prior,
          after: next,
          proposedValues: preview(next, plan),
        });
        return { message: 'Owner review updated. Previous choices are in the audit log.', id: prior.id };
      }
      this.log(user, 'Flag linked to existing request', a.name, {
        request: prior.id,
        ...records,
        reason,
        note,
        plan,
      });
      return { message: 'An Owner review is already open. Your flag was recorded.', id: prior.id };
    }
    const r: Review = {
      ...records,
      id: randomUUID(),
      version: 1,
      created: new Date().toISOString(),
      submittedBy: submittedBy ?? (user === 'system' ? 'Website intake' : this.person(user)),
      manuallyGrouped,
      status: 'Pending',
      note,
      response: '',
      plan: plan ?? defaultProposal(records),
      reason,
      priority,
      basis,
      inquiry,
      conflict: different,
    };
    this.db
      .prepare('INSERT INTO reviews VALUES (?,?,?,?)')
      .run(r.id, pair, this.fingerprint(a, b), JSON.stringify(r));
    this.log(user, 'Review requested', a.name + ' / ' + b.name, {
      request: r.id,
      proposal: r,
      proposedValues: preview(r, r.plan),
    });
    return { message: 'Sent to Owner review. Both records are unchanged.', id: r.id };
  }

  private linkDraft(user: User, session: string, draft: Account, saved: Account, b: Account, reason: Reason) {
    const pair = this.pair(user, draft, b, reason, session);
    const row = this.db
      .prepare("SELECT body FROM reviews WHERE pair=? AND json_extract(body,'$.status')='Pending'")
      .get(pair);
    if (!row) return;
    const before = parse<Review>(row);
    // Retain the submitted values. A later edit to either side must be reviewed.
    const next = snapshot(saved);
    const same = keys.every((k) => before.a[k] === next[k]);
    const after: Review = {
      ...before,
      version: before.version + 1,
      a: same ? next : { ...before.a, id: saved.id, version: saved.version },
      stale: !same || before.b.version !== b.version,
    };
    this.db
      .prepare('UPDATE reviews SET pair=?,fingerprint=?,body=? WHERE id=?')
      .run(pairKey(saved, b), this.fingerprint(saved, b), JSON.stringify(after), before.id);
    this.log(user, 'Proposal linked to saved lead', saved.name, {
      request: before.id,
      before,
      after,
      saved: snapshot(saved),
    });
  }

  private saveDraft(
    items: Review[],
    note: string,
    followUp: string | undefined,
    investigate: boolean,
    data: GroupDecision | { plan: Proposal; evidence: ReturnType<typeof reviewEvidence> },
  ): Result {
    const date = text(followUp ?? '', 10);
    if (investigate || date) {
      const when = new Date(date + 'T12:00:00');
      requireInput(
        /^\d{4}-\d{2}-\d{2}$/.test(date) &&
          !Number.isNaN(when.getTime()) &&
          date === today(when) &&
          (!investigate || date >= today()),
        'Select a valid follow-up date today or later.',
      );
    }
    const savedAt = new Date().toISOString();
    const common = { note, followUp: date || undefined, savedAt };
    for (const before of items) {
      const after: Review = {
        ...before,
        version: before.version + 1,
        ...(investigate ? { investigation: { date, note, at: savedAt, by: this.person('owner') } } : {}),
        ...('requests' in data
          ? { groupDraft: { ...data, ...common } }
          : { draft: { plan: data.plan, ...common } }),
      };
      this.db.prepare('UPDATE reviews SET body=? WHERE id=?').run(JSON.stringify(after), before.id);
      this.log(
        'owner',
        investigate
          ? before.investigation
            ? 'Investigation rescheduled'
            : 'Needs investigation'
          : 'Review draft saved',
        before.a.name + ' / ' + before.b.name,
        {
          request: before.id,
          batch: 'id' in data ? data.id : undefined,
          before,
          after,
          evidence: data.evidence,
        },
      );
    }
    return {
      message: investigate
        ? 'Investigation saved. Follow up on ' + date + '. The review stays open.'
        : 'Review draft saved. Both source records and decisions are unchanged.',
    };
  }

  private reopen(user: User, req: Extract<Request, { op: 'reopen' }>): Result {
    requireInput(user === 'owner', 'Only the Owner can reopen a decision.');
    const note = redact(text(req.note, 1000));
    requireInput(note, 'Give a reason for reopening this decision.');
    const history = this.history();
    const selected = history.find((r) => r.id === req.id);
    requireInput(
      selected &&
        selected.version === req.version &&
        !['Pending', 'Reclassified', 'Reopened'].includes(selected.status),
      'Decision changed. Refresh the queue.',
    );
    const items = selected.group ? history.filter((r) => r.group?.id === selected.group!.id) : [selected];
    const at = new Date().toISOString();
    for (const before of items) {
      const pending = this.db
        .prepare(
          "SELECT body FROM reviews WHERE pair=(SELECT pair FROM reviews WHERE id=?) AND json_extract(body,'$.status')='Pending'",
        )
        .get(before.id);
      if (pending) {
        // A later comparison may already be pending. Retire only the decision,
        // keep the newer evidence and drafts, and invalidate stale open dialogs.
        const current = parse<Review>(pending);
        const after: Review = { ...current, version: current.version + 1, reopened: { at, note } };
        const retired: Review = { ...before, version: before.version + 1, status: 'Reopened' };
        const write = this.db.prepare('UPDATE reviews SET body=? WHERE id=?');
        write.run(JSON.stringify(retired), before.id);
        write.run(JSON.stringify(after), after.id);
        this.log(user, 'Owner decision reopened', before.a.name + ' / ' + before.b.name, {
          request: before.id,
          batch: before.group?.id,
          note,
          before,
          retired,
          current,
          after,
        });
        continue;
      }
      const common = { savedAt: at, note: before.response, followUp: before.investigation?.date };
      const after: Review = {
        ...before,
        version: before.version + 1,
        status: 'Pending',
        reopened: { at, note },
        decidedAt: undefined,
        decidedBy: undefined,
        group: undefined,
        response: '',
        evidence: undefined,
        investigation: undefined,
        ...(before.group
          ? { groupDraft: { ...before.group, ...common } }
          : { draft: { plan: before.plan, ...common } }),
      };
      this.db.prepare('UPDATE reviews SET body=? WHERE id=?').run(JSON.stringify(after), before.id);
      this.log(user, 'Owner decision reopened', before.a.name + ' / ' + before.b.name, {
        request: before.id,
        batch: before.group?.id,
        note,
        before,
        after,
      });
    }
    return { message: 'Decision reopened. Prior choices and the reason are recorded in the audit log.' };
  }

  private extend(user: User, req: Extract<Request, { op: 'extend' }>): Result {
    requireInput(user === 'owner', 'Only the Owner can add accounts to review.');
    requireInput(
      Array.isArray(req.items) && req.items.length && req.items.every((i) => i && typeof i.id === 'string'),
      'Choose an open review.',
    );
    const note = redact(text(req.note, 1000));
    requireInput(note, 'Explain why this account should be compared.');
    const open = this.db
      .prepare("SELECT body FROM reviews WHERE json_extract(body,'$.status')='Pending'")
      .all()
      .map(parse<Review>)
      .map((r) => this.current(r));
    const first = open.find((r) => r.id === req.items[0].id);
    requireInput(first, 'Review changed. Refresh and try again.');
    const current = reviewGroups(open).find((rows) => rows.includes(first)) ?? [first];
    const requested = new Map(req.items.map((i) => [i.id, i.version]));
    requireInput(
      requested.size === req.items.length &&
        requested.size === current.length &&
        current.every(
          (r) =>
            r.version === requested.get(r.id) &&
            r.a.id &&
            r.b.id &&
            !r.unsaved &&
            !r.stale &&
            r.reason !== 'fein' &&
            (r.manuallyGrouped || !['shared', 'manual'].includes(r.reason)),
        ),
      'Group changed. Open the full, current group to add an account.',
    );
    const target = this.find(req.accountId);
    requireInput(
      target.version === req.accountVersion,
      'Account changed. Refresh and check the latest values.',
    );
    const original = members(current).map((a) => this.find(a.id));
    requireInput(!original.some((a) => a.id === target.id), 'That account is already in the group.');
    requireInput(
      !open.some(
        (r) =>
          [r.a.id, r.b.id].includes(target.id) &&
          r.a.id &&
          r.b.id &&
          !r.stale &&
          (r.manuallyGrouped ||
            !['shared', 'manual', 'fein'].includes(r.reason) ||
            original.some((a) => a.id === r.a.id || a.id === r.b.id)),
      ),
      'This account is in another open review. Review those links separately first.',
    );
    const sites = sharedSites(this.all());
    const added: Review[] = [];
    for (const a of original) {
      const hit = assess(a, target, sites, this.local?.lookup?.(a, target), true)!;
      requireInput(hit.reason !== 'fein', 'A shared FEIN requires a separate blocked review.');
      const response = this.submit(
        user,
        a,
        target,
        hit.reason,
        note,
        undefined,
        undefined,
        hit,
        undefined,
        true,
      );
      const row = this.db.prepare('SELECT body FROM reviews WHERE id=?').get(response.id!);
      const r = parse<Review>(row);
      requireInput(r.manuallyGrouped, 'A comparison is already open. Refresh the group.');
      added.push(r);
    }
    const group = [...current, ...added];
    this.log(user, 'Account added to review', target.name, {
      note,
      added: snapshot(target),
      existing: original.map((a) => a.id),
      requests: group.map((r) => r.id),
      created: added.map((r) => r.id),
    });
    return {
      message: 'Account added for comparison. No account data changed.',
      group: this.annotated(this.history()).filter((r) => group.some((g) => g.id === r.id)),
    };
  }

  private decideGroup(user: User, req: Extract<Request, { op: 'group' }>): Result {
    requireInput(user === 'owner', 'Only the Owner can decide a group.');
    requireInput(
      Array.isArray(req.items) &&
        req.items.length >= 2 &&
        req.items.every((i) => i && typeof i.id === 'string' && Number.isInteger(i.version)),
      'Choose a review group.',
    );
    const open = this.db
      .prepare("SELECT body FROM reviews WHERE json_extract(body,'$.status')='Pending'")
      .all()
      .map(parse<Review>)
      .map((r) => this.current(r));
    const requested = new Map(req.items.map((r) => [r.id, r.version]));
    const group = reviewGroups(open).find((rows) => rows.some((r) => requested.has(r.id)));
    requireInput(
      group &&
        requested.size === req.items.length &&
        group.length === requested.size &&
        group.every((r) => requested.get(r.id) === r.version),
      'Group or records changed. Refresh and review the current group.',
    );
    const note = redact(text(req.note, 1000));
    const confirming = req.status === 'Confirmed duplicate';
    requireInput(
      confirming || req.status === 'Needs investigation' || req.status === 'Save draft',
      'Unknown group decision.',
    );
    requireInput(req.status === 'Save draft' || note, 'Add a short reason for this decision.');
    if (confirming)
      requireInput(
        completeGroup(group),
        'Only fully compared groups without conflicting FEINs can be confirmed together.',
      );
    const accounts = members(group);
    requireInput(
      req.plan?.choices && accounts.some((a) => a.id === req.plan.master),
      'Select one master in this group.',
    );
    const plan: GroupPlan = { master: req.plan.master, choices: {} as GroupPlan['choices'] };
    if (req.plan.edits) plan.edits = validateOverrides(req.plan.edits);
    for (const key of keys) {
      if (key === 'fein') {
        requireInput(
          req.plan.choices.fein === plan.master || !accounts.some((a) => a.fein),
          'FEIN must stay with the selected master.',
        );
        plan.choices.fein = plan.master;
        continue;
      }
      const source = accounts.find((a) => a.id === req.plan.choices[key]);
      requireInput(
        source && (source[key] || !accounts.some((a) => a[key])),
        'Choose one populated source per field.',
      );
      plan.choices[key] = source.id;
    }
    const evidence = checkedEvidence(
      accounts,
      plan,
      groupPreview(accounts, plan),
      this.copy?.retention,
      req.plan.checks,
    );
    const decision: GroupDecision = {
      id: randomUUID(),
      accounts,
      plan,
      requests: group.map((r) => r.id),
      evidence,
    };
    if (!confirming)
      return this.saveDraft(group, note, req.followUp, req.status === 'Needs investigation', decision);
    this.verifyIdentity(accounts, plan.master, plan, groupPreview(accounts, plan));
    const decidedAt = new Date().toISOString();
    // A source may be outside a given pair. Keep every original pair proposal
    // and record a single authoritative multi-account preview for the group.
    for (const before of group) {
      const after: Review = {
        ...before,
        group: decision,
        groupDraft: undefined,
        draft: undefined,
        status: 'Confirmed duplicate',
        response: note,
        version: before.version + 1,
        decidedBy: this.person('owner'),
        decidedAt,
      };
      this.db.prepare('UPDATE reviews SET body=? WHERE id=?').run(JSON.stringify(after), before.id);
    }
    this.log(user, 'Group confirmed', accounts.map((a) => a.name).join(' / '), {
      group: decision,
      originalRequests: group,
      readiness: readiness(evidence, plan.checks),
      note,
      decidedAt,
      proposedValues: groupPreview(accounts, plan),
    });
    return {
      message:
        'Group confirmed. One proposed master recorded for ' +
        accounts.length +
        ' accounts. Merging is disabled.',
    };
  }

  private decide(user: User, req: Extract<Request, { op: 'decide' }>): Result {
    requireInput(user === 'owner', 'Only the Owner can decide a request.');
    const row = this.db.prepare('SELECT body FROM reviews WHERE id=?').get(req.id);
    requireInput(row, 'No such review.');
    const before = this.current(parse<Review>(row));
    requireInput(
      before.status === 'Pending' && before.version === req.version,
      'Decision already recorded. Refresh the queue.',
    );
    const stale = !!before.stale;
    const draft = req.status === 'Save draft' || req.status === 'Needs investigation';
    const confirmed = req.status === 'Confirmed duplicate';
    if (stale)
      requireInput(
        req.status === 'Declined',
        'An account changed. Decline this snapshot and request a new comparison.',
      );
    if (confirmed) {
      requireInput(!before.conflict, 'Resolve different FEINs before confirming a duplicate.');
      requireInput(
        !before.changedFein,
        'Review the original saved FEIN. A rejected FEIN change cannot be confirmed.',
      );
    }
    if (
      req.status === 'Related but separate' ||
      req.status === 'False positive' ||
      req.status === 'Shared entity'
    ) {
      const message = conflictMessage(decisionConstraints(this.history(), [before.a, before.b]), '', true);
      requireInput(!message, message);
    }
    requireInput(
      req.status === 'Save draft' ||
        decisionOptions(stale, before.conflict, before.reason).includes(req.status),
      'This decision is unavailable. FEIN blocks cannot be dismissed.',
    );
    const plan =
      confirmed || draft ? validatePlan(before, req.plan, true) : (before.draft?.plan ?? before.plan);
    const response = redact(text(req.note, 1000));
    requireInput(req.status === 'Save draft' || response, 'Add a short reason for this decision.');
    const evidence = checkedEvidence(
      [before.a, before.b],
      plan,
      preview(before, plan),
      this.copy?.retention,
      confirmed || draft ? req.plan.checks : plan.checks,
    );
    if (req.status === 'Needs investigation' || req.status === 'Save draft')
      return this.saveDraft([before], response, req.followUp, req.status === 'Needs investigation', {
        plan,
        evidence,
      });
    if (confirmed)
      this.verifyIdentity(
        [before.a, before.b],
        before[plan.master].id,
        plan,
        preview(before, plan),
        before.savedA,
      );
    const after: Review = {
      ...before,
      plan,
      evidence,
      response,
      status: req.status,
      draft: undefined,
      groupDraft: undefined,
      version: before.version + 1,
      decidedBy: this.person(user),
      decidedAt: new Date().toISOString(),
    };
    this.db.prepare('UPDATE reviews SET body=? WHERE id=?').run(JSON.stringify(after), req.id);
    this.log(user, req.status, before.a.name + ' / ' + before.b.name, {
      request: before.id,
      before,
      after,
      proposedValues: preview(after, plan),
      readiness: confirmed ? readiness(evidence, plan.checks) : undefined,
    });
    return {
      message: req.status + ' recorded. Both accounts are unchanged. Merging is disabled.',
    };
  }

  run(user: User, req: Request): Summary | Check | Result | Account[] | AuditPage {
    if (this.local) requireInput(user === 'owner', 'Private copy access only.');
    requireInput(Object.hasOwn(people, user), 'Choose a valid role.');
    requireInput(req && typeof req.op === 'string', 'Choose an action.');
    return this.transaction(() => {
      if (req.op === 'summary') return this.summary(user);
      if (req.op === 'audit') return this.auditPage(user, req);
      if (req.op === 'directory')
        return this.all()
          .filter((a) => this.authorized(user, a))
          .map(snapshot);
      if (req.op === 'reopen') return this.reopen(user, req);
      if (req.op === 'decide') return this.decide(user, req);
      if (req.op === 'group') return this.decideGroup(user, req);
      if (req.op === 'extend') return this.extend(user, req);
      if (req.op === 'scan' || req.op === 'edit' || req.op === 'flags')
        throw new InputError('This action is disabled.');
      requireInput(
        ['save', 'website', 'check', 'propose', 'report'].includes(req.op),
        'This action is disabled.',
      );
      const writing = req.op === 'save' || req.op === 'website';
      const website = req.op === 'website';
      // A live check or retry for a completed create must not match its own saved lead.
      // Resolve the actor's receipt in the same transaction as the duplicate check.
      if (req.op === 'check' && req.draft?.id === '' && !req.compareId && req.session) {
        const key = user + ':' + text(req.session, 100);
        const row = this.db.prepare('SELECT signature,body FROM receipts WHERE id=?').get(key);
        if (row) {
          const prior = parse<Result & { createdLead?: boolean }>(row);
          // Receipts from earlier versions lack the marker. Only accept an exact replay for those.
          const created = prior.createdLead ?? row.signature === this.key(['save', req.draft]);
          requireInput(
            created && prior.id && this.authorized(user, this.find(prior.id)),
            'This request was already used. Refresh the form.',
          );
          return { recoveredId: prior.id, matches: [], changed: false, invalid: false, proof: '' };
        }
      }
      const receipt = writing ? user + ':' + text(req.requestId, 100) : '';
      if (writing) {
        requireInput(req.requestId.length >= 16, 'Missing save identity.');
        const prior = this.db.prepare('SELECT body,signature FROM receipts WHERE id=?').get(receipt);
        if (prior) {
          requireInput(
            this.key([req.op, req.draft]) === prior.signature,
            'This request was already used. Refresh the form.',
          );
          return parse<Result>(prior);
        }
      }
      const { a, old, invalid, changed } = this.prepare(user, req.draft);
      if (website) {
        requireInput(!old && !req.draft.fein, 'Website intake only accepts new inquiries without a FEIN.');
        a.source = ['website-contact', 'website-quote'].includes(a.source) ? a.source : 'Website';
        if (a.source === 'website-contact') a.name = a.legalName || a.contactName || a.name;
        a.producer = people.producer.name;
      }
      const session = writing ? req.requestId : 'session' in req ? text(req.session ?? '', 100) : undefined;
      const list = this.matches(user, a, 'compareId' in req ? req.compareId : undefined, session);
      const natural = req.op === 'check' && req.compareId ? this.matches(user, a) : list;
      const proof = this.key(natural.map(({ hit }) => hit.token));
      const details = {
        draft: snapshot(a),
        previous: old ? snapshot(old) : undefined,
        matches: list.map(({ hit, b }) => ({
          record: snapshot(b),
          reason: hit.reason,
          priority: hit.priority,
          basis: hit.basis,
        })),
      };
      if (req.op === 'check') {
        if (list.length && changed && !invalid && a.name && !req.compareId) {
          this.log(
            user,
            list.every((m) => m.hit.priority === 'info') ? 'Shared address shown' : 'Warning displayed',
            a.name,
            details,
            this.key(['warning', this.live?.actor ?? user, proof, a.name, text(req.session ?? '', 100)]),
          );
        }
        return { matches: list.map((m) => m.hit), changed, proof, invalid };
      }
      requireInput(a.name, 'Enter the association or insured name.');
      if (invalid) {
        this.log(user, 'Invalid FEIN blocked', a.name, { accountId: a.id });
        return { blocked: true, message: 'Enter nine digits, with or without the FEIN hyphen.' };
      }
      if (req.op === 'propose') {
        const match = list.find((m) => m.hit.token === req.token);
        requireInput(match, 'The match changed. Refresh and compare again.');
        const plan = match.hit.record ? validatePlan({ a, b: match.b }, req.plan) : undefined;
        return this.submit(
          user,
          a,
          match.b,
          match.hit.reason,
          redact(text(req.note, 1000)),
          plan,
          session,
          match.hit,
        );
      }
      const hard = list.find((m) => m.hit.reason === 'fein');
      if (req.op === 'report')
        requireInput(
          hard && hard.hit.token === req.token,
          'This conflict has changed. Check again before saving.',
        );
      if (hard) {
        this.log(user, 'Duplicate FEIN blocked', a.name, details);
        this.submit(user, a, hard.b, 'fein', 'FEIN already assigned. Check for a shared legal entity.');
        return {
          blocked: true,
          message: 'Save blocked. The FEIN already belongs to another account. An Owner review is open.',
        };
      }
      requireInput(req.op !== 'report', 'No current FEIN conflict. Nothing was saved.');
      const warnings = changed && list.some((m) => m.hit.priority !== 'info');
      if (warnings && !website && req.proof !== proof) {
        this.log(user, 'Confirmation required', a.name, details);
        return {
          blocked: true,
          message: 'Review the matches and confirm that the records should stay separate.',
        };
      }
      if (old?.fein && !a.fein) requireInput(user === 'owner', 'Only an Owner may remove a saved FEIN.');
      requireInput(a.source, 'Choose a lead source.');
      const problems = validateAccountFields(a);
      requireInput(!problems.length, problems.join(' '));
      const now = this.live?.savedAt ?? new Date().toISOString();
      const persisted = {
        ...a,
        id: a.id || this.live?.accountId || randomUUID(),
        version: this.live ? Date.parse(now) : a.version + 1,
        createdAt: old?.createdAt ?? (old ? (this.copy ? undefined : '2026-12-01T12:00:00.000Z') : now),
        updatedAt: now,
      };
      this.writeAccount(persisted);
      if (!old && !website)
        for (const { hit, b } of list) this.linkDraft(user, req.requestId, a, persisted, b, hit.reason);
      const action = website
        ? 'Website inquiry captured'
        : warnings
          ? 'Saved separately'
          : old
            ? 'Account updated'
            : 'Lead created';
      this.log(website ? 'system' : user, action, persisted.name, {
        ...details,
        saved: snapshot(persisted),
        channel: website ? persisted.source : text(req.channel ?? 'Account form', 60),
        confirmed: !!warnings && !website,
      });
      if (website)
        for (const { b, hit } of list) {
          if (hit.priority !== 'info')
            this.submit(
              'system',
              persisted,
              b,
              hit.reason,
              'Website inquiry. Normal assignment and follow-up retained.',
            );
        }
      const result = {
        id: persisted.id,
        createdLead: !old && !website,
        message: website ? 'Website inquiry simulated. No external messages sent.' : action + '.',
      };
      this.db
        .prepare('INSERT INTO receipts VALUES (?,?,?)')
        .run(receipt, this.key([req.op, req.draft]), JSON.stringify(result));
      return result;
    });
  }
}
