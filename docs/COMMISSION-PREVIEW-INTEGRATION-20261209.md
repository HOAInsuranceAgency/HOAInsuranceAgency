# Commission preview integration

This release completes the monthly workspace with the existing permission, financial review, reconciliation and payroll-history guards.

- The monthly workspace is the Owner landing page. Statement history, ledger and settings remain available under History & administration.
- Multiple statements can be uploaded together. Saved carrier formats prepare pending rows; duplicate files return the existing review. Failed preparations can be retried without uploading successful files again.
- A bank deposit can be divided among up to eight statements per confirmation. Portions retain the original bank date, reference and evidence. Only the unallocated remainder stays unmatched; voiding an unposted portion restores that amount.
- An unchanged, eligible policy decision can be proposed again for the same carrier, source policy and term. Warnings, summaries, exceptions, unknown terms and reversals still require review. Final approval checks the saved decision version and current policy facts.
- Account history, dated employee assignment and policy tracking share one confirmation. Completed setup is preserved on a retry. Missing or incompatible dates are checked before queued writes.
- Changed policy facts show their previous and current values. The reviewer can accept and recalculate, restore working review selections, or hold affected receipts. Restoring selections does not rewrite saved CRM facts or posted history.
- Exact full receipts reuse the remaining reviewed policy amounts. Partial receipts require confirmed policy-level portions; payroll approval does not infer a proportional split. Signed reversals retain explicit review.
- Actual payment confirmation CSVs preserve employee, date, amount and reference against the exact approved report revision. Uploading evidence does not record payment. Explicit confirmation uses the same payment identity as calendar recording and rejects duplicate, stale, held or excessive payments.

The existing final payroll approval remains required. No report-email setting or schedule is enabled by this release. Quoted-policy binding classification requirements are outside this release.

## Verification

Focused unit and component checks cover batch retry, duplicate-file continuation, same-term decision reuse and changed-fact review, cent-conserving partial allocations, multiple statement portions, partial voids, setup retry and prevalidation, actual evidence parsing, report-revision binding, shared payment deduplication, and the monthly landing.

Frontend/backend type checks, production build, infrastructure synthesis and existing payroll safeguards are also checked. These are isolated checks with mocked or fictional data; no full live commission processing run is performed.

## Staging release isolation

The source is based on the verified deployed staging frontend `5fd92c8`, whose commission backend matches retained staging `82d49ab`. Unrelated work on the staging Git branch remains held back. An expiring staging-only source pin builds this reviewed source for both the frontend and backend. Production and the original local working copy remain unchanged.

## Current review

See [the December 10 staging and main integration review](COMMISSION-UNIFIED-REVIEW-20261210.md) for deployed identities, final draft corrections and release limits. The staging source baseline above is historical; this draft is based on current main.
