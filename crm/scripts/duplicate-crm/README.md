# Duplicate review in the local CRM

Open [Leads](http://127.0.0.1:8806/leads). Use fictional records and test identifiers only. The active role selector at the bottom of the sidebar simulates staff access. It starts in **Owner**. The blue bar identifies the local CRM.

## Test the workflows

| Where | What to try | Expected result |
| --- | --- | --- |
| [New lead](http://127.0.0.1:8806/leads/new) | Enter `Quills Reach Association` and select Phone. | The warning finds the existing client. Click the name or **Compare**. Creating a separate lead requires confirmation. |
| New lead or a saved account’s **Overview → Account details** | Use `01-2345678` or `012345678` on another record. | The local service blocks the save and opens a review on a save attempt. A shared legal entity still requires an Owner to investigate. Only one record may hold the FEIN. |
| [Clients](http://127.0.0.1:8806/clients) | Click the pencil next to Harbor Pointe Phase III and try `Riverwalk HOA`. | A possible match with a lead appears on save. Choose **Return to editing** to correct the entry. |
| [Harbor Pointe](http://127.0.0.1:8806/accounts/client-105) | In **Overview → Property details**, try `125 Mapple St`, Warwick, RI 02886. | A similar address triggers a warning independently of the name. |
| [Example lead](http://127.0.0.1:8806/accounts/lead-102) | Click **Compare**. Pick a master and **Use all from A** or **Use all from B**, then switch one field. | Each field keeps one selected value. Blank bulk selections preserve populated values. Only a saved account can be the master. Submit a proposal for Owner review. |
| Leads | Use **Test website inquiry** as Owner or Admin. | A separate local inquiry opens with a test salesperson and the normal first-contact step. Possible matches go to internal review. No follow-up messages or automated workflows run. |
| [Settings → Duplicate Records → Owner review](http://127.0.0.1:8806/settings?tab=duplicateRecords) | Use the Owner role. Choose Confirmed duplicate, Related but separate or False positive and record your reason. | Confirming keeps the proposed master and field choices. Different FEINs and stale comparisons prevent confirmation. There is no merge operation. |
| [Settings → Duplicate Records → Duplicate audit](http://127.0.0.1:8806/settings?tab=duplicateRecords&duplicateView=audit) | Use Owner or Admin. Filter by account, person or action, open **Details**, and try **Older**, **Newer** and **Refresh**. | Filters search the whole log. Each page shows up to 30 events. **Export full audit log** includes the entire masked history as of the first batch, regardless of filters. |

Switch to **Producer** to simulate Jamie Chen. A match with another salesperson’s account, such as fictional FEIN `02-3456789`, hides the restricted record. A blocked attempt still reaches the Owner. The saved lead and client lists show an **Owner review** badge on records with pending proposals.

## Restart and storage

After a restart, double-click [Start-Local-CRM.cmd](./Start-Local-CRM.cmd) and wait for the ready message, or run `npm.cmd run duplicates:crm` from this worktree’s `crm` folder. Use Node 24 and the CRM dependencies. Keep the server running while you test. Changes to source files require restarting this local build.

The integrated CRM and the original standalone preview share `crm/.duplicate-review.local/review.sqlite`. Refresh after switching between them. Each startup with an existing database takes a timestamped backup alongside it. The database contains unmasked fictional identifiers. The backups live on this machine, so keep any audit exports you want to retain elsewhere. Use test data only.

## Implementation boundary

In **Owner review**, use **Review group** to save one proposed master and field choices for a fully compared set. **Needs investigation** keeps a review pending with a required date and reason. **Due** shows current and overdue follow-ups. The Leads simulation supports repeated quote requests and website contact forms. Only local sample data changes.

This entry mounts the existing CRM shell, Lead and Client lists, New Lead, Account Detail, and Settings with local providers. The duplicate context is absent in the default CRM entry. The local provider replaces authentication, the data service and communication requests. Its build blocks provider SDKs and the server binds to loopback. It uses simulated roles and has no production credentials. The supported writes are lead creation with a primary contact, account details and property fields, editable account list fields, duplicate reviews, and local saved views. Other operations such as uploading files, editing related records, live assignment changes, binding and sending communications are disconnected. Simulated record summaries can describe related items that have no underlying test documents.

To run the local rule and integration tests, use `node --import tsx --test scripts/duplicate-preview/review.test.ts scripts/duplicate-crm/integration.test.ts` from `crm`. A separate browser test instance can run with `npm.cmd run duplicates:crm -- --test-data` on port 8807. It uses `.duplicate-tests.local`.
