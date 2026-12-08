# Suggested carriers and carrier work — local review

Updated December 7, 2026. Ethan approved consolidating checklist items **11 and 12** into **PR #229** and pushing the changes. There is no separate carrier PR.

## Baseline and integration

- Consolidated branch/worktree: `codex/lead-status-header`, `.worktrees/lead-status-header`.
- Latest main checked: `936074f7f86f4c6052f8b54d8ea77130b95a4e27`.
- PR #229's previous head: `820b9eec2415fa0f3aec012725e4db353368cf3a`, which already contains that main baseline.
- The approved local carrier commit `93239bf` was incorporated without conflicts. The separate `codex/suggested-carriers` review branch/preview remains available.
- Dependencies: existing #229 lead layout/access controls; existing Communication and Activity storage and quote editor. No new tables, indexes or migrations. Account-scoped loss reads require the existing ACCESS_API_ID, CARRIER_LOSS_ACCOUNT_INDEX and an exact Query grant on the existing Loss.accountId index.
- Review this scope together with [the consolidated checklist](CONSOLIDATED-CRM-DESIGN-REVIEW.md).

## Included

- **11 — Suggested carrier matching:** reads saved account property facts, saved losses, requested coverages in the commercial plan, and configured carrier appetite. Displays matching reasons, missing facts and known mismatches. Shows a compact Overview summary and the full results in Quotes.
- **12 — Carrier work:** add/remove appointed carriers from an account's internal shortlist; actor/time and audit records; version checks prevent silent overwrites. Enter quote opens the existing quote form with that carrier selected. New quote still starts with a blank carrier, and editing retains the quote's existing carrier.
- Filters for matches, needs information, shortlist, and outside criteria. Underwriting notes expand only when needed. Deappointed/unavailable shortlisted carriers remain removable but cannot start a new quote through this action.
- Backend account visibility and edit permissions, including assigned-only, shared read-only, collaboration and edit levels.

Adding a carrier **does not transmit a submission, email anyone, authorize coverage or bind a policy**. The complete quote editor/modal redesign, PDF extraction, proposals, signing, binding and handoff remain in the original batch for later slices.

## Review locally

Open **http://127.0.0.1:8917/accounts/maple?tab=quotes**. This is the real record and quote UI with fictional adapters; no live services are connected. Data persists while navigating within this preview and resets on reload.

1. Review the three fictional carriers:
   - Harbor Mutual matches the saved state, value, construction year and requested coverages.
   - Northfield Specialty needs rental occupancy and complete five-year loss information.
   - Coastal Markets shows known state/value mismatches and the requested coverage absent from its guide.
2. Use Show to switch among matches, needs information and outside criteria. Expand Underwriting notes.
3. Add Harbor Mutual to carrier work. Confirm the count changes and Enter quote appears. Use Show → Carrier work to see the shortlist.
4. Choose Enter quote. The carrier and its default commission rate are preselected; this alone saves no quote. Existing and manually entered commission rates remain unchanged. Enter a fictional premium and coverage, then Save quote. The recorded quote appears under Quotes.
5. Return to Overview. Its compact Suggested carriers summary lists the shortlisted carrier. Review carriers returns to Quotes.
6. Remove Harbor from carrier work. The quote remains; removing a shortlist entry does not delete quotes or submissions.
7. Open **http://127.0.0.1:8917/accounts/maple?tab=quotes&scenario=read-only**. Suggestions are visible; Add to carrier work and quote creation are disabled.
8. Reload the editable URL for a clean starting point.

For a preview restart, from this worktree's `crm` directory run:

```powershell
node node_modules/vite/bin/vite.js --config scripts/lead-record-preview/vite.config.ts --port 8917
```

## Validation

- 760 tests passed across 10 focused suites: carrier assessment, transactional shortlist changes, account-index loss pagination/isolation/failures, shortlist UI, quote integration, quote form/default commission preservation, account layout, account permissions/gateway, communication workflows, and shared control architecture.
- Frontend/backend type checks, CRM build and isolated preview build passed; only the existing bundle-size warnings remain.
- Module boundary check and diff whitespace check passed.
- Browser review: shortlist add → carrier prefill → save fictional quote → Overview reflects shortlist; read-only changes disabled; narrow and desktop layout inspected.

A match means only that the **recorded criteria** fit. Carrier confirmation remains required. The CRM does not currently have a complete-five-year-loss-history attestation, so empty or partial loss rows remain unknown; documented losses can still establish a known breach. Partial coverage fits explicitly identify the other requested coverages requiring review. This slice does not change the existing general Appetite Finder or automated renewal matching behavior.

## Approval and release gates

- [x] Ethan's local functional/design review and authorization to consolidate/push to #229.
- [x] Latest main and #229 checked; carrier integration has no conflicts.
- [ ] Fresh CI and automated review on the consolidated published head.
- [ ] Jake's required code-owner approval.
- [ ] Authorized staging/deployed identity checks for matching, persisted shortlist, conflict recovery and quote creation.
- [ ] Explicit merge/deployment authorization.

The original batch remains preserved. No merge or deployment is authorized by this update.
