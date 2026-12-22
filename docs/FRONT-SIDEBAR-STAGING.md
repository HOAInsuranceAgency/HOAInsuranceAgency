# Test the Front sales sidebar in staging

The local preview uses fictional records and resets on reload. Staging verification covers Front inbox access, CRM assignment, saved records and the history import.

## Before testing

- Confirm the same release is running in the CRM web app, communications handler and CRM access handler on `codex-hoa-staging-migration`. A frontend-only release cannot save lead edits.
- In the staging Front plugin, verify the embedded page is [the retained staging sidebar](https://migration-staging.d1nuh9rw1hcuxo.amplifyapp.com/front-sidebar/) and uses the staging CRM API. Stop if it opens production or the former staging host.
- Use an approved test inbox and fictional contacts. Sign in as a non-admin staging salesperson who can create leads. Use an existing test inquiry, a second test conversation for the same association, and a test client. Linking can import thread history and assign the conversation to the salesperson in Front. Leave outbound messages and other integrations alone.

## Walkthrough

1. **Create a lead.** Open an unlinked inquiry and select **Create lead**. Check the suggested association, contact, source and any labeled property fields. Correct the name to a unique test name. Choose **Check for duplicates**. Confirm that returning to edit or cancelling creates nothing. Review again and select **Create and link lead**. Reopen the thread, then choose **Open CRM account**. Check that exactly one lead exists with the intended salesperson and primary contact. Verify that the conversation is linked as a prospect, the history appears after import, and no reply was sent.
2. **Check duplicates.** From the second thread use the same association or contact email. The sidebar checks the CRM duplicate index and one page of contacts. If the contact is the only detail in common, use **Check more contacts** while that option is available. Check that the sidebar explains the match. Choose **Link this account**. Verify both threads open the same account and the lead count stays unchanged. For a manager representing a different HOA, check the separate-lead option appears. Only use it on a distinct test association.
3. **Edit lead details.** Change the contact phone, street, city, state, ZIP, unit count, current policy expiration and current carrier. Where several contacts or coverages exist, select one. Save, reopen the editor and check the full CRM. Other contacts, policy numbers and coverages must be unchanged. Confirm that a client conversation offers no lead editor.
4. **Set a next action.** Choose **Set next action**, enter “Confirm the renewal date”, select a future date and add a note. Switch threads and return. The action, date and note should be above recent activity. Verify that the CRM shows the lead as snoozed. Reschedule there, refresh Front and confirm the action remains. Use **Mark complete** on a lead whose status allows it. Verify the reminder clears and the lead returns to Active. A status that requires a follow-up must retain its date until the status changes.
5. **Check access and stale edits.** Open a thread already assigned to a different rep without account access. Confirm no protected details or create option appear. On your own lead, start editing, change the same record in the CRM, then try to save the older sidebar form. Confirm the newer values survive and no partial changes were saved. Switch threads during a duplicate check and verify the previous results never appear on the new thread.

## Sales tools on a linked lead

Use a test prospect thread with a synced inbound email, an earlier outbound email and a separate carrier thread. Use an isolated staging administrator and two eligible staging salespeople for the handoff. Keep drafts unsent. Test transfers last because the original rep loses access after approval.

6. **Submission readiness.** Save a current policy in the CRM with the prior policy category. Leave the application and loss runs missing. Confirm the checklist distinguishes stored documents, missing property fields and records that need verification. Uncheck the application, then choose **Prepare request**. Verify the editable message asks only for selected items. Documents on file still need a human review for completeness.
7. **Email suggestions.** A fictional test message can read “Our policy expires on January 15, 2028. We have 24 units. New contact: Riley Chen <riley@example.test>.” Open **Email suggestions**, check the original values and confirm nothing is selected. Approve the date and new contact only. Verify the original unit count and primary contact remain intact in the CRM. Refresh to check that saved suggestions disappear. Confirm forwarded history and carrier messages do not supply updates.
8. **Sales summary.** Verify the latest customer response, last outreach, quote progress, outstanding items and dated action against the lead. Compare timestamps if messages arrived out of order. Internal notes, drafts and carrier messages should be excluded. Review any partial-history or delayed-sync warning.
9. **Sales replies.** Try Introduction, Document request, Quote follow-up and Renewal check-in. Confirm the greeting, account and applicable date. Edit the reply, then select **Open reply draft**. Inspect the original customer thread, sender, recipient and text in Front. Discard the test draft without sending. Repeat with a different thread selected during preparation. No draft should open on the other thread. Check that a carrier conversation offers no customer reply.
10. **Warm handoff.** As the assigned rep, select a different eligible salesperson and supply the summary, outstanding items and requested next action. Request the handoff. Verify ownership is unchanged, then cancel once and request again. As an admin, open **Handoff requests**, choose the conversation and open **Warm handoff**. Verify the briefing and choose **Approve and transfer**. Check the new owner can see the briefing and internal history, the old owner loses access, and the original follow-up date remains. Verify automatically routed threads follow a mapped salesperson while manual assignments stay in place. Confirm the queue clears on refresh and no customer message was created. Check **Decline** on a separate request.

Record the release, role, panel width and pass or fail for each step. Use only test record IDs and redact any sign-in links.

## Individual agency email

Open a conversation in your own `@protectmyhoa.com` email inbox. Look for **Individual agency inbox** above the lead tools. The sidebar checks the selected Front teammate, inbox ownership and email channel. The CRM login address can be different. Shared conversations continue to use the configured inbox list. Do not add individual mailboxes to that list for sidebar access.

The link belongs to the signed-in CRM user. The CRM stores an opaque bookmark for that thread. It never uses the bookmark to import mail, assign or archive a Front thread, or post comments. Front supplies the selected thread's recent messages to the sidebar while reviewing a linked prospect. Only fields you save, notes and the handoff briefing enter the CRM. A handoff changes CRM access and leaves the conversation in its original inbox. Admins can review the briefing directly under **Handoff requests**.

For QA, use simulated incoming email and a fictional account. Keep all replies unsent.

1. Check that a personal channel owned by another teammate, another domain, and mixed-domain channels do not enter individual mode. Check that the shared sales inbox still uses its existing link.
2. Create or link a fictional lead. Reopen the same thread and verify the saved details. Verify the CRM has no primary Front conversation from this link, queued Front action or history import.
3. Review suggestions from the simulated email. Save a selected field, keep the other fields unchanged, and check that the message text stays out of the CRM history. Switch threads during a draft check and verify the draft stays closed.
4. Submit a handoff request. An admin should be able to review and decide it from the queue without opening the private email. Verify the original rep loses CRM access after approval, the new rep can see the briefing, and the individual email remains private.
