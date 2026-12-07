# Lead list views and organized toolbar — local review

Prepared and approved locally December 7, 2026. Branch: `codex/lead-list-views`. Published for review as a stacked change dependent on PR #229; no merge or deployment is authorized.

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
- The review PR targets `codex/lead-status-header` so it shows only the list changes. After #229 merges, reconcile its final merged version, retarget this PR to main and run the required CI checks. Do not merge this PR into the dependency branch.
- #229 overlaps the API operation registry, communication contract and handler, and custom access dispatcher. This local integration contains both changes. It does not modify its lead header or status editor.
- Open #221 edits other record forms and #222 removes unused helpers in `shared/leadWorkflow.ts`; neither changes list files. The blog PR is unrelated. The open set and main were rechecked before publication.

## Local review

Open http://127.0.0.1:8913/. See [the walkthrough](../crm/scripts/lead-list-preview/README.md) for scenarios and launch instructions. It is a fictional local adapter, not verification of a deployed backend or cross-device authentication. The actual implementation includes server-persisted preferences; the preview demonstrates persistence in this browser.

The original checkout and full sales-workflow batch are preserved. Source hashes are recorded outside this branch under `.worktrees/lead-list-review/` in the original checkout. No dependency, schema or infrastructure changes are included.

## Validation

719 focused tests across 16 files passed, covering list behavior, permissions, communications and refreshes. Frontend and backend TypeScript, the CRM production build, focused preview build and module boundaries passed. Browser review verified pointer dragging, keyboard ordering, numeric filtering, saved views after reload, inline editing, assignment changes, read-only rejection and a 390px layout. The production build retains its existing large-chunk warning. Detailed results and the review patch are stored alongside the preservation report. GitHub CI and connected real-user acceptance remain future gates after local review.
