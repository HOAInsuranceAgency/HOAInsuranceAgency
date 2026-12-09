# Carrier work and quotes: items 15–20

Review candidate, prepared December 8, 2026. Publishing authorized after local review; no merge or deployment is authorized.

## Candidate and baseline

- Branch: `codex/carrier-quotes-review`
- Worktree: `.worktrees/carrier-quotes-pr`
- Base refreshed before publication: `origin/main` at `20aa447` (#240), including the previous review baseline `7c04312646f6e1189c1ce0baa0cea88f5fb98b71`.
- #229 and #211 are merged into main. #237 is merged into the separate staging release branch; its infrastructure configuration is not copied into this candidate.
- Latest main includes #238's package broker-fee changes. This candidate preserves its ledger and reconciliation protections. PDF revisions cannot overwrite a quote supporting a package fee; both the preflight and transaction check the source ledger.
- Open #221 targets `staging` and overlaps `CoverageForm.tsx` and `QuotesPanel.tsx`. The quote-list binding form now uses the same `useMounted` helper. Main's newer `CoverageForm` already delegates pending-save and mounted-state protection to `useSaveStatus`; retain that implementation when reconciling #221 rather than restoring its older form. The other five files from #221 are outside this PR.
- #240 is now merged into main and #241 into the retained staging release branch. #236's public upload checksum work is separate from this account-document workflow.

## Included checklist

| Item | Included in this candidate |
| --- | --- |
| 15 | Focused new/edit quote modal, save-and-add-another, unsaved-change protection, direct handoff from PDF review to quote completion. |
| 16 | Visible quote deletion with confirmation and server-side dependency checks. Package, authorization, policy, document and financial history are protected. |
| 17 | Expanded coverage, deductible, endorsement, exclusion and carrier-requirement details; relevant sections and retained-term review. Existing terms carry through to bound policies. |
| 18 | Package readiness, missing-coverage guidance, incomplete drafts and explicit package review. Missing commission is an internal flag for proposal preparation; existing binding requirements remain in place. |
| 19 | Direct PDF upload or saved-document selection, prefilled fields, required-field guidance beside Save, source PDF preview and explicit salesperson confirmation. |
| 20 | Multiple offers and included components, revision comparisons, retained source evidence, review history and stale-source/stale-quote protection. Revised offers return to Draft and require retained-term review. |

The combined client proposal, premium proposal templates, client signing, new binding/handoff workflow, nonblocking commission at binding, payroll, certificates and reminders remain in the full batch. The current main branch's proposal-in-Front and binding controls are preserved; this review ends at quote/package readiness.

## Local preview

Open **http://127.0.0.1:8911/?scenario=populated**. The original full-batch preview on port 8910 remains separate and untouched.

This isolated preview runs the real quote components against fictional, in-memory records. Reloading resets its changes. It includes local administrator access for testing deletion; this does not change production permissions. No email, AWS deployment or live CRM write is connected.

Two fictional PDFs are already available in **Import carrier PDF → Carrier PDF**:

- **Fictional carrier offers.pdf**: two alternatives with property, liability and optional-component source evidence.
- **Fictional revised quote.pdf**: a revised offer for comparison.

The source files are also in `crm/scripts/quotes-preview/samples/` for testing **Upload new PDF**. The local preview reads embedded PDF text; deployed document OCR and retained cloud evidence require a later environment check.

### Review steps

1. Open **Import carrier PDF**, select **Fictional carrier offers.pdf**, and select **Read quote PDF**. Try saving immediately: missing carrier, coverage lines and review confirmation should be identified, including beside Save.
2. Confirm the carrier and coverage lines. Select included components deliberately, review the final premium and use page references to compare values. Check the review confirmation and save the draft. Components do not automatically change the premium or replace your coverage-line choices.
3. Select **Complete quote details**. Finish billing and coverage terms in the modal, then save. The quote appears in the table. **Save & add another quote** is available when creating a new quote.
4. Read the second PDF, choose **Revise** for an unused quote without authorization or billing history, and compare old and new values. Saving returns it to Draft. Review retained terms in the editor before changing it to Quoted or Presented. Revisions with protected financial history must be saved as a new alternative.
5. Create or edit a package. Missing required coverage should be listed. An incomplete option can be saved as a draft but cannot be marked reviewed. Add complete quoted offers and review the package. Unknown commission should show an internal flag rather than block proposal readiness.
6. Create an unused draft and select **Delete quote**. Check its identifying details, cancel once, then confirm deletion. Try a quote included in a package: removal should be blocked with guidance. Linked financial/history records remain protected by the server.

Browser smoke check completed: saved-source extraction, required-field summary beside Save, confirmed draft save, focused completion modal, and imported quote row. Revision, deletion, package readiness and permission edge cases also have automated regression coverage.

## Validation and limits

- 456 focused regression checks passed across 20 files, including extraction, revisions, deletion, financial protections, account access, quote/package forms, modal focus and shared-control architecture.
- Frontend and backend type checks passed.
- CRM production build and Front sidebar build passed. The existing large-bundle warning remains.
- All local preview builds passed.
- Backend synthesis passed, including a repeat after review corrections. This was a local build check, not a deployment.
- The broad test run still has **31 failures in five files**, reproduced on an untouched worktree at the same main commit: `backendSentry.test.ts`, `migrationDeploymentGuard.test.ts`, `previewFoundations.test.ts`, `uploadQuota.test.ts`, and `webLeadFields.test.ts`. These exercise Windows path/file-URL and newline-sensitive source checks. They are documented baseline failures, not a green full-suite result.
- All 2,052 captured full-batch files retained their original hashes; its HEAD remained `bd711659d9841c0fe11763fc6c4ffe0f71a17531`.
- Published as [main PR #242](https://github.com/HOAInsuranceAgency/HOAInsuranceAgency/pull/242) and [staging companion #243](https://github.com/HOAInsuranceAgency/HOAInsuranceAgency/pull/243). Automated review findings have been addressed. Use each PR's final-commit checks for the current hosted verification result; earlier runs do not certify later commits. Cloud OCR, evidence storage and live role checks remain release validation gates.

Local logs and preservation evidence are outside the candidate in `.worktrees/carrier-quotes-evidence/`.

## Proposed PR title and description

**Title:** Streamline carrier quote entry, PDF review and package readiness

Salespeople can import or upload a carrier PDF, review each offer against page-level evidence, and finish the saved draft in a focused quote editor. The change adds expanded coverage details, revision history and safe deletion, plus clear package-readiness guidance. Missing commission remains an internal proposal-preparation flag.

Built on main after #229 and #238, retaining package-fee, authorization and existing binding safeguards. Includes items 15–20 only; proposal redesign, client signing and the later binding/handoff work remain separate. Focused checks, type checks, builds and backend synthesis pass. The local full-suite baseline failures and remaining cloud validation gates are recorded in this review guide.

## Review corrections before staging approval

- Quote deletion is a server-owned conditional transaction after native authorization. It fences the checked quote, package plan, and fee ledger so concurrent binding, package publication, or billing changes cannot silently remove the source.
- Revised imports use indexed billing history, saved billing pointers, and the correct package-fee ledger transaction fence. Lead-deletion preflight also uses account indexes.
- Compact forecasts retain expanded coverage details and review flags. Unreviewed revisions cannot be bound.
- Existing proposal preview/PDF include the public expanded coverage terms, endorsements and requirements; source references remain internal. This does not introduce the later proposal redesign or client-signing batch.
- PDF uploads enforce the same 20 MB maximum before upload and on the backend.
- Generated permissions include DeleteItem only for the Quote table. The Settings draft-retention regression waits for initial identifiers before editing, avoiding an initial-load timing race in hosted tests.

Hosted checks must pass on the final pushed commit before approval. Actual staging upload/OCR and role-based smoke testing remain a post-approval deployment gate, not a claim from local fixtures.
