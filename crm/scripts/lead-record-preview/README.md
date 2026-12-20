# Consolidated CRM design review

Fictional local preview of the real `AccountDetail` page. Uses local adapters for account data and provider imports; no credentials, customer data, emails, or live API calls. Sample edits reset on reload. Live uploads and integrations are intentionally unavailable.

From `crm`, run:

```sh
npx vite --config scripts/lead-record-preview/vite.config.ts
```

Open http://127.0.0.1:8915/accounts/maple (the default port). For the consolidated review alongside other running previews, append `--port 8916` and open http://127.0.0.1:8916/accounts/maple. The sidebar also opens the fictional carrier, relationship directory and Settings. Read-only and client-tab scenarios remain available.

See `docs/CONSOLIDATED-CRM-DESIGN-REVIEW.md` for the current scope, review steps, verification and exclusions. The original `docs/LEAD-RECORD-LAYOUT-REVIEW.md` describes the earlier layout slice. This focused preview does not replace the connected full-batch preview.

## Unit owner letter

Open the [fictional client’s Policies tab](http://127.0.0.1:8915/accounts/maple?scenario=letter&tab=policies) using the port you started above.

1. Select **Prepare unit owner letter** in the property policy’s post-bind handoff. Older policies without a handoff have the same action on their policy row.
2. Check the property details and management contact. Enter sewer backup terms or mark them as unavailable. Select the separate liability and D&O policies to review their limits.
3. Choose **Review PDF** and review all three pages. **Edit details** returns to the same draft.
4. Select **Save PDF to Documents**, then download the letter or open **View in Documents** to see it linked to SAMPLE-101.

The preview keeps files in the current tab until reload. Saving a letter leaves the policy and delivery checklist unchanged.
