# Staging integration for carrier quotes (items 15–20)

Companion to main PR #242. This branch targets `codex-hoa-staging-migration`, starting at `6c5c3ae` after #237 and #241. No merge or deployment has been performed or authorized.

## Included

The same quote entry, deletion, expanded terms, package readiness, PDF review and revision workflows as #242, including its automated-review fixes. Includes the `useMounted` approach from the overlapping part of #221 without replacing staging's unrelated editing flows.

Staging predates several main-line helpers used by these components. This port brings the required save-state helper, complete-read/index lookup helpers, quote/billing formatters, shared charge calculations, and fictional preview support. It preserves staging's existing account authorization and exported quote authorization field list. The document-index helper is limited to the one new index lookup needed here.

Staging does not yet contain main's #238 package-fee feature. This port retains the defensive package-fee ledger check for PDF revisions without porting that separate feature or its financial processing. Staging retains its existing browser-side invoice, document and financing rollover at binding; main uses its existing server-side rollover. The main-only issued-renewal UI is not introduced into staging without its backend. Both targets use the new conditional quote-deletion transaction and indexed billing-history checks. Broader main-line access-control and account-list infrastructure changes are not imported.

## Preserved staging configuration

`amplify.yml`, `amplify.staging-backend.yml`, retained-environment contracts and identifiers remain unchanged. The existing staging PR verifier now also builds the quote preview. New quote fields and private quote-evidence permissions require a normal backend deployment after approval; the frontend-only release option is not sufficient.

## Approval and release order

1. Green final-head CI and resolved review findings on both the main PR and this staging companion.
2. Jake reviews and approves the staging companion before any staging merge or deployment.
3. In staging, test real PDF upload/OCR, source preview, confirmed import, revision review, safe deletion, lead-deletion preflight and package readiness under representative roles.
4. Review/approve #242 for main after staging acceptance. Production merge and deployment require a separate authorization.

See `CRM-CARRIER-QUOTES-REVIEW.md` for the item checklist, local sample PDFs and detailed review steps. The original full batch remains in its own untouched worktree.
