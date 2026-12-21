import type { Audit, AuditPage, Summary } from '../../src/features/duplicates/model';
import type { ReviewStore } from './store';

// Tests that compare state across writes and restarts also need the separate, complete audit trail.
export function reviewState(store: ReviewStore, user: 'owner' | 'admin' = 'owner') {
  const summary = store.run(user, { op: 'summary' }) as Summary;
  const audit: Audit[] = [];
  let before: number | undefined;
  do {
    const page = store.run(user, { op: 'audit', before }) as AuditPage;
    audit.push(...page.events);
    before = page.nextBefore;
  } while (before !== undefined);
  return { ...summary, audit };
}
