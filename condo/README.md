# ProtectMyCondo

[ProtectMyCondo.com](https://www.protectmycondo.com/) serves condo boards, trustees and property managers. It is a static Astro site operated by HOA Insurance Agency LLC. It shares the agency facts, intake client and existing AppSync backend with ProtectMyHOA.

## Local development

Use Node 22.12+ and run these from the repository root.

```sh
npm ci --prefix condo
npm --prefix condo run dev
npm run verify:condo
```

The default build disallows indexing and has no CRM endpoint. The example brief, printable checklists and property manager calendar work without AWS. Test submissions with an intercepted or local mock endpoint. Set `PUBLIC_OWNER_INTAKE=true` for local tests of the secondary owner form. The deployment script obtains its own public settings. Never copy production credentials into local previews.

## Intake and reporting

Both sites call the same [submission controller](../shared/webLead.ts). Changes to the shared client require the full repository checks. Each condo review includes the site name in the account notes for staff and a stable original form identifier for reporting.

| Route | Account | Original source | Follow-up |
| --- | --- | --- | --- |
| /master-policy-review/ | Association, condominium | `website-condo-review` | Existing assignment and document workflow |
| /unit-owners/ | Personal | `website-condo-owner` | Assigned producer, no automatic association document request |

Use **Leads → Filters → Website brand** after deploying the CRM changes. Website brand is separate from ad attribution, account type and property type. [Lead sources and reports](../docs/LEAD-SOURCES-AND-REPORTS.md) lists the historical mappings and workbook columns. Calls to the shared number have no automatic website attribution.

## Release

The dedicated Amplify Hosting app `d9i6o97ntq8gx` uses manual static deployments in the HOA account in us-east-1. It has no access to the GitHub repository and no separate backend. Use AWS CLI v2, zip and an authenticated HOA profile. First run `npm run verify` from the repo root.

```sh
AWS_PROFILE=hoa-crm npm --prefix condo run deploy -- staging
# Inspect the password-protected staging site before publishing.
AWS_PROFILE=hoa-crm npm --prefix condo run deploy -- main
```

| Amplify branch | Public settings from ProtectMyHOA | Website |
| --- | --- | --- |
| staging | codex-hoa-staging-migration | [Staging](https://staging.d9i6o97ntq8gx.amplifyapp.com/) with branch authentication and no indexing |
| main | main | [Production](https://www.protectmycondo.com/) |

The script checks account, branch access, deployment mode and the expected API URL against [the retained environments](../crm/amplify/migration-targets.json). It reads only the required public site configuration at release time. The version 3 readiness check validates the schema without executing a submission. The owner form also requires version 4 with `condoOwnerManualFollowUp`. If unavailable, owners can call the team. Release the site again after the CRM update to enable online owner requests, and after any public key rotation. Before rolling the CRM back to an older contract, append `--phone-only` to the release command to restore the phone path for owners.

The build uses an isolated temporary directory, verifies links, metadata, indexing, form mode and the selected endpoint, uploads a zip and waits for Amplify. Keep [customHttp.yml](customHttp.yml) in sync with the app's custom headers in Amplify. The bare domain and default production hostname redirect to www. The managed certificate and DNS records belong to the same HOA AWS account.

Check both domain redirects with a tagged landing URL. Check the review link, the calendar, the sitemap and the phone experience at desktop and mobile widths. Intercept CRM requests before exercising the form. A real submission can trigger notifications and customer contact. To roll back, run the same verified release from the last known good revision with current CRM settings.
