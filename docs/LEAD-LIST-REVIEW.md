# Lead list views and organized toolbar — local review

Prepared and approved locally December 7, 2026. Originally published on `codex/lead-list-views` as PR #230, dependent on PR #229. Jake merged #230 into `codex/lead-status-header` at 16:29 UTC on December 7. The combined changes and subsequent review corrections now travel through the still-open PR #229 to main. No further merge or deployment is authorized.

## Scope

- Multiple private named views, stored against the authenticated user, verified active role and Leads/Clients list type. Create, apply, update, rename and delete up to 20 views; import existing browser-only views. Concurrent saves use the existing conditional storage mechanism.
- An explicit catalog of account, contact, property, workflow and financial columns. Search, select, drag to order, remove and reset columns; Name stays first. Keyboard ordering is available too.
- All/any filters, numeric and date comparisons, relative date windows, blank-value rules, list search, comfortable/compact rows, and column-header sorting. Hidden sort columns fall back to a visible column.
- Inline editing for supported account fields plus the existing salesperson, follow-up and opportunity controls. Permissions are checked before opening and saving account fields. A changed field is detected on reread before save; this is not a server-atomic field compare-and-swap.
- A single branded header containing title and primary actions, work queues with separated State/Salesperson quick filters, saved views, search and customization. No duplicate sort controls.
- Downloads use the same filtered rows and selected column order. Existing account access, scoped data loading, snooze behavior and unfinished-package visibility are retained. These shared components also serve the Clients list; lead-only fields remain excluded there.

## Base and overlap checks

- Main was fetched at `8c5a3ed` (including #211, #225, #227 and #228).
- The status editor and status type depend on open PR #229, head `68252b8`. Its approved patch was applied locally as `22658ea` on top of current main for testing. For publication, only the approved list slice was replayed onto the actual #229 branch. A merge-tree comparison confirmed that integrating with current main reproduces the tested source tree exactly.
- PR #230 originally targeted `codex/lead-status-header` to show only the list changes. It has since been merged into that branch; there is no remaining #230 retargeting step. Review and CI must now cover the combined #229 changes against main.
- #229 overlaps the API operation registry, communication contract and handler, and custom access dispatcher. This local integration contains both changes. It does not modify its lead header or status editor.
- Open #221 edits other record forms and #222 removes unused helpers in `shared/leadWorkflow.ts`; neither changes list files. The blog PR is unrelated. The open set and main were rechecked before publication.

## Local review

Open http://127.0.0.1:8913/. See [the walkthrough](../crm/scripts/lead-list-preview/README.md) for scenarios and launch instructions. It is a fictional local adapter, not verification of a deployed backend or cross-device authentication. The actual implementation includes server-persisted preferences; the preview demonstrates persistence in this browser.

The original checkout and full sales-workflow batch are preserved. Source hashes are recorded outside this branch under `.worktrees/lead-list-review/` in the original checkout. No dependency, schema or infrastructure changes are included.

## Validation

### December 7 review corrections

- Restores the selected saved-view ID within the existing user/role/list browser scope, alongside a normalized filter signature. Reloading or returning preserves unsaved filters; restoring the selection never applies an older saved filter set. Reset/deletion, unavailable storage, failed reads, role changes and unrelated copied URLs are covered.
- Background refresh failures now show a warning and retry action while retaining the last authorized view list and selection. An additional 26 saved-view/live-refresh tests passed, including failure followed by a successful refresh of another device's rename.
- Uses shared compact controls for inline editing and column actions, plus a shared filter-chip variant. The control architecture checks now cover both the header and merged list changes without exceptions.
- Updated the commercial-list regression to explicitly select optional financial/source columns and an actual salesperson filter before checking exports. Incomplete-package visibility and non-admin export restrictions remain covered.
- 485 focused tests passed across nine files. Frontend/backend TypeScript, CRM production build and preview isolation checks passed. Browser review confirmed selected-view restoration after reload, preservation/update of unsaved filters, and the column-picker appearance.
- The broader Windows run passed 6,519 tests but encountered existing POSIX/path/line-ending assumptions plus the three commercial-list expectations corrected above. The unchanged Windows-specific tests are left intact; full Node 22/24 verification must run on GitHub's Linux workers before merge. No test skips or architecture exceptions were added.
- Original checkout (1,511 files), full batch (2,049 files) and original list-view checkout (1,542 files) matched their pre-correction source hashes and HEADs.

### Original local review

719 focused tests across 16 files passed, covering list behavior, permissions, communications and refreshes. Frontend and backend TypeScript, the CRM production build, focused preview build and module boundaries passed. Browser review verified pointer dragging, keyboard ordering, numeric filtering, saved views after reload, inline editing, assignment changes, read-only rejection and a 390px layout. The production build retains its existing large-chunk warning. Detailed results and the review patch are stored alongside the preservation report. GitHub CI and connected real-user acceptance remain future gates after local review.
