# Duplicate review · Local test guide

For the existing CRM workflows, open [Leads in the local CRM](http://127.0.0.1:8806/leads) and see the [integrated test guide](../duplicate-crm/README.md). Both local interfaces share the same fictional accounts and audit history.

Open [New lead](http://127.0.0.1:8796/#/new) on this PC. Use fictional information only. The preview uses a separate loopback service and simulated team roles. It cannot send messages, connect to the production CRM or merge records.

## Try the workflow

1. Under **Test as**, select **Jamie Chen · Salesperson**. On **New lead**, choose **Both fields**. Compare the result with **Quill’s Reach HOA**. Try **Use all from B**, then pick the unit count from A. Use **Submit for Owner review**. The draft reaches the queue without creating a second lead.
2. Try **Name variation**, **Address typo** and **Shared building**. A fuzzy match needs confirmation before you create a separate record. A shared HO-6 address alone is informational.
3. Choose **FEIN conflict**. The sample number is `01-2345678`. Removing the dash should still block the save. **Send conflict to Owner** records the attempt for review without assigning the number twice. A salesperson can also try fictional `02-3456789` to see how a restricted client is handled.
4. From [Clients](http://127.0.0.1:8796/#/clients) choose **Quick edit** or open a record. Change the address or try **Review extracted address**. Use **Compare another record** to flag a pair the matching rules missed.
5. [Website inquiry](http://127.0.0.1:8796/#/website) simulates an incoming lead. The local service creates the lead and queues matches for staff. Real delivery, assignment automation and uploads are outside this local exercise.
6. Switch to **Alex Morgan · Owner**. Open [Owner review](http://127.0.0.1:8796/#/review). The sample lead and client let you switch the master between two saved records. A draft has no account ID so only the saved account can be master. Each field keeps one value. Bulk choices preserve populated fields when a value on the chosen side is blank.
7. Choose Confirmed duplicate, Related but separate or False positive, and add a decision note. Decisions leave accounts and their linked records unchanged. A shared FEIN goes to investigation and still blocks a second save. A stale comparison needs a fresh proposal.
8. Switch to **Sam Ortiz · Admin** or stay in the Owner role. Open [Admin settings](http://127.0.0.1:8796/#/settings). Search the **Duplicate audit log** by person, action, account or request ID. **Details** shows the recorded values. **Export full audit log** saves a masked JSON copy. Other roles cannot retrieve the log or decide requests.

## Restart and storage

After a restart, double-click [Start-Duplicate-Review.cmd](./Start-Duplicate-Review.cmd) and wait for the ready message. Open the New lead link above. The launcher checks whether the app is running first.

In PowerShell, open the worktree’s `crm` folder and run `npm.cmd run duplicates:local` with Node 24 and the CRM dependencies installed. Leave that process running. The preview listens on 127.0.0.1 port 8796. The separate test command `node --import tsx scripts/duplicate-preview/server.ts --test-data` uses port 8797 and a different database.

The working database is `crm/.duplicate-review.local/review.sqlite`. The server takes a timestamped SQLite backup in that folder before starting with an existing database. Audit rows cannot be edited or deleted through the app. Operational writes and audit records share a transaction. A repeated warning in the same form session can be grouped into one entry. Earlier proposal revisions remain visible in the log.

Database files contain fictional account data, including unmasked test identifiers. They stay out of Git. Backups on the same machine cannot protect against loss of the machine. Keep the folder intact and store any audit exports you need separately. The role selector is for testing and does not authenticate real staff.

## Verification and deployment boundary

- Run `node --import tsx --test scripts/duplicate-preview/review.test.ts` from `crm`.
- The matching rules are in `shared/duplicateRules.ts`. React components live under `crm/src/features/duplicates`. This server and its SQLite store are local adapters.
- No production mutation, schema, real website intake, staff authentication or Amplify configuration was changed. Production integration still needs an inventory of existing FEIN conflicts, authenticated enforcement across every write path, durable backup infrastructure and testing with real access scopes. This preview contains no merge endpoint.
