# Connected commission preview

Historical local-preview implementation notes. For current staging verification, main integration and remaining release gates, see [the December 10 review](docs/COMMISSION-UNIFIED-REVIEW-20261210.md).

Completed locally on December 10, 2026. The fictional scenarios use a fixed clock so their results remain repeatable.

Open **http://127.0.0.1:8925/**. This is one connected local workspace using the newer lead-record design. It covers the 26 review recommendations with fictional CRM records and local state; it is not a staging deployment.

The normal path is **Prepare → Review → Finish**. Add the two saved statements together. The system carries policy facts, dated agreements, summary exclusions and saved receipts forward, then asks only about the missing recipient and the original transaction. The next-action card guides the remaining work.

## Fictional cases

Use **Preview options** to switch cases and **Reset to selected case** to start again. Only this browser's fictional work is replaced.

| Case | What it demonstrates |
| --- | --- |
| Monthly workflow | Two statements, five payable rows, two meaningful decisions, one payroll approval |
| Last payroll pattern | Fictional names with the approved arithmetic: $147.39 + $80.28 + $21.31 + $143.91 + $143.91 = **$536.80** |
| Large statement | A 240-row source, prepared in resumable chunks |
| Agency-bill retained commission | $15,000.00 collected less $12,911.58 supplier remittance = $2,088.42 retained |

To simulate a later payment date, **Advance preview to payday** changes only the fictional clock. It does not record a payment. Report downloads are labeled **TEST DATA — DO NOT PAY**. Submission and payment controls record simulated evidence only; they cannot send anything or move money.

## CRM API integration update

Item 12 is now connected to the existing CRM services in the application code. Open **http://127.0.0.1:8925/api.html** to inspect that component with fictional, read-only service responses. The interactive design preview above remains available. See **CRM-API-INTEGRATION.md** for the 203 focused checks, the $536.80 server-handler regression and remaining staging verification.

## What is implemented

See **12-IMPROVEMENT-COVERAGE.md** for the December 10 follow-up changes, focused results and remaining integration gates. It qualifies the earlier **26-IMPROVEMENT-COVERAGE.md**; represented local behavior is not deployed CRM integration. The preview includes connected account/policy records, source review, evidence selection, receipt allocation, shared production, immutable approval revisions, payroll handoff, payment confirmations, holds and unpaid-submission correction recovery.

The workspace preserves your place and unfinished entries when you open linked records. Stale drafts require a saved-facts comparison, and Discard reloads saved values. A shared receipt/source claim ledger carries only unpaid balances between runs; partial receipts require explicit policy allocations. Routine fields stay collapsed; a policy correction shows its proposed effect on earnings before confirmation. Source files never download just because you navigate.

## Focused verification

- **83 focused tests passed**, covering calculations, decisions, state transitions, recovery, permissions, imports and the offline boundary.
- Strict TypeScript check and static preview build passed.
- The historical calculation fixture equals **$536.80** exactly.
- Browser checks covered preparation, source carryover, proposed earnings, retained draft choices, keyboard focus, desktop layout, 390px phone layout and 640px reflow. Neither narrow layout overflowed horizontally.
- No full live commission process was rerun. Native 200% browser zoom and a screen reader were not certified by these checks.
- Original repository HEAD, status and **1,497 tracked-file hashes** matched the pre-work snapshot. The original working copy and other local previews were not edited.
- No staging or production deployment, push, merge, production record change or report email occurred.

Evidence is retained in the local evidence folder, including final-pass/focused-checks.log, original-verified.json and numbered screenshots. See final-pass/verification.md for current browser coverage and limitations.

## Local-only boundaries before staging integration

The interactive design preview uses a local repository. The CRM application now uses CrmCommissionWorkspace and the existing authenticated services, while api.html substitutes read-only fictional service responses for safe inspection. Cloud extraction and attachment access still need an authenticated staging smoke check; neither local preview contacts those services. The fictional ledger is never the production calculation engine.

Negative reversals and already-paid financial corrections remain protected exceptions. The preview does not invent a recovery payment or rewrite a paid report. Submitted **unpaid** payroll supports a reviewed hold release or an evidence-backed withdrawal followed by a new approval. Broader paid-adjustment/supplement workflows should retain the existing CRM's reviewed recovery controls when this UI is integrated.

## Restart and development

Run **Start-Connected-Preview.ps1** in this folder to rebuild and open the preview. It binds only to 127.0.0.1:8925 and will not stop an unrelated process using that port. Dependencies are reused through a local junction to the earlier integration copy, so keep that copy available.

Run **Check-Connected-Preview.ps1** for the focused type check, tests and build. The browser blocks outbound connections and form submissions, and the build rejects live-service imports. Fictional workflow source is in crm/scripts/connected-commissions-preview/workflow; the entry point is in crm/scripts/connected-commissions-preview.

This isolated repository has no remote configured. Its changes are saved locally for review; nothing is published.
