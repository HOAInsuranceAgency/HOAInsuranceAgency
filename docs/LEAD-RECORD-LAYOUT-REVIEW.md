# Lead record layout and tabs — local review

Reviewed locally December 7, 2026 on `codex/lead-record-layout`. Publication branch: `codex/lead-record-layout-pr`, containing only this layout slice above #229. The local review branch and full batch remain unchanged. No merge or deployment is authorized.

## Review locally

Open http://127.0.0.1:8915/accounts/maple. This uses the actual record page with fictional Maple Grove data and local service adapters. Saved sample edits last until reload. File uploads, external submissions, notifications, and live provider operations are unavailable in this focused preview.

1. **Overview:** confirm the joined tabs and content frame. Salesperson, management, and contacts are in the right column. Change the salesperson, then verify the saved choice. Edit account notes and save.
2. **Property details:** expand the section on Overview. Type in a field, collapse and reopen it, and confirm the draft remains. Save before changing tabs; this slice preserves existing tab-navigation behavior rather than introducing cross-tab draft storage.
3. **Property & coverage:** the building schedule starts open. Open Blanket coverage, General liability application, and Directors & officers application as needed. Existing fields and actions remain available.
4. **Prior coverage / Losses:** review the saved sample rows first, then use the compact Add disclosure. Add, edit, and remove a fictional row. Confirm labels identify the fields and save feedback remains visible.
5. **Submissions:** inspect the saved-request summary and next-step guidance. This preview intentionally has the carrier integration disabled. Pending, rejected, and unknown outcomes are covered by automated component checks.
6. **Documents:** uploads remain in the main section. Property extraction and Applications & forms are separate expandable sections. These are existing functions, not the new carrier-PDF quote extraction workstream.
7. **Other tabs:** Quotes, Invoices, Certificates, and Activity retain their existing workflows inside the joined frame. They do not include the later batch features in this PR.
8. **Accessibility / smaller screens:** use arrow keys and Home/End on the tab bar. At narrow widths the strip scrolls while the page remains within the viewport. Use the Read-only link to verify editing stays disabled. Use Client tabs to check the client-specific tab set.

## Proposed PR scope

- Shared workspace-style tab variant, preserving keyboard behavior, selected-tab visibility, URL routing, and deep links. Other tab users retain their current appearance.
- Two-column Overview with compact ownership/people controls and collapsible account, property, and record-administration sections.
- Expandable underwriting coverage sections; clearer prior-coverage and loss-history forms with associated labels.
- Submission history counts and next steps derived only from successful reads.
- Organized Documents sections and a dedicated fictional local review page.

Excluded: suggested carriers, new quote/package comparison, proposal templates, PDF quote extraction, acceptance/signing, binding, commission changes, handoff, and new certificate issuance behavior. These remain in the original local batch.

## Baseline and overlap

- Latest fetched `origin/main`: `8c5a3ed`.
- Open #229: `bc155f52cf7738c6b6d8f38e5571f8102b79c723`. It includes the lead header/status work and #230's list views plus the latest corrections. #230 is merged into #229, not main.
- The local branch starts with main plus five #229 commits applied locally. The review baseline before layout changes is `ffe6227`; review this slice with `git diff ffe6227`.
- #221 changes mounted-state hooks in existing editing components, including QuotesPanel and ExtractionPanel. Those component implementations are not modified in this slice.
- #222 affects shared workflow helpers and #200 affects blog content; neither overlaps this layout slice.
- A final recheck also found #232 (Front authentication diagnostics). Its provider, diagnostic-test, and Sentry documentation files do not overlap this slice. Main and #229 remain at the hashes above.
- For publication, #229 remains open at the hash above. The PR branch starts directly at its actual head and contains only the approved layout changes plus these publication notes. Its PR targets `codex/lead-status-header` to keep the review diff focused. The original local preview retains latest-main compatibility changes.
- Merge sequencing: wait for #229, then move only this slice onto updated main, retarget the PR to main, and rerun checks. Do not merge this PR into the dependency branch or deploy it as part of this publication step.

## Preservation

The root checkout, full sales-workflow batch, lead-status/header worktree, and lead-list worktree remain separate. This review branch does not replace their files. Existing previews are left available.

## Validation

87 targeted checks pass across record layout/routing/assignment, prior coverage, losses, submissions, shared tabs, and shared-control architecture. Browser checks cover desktop and narrow layouts, the joined frame, disclosure visibility, keyboard navigation, and read-only access. The CRM production build, all 12 fictional preview builds, and module-boundary checks pass. The production build reports the existing large-bundle advisory. These local checks are repeated on the publication branch; remote CI is tracked on the PR after publication.
