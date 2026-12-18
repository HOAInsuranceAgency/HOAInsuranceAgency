# Code boundaries and verification

Keep reusable visual controls in `crm/src/components/ui`, browser state and API
adapters in `crm/src/lib`, server infrastructure under `crm/amplify`, and pure
business rules and cross-app contracts in `shared`. Feature components compose
those layers and retain their domain-specific workflow decisions.

## Public sites and shared intake

`web/` builds ProtectMyHOA. The sibling Astro app in `condo/` builds ProtectMyCondo
with its own routes, layout, static assets, forms and lockfile. Both sites submit
to the same CRM. The condo homepage examples and checklists run locally. Only
the review forms create leads.

| Owner | Responsibility |
| --- | --- |
| [condo/src/lib/intake.ts](../condo/src/lib/intake.ts) and [review.ts](../condo/src/lib/review.ts) | Validate and map the two review routes. Bind `website-condo-review` for association requests and `website-condo-owner` for personal HO-6 requests. |
| [web/src/lib/crmLead.ts](../web/src/lib/crmLead.ts) | Adapt the shared controller for React. Keep the ProtectMyHOA preview guard and document-upload workflow in this app. |
| [shared/webLead.ts](../shared/webLead.ts) and [webLeadApi.ts](../shared/webLeadApi.ts) | Capture allowed attribution fields, submit the declared GraphQL variables, handle retry identity and validate the intake receipt. Callers supply browser capabilities, endpoint configuration and transport. |
| [shared/leadSource.ts](../shared/leadSource.ts) | Classify acquisition from campaign evidence. Derive website brand and form from the recognized original `Account.source` through `websiteBrand` and `websiteFormLabel`. |
| [crm/amplify/functions/lead-intake](../crm/amplify/functions/lead-intake) | Validate submissions, enforce idempotency, persist the original source and channel, and queue follow-up. |

Each form owns one submission controller. An unchanged request can reuse its
identity after an uncertain response. Session storage holds a fingerprint and
retry proof for recovery. Changed answers start a new attempt. The controller
does not schedule background retries.

Use the same brand mapping in staff views, alerts and reports. Phone calls and
direct staff entries carry no website identity unless there is a recognized
original form. Never infer the brand from property type, a campaign or contact
information. See [Lead sources and reports](LEAD-SOURCES-AND-REPORTS.md) for
the mapping and staff-facing labels.

## Verification

`npm run verify` is the repository's standard validation entry point. Its plan is
defined in `scripts/verify.mjs`. The workflow in `.github/workflows/verify.yml` runs
the same plan for every PR targeting main or staging. CI installs locked
dependencies for `crm/`, `web/`, `condo/` and `.github/blog/`.

Run `npm run verify:condo` from the repository root for the tooling tests, module
boundaries, condo tests, type checks, static build and generated-site checks.
The verifier strips public CRM configuration and `PUBLIC_ALLOW_INDEXING` from
its environment. Use the full verification plan for changes to the shared intake
contract so both sites and the CRM are covered.

The verifier runs the existing tests and compilation/build commands. Backend
synthesis uses non-secret settings from the retained deployment contracts and
writes only temporary local build output. Those settings are not deployment
credentials or permission to invoke a deployment. Live retained-resource checks
in the Amplify release pipeline remain separate from this offline verification.
For a clean checkout, verification temporarily creates the minimal generated
Amplify outputs module needed by mocked tests and the offline browser build.
It preserves existing outputs by file identity and removes only its unchanged
fixture on completion. CRM dist is restored after success, failure or cancellation;
validation bundles are discarded. A checkout lock prevents overlapping verification.
If a cancelled descendant cannot be confirmed stopped, the lock and backup remain
for inspection. The `crm` offline alias runs the same root command plan, including
preview checks and both complete retained-contract synth environments.
The cancellation-safe verifier targets macOS and Linux.
Node 22 and 24 run the identical verifier in CI. Bounded fork workers preserve
per-process timezone semantics, and TypeScript validation scripts use Node's tsx loader without
opening a local IPC listener.

## Module boundaries

`scripts/check-module-boundaries.mjs` checks the following rules across the
three apps and shared modules.

- Shared modules import only other shared modules. Inject browser capabilities
  and configuration at the app boundary. Keep platform globals and environment
  reads out of shared code.
- UI primitives depend on other primitives and UI libraries, rather than feature
  components, pages, or API/data helpers.
- Browser code cannot load server runtime modules, including pure-looking helpers.
  Generated schema imports are type-only.
- Server code imports shared business rules instead of frontend source, including
  type dependencies. Deployment-time imports remain inside Amplify's loader boundary.

The checker inspects TypeScript syntax, including re-exports, require and dynamic
imports, plus executable browser scripts in Astro pages. Build-time frontmatter
and JSON-LD are handled separately. Its tests introduce forbidden dependencies and
verify they are caught, including deployed Lambda monitoring wrappers and static
script sources. This is the single source-boundary checker; the shared enum/schema
compile proofs remain in the CRM's `schemaContracts.test.ts`.

Production browser source in `crm/src`, `web/src` and `condo/src` cannot import
test fixtures or preview tools, including their types. Keep condo verification
helpers under `condo/tests` or `condo/scripts` and browser behavior under
`condo/src/scripts` or `condo/src/lib`. The CRM verifier compiles each local
preview with its declared replacements. Component tests use isolated test
clients and data-only builders.

The existing control architecture suite additionally checks native controls,
inline styling, CSS recipes and component usage.

Pure rules should have one implementation with tests at their meaningful
boundaries. Keep permission checks, payment idempotency, uncertain-send recovery,
financial reconciliation, and notification audiences in the server domains that
own them. A shared transport or storage helper must not automatically retry a
financial command or weaken those contracts.

`shared/crmRoutes.ts` owns internal CRM path syntax and encoded raw model IDs.
Account stage/role visibility, navigation history, configured CRM origins, and
public signing/payment/provider URLs remain with their existing owners. Account
tab navigation clones existing query parameters; new links keep their explicit
query values and known scroll anchors. `workLink` still owns task-action priority
and labels and delegates only its internal path construction.

Historical audit reports explain prior decisions; use current code, current
verification commands, and this document for maintained boundaries.
