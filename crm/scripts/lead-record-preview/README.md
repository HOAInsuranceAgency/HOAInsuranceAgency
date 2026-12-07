# Lead record layout review

Fictional local preview of the real `AccountDetail` page. Uses local adapters for account data and provider imports; no credentials, customer data, emails, or live API calls. Sample edits reset on reload. Live uploads and integrations are intentionally unavailable.

From `crm`, run:

```sh
npx vite --config scripts/lead-record-preview/vite.config.ts
```

Open http://127.0.0.1:8915/accounts/maple. The page also links to read-only and client-tab scenarios.

See `docs/LEAD-RECORD-LAYOUT-REVIEW.md` for the proposed PR scope, baseline dependency, review steps, and exclusions. This focused preview does not replace the connected full-batch preview.
