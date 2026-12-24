# Sales workflow review · Items 36–38

[Open the local review](http://127.0.0.1:18538/). Use **Reset example** or reload the page to start over. The people, dates, invoice and policy are fictional. This page uses the CRM settings and handoff screens, the handoff operations and the shared reminder planner. The directory, eligibility checks, billing records and storage use in-memory examples. There is no mail transport. The example administrator can switch the person viewing Policies without changing the administrator testing Settings.

To restart the review from the CRM directory with its dependencies installed, run `npm exec --offline -- vite --config scripts/workflow-preview/vite.config.ts`. The server listens on loopback only.

## 36 · People and ownership

1. Under **Admin settings → People & ownership**, find the missing billing owner and manager assignments. Choose Morgan Finance for billing. Look at the payroll calendar choices. Only people with Owner access can manage the payroll calendar.
2. Before saving, open **Reminder preview** and click **Preview reminders**. Look for **Unsaved draft**. Return to **People & ownership** to save within this example. This sets defaults for future handoffs. Check the existing invoice task separately.
3. Under **Maple Run · Policies**, choose **Transfer ownership**. Review the tasks listed. Request Jordan Manager. Alex remains responsible until Jordan accepts.
4. Set **Viewing as** to Jordan Manager and click **Accept handoff**. Only the open servicing tasks listed move. Finance and HR stay separate.
5. On the billing task, use **Manage owner** to request Morgan Finance. Switch to Morgan and accept that task. Check that Taylor Sales, who lacks access to Maple Run, is absent from the choices.

## 37 · Deadlines

1. In **Maple Run · Policies**, open **Review provisional dates**. Compare the old and new internal targets, then apply the reviewed dates. The demonstration includes a fictional calendar extension. The number of corrections depends on the current day.
2. Select **Binder received**, check the recorded time, then **Confirm and start deadline**. Receipt starts a clock. Delivery still needs its own update.
3. On **Obtain issued policy**, select **Update → Waiting**. Enter a future follow-up and a later carrier promise. Save and verify the earliest action and the separate promise.
4. Choose **Billing inputs ready** and confirm. Check **Invoice issued** to simulate a sent invoice. Preparation is complete and payment stays outstanding under the invoice terms.
5. In **Admin settings → Hours & holidays**, try a digest at noon on a calendar with noon closures. The CRM flags it. Restore 8:15 a.m. before previewing.

## 38 · Reminder preview

1. Reset the example. Open **Admin settings → Reminder preview → Preview reminders**. With the rep email unverified, look for Morgan Finance and the manager of that backup, Jordan Manager. Check **Show exceptions**.
2. Clear **Unverified rep email** and refresh. The binding follow-up returns to Alex Sales and its escalation goes to Sam Administrator. The reminder window reflects the agency clock. Outside hours, entries can wait for the next digest or staffed window.
3. Open **Scheduled reminder delivery**. Delivery is held and the example history stays empty. No messages or reservations are created. The preview only assesses current work. Confirmed failures and uncertain acceptances require review in delivery history.

## Before promotion

- Confirm named Finance, HR, manager, backup and approval assignments separately for each environment. Keep the current access model. Agency-wide defaults require Owner or Administrator access, and the payroll calendar requires Owner access.
- Confirm any missing operating dates and closures with the agency. The local example closure is not an approved company holiday.
- Recheck existing assignments, record actual receipt and billing readiness, and review open provisional dates before applying corrections. Retain completed work and exact carrier and payment terms.
- Retest against staging after review and approval. Keep the sales reminder and payroll delivery switches off. This preview does not test email delivery.
