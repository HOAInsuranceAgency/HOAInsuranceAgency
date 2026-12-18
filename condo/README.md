# Condo Insurance Agency · ProtectMyCondo.com

[ProtectMyCondo.com](https://www.protectmycondo.com/) is the condo association insurance site operated by HOA Insurance Agency LLC. The Astro app has its own build, dependency lockfile, intake client and Amplify hosting app. It reads existing agency facts, state codes and helpers from `shared/`. It builds independently of the HOA website and CRM.

## Brand and routes

The site follows the ProtectMyHOA marketing layout with local assets, Inter and Source Serif 4. Use the [navy logo](public/logo.svg) on light surfaces and the [reverse logo](public/logo-on-dark.svg) over the hero and footer. Keep the gold sun and the tagline intact. The aerial hero and agency photography come from the existing site. The shorter agency video has a Condo Insurance Agency closing frame. The site uses its own optional Microsoft Clarity project. It does not load HOA tracking or address lookup scripts.

The home address field passes the street through session storage once, keeping it out of URLs. The three-step condo form is available at `/quote/` and `/quote/condo/`. A preliminary price appears only when the existing service returns one. The two-step board review stays at `/master-policy-review/`. Printable tools are on `/board-resources/` and `/property-managers/`. The journal links to published articles on the agency site. State guide indexing is controlled by the reviewed set in [states.ts](src/data/states.ts).

## Session insights

Only the manual condo production build enables [ProtectMyCondo.com in Microsoft Clarity](https://clarity.microsoft.com/projects/view/zv5wbob26i/settings#masking). Use Strict masking with default cookies off and no advertising integrations. Keep the ID pinned to the condo project in the loader, build check and Amplify headers. Staging and local builds omit the loader. To disable it for a production release, set `PUBLIC_ANALYTICS_DISABLED=true` on the condo deploy command.

The site stores an explicit choice on its own origin for up to 180 days. Replay stops at the original deadline, including on an open page. Returning to a suspended tab also rechecks permission. Visitors can withdraw in **Analytics preferences**. Global Privacy Control prevents replay. Only the approved marketing pages at the exact production origin can load the tag. Query strings, fragments, unapproved referrers, quotes, review requests, contact pages and interactive board tools are excluded. Text and embedded forms are masked. Focusing or editing a field stops replay for the rest of that page.

Clarity events are limited to `quote_start`, `review_click`, `phone_click`, `contact_start` and `calculator_start`. These measure intent. Use the CRM source below to count received requests. Do not send answers, contact details, price indications, CRM identifiers or receipts to Clarity.

## Development

Use Node 22.12 or later in the Node 22 series. From the repository root, run the following commands.

```sh
npm ci --prefix condo
npm --prefix condo run verify
npm --prefix condo run dev
```

Run `npm --prefix condo run test:insights` with Playwright Chromium installed, or use `PLAYWRIGHT_CHANNEL=chrome npm --prefix condo run test:insights` with local Chrome. The tests build into a temporary directory, intercept all browser requests and use a simulated Clarity tag. Set `PMC_TEST_DIST` to test a prebuilt production artifact instead.

The default local build disallows indexing and has no configured CRM endpoint. The example brief, checklists and renewal calendar work locally. Use a mock endpoint for submission tests. A real submission can notify staff and customers.

## Finding condo leads

The [review form](src/components/Review.astro), [premium indication](src/components/CondoEstimate.tsx), [contact form](src/components/ContactForm.tsx) and optional [calculator follow-up](src/components/CoverageCalculator.tsx) serve condo boards, trustees and property managers. The [intake client](src/lib/webLead.ts) uses the existing `submitWebLead` mutation. Two existing fields identify the site.

| CRM field | Value |
| --- | --- |
| `source` | `website-condo-review` |
| `notes` | First line is `Website: ProtectMyCondo.com`. Further lines contain the request details for each form. |

In the CRM, open **Leads → All leads → Filters** and choose **Notes → contains → ProtectMyCondo.com**. Staff can edit notes, so use the original `source` for an exact match in data exports that include it. The absence of a condo note alone does not identify a ProtectMyHOA lead.

Campaign attribution, assignment and follow-up use the current CRM workflow. Unit owners can call the agency for an HO-6 review. Calls to the shared number have no automatic website attribution.

## Release

The HOA account hosts the static site in Amplify app `d9i6o97ntq8gx` in us-east-1. A push to GitHub does not publish it. Use AWS CLI v2, zip and an authenticated HOA profile. Run verification first.

```sh
AWS_PROFILE=hoa-crm npm --prefix condo run deploy -- staging
# Check the private staging site before releasing to production.
AWS_PROFILE=hoa-crm npm --prefix condo run deploy -- main
```

| Branch | Public intake settings read from ProtectMyHOA | Website |
| --- | --- | --- |
| staging | codex-hoa-staging-migration | [Password-protected staging](https://staging.d9i6o97ntq8gx.amplifyapp.com/) with indexing disabled |
| main | main | [Production](https://www.protectmycondo.com/) |

The [release script](scripts/deploy.mjs) checks the AWS account, branch, access settings and expected API URL. It reads the existing public settings without modifying either application. The [readiness check](scripts/check-intake.mjs) verifies the schema with the submission and estimate resolvers skipped. Only the condo hosting app receives a deployment.

The script builds in an isolated temporary directory, checks links, metadata and the selected endpoint, then uploads a zip and waits for Amplify. Keep [customHttp.yml](customHttp.yml) in sync with the hosting app. Rerun the release after any public key rotation.

Check redirects and campaign parameters, the review form, the calendar, the sitemap and the phone link on desktop and mobile. Intercept CRM requests before exercising the form. To roll back, run the release from the last known good revision with current intake settings.
