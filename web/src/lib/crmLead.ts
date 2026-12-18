import { useRef } from "react";
import { readUploadDestination } from "../../../shared/publicUploads";
import {
  createLeadController, submitWebLead,
  type CrmLeadInput, type CrmLeadResult, type SubmissionIdentity,
} from "../../../shared/webLead";
import { assertWebsiteActionsEnabled } from "./migrationPreview";
import { publicApi, sendWebsiteRequest } from "./publicApi";

export type { AccountType } from "../../../shared/accountType";
export type { CrmLeadInput, CrmLeadResult, SubmissionIdentity };

export function submitCrmLead(input: CrmLeadInput, identity: SubmissionIdentity): Promise<CrmLeadResult> {
  return submitWebLead(input, identity, {
    url: import.meta.env.PUBLIC_CRM_API_URL,
    key: import.meta.env.PUBLIC_CRM_API_KEY,
  }, sendWebsiteRequest);
}

export function createLeadSubmission(send: typeof submitCrmLead = submitCrmLead) {
  // React renders on the server too. Resolve the browser only on submission.
  return createLeadController(send, () => window);
}

export function useLeadSubmission() {
  const controller = useRef<ReturnType<typeof createLeadSubmission>>();
  controller.current ??= createLeadSubmission();
  return controller.current;
}

/* ──────────────────────────────────────────────────────────
   Post-submit document upload

   Both calls are gated server-side on `uploadToken`. Nothing here sends an
   account id — the token is the only thing that names the lead, so a stolen or
   guessed value is the only attack surface and it is unguessable.
   ────────────────────────────────────────────────────────── */

const REQUEST_UPLOAD = `mutation RequestLeadUpload(
  $uploadToken: String!, $filename: String!, $contentType: String, $sizeBytes: Int!
) {
  requestLeadUpload(
    uploadToken: $uploadToken, filename: $filename,
    contentType: $contentType, sizeBytes: $sizeBytes
  )
}`;

const CLOSE_WINDOW = `mutation CloseLeadUploadWindow($uploadToken: String!) {
  closeLeadUploadWindow(uploadToken: $uploadToken)
}`;

async function crmMutation(
  query: string,
  variables: Record<string, unknown>,
  field: 'requestLeadUpload' | 'closeLeadUploadWindow',
  opts?: { keepalive?: boolean }
): Promise<Record<string, unknown> | null> {
  const url = import.meta.env.PUBLIC_CRM_API_URL;
  const key = import.meta.env.PUBLIC_CRM_API_KEY;
  if (!url || !key) return null;
  return publicApi(query, variables, field, {
    url, key, configurationError: 'Uploads are unavailable on this build.',
    refused: "We couldn't accept that file.", request: { keepalive: opts?.keepalive },
  });
}

/**
 * Reserve somewhere for one file and PUT it there.
 *
 * Throws with a message meant for the visitor — the panel shows it against the
 * row for that file. Like intake, this is not fail-soft: someone who just
 * chose a file needs to know it did not arrive.
 */
export async function uploadLeadFile(
  uploadToken: string,
  file: File
): Promise<void> {
  const result = await crmMutation(REQUEST_UPLOAD, {
    uploadToken,
    filename: file.name,
    contentType: file.type || undefined,
    sizeBytes: file.size,
  }, 'requestLeadUpload');
  if (!result?.ok) {
    throw new Error(
      typeof result?.error === "string"
        ? result.error
        : "We couldn't accept that file."
    );
  }
  const receipt = readUploadDestination(result);
  if (!receipt) throw new Error("We couldn't accept that file.");
  assertWebsiteActionsEnabled();
  const put = await fetch(receipt.uploadUrl, {
    method: "PUT",
    // Must match the type the URL was signed with, or S3 rejects it.
    headers: file.type ? { "Content-Type": file.type } : undefined,
    body: file,
  });
  if (!put.ok) throw new Error("That upload didn't complete. Please try again.");
}

/**
 * "I'm finished" — or the tab is going away. Brings the reply forward.
 *
 * Never throws: both callers are places where an error has nowhere to go, and
 * the server sends the reply on its own schedule regardless.
 */
export async function closeLeadUploads(
  uploadToken: string,
  opts?: { keepalive?: boolean }
): Promise<void> {
  try {
    await crmMutation(CLOSE_WINDOW, { uploadToken }, 'closeLeadUploadWindow', opts);
  } catch (err) {
    console.warn("Closing the upload window failed", err);
  }
}
