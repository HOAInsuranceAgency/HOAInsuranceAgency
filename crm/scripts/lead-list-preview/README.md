# Lead list review

Run from `crm` after installing the dependencies from its unchanged lockfile:

```sh
node node_modules/vite/bin/vite.js --config scripts/lead-list-preview/vite.config.ts
```

Open http://127.0.0.1:8913/. The server binds only to loopback and fails rather than taking another port. It uses the actual list page and controls with six fictional records. Provider SDK imports are blocked by the shared preview resolver. No sign-in, cloud connection, customer messages or real CRM writes occur.

Use Administrator, Salesperson, Read-only and Saved-view error links above the list to inspect each scenario. Sample record edits reset on reload. Private view preferences persist in this browser, separately for each scenario; the actual CRM implementation stores preferences against the verified user, active role and list type on the backend.

1. Select **All leads**, then choose **Massachusetts** in the State filter. The controls stay in the same header, with quick filters separated from the work queues.
2. Open **Columns**, search for a field, select it, and drag a grip on the right to reorder. Name remains first. Arrow keys, Home and End also reorder a focused grip. **Cancel** discards edits; **Apply columns** confirms them.
3. Click a column heading twice to check both sort directions. There are no separate sort boxes. Hiding the sorted column switches to a visible column.
4. Open **Filters** and select Website brand equal to ProtectMyCondo. All leads should show only Maple Grove and Pine Ridge. Clear the filter, then add Units / at least / 50, and apply. Try all/any matching, date ranges and blank values. Remove a filter using its chip.
5. Choose **Save current view** and name it. Change the filters, save a second view, then switch between them. Also test update, rename and delete. Change a filter without saving, then reload or open a record and return: the selected view name and unsaved edits should remain. **Update saved view** saves those edits without reselecting the view. Reset restores the standard layout without deleting saved views. A different user, role, list or unrelated copied URL must not inherit the previous selection.
6. Use a pencil beside City, Units, Status or Renewal date. Save or cancel the change. Declined and Follow Up require a future follow-up date. Read-only accounts reject editing. Bound is controlled by the binding workflow.
7. Choose **Download → CSV spreadsheet** to review the filtered rows and chosen column order. Print/save PDF uses the same selection.

The New lead button and record links demonstrate navigation to a placeholder; this focused preview does not include record editing, proposals or binding pages. The original full-batch preview remains separate and unchanged.
