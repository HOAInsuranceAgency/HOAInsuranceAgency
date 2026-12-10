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

These final review corrections are in the draft branch only. They have not replaced the already-verified staging deployment.

## Staging observations

- [Direct commission workspace](https://migration-staging.d1nuh9rw1hcuxo.amplifyapp.com/commissions/) loads the authenticated Owner screen.
- Active Amplify job 94 succeeded. Native hosting commit: 30fa6bc8eaddff3fca0008e66088e77b3625911b.
- Served frontend source: d0fd3dd915c5dc01f4419db1ba0b3d4cc1e11f5a. Commission API and payroll-worker source: dd4a3689d448c8fa7a594feff24ed7e12914f14e.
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

Before considering release: finish normal CI/code-owner review and, when authorized, deploy the main-based draft to staging for a short check of its final review corrections. Do not enable report delivery as part of this PR.
