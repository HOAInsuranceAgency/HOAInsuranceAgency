# Duplicate checks in the signed-in CRM

The active role controls access. Staff and producers see their permitted accounts and a generic warning for a restricted match. Owners can scan, investigate, save decisions and reopen cases. Owners and admins can read and export **Settings → Duplicate audit**. Switching roles clears the review screen. The read-only migration preview has no hosted review provider.

## Acceptance checks

Use fictional, disposable records in a test environment. Keep outbound automation off during manual tests.

1. Enter a slight spelling change to an existing association or street in **Leads → New lead**. Open the linked comparison. Submit the proposed master and field values for review. Cancel a save once, then confirm a separate lead and verify the assignment.
2. Try the same test from a saved account, the inline editor and an extracted address. A changed match or record requires another check. A canceled extraction must leave the account and child records untouched.
3. Reuse an existing FEIN with different punctuation. There is no save override. Try concurrent submissions and confirm that only one account can claim the number. A shared legal entity stays with the Owner for investigation. The saved FEIN cannot move in the proposed field plan.
4. In **Duplicate review**, choose **Scan accounts**. This advances a saved scan cursor. Continue if prompted. Use **Older cases** and **Newer cases** to browse the queue. Save a draft, reload it, then try a decision and reopen it with a reason. Unchanged closed pairs stay out of subsequent scans. Inspect the original values and the selected fields in the audit history.
5. Open a pending pair and choose **Add account to review**. Search by name or exact account ID. Use **Continue searching accounts** for more results. Select a third account, check the address, enter the reason and choose **Add to group**. Reopen **Review group** after refreshing and verify that all three original accounts remain intact.
6. Switch to a restricted role. Verify that the Owner queue and audit are unavailable and inaccessible account details are hidden. Return to the privileged role to check the actor, date, reason and masked FEIN in the audit log.

Every master and field selection is a proposal. No decision merges accounts, deletes either account, or transfers related records.

## Storage and operations

- The CRM authenticates each request through the existing communications API. A keyed index narrows the search by normalized name fragments, street number with ZIP or city, and normalized FEIN. The server uses consistent reads to verify candidate accounts against the complete matching rules. Contacts come from the configured account index. The signed-in user sees only authorized details. Account changes, review changes, duplicate state and audit events share a conditional DynamoDB transaction. The state version serializes concurrent checked saves. Native model writes cannot bypass checks on identity fields.
- The hosted engine uses a fresh in-memory SQLite database per request. Durable review snapshots, warning receipts and sequential audit entries are held in the existing Communication table. The existing scheduled assignment index worker builds the initial lookup in restartable transactions. It converts any earlier staging review list to individual case references before marking the index ready. No CRM export or manual migration is required. The [offline CRM](../scripts/duplicate-crm/README.md) uses the same rules with a separate local store.
- Website inquiries keep the usual assignment and follow-up. The intake transaction queues an internal check. The scheduled worker processes queued inquiries after indexing, even if the Owner is signed out. It saves its position so a failed check cannot hold up later inquiries. Failed checks retain a retry count and retry time with a delay of up to one hour. This is an internal warning with no new outbound action. Run a manual scan to cover earlier records and other lead sources.
- The Owner view includes contacts and indexed summaries of policies, quotes and account documents for the accounts under review. Index updates can lag. Check the source records before deciding. The live workflow does not load the extra categories from an offline snapshot.
- On first deployment, verify that the scheduled worker can finish its initial account pass. Identity saves fail closed while the index is incomplete. Review and audit data stay in the existing Communication table. The worker needs read access to accounts and contacts. These changes provision no additional table.
- Manual scans resume from a saved cursor. Reviews load in pages of 20 plus linked cases. Audit searches inspect at most 120 events per request. Use **Older** to continue, even if the current page has no matches. Extremely broad matches or large groups return a review error instead of quietly skipping candidates.
- Warning and audit entries alone do not trigger a live CRM refresh. Monitor worker errors, pending inquiries, response sizes and transaction conflicts during rollout.
