# Test the Front sales sidebar in staging

The local preview uses fictional records and resets on reload. Staging verification covers Front inbox access, CRM assignment, saved records and the history import.

## Before testing

- Confirm the same release is running in the CRM web app, communications handler and CRM access handler on `codex-hoa-staging-migration`. A frontend-only release cannot save lead edits.
- In the staging Front plugin, verify the embedded page is [the retained staging sidebar](https://migration-staging.d1nuh9rw1hcuxo.amplifyapp.com/front-sidebar/) and uses the staging CRM API. Stop if it opens production or the former staging host.
- Use an approved test inbox and fictional contacts. Sign in as a non-admin staging salesperson who can create leads. Use an existing test inquiry, a second test conversation for the same association, and a test client. Linking can import thread history and assign the conversation to the salesperson in Front. Leave outbound messages and other integrations alone.

## Walkthrough

1. **Create a lead.** Open an unlinked inquiry and select **Create lead**. Check the suggested association, contact, source and any labeled property fields. Correct the name to a unique test name. Choose **Check for duplicates**. Confirm that returning to edit or cancelling creates nothing. Review again and select **Create and link lead**. Reopen the thread, then choose **Open CRM account**. Check that exactly one lead exists with the intended salesperson and primary contact. Verify that the conversation is linked as a prospect, the history appears after import, and no reply was sent.
2. **Check duplicates.** From the second thread use the same association or contact email. Check that the sidebar explains the match. Choose **Link this account**. Verify both threads open the same account and the lead count stays unchanged. For a manager representing a different HOA, check the separate-lead option appears. Only use it on a distinct test association.
3. **Edit lead details.** Change the contact phone, street, city, state, ZIP, unit count, current policy expiration and current carrier. Where several contacts or coverages exist, select one. Save, reopen the editor and check the full CRM. Other contacts, policy numbers and coverages must be unchanged. Confirm that a client conversation offers no lead editor.
4. **Set a next action.** Choose **Set next action**, enter “Confirm the renewal date”, select a future date and add a note. Switch threads and return. The action, date and note should be above recent activity. Verify that the CRM shows the lead as snoozed. Reschedule there, refresh Front and confirm the action remains. Use **Mark complete** on a lead whose status allows it. Verify the reminder clears and the lead returns to Active. A status that requires a follow-up must retain its date until the status changes.
5. **Check access and stale edits.** Open a thread already assigned to a different rep without account access. Confirm no protected details or create option appear. On your own lead, start editing, change the same record in the CRM, then try to save the older sidebar form. Confirm the newer values survive and no partial changes were saved. Switch threads during a duplicate check and verify the previous results never appear on the new thread.

Record the release, role, panel width and pass or fail for each step. Use only test record IDs and redact any sign-in links.
