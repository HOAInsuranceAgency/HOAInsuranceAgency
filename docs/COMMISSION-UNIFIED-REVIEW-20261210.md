# Unified commission staging review — December 10, 2026

## Review scope and branch

This draft integrates the commission changes from staging onto main commit 3de3f65d42171ab94ecb75deaa8732bf0b3761be. It does not merge the divergent staging history into main. Main's existing binding-link fixes, lead-record styles, hosting release guards and repository CI are retained.

The monthly CRM screen uses the authenticated commission APIs for source records, calculations, approval tokens, reports and payments. The separate fictional design workflow lives under crm/scripts/connected-commissions-preview/workflow and cannot become the production calculation engine.

## Review corrections

- Switching from a policy decision to another review view now protects unsaved policy selections, supporting references and notes. The user can keep editing or explicitly discard; three regression cases exercise the real navigation guard.
- Prepare / Review / Finish uses a shared CRM button variant. Current control-architecture checks pass without exemptions.
- Fictional preview implementation is outside production source, and repository import boundaries pass.
- The local preview launcher creates its log directory in a fresh checkout.
- The main-based draft retains current main's lead styling and bind behavior instead of replacing them with older staging copies.

These final review corrections were published to the retained staging baseline on December 10, 2026. Every changed source file matches the reviewed PR version. The staging patch uses a separate commit so unrelated main changes are not deployed.

## Staging observations

- [Direct commission workspace](https://migration-staging.d1nuh9rw1hcuxo.amplifyapp.com/commissions/) loads the authenticated Owner screen.
- Active Amplify job 95 succeeded. Native hosting commit: 9cc13a4f26ac1f8f33b9b6dc843a302814a44c1e.
- Served frontend source: 56739ed2cb517fee4e3db240fd8ef3a894be48dd. Commission API and payroll-worker source: dd4a3689d448c8fa7a594feff24ed7e12914f14e.
- The direct path returns HTTP 200, including the clean-URL redirect and preserved query strings.
- Prepare opens the statement inbox inline. Batch intake is available there. Background actions and run selection are disabled while the inspector is open; returning restores focus and the selected run.
- Existing fictional completed payroll remained $150.00 agency receipts, $15.00 employee commission, $15.00 recorded paid and $0.00 remaining. Its submission/payment history and disabled-email indicator remain visible.
- Two older October statements still need matching/review. They were not edited or included in a new payroll during this review.

## Verification and limits

Focused checks cover intake retry, duplicate source handling, same-term review reuse, changed facts, split deposits, explicit partial allocations, exact report/evidence revisions, shared payment deduplication, authorization, stale writes and the historical $536.80 arithmetic. These use isolated fixtures; no full commission processing run was repeated.

Current main-based verification: 382 focused commission/release tests passed; the additional navigation and current control-architecture checks passed. Frontend/backend type checks and CRM/preview builds are recorded in the PR description. The existing large-bundle build warning remains.

The read-only browser review did not upload/extract new PDFs, approve a run, create payroll events, download reports or send emails. It is not live multi-user concurrency, screen-reader or 200% zoom certification. One browser messaging error (Receiving end does not exist) was observed without a failed reviewed interaction; its source was not established.

## Deployment safeguards

Production CRM and website remain at 3de3f65d42171ab94ecb75deaa8732bf0b3761be (jobs 95 and 87). Shared routing rules, production deployment settings, all four commission/payroll function code hashes, payroll delivery settings and schedules were unchanged during review. Staging report delivery is disabled, production has no enabled delivery setting, and both schedules are DISABLED. The temporary staging source-pin override is absent.

The original working copy is separate from this draft worktree and was preserved. No main push, production deployment or merge is part of this review.

The staging patch passed 109 focused interface/preview checks and 31 release-guard checks. Direct routes, served source identity, API binding and unchanged production/email safeguards were verified after deployment; the temporary source pin was removed.

GitHub's Node 24 verification passed all 6,966 CRM tests, payroll checks, type/build checks and backend synthesis, then found a pre-existing date-triggered website SEO baseline mismatch. The already-committed umbrella article became publishable at 10:00 AM Eastern on December 10. Only its expected SEO entry and the blog index's article list were refreshed; no website source, publication date or deployment setting changed. The snapshot matches the isolated local website build. GitHub verification must finish successfully on the updated PR head before review is complete.

Before considering release: finish normal CI/code-owner review and the user's quick staging test. Do not enable report delivery as part of this PR.

## December 10 layout correction after user review

The deployed page still nested the new workflow inside the legacy commission heading/navigation and retained both 1,280-pixel width caps. The previous API fixture rendered the inner workspace without the full commission page, so it did not expose that mismatch.

The owner landing page now has one full-width lead-style record header, with schedule, totals and numbered Prepare / Review / Finish controls together. History, run selection and administration open in a contextual panel. Each stage shows its own work; review combines amounts, calculation details and approval in one surface. Completed payroll has no intake or approval controls on its landing screen. Linked sources, recent activity and the actual email-enabled state occupy a side column that reflows below the work on smaller screens. Currency values remain unbroken in narrow tables.

The local API preview now mounts the actual CommissionView with a representative CRM navigation shell and read-only fictional Prepare, Review, Finish and Completed states. It blocks live services and financial writes. Visual checks covered 1,920- and 1,440-pixel desktop widths and a 390-pixel phone width, including History access and zero page-level horizontal overflow. These were layout checks, not another live financial walkthrough.

Focused checks: 75 tests across monthly workspace, unsaved edits, commission navigation and shared control architecture pass. Repository module boundaries pass. The original checkout snapshot still matches all 1,497 tracked files. The frontend type/build result is recorded in the PR update after completion.

Deployment status for this layout correction: not yet deployed. The existing staging release described above predates this correction. The AWS session expired; publishing requires a renewed sign-in. Production, deployment settings, commission data and report email settings have not been changed.


## Follow-up local visual and connection review

The next local review tightened statement entry and stage-specific information. Receive statement now opens the multi-file entry form directly with the selected payroll context. Statement and calendar editors use the available width; payroll draft components remain mounted behind them. The entry form's return action now goes back to the same payroll rather than the general inbox.

Source cards identify the whole statement total separately from actual receipt dates/amounts; missing totals are not displayed as zero. Review shows proposed employee commission, while approved payroll also shows paid/remaining balances. The compact phone table fits the reviewed amounts without horizontal overflow. Held-out receipts and reasons stay visible before approval. A payroll review hold disables submission/payment entry while leaving its recovery action available. Missing report metadata and unavailable remembered runs have explicit recovery paths.

The local inbox fixture now matches the two linked statement fixtures, and approved scenarios include saved report metadata. Separate held and missing-report fixture states exercise recovery. The shared resource hook already isolates run changes; a delayed-response regression confirms that prior-run amounts are not displayed while another run loads. No separate calculation or persistence layer was added.

Verification: 209 focused tests pass across the monthly workspace, unsaved changes, intake, commission page, control architecture, API contract and commission run handler files (the last affected workspace file passes all 32 tests). Coverage includes the historical $536.80 calculation, duplicate calendar/monthly payments, report hashes and revisions, immutable submission dates, cutoff scope, stale reviews, and hold recovery. Final frontend type check, CRM build, connected-preview build, module boundaries and diff whitespace checks pass. The existing bundle-size warnings remain. The original checkout snapshot still matches all 1,497 tracked files.

Browser checks covered Prepare, Review, Finish, Completed, source entry/detail, held payroll and missing report states at desktop and phone widths. Linked-source IDs and return navigation were checked; the final reviewed page showed no console errors. These are local fixture and handler checks, not a new live save-to-payment replay. Live staging commit/API verification remains for the next authorized deployment.

These follow-up changes remain local for layout review. No push, merge, staging/production deployment, live record edit or email setting change was performed.

## Ready-for-review automated findings

PR #248 was marked ready for review, without merging. The automated review identified four corrections:

- Explicit statement-row confirmations now store the server's reviewed policy facts. They supersede older reusable group suggestions; subsequent policy changes still reopen review. Already allocated rows can confirm changed facts through their existing financial review, with compact policy fingerprints and unchanged allocations. Concurrent policy edits cannot race a row confirmation.
- Deposit resolutions retain the excluded amount independently from matched statement portions. Voiding a portion restores only that portion, including for legacy resolved deposits. Excluded money cannot be matched again, and the resolution evidence is retained.
- Setup retries revalidate completed steps against changed policy requirements and unlock invalid fields. Assignment and account editors retain the version from successful saves, so corrections can be saved without repeating unchanged setup or overwriting a newer server version.
- Removed the unused automatic partial-allocation helper and its dedicated test. Partial receipts still use explicit reviewed allocations.

Focused validation: 42 tests passed across six setup, policy-link, form, intake and monthly-run test files. Cases include current and legacy $1,000 receipts with $400 excluded, repeated void/rematch operations, over-allocation rejection, stale group suggestions, financial reconfirmation, concurrent policy edits, and setup retries after policy dates change. The full commission process was not rerun. Type-check and GitHub CI results are recorded in the PR description.

The original checkout snapshot remains unchanged (1,497 tracked files). These review fixes are PR-only; staging deployment 96 predates them. No staging or production deployment, live financial write, email setting change, report email or merge was performed for this review request.
