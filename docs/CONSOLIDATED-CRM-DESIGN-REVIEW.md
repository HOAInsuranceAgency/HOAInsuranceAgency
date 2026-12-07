# Consolidated CRM design review

Prepared December 7, 2026 on `codex/lead-status-header`, starting from PR #229 head `c0037ebc97b36020b1b5a8f74b419ea69fafd646`. PR #230 and PR #233 are already merged into that branch, not into main. Ethan approved publishing this consolidated addition to #229. Final code-owner approval and deployment acceptance remain required; this document does not authorize a merge or deployment.

## Scope and checklist

| Checklist | Published in #229 | Prepared locally for the same PR |
| --- | --- | --- |
| 01–02 Lead lists and toolbar | Filters, columns, ordering, sorting, inline edits, private views and organized toolbar | Retained without replacing the review fixes |
| 03–04 Lead statuses and header | Approved statuses, follow-up rules and compact header | Retained without replacing the review fixes |
| 05 Integrated record tabs | Shared branded workspace tabs | Same shared variant used by carrier and Settings pages |
| 06 Overview and next step | Compact account/people layout | Recent communications and record updates; status/follow-up guidance. Detailed package binding/handoff progress remains in the later workflow batch |
| 07 Lead record tab presentation | Property, prior coverage, losses, submissions and document disclosures | Quote, document, invoice and certificate summaries; note editor before communication history. Existing actions and permissions retained |
| 08 Carrier record | — | Header/facts, connected tabs, contact/state/commission sections and preserved drafts |
| 09 Relationships | — | Organized directory and profile, linked accounts/history, truthful loading/error states |
| 10 Settings | — | Shared workspace tabs; agency details/broker fee sections; visited-tab drafts retained. New proposal/workflow settings remain with their dependent features |
| 13 Document upload links | — | Copy, expiration, renewal/create, permission checks, conflict/version protection, audit and required backend configuration |
| 14 Invoice payment visibility | — | 30-second active-page refresh, explicit refresh failure/retry, Payment failed display in invoice list/editor/finance, recorded-state summaries |

This is one continuation of #229, not another PR. New quote entry, extraction, proposal/signing, binding, commission, handoff and certificate issuance behavior remains in the original local batch. Existing certificate actions are preserved; item 39 signature safeguards are not included here.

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

## Verification and release boundaries

- 344 focused tests passed across 18 files, including shared control architecture, upload-link access and renewal, invoice transitions/retry, failed-invoice finance display/export, draft preservation, Overview guidance/errors and the prior Submissions refresh regression.
- Module boundaries passed.
- Browser review confirmed overview rendering, link renewal, failed-invoice display, carrier draft retention, Settings draft retention and relationship navigation.
- Frontend and backend type checks, the CRM build and Front sidebar build passed. Verification used the repository's temporary offline configuration and restored the prior build output. No deployed configuration was used. Vite reports the existing large-bundle advisory.
- Offline backend synthesis passed for both main and staging configurations. Largest templates were 943,858 and 942,079 bytes respectively, below the 1,000,000-byte gate. This validates local infrastructure construction; it is not a deployment or live portal verification.
- Upload link renewal includes backend changes: the communications function requires the existing portal table and public site URL. Validate authorized access, portal behavior and configuration in staging before release.
- Payment failed is a display state based on the existing webhook invariant: SENT plus a stored PaymentIntent means a failed attempt. PAID, VOID and PROCESSING retain precedence. Receivable and payment-retry semantics do not change.
- Ethan approved the local review and push. CI and code-owner review must cover the new combined head; earlier green CI does not validate later changes.

## Final approval and deployment checklist

- [x] Local design review accepted; consolidated scope includes items 01–10 (with the item 06/10 exclusions above), 13 and 14.
- [x] Prior review fixes retained, including held status reads, saved-view refresh failures and submission refresh behavior.
- [x] Focused behavior, permissions, types, builds and offline infrastructure checks passed as recorded above.
- [ ] Latest-main integration and full CI pass on the published combined head.
- [ ] New review findings resolved and Jake's code-owner approval received.
- [ ] Authorized staging deployment and smoke tests: private views across devices/roles; follow-up validation; record actions; upload link creation/renewal and upload limits; invoice sent/processing/failed/paid transitions and retry behavior.
- [ ] Final production release approval and coordinated backend/frontend deployment.

Release the backend changes with the frontend: the upload-link operations require the UploadPortal table environment/grant, UPLOAD_PORTAL_ACCOUNT_INDEX and SITE_BASE_URL, and private views/statuses use the corresponding communications operations. The link lookup queries the existing account-access index with bounded pagination; it does not scan all agency portals or add a new index. No schema migration or payment-processing change is introduced. Roll back a coordinated release if its acceptance checks fail; do not remove existing portal records or saved views. Reminders, proposal signing, binding, payroll and handoff from the larger local batch are not enabled by this PR.

Review corrections: Settings regression tests now follow the Agency details/Broker fees navigation and verify hidden retained drafts. Failed-payment guidance uses the existing Send again action, which checks and replaces an inactive payment link. The unused column-label map was removed. Upload-link tests cover account-partition queries, pagination and failure without mutation; infrastructure synthesis verifies the existing index, exact query grant and preserved token lookup.
