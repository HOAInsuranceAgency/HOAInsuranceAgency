# Commission workflow release review

This release brings the commission workflow tested on staging into the current main architecture. It changes application code and infrastructure definitions only. It does not import staging records, statements, agreements, receipts, earnings or payroll payments.

## Workflow

- Monthly payroll is the default Owner workspace: add statements and payments, review decisions and calculations, then approve and export. Statement editing opens inside this workspace. History, ledger and exceptional setup remain available.
- Saved carrier mappings, exact policy matches and full-payment allocations are proposed from CRM records. Review grouped exceptions once. One version-bound monthly approval posts receipts and freezes payroll atomically. Recording actual submission and employee payment remain separate evidence-based actions.
- A carrier deposit can be recorded before its remittance arrives. Matching carries the bank date, amount, reference and evidence into the selected statement. One deposit can match one statement, including a partial payment; deposits spanning several statements remain unresolved.
- Payroll uses actual receipt dates for carrier commissions and IPFS fees. Owners enter expected IPFS fees and reconcile remittances under **IPFS fees**. Payroll applies each eligible producer's approved share and rate and retains the fee source in earnings, batches and reports.
- Plans, effective employee assignments, shared commissions, departure reviews, adjustments and archived reports remain available to authorized Owners. Producer views retain their restricted scope.
- Source documents and recoverable working drafts remain private. Restoring a draft does not restore approval checkboxes.

## Release controls

The commission report scheduler is disabled in the infrastructure definition for every environment. Report delivery settings default to disabled. Downloads remain available; this release does not enable report emails.

Main's shared controls, typed existing APIs, access-denial handling, bounded storage operations, issued-renewal behavior, feature modules and live-update protection are retained. Dirty drafts defer live replacement; authorization revocation still clears private data.

Merging main triggers the configured production builds. Keep the pull request unmerged until a production release is separately approved.

## Acceptance checks with fictional data

1. Create a fictional carrier, account, policy and documented employee agreement at 10%. Upload a statement containing $1,000 and $500 commission rows for that policy, with a $1,500 control total. Confirm suggested mappings and matches. Verify currency formatting and a clear next action after each save.
2. Leave one row or historical agreement unresolved. Verify the exact issue is visible and posting is blocked. Resolve it with evidence and explicit confirmation; verify no earnings exist before payment is posted.
3. Record one $1,500 carrier payment with a unique TEST bank reference and the actual test receipt date. Return to monthly review. Verify $1,500 proposed agency receipts and $150 proposed employee earnings without a separate allocation or posting step.
4. Select the saved monthly payroll run. Verify the statement's exact earnings are suggested and previously paid earnings cannot be selected. A future cutoff must explain when approval becomes available. A valid cutoff includes receipts on the cutoff date.
5. Confirm and approve a fictional unpaid payroll cycle. Inspect its archived report, then record supported fictional partial employee payments totaling $150. Verify outstanding balances fall to zero and the workflow shows Complete.
6. For a separate fictional bank deposit, record it before uploading remittance. Verify it remains Awaiting remittance and blocks relevant payroll until resolved. Select a suggested statement and confirm; the bank details must carry forward without re-entry.
7. Verify duplicate references, stale versions, ambiguous mappings, excessive allocations and incomplete reconciliation fail without partial financial writes. A noncommission deposit requires an explicit reason and confirmation; it must create no employee earnings.
8. Edit a form while a live update arrives, fail a save, reopen a private working draft and switch roles. Verify edits remain protected, confirmations reset, and unauthorized data disappears. Inspect desktop and 390-pixel layouts.
9. Record a fictional $100 IPFS fee received on the cutoff after approving an unpaid payroll. Verify the applicable approval requires review, payment confirmation is blocked, and replaying the same remittance adds no earnings. A 60% share at a 20% rate earns $12 and a 40% share at a 10% rate earns $4. Both payroll lines should identify the IPFS fee, and the carrier collection balance should stay unchanged.

Use new fictional references for each run. Do not repeat payments against completed cycles. Real statement review details belong in private records, never in this repository.

## Verification

Run `npm run verify` from the repository root. This includes the offline commission/payroll integration suite, application tests, architecture checks, frontend/backend types, fictional previews, builds and both retained-environment synthesis checks. No credentials, email delivery or deployment is required for these checks.


## PR 167 review corrections

- Late IPFS fees, broker fees and carrier receipts hold affected, wholly unpaid approvals in the same transaction that posts the receipt. This applies to both guided and manual carrier statements. If payment has already started, the existing approval keeps its payment history and the new earnings can go through supplemental payroll. Each shared fee uses the eligibility and rate of the individual producer.
- Empty or unreadable sources offer **Enter source rows manually**. Review and posting confirmations are still required.
- Receipt posting and financial workspaces load exact policy receipt and approved adjustment identities with consistent, bounded reads. Missing history fails closed. Earnings display in pages of 50; totals and exports use the complete snapshot. Existing per-scope complete-read and transaction limits remain in effect.
- Intake read authorization failures invalidate parent caches. Earlier audit pages filter current-format records after the bounded database query and retain continuation through empty pages.
- Payroll PDFs embed Noto Sans and Noto CJK fonts. Regression checks cover Unicode extraction, drawable glyph outlines, deterministic bytes, archive size, employee isolation and long reports. Font source/licensing and generation notes are beside the assets.
- The dormant payroll worker joins existing transactional-mail and migration registries. The report schedule remains disabled and this change does not enable delivery settings.
- Retired agreement UI is removed; currency formatting uses the shared formatter.

Review regression exercise: start an empty fictional statement, choose manual entry, save reviewed rows, then confirm payment and posting. Separately approve a fictional payroll cycle and record a late receipt within its cutoff: the cycle must require fresh review. Verify access-denial cache clearing, earlier audit pages, paginated ledger totals and PDFs containing `Łukasz 李明` and `東京 김민수 José`.


### Statement lookup upgrade (required before release)

Active work and per-statement references commit with each source record. Archived statements are paged; the complete-read limit stays at 5,000 records. Existing ledgers fail closed with an upgrade message until their lookup backfill completes. New empty ledgers initialize the marker with the first statement.

Existing IPFS policy entries, transaction references, settlement allocations and payroll batch IDs carry forward directly. The statement lookup upgrade operates on carrier statement intake and settlement references. Keep previously reconciled IPFS remittances in their original ledger.

After deploying the new commission writer, run the dry-run backfill against the explicitly verified staging ledger and region, then run the same command with `--apply` and verify `ready: true`. Production requires a separately authorized release. Do not run maintenance from the original working copy.

From `crm`: `npx tsx scripts/backfill-commission-statements.ts --table <verified-ledger-table> --region <verified-region>` (dry run). Add `--apply` only for the approved target. The script writes derived references only; source statements, settlements, policies, earnings, payroll, and email settings remain unchanged. Source-version conditions protect against concurrent writes. The readiness marker is published only after every page succeeds. An interrupted run can safely restart. All writers must be on this release before the backfill starts; rolling back to an older writer requires rebuilding the references before enabling this reader again.

Regression acceptance: more than 5,000 archived settlements do not block opening, saving, or posting a small current statement or preparing payroll. History pages expose older statements. Changes to policy terms or calculations after preview require a fresh financial review, including partially posted settlements. Live workspaces refresh across users while protecting unsaved edits. Report emails remain disabled.


Approval snapshots are stored in immutable records of at most 24 KB rather than embedding every employee calculation on the settlement. Each snapshot and its audit use the existing transaction limits. The settlement retains the snapshot references, hashes, reviewed policy versions, and approver; posting reads only the records for its next five rows. Preparing snapshots alone cannot post earnings, and failed/conflicting allocation attempts can leave unreferenced snapshots that authorize nothing.

The inbox reuses durable posted totals plus the unposted portion of pending receipts. It checks index readiness once and does not query full settlement history for each active statement. Payroll confirmations retain the exact reviewed preview token and clear when that preview changes, even when the cycle version is unchanged.

### Approved payroll lookup

Receipt posting looks up current payroll approvals across monthly and off-cycle runs. The writer adds or removes a cycle ID when the approval status changes. During rollout the receipt reader can still find approvals created by the previous version.

After all commission writers in each environment are live, run `npx tsx scripts/backfill-approved-payroll.ts --table <verified-ledger-table> --region <verified-region>` from `crm`. The dry run counts examined cycles and approved cycles. If `ready` is false, repeat with `--apply` to write the approved IDs and mark the lookup ready, including on an empty ledger. Repeat the dry run to verify `ready: true`. A concurrent payment or cancellation takes precedence, and an interrupted run can restart.


### Statement import and policy-search recovery

The guided import identifies narrowly named summary rows, including commission totals, year-to-date balances and monthly commission payable. These remain included until the Owner compares the original, explicitly excludes them and saves a confirmed review. Unknown or malformed transaction rows are never silently dropped. Existing imports can select non-transaction rows, enter an exclusion reason and save the confirmed exclusions without reimporting the statement. Excluded source values remain available in All rows. Ineligible remains the decision for a real policy receipt with no employee earnings.

Policy search continues through empty filtered pages. It also searches a single recognizable core number when a statement places product codes or term suffixes differently. Results remain carrier-scoped and the Owner chooses the policy term; this does not add fuzzy automatic financial matching. A bounded search retains a clear continuation when more policies remain. Errors, including access denial on a later page, do not become an empty successful result.

US statement dates such as `08/28/26` and `08/28/2026` display as `2026-08-28` for source review. Two-digit years use 20xx. Invalid dates remain flagged, original values remain preserved, and importing never confirms eligibility or posts earnings.

Regression checks use fictional rows and policy identities only. No source PDFs, real statement records, receipt postings, report delivery settings or production configuration are changed by this fix.

Existing CRM policy adoption now displays the account first-bind editor even when a Standard/GIM classification is already saved. Missing history, a Never bound flag on the existing policy's account, or a first-bind date later than the policy bind opens the correction form and prevents repeated save attempts. The Owner supplies the original date and evidence; the policy bind date is not silently copied into account history. Saving the correction preserves the in-progress policy fields and clears the prior confirmation for a fresh review.

Historical policy adoption also offers an explicit **Track this policy using actual receipts only** choice. It creates receipt-only terms in that policy snapshot and records the choice in migration evidence, leaving the carrier's saved arrangements and every other policy unchanged. The choice requires confirmation; producer agreements, original account history, term validation, access control and concurrent-version checks still apply. The monthly path combines posting and payroll in one human confirmation; historical corrections retain their separate review.


### Original documents, saved references and optional production splits

Original previews start closed on every screen size and do not reopen on resize or navigation. Only an explicit Show original requests a file link. PDF/image previews use an inline response for a supported stored content type; ordinary downloads keep attachment disposition and the original safe filename handling. Unsupported preview types are link-only.

Reference fields offer saved agreement references and, when applicable, account/carrier document choices. The document list is loaded when the field is used, is limited to the current account/carrier and policy/quote links, traverses pages, and clears on scope change or access denial. New external references remain possible; no suggested reference is silently approved. Employee plan references remain separate from shared-production evidence.

Shared-production allocations are optional exceptions. Single-producer policies already use their saved rates. The allocation screen requires an explicit split purpose, explains that policy share and plan rate multiply, and displays the effective percentage for existing splits. Opening an exception with a preselected policy no longer creates a false unsaved-change warning. Posted earnings remain immutable; historical corrections use the existing reviewed adjustment workflow.

Check with fictional records: navigate between steps without requesting an original (no file request or download); explicitly preview a PDF and verify inline headers; choose scoped saved references and verify no foreign policy documents appear; open an ordinary policy without creating a split; verify a 20% production share at a 20% employee rate displays 4%; and confirm a posted earning correction requires separate review and approval.


## Unified monthly workspace acceptance

1. A sole open run is selected automatically; multiple open runs require a choice. Saved dates and unpaid earnings carry forward. Add a second statement and verify its eligible unpaid receipt enters the same run.
2. Group decisions require the same carrier, source policy number and term. Confirmed aliases remain suggestions and stop applying when policy terms or compensation facts change.
3. Full payments use the remaining reviewed balance. Partial/net payments retain an optional allocation editor; saving there returns to monthly approval without posting separately.
4. Hold an incomplete receipt with a reason. Its version is checked on approval, and it appears in the frozen summary without entering employee totals. Other ready receipts can proceed.
5. Change a reviewed source, policy, receipt or cutoff. The token must invalidate, employee amount changes must display, and a fresh final confirmation is required. Future cutoffs cannot close; today can be explicitly closed.
6. Approve once. Receipt postings, earnings, batches and the frozen report must commit together. Duplicate references, stale records, concurrent arrivals, empty runs and oversized transactions fail closed. Large runs can hold receipts for a supplement or use existing statement posting first.
7. Download and submit the approved package through the payroll process, then record the actual submission date/evidence or select a matching sent delivery. Submission does not mark payment. Later receipts require a supplement after submission.
8. Record actual employee payment dates, amounts and evidence. Repeated identical events are idempotent; reused references with different facts fail. Partial payments reduce the balance; the approved report remains unchanged.
9. Open and navigate statements without requesting an original: no file download should occur. Originals and reports download only on an explicit action. Report emails and the scheduler remain disabled.

Only fictional fixtures belong in source control. Historical replay input and evidence remain private, outside Git. Staging publication does not authorize production deployment or live financial-record changes.

### Walkthrough corrections

- **Log carrier statement** opens on the first click, including when navigation is remembered inside Monthly payroll.
- The run lists included statements separately from unpaid, held, later and otherwise excluded sources. Completed runs retain their posted source links.
- **Create a run from selected receipts** carries the schedule and policy reviews forward. Select actual receipts before posting, review the calculated employee amounts, then approve their postings and payroll together. Other receipts stay outside that selection. Existing earnings-only off-cycle runs do not post unrelated receipts.
- Unchanged database response order cannot invalidate approval. A genuine changed record still clears the confirmation and reloads the review.
- Adjustment lines show an adjustment explanation and evidence when captured with the approval; they do not display a zero-rate receipt formula. Approved explanations stay in the frozen batch.
- Submission and payment history use separate event types that survive storage. Earlier records are identified from their saved evidence; ambiguous legacy events are flagged for review.
- Payment amount and server validation appear inside the payment form, with entered values retained. An amount above the remaining balance cannot be submitted.

Acceptance: use fictional receipts on the same policy, select only one for a supplemental run, and verify the other remains unposted. Approve from Monthly payroll without falling back to the older calendar screen, download the report, record simulated submission, then a partial and final simulated payment. The report must remain unchanged and history must distinguish submission from payment. Repeat the source/approval reads with shuffled storage results and confirm real version changes still reject stale approval. Never enable report delivery for this test.

### Final PR review regressions

- Correct the producer on one of several selected, unposted receipts. The old confirmation must be rejected, and the refreshed review must include every employee under the corrected saved terms. Receipt selection must not retain an outdated employee filter.
- Replace an unpaid, unsubmitted receipt-based approval. Its receipt selection survives, its earnings are recalculated, and unrelated receipts remain outside the replacement.
- Create payroll for an allocated partial receipt while another statement row is still unmatched and unpaid. Only the allocated rows require policy matches for that receipt; the statement control total still must reconcile, and the unrelated row stays open.
- Submit an approved monthly report, then post a late-arriving receipt in a supplemental run. The submitted report stays unchanged and its actual payment can still be recorded. Unsubmitted approvals retain their existing late-receipt review protection.
- Open an earnings-only off-cycle run alongside an unrelated unposted receipt. The receipt remains outside the run and does not inflate the outstanding-work count.

### Payment tracking follow-up after PR 197

- Record one payment through Calendar, then repeat its date, employee, amount and evidence through Monthly payroll (and in the opposite order). The balance changes once. Conflicting amounts or dates under the same evidence are rejected, while another employee may use the same payroll confirmation. Calendar payment history appears in Monthly payroll. Existing records are preserved; this change does not repair previously duplicated live payments automatically.
- For a submitted report with a review hold, resolve the underlying review and choose **Review and release payroll hold** in Monthly payroll. The Owner must record resolution/HR evidence and confirm the unchanged report should be paid. Current eligibility and each employee line must match the frozen report. Open issues, changed amounts, stale reports and concurrent financial edits block release. A separate resolution event preserves the old hold, evidence, approver and report identity. Unsubmitted reports still use replacement approval; changed submitted amounts require a correction coordinated with HR.
- Report delivery stores `sentAt` separately from mutable feedback timestamps. Interrupted and older deliveries can recover it only from verified transport acceptance. Without that evidence, the Owner enters the actual sent date; the app never substitutes the last-update date. Feedback, retries and payment tracking cannot rewrite the approved report.

Review follow-up: omitted payment amounts are checked as the remaining balance before deduplication. Legacy paid batches also appear in activity without inventing an audit timestamp or actor. Releasing a hold backed by a sent email records the verified submission and its evidence atomically; when the original timestamp is missing, the Owner enters and confirms the actual sent date in the same hold-release form. Both the payroll report and Owner-copy retry paths read the original mail acceptance, including when a saved message was sent through mail recovery on an earlier day.

Validation uses focused fictional regression tests and mocked mail/storage. No live commission walkthrough, historical payroll replay, financial-record correction or report send is needed for these fixes.
