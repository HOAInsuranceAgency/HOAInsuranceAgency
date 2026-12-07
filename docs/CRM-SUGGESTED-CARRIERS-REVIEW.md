# Suggested carriers and carrier work — local review

Prepared December 7, 2026. This slice contains checklist items **11 and 12** only. No remote branch or PR has been created for it.

## Baseline and proposed PR

- Branch: `codex/suggested-carriers`.
- Worktree: `.worktrees/suggested-carriers-pr`.
- Latest main checked: `936074f7f86f4c6052f8b54d8ea77130b95a4e27`.
- PR #229 is still open. Its checked head is `820b9eec2415fa0f3aec012725e4db353368cf3a`, which already includes that main baseline.
- This branch starts at #229's head. Review the incremental diff against `820b9ee`, not against main, while #229 remains open. Recheck #229 and main before pushing; after #229 merges, update this branch onto the resulting main before opening a standalone PR. Do not duplicate #229's changes in the new PR scope.
- Proposed title: **Suggest carriers from saved lead information and shortlist markets for quote entry**.
- Dependencies: existing #229 lead layout/access controls; existing Communication and Activity storage and quote editor. No new tables, indexes, environment settings or migrations.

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
4. Choose Enter quote. The carrier is preselected; this alone saves no quote. Enter a fictional premium and coverage, then Save quote. The recorded quote appears under Quotes.
5. Return to Overview. Its compact Suggested carriers summary lists the shortlisted carrier. Review carriers returns to Quotes.
6. Remove Harbor from carrier work. The quote remains; removing a shortlist entry does not delete quotes or submissions.
7. Open **http://127.0.0.1:8917/accounts/maple?tab=quotes&scenario=read-only**. Suggestions are visible; Add to carrier work and quote creation are disabled.
8. Reload the editable URL for a clean starting point.

For a preview restart, from this worktree's `crm` directory run:

```powershell
node node_modules/vite/bin/vite.js --config scripts/lead-record-preview/vite.config.ts --port 8917
```

## Validation

- 752 tests passed across 10 focused suites: carrier assessment, transactional shortlist changes, shortlist UI, quote integration, quote form, account layout, account permissions/gateway, communication workflows, and shared control architecture.
- Frontend/backend type checks, CRM build and isolated preview build passed; only the existing bundle-size warnings remain.
- Module boundary check and diff whitespace check passed.
- Browser review: shortlist add → carrier prefill → save fictional quote → Overview reflects shortlist; read-only changes disabled; narrow and desktop layout inspected.

A match means only that the **recorded criteria** fit. Carrier confirmation remains required. The CRM does not currently have a complete-five-year-loss-history attestation, so empty or partial loss rows remain unknown; documented losses can still establish a known breach. Partial coverage fits explicitly identify the other requested coverages requiring review. This slice does not change the existing general Appetite Finder or automated renewal matching behavior.

## Remaining gates

- [ ] Ethan's local functional/design review.
- [ ] Recheck latest main and #229 before pushing; resolve any intervening overlap without carrying unrelated batch work.
- [ ] Explicit permission to push and open the new PR.
- [ ] CI, human approval, and authorized staging/deployed identity checks after the PR is created.

The original batch and existing PR worktrees were left unchanged. Nothing was pushed, merged or deployed.
