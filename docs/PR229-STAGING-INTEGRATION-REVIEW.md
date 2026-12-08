# PR #229 staging integration review

The local candidate was approved for publication as a separate staging-targeted PR. The existing #229 branch and the remaining sales-workflow batch are preserved. Merge and deployment remain on hold.

## Candidate and baselines

| Item | Revision |
| --- | --- |
| Local review branch | `codex/pr229-staging-integration` |
| Target branch | `codex-hoa-staging-migration` |
| Staging baseline | `82d49ab356c81e451936a1ffd302d5191f993d88` |
| PR #229 source | `661c2b6272e11e38e6b6722205b46e6fedb77e7d` |
| Main checked during integration | `60b95dc6b688d312f8f499479cea9e02146e405f` |

The worktree is `.worktrees/pr229-staging-integration`. PR #229 remains the main-targeted proposal; this branch is its staging-compatible counterpart. Do not retarget #229 or merge all of main into staging to publish this candidate.

The main and staging histories contain substantial unrelated differences. This candidate applies only #229's feature changes onto staging, resolving 29 conflicting files and adapting the invoice display to staging's existing component structure. Main's latest Front denied-Seen-read correction is already present in staging through #234; its provider implementation and diagnostic test match the latest main fix.

## What to review

- Lead statuses and compact lead header, including required follow-up dates for Declined and Follow Up.
- Private saved list views, field selection and ordering, filters, header sorting, inline editing, and the organized list toolbar.
- Integrated lead tabs, concise activity/next-action summaries, and related carrier, relationship, and settings layouts.
- Suggested carriers, matching explanations and missing information, Add to carrier work, and the handoff into quote entry.
- Document upload link visibility/renewal and payment-failure presentation already included in #229.

The other proposal, signing, extraction, binding, certificate, and handoff work from the large local batch has not been imported into this candidate.

## Staging-specific integration decisions

1. **Keep staging's account authorization.** Account access remains assigned-account based. Main's separate configurable cross-account visibility feature is not imported. New workflow operations retain the read/write boundary, including administrator requests, and private views use the authenticated user and active role.
2. **Retain the paginated list.** Supported views continue to use staging's projected pages, counts, and Load more behavior. Search, rich filters, unsupported fields, and non-indexed sorts use complete authorized records so they never silently search only the current page. These advanced views can load more slowly on large datasets; a fully indexed advanced-query service is outside this integration.
3. **Keep list results current.** Lead statuses are hydrated from current workflow records even before an older projection is rebuilt. Exports include all matching pages and the selected column order. Lead renewal dates come from the lead's incumbent expiration; existing client renewal behavior remains intact.
4. **Protect edits.** Background focus refresh waits for inline editors and saves to finish. Existing staging refresh controls remain available. Carrier-work refresh errors preserve drafts and prevent stale saves.
5. **Preserve financial and release controls.** No changes to binding/commission/payroll processing, Stripe webhook or invoice-send logic, authentication, data schema, migration contracts, deployment build specifications, or the existing Front provider safeguards. Upload-link and carrier matching use existing account relation indexes with explicit query grants; no new table/index migration is introduced.
6. **Make local verification portable.** Source-inspection tests normalize Windows line endings and paths. Deployment-guard tests use an explicit fake AWS command on all platforms, rather than falling through to an installed real CLI. Guard assertions and production deployment code are unchanged.

## Local review

The temporary servers use fictional data and block real provider SDKs. They are focused previews, not a connected staging session. Saved views in these previews stay in this browser; record edits reset on reload. Cross-device persistence and real role authorization need the later staging acceptance check.

- Lead record: <http://127.0.0.1:8918/accounts/maple>
- Lead list: <http://127.0.0.1:8919/>

Suggested review sequence:

1. Open the lead list. Sort by Units from the column heading, select/reorder columns, apply a filter, and save a private view. Edit a cell and cancel; repeat with Save. Check that the saved view restores the layout.
2. Open the record preview. Check the header field order and switch through the tabs. Try Declined or Follow Up without a date, then supply the date and save.
3. From Overview, choose Review carriers. Inspect matching reasons and missing facts, add a carrier to carrier work, and choose Enter quote. The carrier should already be selected. Cancel and return to Overview to see the carrier-work summary.
4. Review Documents and invoice presentation. Preview controls use fixtures; they do not renew real upload links, send notifications, or change payments.

Browser checks completed: record Overview to carrier review, Add to carrier work, Enter quote with the carrier selected, and return to the updated Overview; lead-list loading, inline editor cancellation, header sorting, and Reset view.

## Validation

Validation performed against the local staging integration:

- Complete test run: 6,185 passed, no failures; 330 files passed and the existing opt-in performance-audit file (10 tests) was skipped. Runner exit code 0.
- Focused integration/regression recheck: 525 passed.
- Separate payroll safeguard suite: 141 passed, none failed or skipped.
- Frontend and backend TypeScript checks: passed, both exit code 0.
- CRM production build and Front sidebar build: passed, both exit code 0. Vite reports a non-blocking large-bundle advisory.
- Offline staging infrastructure synthesis: passed; largest generated template 939,687 bytes, within the repository's size gate.
- Lead-record and lead-list preview builds: passed.
- Conflict markers, unresolved index entries, and whitespace checks: clean.

Tests use temporary fictional Amplify outputs and an environment without real provider credentials. The complete suite uses two workers and a 15-second per-test allowance for infrastructure tests on this Windows machine. Local dependencies reuse the already installed sibling workspace dependencies; hosted clean-install checks remain necessary after publication.

Local evidence is retained beside this worktree in `.worktrees/pr229-integration-evidence`: `.pr229-complete-tests.json`, `.pr229-complete-validation.log`, `.pr229-payroll-check.log`, and `.pr229-staging-synth.log`. These generated artifacts are not part of the candidate commit.

## Hosted review corrections

PR #237's initial automated review identified three corrections. Cancel naming now explicitly avoids form submission; administrator downloads wait for salesperson names and expose a visible retry after team-loading failure; enum tables now have one shared source with the CRM adapter retaining bidirectional checks against every corresponding schema enum. All 82 focused tests and frontend/backend type checks passed after these corrections. Hosted verification must pass again on the corrected head.

The team-name retry reloads the independent team request, rather than only refreshing account pages. The expanded focused run, including failed-team-request recovery, passed all 121 tests across six files. Final-head hosted checks include both type checks and the complete suite.

The Cancel naming issue also exists on #229's source branch. That branch remains unchanged as requested; carry the cancellation fix and regression test to #229 separately before approving its main release. The team-loading integration and enum duplication corrections apply to this staging candidate.

## Release steps after local approval

Publication adds a staging-targeted GitHub Actions workflow on Node 22 and 24. It performs clean dependency installs, the CRM/payroll tests, frontend/backend type checks, production and focused preview builds, and offline staging synthesis. It has read-only repository permissions, no secrets or deployment commands, and uses a temporary fictional configuration in a fresh checkout. Hosted results must be read from the new PR; the results above describe local validation.

1. Recheck the staging and #229 heads. If either changes, review the new differences and rerun affected checks before publication.
2. After explicit permission to push, publish this isolated branch and open a staging-targeted integration PR. Keep #229's main review separate; do not overwrite its branch with staging history. Include this review guide and the local verification results.
3. Obtain Jake's review of the staging integration and the exact main candidate. Run the required hosted checks/automated review against each candidate's actual head. Earlier green checks on #229 do not validate this unpublished integration commit.
4. With separate merge/deployment authorization, use the existing staging release path and safeguards. Backend changes include new operations and permissions, so verify both backend and frontend release identifiers before calling the staging rollout complete. Keep the existing recipient, login, payroll, and provider controls in place.
5. In staging, test with an administrator and a salesperson: own-account access and denial on unassigned accounts; private views across sessions; all-page exports and advanced filters; status/follow-up validation; carrier work and quote entry; upload-link expiry/renewal against a controlled test lead. Confirm stale edits and failed refreshes cannot silently overwrite records. Avoid customer sends or real payroll/payment actions during acceptance.
6. Record staging acceptance before any authorized main deployment. This local branch does not establish live backend readiness or substitute for the user's testing and final approval.

No merge, deployment, customer communication, or live financial action is authorized by publication of this candidate.
