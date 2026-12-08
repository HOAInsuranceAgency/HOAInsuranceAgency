# Lead statuses and record header — local PR review

Prepared December 7, 2026. Local branch: `codex/lead-status-header`.
Base: main `177e806aceb160d6f2c680e00fd1b4ee1a98ea86`, freshly fetched and matched to GitHub. Main includes merged PR #211 (`7a4dc28`). No push, remote PR or deployment has been performed.

## Scope

- Add New, Contacted, Submitted, Quoted, Presented, Pending signature, Bound, Declined, Follow Up and Zombie as sales-progress values. Existing records without a value read as New; legacy values are read compatibly without a bulk migration.
- Require a future follow-up date for Declined and Follow Up. Status and follow-up save in one version-checked transaction. The existing follow-up endpoint cannot clear a date while either status requires it.
- Keep Bound controlled by existing binding, and prevent the dropdown from reopening lost/disqualified/bound workflows or converting a client back to a lead.
- Put Status, Renewal date, Follow up date, City/State, # of Units and Total Insured value in the lead header in that order. Keep original lifecycle metadata and existing record tabs/actions. Client headers remain unchanged in this slice.
- Preserve account read/edit rules, existing assigned-rep/admin follow-up rules, audits and conflict protection. The header and body use the existing permission provider once.
- Status-specific next-action links use existing tabs. Submitted opens Submissions; Pending signature points to Activity for follow-up until the later signing workstream is released.

Not included: customizable lists, new Overview summaries/tab redesign, quotes/packages, carrier suggestions, proposal/signing/binding changes, commission/payroll changes, handoff, certificates or reminders. There are no schema, infrastructure, dependency or deployment-configuration changes.

## Overlapping open PRs checked

| PR | Target | Relationship to this slice |
| --- | --- | --- |
| [#222](https://github.com/HOAInsuranceAgency/HOAInsuranceAgency/pull/222) | staging | Direct file overlap in shared/leadWorkflow.ts. It deletes two unused helpers at the bottom; this slice adds one optional interface field. Its patch passes git apply --check against this local change. It was not applied. |
| [#221](https://github.com/HOAInsuranceAgency/HOAInsuranceAgency/pull/221) | staging | Changes LeadWorkflowPanel and other editors. This slice leaves those files unchanged. |
| [#225](https://github.com/HOAInsuranceAgency/HOAInsuranceAgency/pull/225) | main | Sidebar/App subscription handling; no changed-file overlap. |
| [#227](https://github.com/HOAInsuranceAgency/HOAInsuranceAgency/pull/227) | main | Worker retry handling and existing communication workflow tests; no changed-file overlap. Its existing test file is run without editing it. |
| [#228](https://github.com/HOAInsuranceAgency/HOAInsuranceAgency/pull/228) | main | Monitoring isolation in two unrelated test files; no changed-file overlap. |
| [#200](https://github.com/HOAInsuranceAgency/HOAInsuranceAgency/pull/200) | main | Blog content; no overlap. |

Recheck PR heads/main before an eventual push if they change after this review. Matching changed paths and an apply check do not replace the normal integration checks after merges.

## Review locally

From this checkout's `crm` folder, run:

```powershell
node node_modules/vite/bin/vite.js --config scripts/lead-header-preview/vite.config.ts
```

Open http://127.0.0.1:8912/. The focused preview is separate from the full batch preview at port 8910. It renders the actual header/status controls with fictional fixtures and no provider SDKs. Reload resets its examples.

1. Check the six header fields on a wide and narrow screen.
2. Change New to Contacted, Submitted, Quoted or Presented and verify the selected status/save feedback.
3. Choose Declined or Follow Up. Cancel once and confirm no change; then enter a future date and save. Confirm both the status and header follow-up update together.
4. Verify Bound cannot be selected manually.
5. Open the Read-only scenario and verify the dropdown is disabled.
6. Open Read failure and verify an error/retry action and Unavailable follow-up, rather than a false unscheduled date.

The full record tabs are covered by integration tests; this focused preview is not a connected backend or production authorization test. Real-role acceptance remains necessary before release.

## Validation

- 609 focused tests passed across six files: status rules, follow-up transactions, component behavior, header rendering, account permissions, existing record navigation/assignment and communication workflows.
- Frontend and backend TypeScript checks passed.
- CRM Vite production build and focused preview build passed. Build configuration was a temporary fictional fixture, subsequently removed; no deployed configuration or telemetry upload was used. Existing bundle-size warnings remain.
- Module boundaries passed. Whitespace and PR #222 patch compatibility checks passed.
- Browser review verified required-date blocking, successful status/date save, disabled Bound, read-only and read-error states, and desktop/390px layouts.
- The initial focused run exposed a request-order assumption in an existing ownership test. The mock now fails the ownership endpoint explicitly; the complete focused run passed afterward.
- Original checkout: 1,511 inventoried files unchanged; full batch: 2,049 inventoried files unchanged. Both HEADs unchanged.

 The official repository verifier uses POSIX process groups and cannot run as a wrapper on this Windows host; equivalent relevant checks are run directly with the repository's sanitized verification environment. GitHub's Node 22/24 checks will still be required after push.

## Preservation

December 7 review corrections: `leadProgress` is allowed during migration preview/business holds; both transports for `saveLeadProgress` remain blocked. Regression tests verify the stored Submitted status and follow-up date are returned without writes or provider calls. The next-action button uses the shared compact styling. PR #230 was merged into this branch by Jake; combined list corrections and current validation are recorded in [LEAD-LIST-REVIEW.md](LEAD-LIST-REVIEW.md).

The original main checkout and crm-sales-workflow-batch were inventoried before extraction. No resets, stashes, merges or edits were made to their source files. A separate checkout contains this slice. Dependencies are installed separately from the exact main lockfile. Recovery manifests and temporary validation material stay outside this PR's file set.
