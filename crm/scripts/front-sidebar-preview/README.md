# Front sidebar visual review

This preview renders the actual account communication sidebar with fictional fixtures. It has no CRM credentials or ability to send messages. Data resets on reload.

Run from `crm`:

```sh
npx vite --config scripts/front-sidebar-preview/vite.config.ts
```

Open http://127.0.0.1:8767. Choose an account situation and panel width to review assignment, communication history, notes, and conversation tools. Task screens, daily reports, and reminder emails are retired.

Use **New inquiry** to try lead creation, editing and a dated next action. Use **Possible duplicate** to link the existing account. Changing scenarios or reloading clears edits.

The default **Lead conversation** includes two missing documents and a customer email with three suggestions. Try a selected document request, edit a reply, approve individual suggestions and request a handoff to Sam Patel. Choose **Handoff for admin review** to load a separate pending request as Jordan Ellis. The preview simulates drafts and reassignments locally.

Rebuild the standalone HTML with `node scripts/build-workflow-ux-preview.mjs` and an optional output filename. Follow the [staging walkthrough](../../../docs/FRONT-SIDEBAR-STAGING.md) to verify real access, persistence and conversation linking.
