# Private CRM duplicate review

## Opening the local copy

Open [Open CRM.html](../../../../private-crm.local/Open%20CRM.html) in your regular browser on this Windows account. If the server has stopped, double-click [Open-Private-CRM.cmd](./Open-Private-CRM.cmd). This starts the local server if needed and opens the private launcher. Keep the launcher private. It grants access to this local session.

Once unlocked, use [Snapshot matches](http://127.0.0.1:8816/duplicate-review), [Leads](http://127.0.0.1:8816/leads), [Clients](http://127.0.0.1:8816/clients), [Owner review](http://127.0.0.1:8816/duplicate-review?tab=queue), and [Settings → Duplicate audit](http://127.0.0.1:8816/settings?tab=duplicateAudit). Restarting the server invalidates earlier sessions and generates a new launcher in the same location.

## Using the report

### Reviewing suggested matches

Open **Owner review queue → Pending** with no filters. Each connected group can contain several pairs. Use **Review** or **Review group** for the Owner controls.

1. Use **Add account to review** to search the local directory by name, address or local ID. Prefix the local account number with `#` for an exact lookup. Name results appear first, with **Address only** labels for other businesses at the same location. Select an account and enter a reason. **Add to group** records the reason and creates a comparison to each existing member. This changes the local queue immediately and resets unsaved selections. Add accounts before choosing fields. If an account belongs to another active group, review those links separately. A shared FEIN still requires separate review.
2. Select the master and sources, then choose **Edit proposed value** to correct a field. FEIN stays protected. **Revert field** restores the selected source. Choosing another source removes the correction for that field. **Use all** resets all corrections. Choose **Save review draft** to resume later. **Needs investigation** also saves the proposed values. Closing the dialog discards unsaved corrections. No account or related record changes when you record a decision.
3. Open **Related records** on an account or in a comparison. Expand a category to see each source account and its linked summaries. History stays on its original account. A zero means that the protected read found no matching entries in that category for the covered accounts. Other accounts are labeled **Details not loaded**. These summaries are a snapshot, independent of subsequent test edits.
4. In **Settings → Duplicate audit**, check **Case details loaded**, **Account added to review**, **Group confirmed** or **Confirmed duplicate**. The details identify corrected values as Owner edits. The original proposals and source selections remain in the masked event history.

### Owner safeguards and draft recovery

- The proposed master keeps its own FEIN, including after **Use all**. A FEIN from a rejected edit cannot be confirmed. The server compares the original saved identifiers, including when the masked endings match. A different saved FEIN blocks confirmation. A single recorded FEIN must stay on its holder.
- If account types, legal entity types or insured names differ, check **Legal entity and named insured verified** and enter the evidence before confirming. Keep distinct insureds **Related but separate**. This links the saved accounts for Owner reference even if later changes trigger another warning. A new FEIN collision still blocks saving.
- Confirmed connections must agree on a single master. You cannot connect records across an earlier separation or separate records linked by confirmations. Go to **Reviewed**, find the earlier decision and reopen it with a reason. A group reopens together. A newer open comparison retains its work. The audit keeps the prior outcome, actor, time and reason.
- **Save review draft** preserves the proposed master, field sources and edits, contacts, document choices, checks, note and date. It does not schedule a reminder. **Needs investigation** schedules the follow-up and saves those selections. Use **Drafts** to resume. A source change blocks approval of the old values. A changed group shows the previous draft for reference. Group and individual drafts are separate.
- **Confirmed — corrections required** appears in **Corrections** while any of the seven checks are open. **Ready** contains confirmed cases with all seven complete. Reopen a decision to revise its checks. Contact questions, unresolved field warnings and repeated filenames awaiting content verification keep a case out of Ready. The checklist records the Owner's review of the evidence. The copy cannot verify file contents. No status enables a merge or moves related records.

### Master selection, field checks, contacts and files

- **Suggested master** ranks saved accounts using active policy records, bound quotes, client status, explicitly verified legal names, history and populated fields. The history score caps document and activity counts and uses detailed notes as a signal. The local ID breaks ties. Names without a verification flag appear as **Legal name on file**. A suggestion never establishes that two accounts belong together. Change the master independently of the proposed field sources.
- **Field conflicts** compares source fields and checks the expiration against active policy summaries. **Use policy date** is available only for a single distinct active expiration. Explicit date conflicts and prior agency references in notes are prompts to investigate. A property limit found in binder notes stays separate from total insured value. Check the valuation before proposing a change. Field confirmations reset when the values change. Unchecked issues remain visible in the saved preview and audit history.
- **Reconcile contacts** keeps a primary contact and preserves every source person. Review ambiguous matches. Select **Same person** to retain other spellings, email addresses and phone numbers. Select **Keep as separate contact** for different people. Other contacts cannot supply a missing primary channel until the relationship is established. Correct the primary name with **Edit proposed value**. Choose the primary first because changing the source contact resets the contact choices.
- **Possible duplicate documents** compares normalized filenames, including case, punctuation and common copy suffixes. The comparison shows the original names, categories, dates and source accounts. The snapshot contains metadata only. Content stays unverified and all originals are retained, even if you flag a set as possible copies. No file deletion or merge operation is available.

To test without saving, compare the proposed values and close the dialog without recording a decision. Use the fictional session below to test decisions and follow-ups.

### Group review and follow-ups

- Choose **Review group** from Snapshot matches or the unfiltered Pending queue. Each linked record appears once. Choose a master, use all populated fields from one record, or pick one source per field. Selecting **Confirmed duplicate** and adding a note records a shared preview for every pair in a single transaction. The original pair proposals remain available in the audit log.
- A chain of matches can connect separate insureds. Group confirmation requires direct, current comparisons between all members and compatible FEINs. For a mixed group, open **Review pairs separately**. When a record or decision changes, refresh before resubmitting.
- Choose **Needs investigation** for a pair or group, select a follow-up date and enter a note. These items stay pending. Use **Investigating** to find open follow-ups and **Due** for today or overdue. You can reschedule by recording another investigation note. The local queue sends no notifications.
- In **Leads → Test website inquiry**, use fictional values. Submit a quote request twice or try a contact form with the same contact, address and units but leave the insured blank. This creates local test leads and preserves the contact separately. The snapshot totals stay fixed. Newly created examples appear in the working list and can generate Owner requests.
- Use the **Website inquiries** filter to see repeat or contact-name evidence. A shared contact alone cannot confirm an insured. When a street doubles as the account name, an LLC or association qualifier may distinguish different entities at one location. These address-only connections remain visible under **Shared address**.

### Individual reviews

1. **Open warnings** shows pairs awaiting a decision. The initial scan queues likely and possible duplicates and shared FEINs once. Use **Review** to record a decision, or **Compare** to submit a revised proposal with the latest local values. Click either name to open the account. Decide each pair independently.
2. Use **Match priority** to see shared addresses, reviewed pairs or all results. Shared addresses do not interrupt saves. You can still submit a comparison for review. A shared site requires at least three distinct named legal entities at the same building and ZIP. Different explicit suites do not match on address alone.
3. Use **Account pairing** to isolate matches between leads and clients, between two leads, or between two clients.
4. Try a name or address variation in New Lead, Overview or the list editor. The save rules use the working copy. A FEIN that is already assigned blocks saving and goes to local review. Blank FEINs never count as matches. Test with fictional values whenever possible.
5. Choose **Confirmed duplicate** to retain a proposed master and field choices, **Related but separate** for distinct insureds with a connection, or **False positive** for an unrelated match. Add a decision note. The latter two hide future warnings for this pair until matching details change. To revise a decision, choose **Reviewed → View decision**, enter a reason and reopen it. Different FEINs prevent confirmation. A shared FEIN can be classified as a shared entity and always blocks a second save.
6. In **Settings → Duplicate audit**, filter by decision or scan and open **Details** to see who reviewed the records, the evidence, note, snapshots and proposed values. The reviewer here is a simulated Owner. Decisions never modify accounts. The local server has no merge operation.

**Snapshot matches** shows the original results. The names link to the latest local records, and **Compare** uses the latest values. Test edits, proposals and decisions appear in the local audit history. The simulated reviewer is labeled Local reviewer. Local activity cannot change the live CRM.

## What this copy contains

A private snapshot can contain account stage, type, display and legal names, street, city, state, ZIP and a protected FEIN comparison value. Each account receives a local ID. The source replaces full FEINs with comparison tokens and the last four digits before transfer.

The optional Windows-protected file `case-details.dpapi` can supply additional fields and related record summaries. The importer checks the capture timestamp, account identities and record totals. Accounts outside that scope have identity fields only. A missing field or a local default does not establish what is present in the live CRM. Keep snapshots, credentials, launcher files, exports and audit journals outside the repository.

Name matching considers display and legal names independently and normalizes street suffixes in names beginning with a street number. Address matching requires compatible location, street number and street name. A website inquiry named for an association contact can become a likely match when the address, contact name, email, phone and unit count all agree. Different account types and conflicting unit counts require review. Each unordered pair is counted once. Address-only matches involving personal accounts are informational. A group is a connected set of actionable pairs. Only populated FEINs can establish a shared number.

The Windows-protected file `match-observations-v3.dpapi` extends the earlier comparison indicators in `match-observations.dpapi` with website form overlap and submission intervals for the previously checked pairs. The indicators contain no actual contact details. They are bound to the exact capture and ignored on relevant local edits. Other pairs rely on available fields. Startup updates untouched scan suggestions and logs changes to their classification. Previous decisions, revised proposals, investigations and account edits are preserved.

## Storage and verification

The protected source snapshot and the key for the local changes file use Windows CurrentUser protection in the private folder outside this Git worktree. Local changes and audit history are stored separately in an encrypted file. Existing changes are backed up on startup. Keep these files together. They depend on this Windows profile. The launcher is private to this profile and the service listens only on loopback. Audit and list exports made through the UI may contain personal information and should be treated as private files.

Use `npm.cmd run duplicates:snapshot` in this worktree’s `crm` folder for a foreground server. Use `npm.cmd run duplicates:snapshot -- --test-data` for an isolated fictional test session on port 8817. The fictional CRM on port 8806 remains separate. Neither server refreshes production automatically.

Run `npm.cmd run test:duplicates` to check matching, permissions, protected storage, group counts, field checks, contact handling, document preservation, FEIN blocking and disabled merges without using the private dataset.
