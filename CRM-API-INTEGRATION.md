# Commission workspace CRM integration

Historical local-preview implementation notes. For current staging verification, main integration and remaining release gates, see [the December 10 review](docs/COMMISSION-UNIFIED-REVIEW-20261210.md).

Implemented locally on December 10, 2026. No deployment, remote push, live financial edit or email was performed.

## Application connection

The CRM commissions route now renders `CrmCommissionWorkspace`. Its typed API adapter calls the existing `commissionWorkflowAction` and `readCommissions` services. The server remains the authority for policy facts, receipt allocation, earnings, run scope, approval tokens, immutable reports, submission evidence and payments. The fictional preview repository and calculation fixture are not imported into the application.

The screen reuses the actual statement intake, CRM policy/account setup, payroll calendar, evidence and correction components. These operate on existing records and APIs. Linked editors open beside the run in the lead-record layout. Payroll selection and background actions are disabled while an editor is open; the existing unsaved-change protection handles leaving it.

The user approves the displayed server calculation once. That button supplies the current review token. Changed facts still require a fresh server review, and a failed or uncertain write is never retried automatically. Identical overlapping requests share one pending request; conflicting writes wait. Server transactions and version conditions continue to enforce cross-user concurrency and source claims.

One mismatch was corrected in the server: an unallocated partial carrier receipt can no longer silently spread proportionally across policies. It requires confirmed policy portions through the existing statement allocation editor. Exact full receipts still reuse the remaining reviewed amounts automatically.

## Local previews

- [Interactive fictional design workflow](http://127.0.0.1:8925/): the existing local state scenarios.
- [CRM-connected component preview](http://127.0.0.1:8925/api.html): the actual application component with fictional, read-only service responses.

The second page shows the historical arithmetic, two linked sources and inline statement review. Its service boundary rejects writes; CSP blocks outbound connections. The application itself uses the authenticated CRM API, not these service fixtures. The previews share one repository and server, but their data adapters have deliberately different purposes.

## Focused verification

- 203 tests passed across eight files: API contracts, connected screen, authoritative payroll handlers and the existing local workflow regressions.
- The actual approval handler reproduced **$536.80** from the five historical amounts and rates, with no delivery record created and emails disabled.
- Checks cover duplicate payment recognition, report and evidence versions, stale approval rejection, transaction rollback, permissions, independent holds, partial allocations, overlapping writes, failed-save recovery and editor context protection.
- Full CRM strict TypeScript compilation passed with an empty temporary deployment-output placeholder. The placeholder contained no credentials or endpoints and was removed.
- The CRM application build and isolated browser-preview build passed. The application build retains its existing large-bundle warning; no source maps were uploaded.
- Browser verification covered authoritative totals, two linked statements, inline source review and absence of captured console errors. At 1280px the editor sits beside the run; at 390px it moves above it with no page overflow. Focus returns to the source button after closing. No full commission process was rerun.

Run `Check-Crm-Integration.ps1` to repeat the local checks. Logs are in `evidence/crm-api-integration/`.

The original working copy's HEAD, status and all 1,497 tracked-file hashes matched the pre-work snapshot after implementation. This isolated repository has no remote; the local build's temporary output configuration was removed.

## Staging boundary

Item 12's API wiring is implemented locally. Staging has not been updated. An authenticated staging smoke check is still needed after the separately authorized release: verify actual attachment/PDF permissions, a saved-record refresh and the deployment identity. Local tests exercise transaction conditions using a mocked store; they are not a live distributed-concurrency or cloud-extraction test. Native screen-reader and 200% zoom certification remain outside these focused checks.

Existing server controls for negative reversals, already-paid corrections and submitted payroll remain in place. No new automatic delivery or email-setting change is introduced.
