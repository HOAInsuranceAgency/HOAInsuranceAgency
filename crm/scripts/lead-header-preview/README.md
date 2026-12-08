# Lead status and header review

From `crm`, run `node node_modules/vite/bin/vite.js --config scripts/lead-header-preview/vite.config.ts`, then open http://127.0.0.1:8912/.

Uses the actual header, status editor, permission provider and shared date/status validation against fictional fixtures. No provider SDKs, production configuration, emails, binding or external data. Changes reset on reload. Read-only and read-failure scenarios are available. The surrounding guide is review-only; production record tabs are unchanged.
