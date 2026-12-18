# Connected commission preview

Use fictional examples to check the updated commission workflow locally. The [December 10 review](docs/COMMISSION-UNIFIED-REVIEW-20261210.md) describes the previous release.

## December 17 commission review

From this worktree, run `.\Start-Connected-Preview.ps1 -Scenario december` to open the five-statement review. The preview uses fictional records and blocks live requests. Saves, email and payroll submission are disabled. The scenarios share the CRM screen and keep their navigation separate.

### Receipt checks

Open [Receipt checks](http://127.0.0.1:8925/api.html?scenario=checks) or run `.\Start-Connected-Preview.ps1 -Scenario checks`. This example is read-only.

- **Vermont Mutual** has the only recorded payment. Choose **Review agency-only receipt** to verify $712.40 for the agency and $0 in employee earnings. The confirmation enables **Post agency-only receipt**. Posting is disabled in the preview.
- **CAIS** has a renewal on a new business term. Choose **Review carrier payment**, **Source rows**, then **Edit details**. Confirm the CRM classification only after checking the term. An explanation applies to that receipt alone.
- **Greater New York** has a date in the transaction ID column on a total row. Choose **Review carrier payment** and **Source rows**. Verify two proposed exclusions, $6,307.45 after exclusions and one earlier policy term to review.
- **Ryan Specialty Group** has an outstanding receipt. Enter zero or a negative amount in **Review carrier payment** to see the warning. Offsets use **Net settlement / offset**.

### Statement review and payment suggestions

Open **Statement review** or run `.\Start-Connected-Preview.ps1 -Scenario processing`. This preview uses fictional records and blocks saves.

- In **Statements**, choose **Review a group of statements**. Select CAIS and Vermont Mutual and start the group. Use **Defer & continue** to see the next item. In the CRM the group also advances after payment preparation is complete.
- Open **CAIS**. Two matched transactions and one proposed total exclusion are summarized. Check the remaining policy in **Exceptions only**. Expand the breakdown to verify the employee rates and earnings. A difference from the printed total requires individual review.
- Open **Vermont Mutual**. The saved owner-written term suggests agency-only treatment. The receipt stays in the agency total and employee earnings are zero. In the CRM an Owner can also choose the original writer at binding, or update the designation for a single term under the policy in the ledger.
- Review deposit **DEMO-COMBINED** to compare the suggested $213.86 and $100.00 portions against one $313.86 payment. Competing combinations require a manual choice.

For a new file in the CRM, **Confirm mapping & review** accepts the displayed mapping, routine decisions and exclusions together. Remaining exceptions stay pending. Verify actual bank activity separately and complete payroll approval in the payroll workspace.

### Automatic linking

Open the **Automatic linking** example or start the preview with `.\Start-Connected-Preview.ps1 -Scenario linking`. All records in this preview are fictional.

- In **Statements**, open Vermont Mutual and go to carrier payment. The saved ACH receipt is suggested by its bank description. Check the reference, date, evidence and available amount. Edit the proposed portion to see both remaining balances. Greater New York stays pending.
- Open the Greater New York rows to see the insured, policy term and number formatting explanation. A different number on a renewal requires a separate review.
- In **Commission settings**, go to **Carriers** and choose **Alternate names**. Each line can contain a distinctive file label or bank description. This example uses VM Mutual Ins.
- When receiving a statement, review the suggested carrier, reference, printed period, statement date and commission total. A scanned document may need extraction after upload. The arrival date and actual payment date are separate. Saved column layouts are kept independently per carrier. Check new headings before saving a new layout.
- When a policy number is missing, an Owner can check the issued document and confirm the carrier reference. The CRM checks that the policy and commission record still match and that the number is available for the term. A suggested original receipt or reversal needs confirmation. Setup tasks recheck the original producer, account, carrier and CRM policy before saving reviewed terms.

### Getting around

The same eight destinations are available throughout the Owner workspace. Employees see their own commission records. Open **Statements** and choose **Receive statement** to log an arrival, even before starting payroll. This action is also available directly on an open payroll.

- Use **Work queue** to find the next action. In **Statements**, filter for **Pending bank activity** or **Partial payments**. A partial payment can still need row review. Check the saved receipt and remaining balance before entering any additional amount.
- Open **Commission settings** from the statement or payroll you are working on. Choose a setup link, then use **Back to statement** or **Back to current payroll** to resume. Save changes before leaving an editor.
- Use **Ledger** for posted amounts. Search by carrier, account or policy, open one policy and choose **Show all policies** to return to the filtered list.
- In **History**, **Inspect record** opens the details without switching the working payroll. **Back to history** returns to the list. Choosing a different **Payroll run** switches the working payroll. An open month with no receipts can be left open. **Review unused payroll** leads to a separate review before cancellation.

### Local walkthroughs

| Preview | What to check |
| --- | --- |
| [Work queue](http://127.0.0.1:8925/api.html?scenario=followup&tab=queue) | Compare Greater New York’s pending bank activity with Vermont Mutual’s missing payment. Open a statement and return from settings to the same step. |
| [Commission settings](http://127.0.0.1:8925/api.html?scenario=december&tab=settings) | Find agreements, employee assignments, carriers, accounts, policies and payroll schedules. **Add a payroll month** and **Report delivery** open their own panels. |
| [Commission ledger](http://127.0.0.1:8925/api.html?scenario=december&tab=ledger) | Find a policy and return to the results. Compare the posted amounts with the separate payroll preview. |
| [Choose month](http://127.0.0.1:8925/api.html?scenario=months) | Compare November and December by payday and receipt cutoff. Use **Switch payroll** if a saved month is already open. |
| [Prior payment](http://127.0.0.1:8925/api.html?scenario=historical) | In **History**, check two canceled monthly runs and one November 27 payment of $503.00 for seven fictional lines. Inspect the payment, then return to December. Recalculating with those lines already paid leaves $0.00 due. |
| [Five statements](http://127.0.0.1:8925/api.html?scenario=december) | Review $8,609.75 received, $7,897.35 used for payroll and $789.75 in employee earnings. The eight eligible lines explain the penny difference from rounding once. |
| [Carrier matching](http://127.0.0.1:8925/api.html?scenario=matching) | Choose **Review blocked receipt** for CAIS, Ryan Specialty Group or Travelers. Compare the proposed invoice references, check both dates or inspect how a short BIP number matches the insured and term. Use **Show original** to compare the same fictional CSV beside the mapping. |
| [Duplicate reference](http://127.0.0.1:8925/api.html?scenario=reference) | **Compare source rows** shows the $362.18 line beside the closed October example for $213.00. Open the matching statement, then return to payroll. Choose **Review blocked receipt** to correct the current line. Reload and choose **Resume statement** to return to the reference. |
| [After cutoff](http://127.0.0.1:8925/api.html?scenario=late) | Choose **Prepare** and expand **Outside this payroll**. A December 21 payment falls after the December 18 cutoff. The remaining employee total is $159.00. |
| [Payment follow-up](http://127.0.0.1:8925/api.html?scenario=followup) | Greater New York has pending bank activity and Vermont Mutual is awaiting payment. Check the remaining $1,589.90 in receipts and $159.00 in earnings. Open the bank follow-up to see the payment form. |
| [Eligibility](http://127.0.0.1:8925/api.html?scenario=eligibility) | Choose **Owner-written — agency only**. The $712.40 receipt stays intact and employee earnings change from a potential $142.48 to $0. Use **Restore my review selections** to reset. |

These checks use sample dates and payments. Verify actual settlements before payroll. The local tests exercise saves against in-memory records.

### Review the carrier samples

1. In **Carrier matching**, open CAIS and select **Compare proposed references**. The three amounts add to $536.89. Check **Use invoice and policy** to preview distinct references. The original invoice stays visible. With a real transaction ID, use that ID instead. If two rows on the same invoice share a policy, verify each line individually.
2. In Ryan Specialty Group, confirm that the policy starts on October 13. Temporarily map **Invoice date** to **Policy effective date** to see the correction message. Restore the original mapping. A payment date on a statement never confirms a deposit.
3. Open Travelers. The short BIP number and CRM number should be visible together. The suggestion requires one matching carrier term, insured and start date. A reviewer still chooses eligibility.
4. In **Eligibility**, select **Choose employee eligibility**. The employee dropdown should receive focus. Open **Review employee assignment**, then **Back to current payroll**. The same policy decision should be visible. Use **Find in CRM / add tracking** to see the account, start date and producer without leaving the review.
5. In **Five statements**, select **Prepare** and open **Commission settings**. Choose **Payroll schedules** to see the December 18 cutoff and December 25 payday. **Back to current payroll** should return to Prepare. Open **Review** to compare the eight eligible lines with the statement and employee totals.

### Recording a statement in the revised workflow

1. Open **Receive statement** and choose the carrier and source file. Reopen the existing review if the file is already saved. Start a payroll run only when you need to review a payroll period.
2. Check **Policy number**, **Transaction reference**, **Policy effective date** and agency amount against the original. If a saved reference column was wrong, use **Review column mapping**, review the proposed reference corrections and compare the old and new values before applying. Recheck eligibility on the affected lines.
3. For a missing term, use **Find in CRM / add tracking**. Search by account, carrier and term, including records marked **Policy number pending**. An Owner can update a linked number in **Policies → Edit policy** or the commission ledger. Check the issued document before accepting a suggested number. Never bind a quote based only on a statement.
4. Review the employee and agreement on each transaction. Choose **Owner-written — agency only** for owner business with no employee commission. Use **Exclude** for non-transactions such as totals and select a reason. Compare the control total and save the source review.
5. Under **Confirm carrier payment**, record the actual receipt date, amount, reference and evidence. Leave unpaid statements in follow-up. Use the pending bank status while a deposit clears. Check **Saved carrier receipts** before entering another payment. **Correct payment** is available for a direct, unallocated, unposted receipt. Linked deposits and previously posted amounts need separate review.
6. Compare **Statement payroll impact** with the receipt and employee calculation. Resolve any remaining issue, open the next statement or return to payroll. Review the actual cutoff and held items before approval. Keep approval, payroll submission and confirmation of payment separate.

The steps above describe the updated local code. The preview uses fictional records and cannot save financial changes.

### Checks before a connected rollout

The importer recognizes named columns. A document without a reference column can be prepared for individual review. Do not use an insured name as the transaction reference. Earlier imports without a captured transaction ID still need comparison against the original file. These changes do not rewrite historical records.

Test with an authenticated sandbox session before release. Check session recovery during an open eligibility selection, refresh a linked policy number across two tabs and repeat the save after a connection interruption. Confirm the carrier PDF layouts against authorized test copies.

In the five-statement example, open Greater New York and select **Source rows**, **View reviewed rows** and the first row’s **Edit details**. Compare the July start with the October assignment and check the saved exception. On **Carrier payment**, choose **Correct payment** to compare dates and amounts. Changing December 18 to December 21 shows the effect on the cutoff. The read-only preview cannot save a correction.

## Earlier design preview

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

The preview runs locally. Running the preview or its checks does not publish changes.
