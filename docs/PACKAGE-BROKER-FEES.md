# Package broker fees

Use **Package broker fees** on an account's Quotes, Policies or Invoices tab to
record one HOA fee covering several policies. The record is held in the existing
server-owned broker-fee ledger, rather than copied onto every policy.

Select the included coverage, fee, effective date, collection method, financing
reference and supporting account document. Only an active Owner or Admin can
save or reconcile fees. Account readers retain their normal account access.

Quoted packages become booked when all their included quotes are bound. For
historical business, select existing policies or quote records and explicitly
confirm existing bound coverage against the supporting document. This records
accounting only: it never binds coverage, signs a document, sends a message,
charges a client, modifies an issued invoice or funds an IPFS agreement.

The documented fee remains a single source for Finance and Owner Profitability.
Policy-level fees continue using their existing flow. A transactional coverage
claim prevents a second package from claiming the same policy or source quote;
coverage with an existing policy-level fee cannot receive a package fee. Booked
terms are immutable. Draft edits use optimistic versions and audit history.

Record actual receipts/refunds with the fee portion, settlement date, unique
payment reference and evidence document. Expected lender funding is never a
receipt. Collection is capped at the fee; refunds cannot exceed receipts and do
not reopen the amount due. References are unique across the account. Every
change and settlement is committed atomically with its audit record.

Finance includes package fees in booked/collected/outstanding totals and provides
account drill-down. These totals do not add a second invoice receivable. Owner
Profitability includes fee revenue without increasing the number of policies;
it remains an estimate, not a payroll posting. Existing payment and commission
workflows remain authoritative for their own entries.

IPFS remains the finance agreement system. Its reference and final document
must be reconciled into the CRM; this change does not introduce an IPFS API or
automatically treat an IPFS down payment as money received by the agency.
