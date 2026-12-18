# ProtectMyCondo

[ProtectMyCondo.com](https://www.protectmycondo.com/) is the condo association insurance site operated by HOA Insurance Agency LLC. The Astro app has its own build, dependency lockfile, intake client and Amplify hosting app. It reads existing agency facts, state codes and helpers from `shared/`. It builds independently of the HOA website and CRM.

## Development

Use Node 22.12 or later in the Node 22 series. From the repository root, run the following commands.

```sh
npm ci --prefix condo
npm --prefix condo run verify
npm --prefix condo run dev
```

The default local build disallows indexing and has no configured CRM endpoint. The example brief, checklists and renewal calendar work locally. Use a mock endpoint for submission tests. A real submission can notify staff and customers.

## Finding condo leads

The [review form](src/components/Review.astro) serves condo boards, trustees and property managers. The [intake client](src/lib/webLead.ts) uses the existing `submitWebLead` mutation. Two existing fields identify the site.

| CRM field | Value |
| --- | --- |
| `source` | `website-condo-review` |
| `notes` | First line is `Website: ProtectMyCondo.com`. The remaining lines record the requester's role and review priority. |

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

The [release script](scripts/deploy.mjs) checks the AWS account, branch, access settings and expected API URL. It reads the existing public settings without modifying either application. The [readiness check](scripts/check-intake.mjs) verifies the schema with the submission resolver skipped. Only the condo hosting app receives a deployment.

The script builds in an isolated temporary directory, checks links, metadata and the selected endpoint, then uploads a zip and waits for Amplify. Keep [customHttp.yml](customHttp.yml) in sync with the hosting app. Rerun the release after any public key rotation.

Check redirects and campaign parameters, the review form, the calendar, the sitemap and the phone link on desktop and mobile. Intercept CRM requests before exercising the form. To roll back, run the release from the last known good revision with current intake settings.
