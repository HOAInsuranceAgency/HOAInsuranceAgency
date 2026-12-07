# Consolidated CRM design review

Fictional local preview of the real `AccountDetail` page. Uses local adapters for account data and provider imports; no credentials, customer data, emails, or live API calls. Sample edits reset on reload. Live uploads and integrations are intentionally unavailable.

From `crm`, run:

```sh
npx vite --config scripts/lead-record-preview/vite.config.ts
```

Open http://127.0.0.1:8915/accounts/maple (the default port). For the consolidated review alongside other running previews, append `--port 8916` and open http://127.0.0.1:8916/accounts/maple. The sidebar also opens the fictional carrier, relationship directory and Settings. Read-only and client-tab scenarios remain available.

See `docs/CONSOLIDATED-CRM-DESIGN-REVIEW.md` for the current scope, review steps, verification and exclusions. The original `docs/LEAD-RECORD-LAYOUT-REVIEW.md` describes the earlier layout slice. This focused preview does not replace the connected full-batch preview.
