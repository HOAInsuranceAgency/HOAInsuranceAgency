# Try ACORD 25 issuance locally

This preview renders the CRM Certificates tab and signature settings for a fictional Maple Grove account. Use only test names and marks. Records and PDFs stay in this browser until you reset the demo. The email preview has no connection to Front.

## Start the preview

1. Point `HOA_ACORD25_FILE` in the ignored file `scripts/certificates-preview/.env.local` under `crm` to an authorized local copy of the blank PDF configured at `templates/acord25.pdf`. Use forward slashes on Windows.
2. From `crm`, run `node node_modules/vite/bin/vite.js --config scripts/certificates-preview/vite.config.ts --host 127.0.0.1 --port 18539 --strictPort`.
3. Open [the local preview](http://127.0.0.1:18539/).

The preview accepts only the verified ACORD 25 (2025/12) file. A missing or mismatched file stops review. If the agency changes its configured form, verify the replacement and update the expected fingerprint before retesting. Keep the licensed form and local path out of version control.

## Check the workflow

- Choose **New certificate**, enter a test holder, select General Liability and Umbrella, then choose **Review signed PDF**. Check the policy rows, holder and Authorized Representative box. Confirm the review, issue and download. The first test number is **TEST-0001**.
- Reuse details, review again, then remove the test signature in **My signature**. Issuance must stop without consuming a number. Use **Restore sample signature** and review again with the original entries intact.
- Create a replacement with a new address and reason. **Interrupt after upload** and then **Resume** should recover the uploaded PDF under the same number. **Interrupt before upload** should require review again. Check the original remains available.
- Choose **Reset demo** and **Clear test records** to start over. Downloaded files stay on your device.

Before release, verify real role permissions, number reservation, storage recovery and the Front draft attachment with approved staging test data.
