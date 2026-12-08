# Consolidated CRM design review

Updated December 7, 2026 on `codex/lead-status-header` for PR #229. The approved Suggested carriers and Add to carrier work slice (items 11–12, local commit `93239bf`) is incorporated into the consolidated review. Latest main `936074f` is already included. This update does not authorize a merge or deployment.

## Scope and checklist

| Checklist | Included in consolidated #229 |
| --- | --- |
| 01–02 Lead lists and toolbar | Filters, columns, drag-and-drop ordering, header sorting, inline edits, multiple private saved views and organized toolbar |
| 03–04 Lead statuses and header | Approved statuses, required follow-up rules, controlled Bound state and compact header |
| 05 Integrated record tabs | Shared branded workspace tabs, existing actions and access retained |
| 06 Overview and next step | Recent communications/record changes and status/follow-up guidance; compact carrier summary. Detailed package/binding/handoff progress remains in the later workflow batch |
| 07 Lead record tab presentation | Organized property, prior coverage, losses and submissions; quote/document/invoice/certificate summaries; internal note entry before history |
| 08 Carrier record | Compact facts, connected tabs, contact/state/commission sections and retained drafts |
| 09 Relationships | Organized directory/profile, linked accounts/history and truthful loading/error states |
| 10 Settings | Shared workspace tabs, agency details/broker fee sections and retained drafts. New proposal/workflow settings remain with their dependent features |
| 11 Suggested carriers | Saved property/loss/coverage facts matched against configured appetite, reasons, gaps, mismatches and compact Overview summary |
| 12 Carrier work and quote handoff | Versioned internal shortlist, add/remove, actor/time audit, account/edit permissions and carrier-prefilled existing quote form. No automatic carrier transmission |
| 13 Document upload links | Copy, expiration, renewal/create, access checks, version protection, token-free audit and required backend configuration |
| 14 Invoice payment visibility | 30-second active-page refresh, failure/retry warning and Payment failed in invoice/editor/finance views; existing receivables and payment behavior retained |

The quote modal redesign, extraction, proposal/signing, binding, commission, handoff, reminders and certificate-signature safeguards remain in the original local batch. Item 12 reuses the existing quote editor and does not depend on the later item 15 redesign.

## Local review

Open http://127.0.0.1:8916/accounts/maple while the review server is running. To restart from this checkout's `crm` directory:

```powershell
node node_modules/vite/bin/vite.js --config scripts/lead-record-preview/vite.config.ts --port 8916
```

The preview uses fictional records and local adapters. Changes reset on reload. No emails, live payment requests, uploads, or provider calls are made. It is a focused design/behavior review, not the complete connected proposal/binding test kit.

1. **Overview:** recent updates and one next recommended step appear above account details. Follow the action into Activity; enter a fictional note. The recommendation describes saved lead status, not verified package completion.
2. **Quotes / Documents / Invoices / Certificates:** scan the compact summaries and existing actions. Data failures must not look like zero records or completed work.
3. **Documents:** copy the fictional upload URL and renew it. Expiration changes and the confirmation says no email was sent. The URL deliberately uses `example.invalid`; it does not open a real portal.
4. **Invoices:** compare SAMPLE-SENT and SAMPLE-FAILED. The failed invoice remains outstanding. Real webhook transitions and delivery are outside this fictional preview; local tests cover sent → failed → paid and failed-refresh recovery.
5. **Carrier record:** edit a contact without saving; switch to Appetite guides and return. The draft remains. Expand States and Commission & appointment targets to find the existing fields.
6. **Relationships:** search, open the management company, review its account link and history. Relationship mutations outside these fixtures report an unavailable local action.
7. **Settings → Agency:** type a draft NPN; switch to Broker fees, another Settings tab, and back. The draft remains without saving. Admin sections remain unavailable to non-admins.

8. **Suggested carriers:** in Quotes, compare Harbor Mutual (matches saved facts), Northfield Specialty (needs rental/loss information) and Coastal Markets (known mismatches). Filter the results, add Harbor to carrier work, then Enter quote. Its carrier is preselected; save a fictional quote and confirm the quote row appears. Return to Overview to see the compact shortlist summary. Removing a shortlist entry must leave the quote intact. Read-only records show suggestions with editing disabled. See [carrier review steps](CRM-SUGGESTED-CARRIERS-REVIEW.md).

## Verification and release boundaries

- 344 focused tests passed across 18 files, including shared control architecture, upload-link access and renewal, invoice transitions/retry, failed-invoice finance display/export, draft preservation, Overview guidance/errors and the prior Submissions refresh regression.
- The carrier integration and review corrections passed 760 focused tests across 10 suites, covering matching, shortlist transactions, concurrency, account permissions, quote prefill/save, account navigation and shared control architecture. Frontend/backend types, CRM/Front sidebar/fictional preview builds and module boundaries passed again on the consolidated branch before push.
- Module boundaries passed.
- Browser review confirmed overview rendering, link renewal, failed-invoice display, carrier draft retention, Settings draft retention and relationship navigation.
- Frontend and backend type checks, the CRM build and Front sidebar build passed. Verification used the repository's temporary offline configuration and restored the prior build output. No deployed configuration was used. Vite reports the existing large-bundle advisory.
- Offline backend synthesis passed for both main and staging configurations. Largest templates were 945,193 and 943,414 bytes respectively, below the 1,000,000-byte gate. This validates local infrastructure construction; it is not a deployment or live portal verification.
- Upload link renewal includes backend changes: the communications function requires the existing portal table and public site URL. Validate authorized access, portal behavior and configuration in staging before release.
- Payment failed is a display state based on the existing webhook invariant: SENT plus a stored PaymentIntent means a failed attempt. PAID, VOID and PROCESSING retain precedence. Receivable and payment-retry semantics do not change.
- Ethan approved the local review and push. CI and code-owner review must cover the new combined head; earlier green CI does not validate later changes.

## Final approval and deployment checklist

- [x] Local design review accepted; consolidated scope includes items 01–10 (with the item 06/10 exclusions above), 13 and 14.
- [x] Prior review fixes retained, including held status reads, saved-view refresh failures and submission refresh behavior.
- [x] Focused behavior, permissions, types, builds and offline infrastructure checks passed as recorded above.
- [x] Latest main `936074f` incorporated; approved carrier slice integrated without conflicts.
- [ ] Fresh full CI pass on the combined published head, including items 11–12. Previous green checks on `820b9ee` are historical evidence only.
- [ ] New review findings resolved and Jake's code-owner approval received.
- [ ] Authorized staging deployment and smoke tests: private views across devices/roles; follow-up validation; record actions; carrier matching, shortlist persistence/isolation, conflict recovery and prefilled quote creation under real roles; upload link creation/renewal and upload limits; invoice sent/processing/failed/paid transitions and retry behavior.
- [ ] Final production release approval and coordinated backend/frontend deployment.

Release the backend changes with the frontend: the upload-link operations require the UploadPortal table environment/grant, UPLOAD_PORTAL_ACCOUNT_INDEX and SITE_BASE_URL, and private views/statuses use the corresponding communications operations. The link lookup queries the existing account-access index with bounded pagination; it does not scan all agency portals or add a new index. No schema migration or payment-processing change is introduced. Roll back a coordinated release if its acceptance checks fail; do not remove existing portal records or saved views. Reminders, proposal signing, binding, payroll and handoff from the larger local batch are not enabled by this PR.

Review corrections: Settings regression tests now follow the Agency details/Broker fees navigation and verify hidden retained drafts. Failed-payment guidance uses the existing Send again action, which checks and replaces an inactive payment link. The unused column-label map was removed. Upload-link tests cover account-partition queries, pagination and failure without mutation; infrastructure synthesis verifies the existing index, exact query grant and preserved token lookup.

Carrier suggestions use recorded appetite, not a guarantee of eligibility. Incomplete loss history remains unknown; known losses can still establish a breach. Partial coverage fits identify the other requested coverages. Underwriter confirmation remains required. The new `carrierWork` / `updateCarrierWork` operations use existing Communication and Activity storage; no new table, index or migration is introduced. Release their backend contracts and permission checks with the corresponding frontend.

December 7 automated-review corrections: carrier matching now queries only the current account's existing Loss.accountId index, with complete bounded pagination and visible failure instead of a partial assessment. The existing ACCESS_API_ID, CARRIER_LOSS_ACCOUNT_INDEX and the exact index Query grant ship with the frontend. New shortlisted quotes inherit the carrier commission default, including delayed carrier loading, while preserving existing null/zero/negotiated rates and manual edits. Regression checks cover partition isolation, pagination, failed/cyclic/over-budget reads and saved commission values.

Release readiness distinction: #229 targets main (`936074f`). The separate staging release branch `codex-hoa-staging-migration` was checked at `82d49ab` on December 7. A dry-run comparison against the PR's `2922072` baseline found 189 conflicted paths; no branch merge or deployment was performed. Passing the staging configuration synthesis does not reconcile that branch or establish deployed staging acceptance. Coordinate staging integration and live acceptance separately before final production release approval.
