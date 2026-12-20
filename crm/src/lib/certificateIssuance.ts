import { finalPolicyNumber } from "../../../shared/certificatePolicy";
import { PDFDocument, PDFTextField } from "pdf-lib";
import { aiFillGaps, fillAcord25, signatureFor, type AiFilledField } from "./acord";
import { buildAcord25Values } from "./acord25";
import { acord25CoverageRows } from "./acord25Coverage";
import { savePdf } from "./acordPdf";
import { client, listAllPages, type Certificate, type Policy, type UserProfile } from "./client";
import { certificateUploadExists, uploadData } from "./scopedStorage";

const REVIEW_NUMBER = "REVIEW ONLY";
export interface CertificateDraft {
  holderName: string;
  holderAddress: string;
  description: string;
  selectedPolicies: string[];
  reason: string;
}

export function draftFrom(cert?: Certificate): CertificateDraft {
  return {
    holderName: cert?.holderName ?? "",
    holderAddress: cert?.holderAddress ?? "",
    description: cert?.descriptionOfOperations ?? "",
    selectedPolicies: (cert?.policyIds ?? []).filter((id): id is string => !!id),
    reason: "",
  };
}


export const policiesFor = (accountId: string) => listAllPages(nextToken =>
  client.models.Policy.list({ filter: { accountId: { eq: accountId } }, nextToken }));
export const loadInsurers = () => listAllPages(nextToken => client.models.Carrier.list({ nextToken }));

/** Re-read only the sources used on the form, including the current user's mark.
 * Order by the selection so pagination order cannot change insurer letters. */
async function source(accountId: string, profile: UserProfile, draft: CertificateDraft) {
  const [result, policies, carriers, signature] = await Promise.all([
    client.models.Account.get({ id: accountId }), policiesFor(accountId), loadInsurers(), signatureFor(profile.id),
  ]);
  const account = result.data;
  if (result.errors?.length || !account || account.id !== accountId || account.stage !== "CLIENT") {
    throw new Error("Could not verify this client. Reload the account before issuing.");
  }
  if (signature?.error) throw new Error(signature.error);
  if (!profile.userId || !signature?.key || !signature.fingerprint || !signature.name) {
    throw new Error("Add your signature in Settings → My signature, then return to this draft.");
  }
  if (!draft.holderName.trim() || !draft.selectedPolicies.length) throw new Error("Enter the holder and select at least one policy.");
  const selected = draft.selectedPolicies.map(id => {
    const policy = policies.find(p => p.id === id && p.accountId === accountId);
    if (!policy) throw new Error("A selected policy is no longer available. Refresh the policies and check your selection.");
    if (!finalPolicyNumber(policy)) throw new Error("Confirm the final policy number in the policy handoff first.");
    if (!policy.issuingCompanyName?.trim() && !carriers.find(c => c.id === policy.carrierId)?.name?.trim()) {
      throw new Error(`Check the issuing company for ${policy.policyNumber} before issuing.`);
    }
    return policy;
  });
  acord25CoverageRows(selected);
  const details = {
    accountId, holderName: draft.holderName.trim(), holderAddress: draft.holderAddress.trim() || undefined,
    descriptionOfOperations: draft.description.trim() || undefined, policyIds: draft.selectedPolicies,
    issuedBy: signature.name, issuedByUserId: profile.userId, issuedByProfileId: profile.id, formType: "ACORD_25",
  };
  const copy = { ...details, id: "review", certificateNumber: REVIEW_NUMBER } as Certificate;
  const fields = buildAcord25Values(account, copy, selected, carriers);
  return {
    account, selected, carriers, signature, details, copy,
    numberFields: fields.certificateNumber.candidates,
    mark: JSON.stringify([profile.id, profile.userId, signature.key, signature.name, signature.fingerprint]),
    mapped: JSON.stringify([details, fields]),
  };
}

export interface CertificateReview {
  bytes: Uint8Array;
  mapped: string;
  mark: string;
  notes: string[];
  applied: AiFilledField[];
  selected: Policy[];
  issuer: string;
}

export interface CertificateReservation {
  id: string;
  certificateNumber: string;
}

function reviewNumberField(pdf: PDFDocument, candidates: string[]) {
  const field = pdf.getForm().getFields().find(f => candidates.includes(f.getName()));
  if (!(field instanceof PDFTextField) || field.getText() !== REVIEW_NUMBER) {
    throw new Error("Check the certificate number field in Settings → Form templates before issuing.");
  }
  // HOA-YYYY-NNNNN is longer than the temporary review marker.
  if ((field.getMaxLength() ?? Infinity) < "HOA-0000-00000".length) {
    throw new Error("The number field is too short. Check Settings → Form templates before issuing.");
  }
  return field;
}

export async function reviewCertificate(accountId: string, profile: UserProfile, draft: CertificateDraft): Promise<CertificateReview> {
  const input = await source(accountId, profile, draft);
  const filled = await fillAcord25(input.account, input.copy, input.selected, input.carriers, input.signature);
  if (filled.unsigned || !filled.filled.includes("signature")) {
    throw new Error(`Cannot issue an unsigned certificate. ${filled.unsigned || "Check the signature field in the template."}`);
  }
  reviewNumberField(filled.pdf, input.numberFields);
  const missing = filled.missing.filter(key => /^(insured|holder)$|PolicyNumber$/.test(key));
  if (missing.length) throw new Error(`The template could not show ${missing.join(", ")}. Check Settings → Form templates.`);
  const ai = await aiFillGaps(filled.pdf, filled.bytes, filled.empty, accountId, "acord25");
  const notes = [];
  if (filled.missing.length) notes.push(`Check unmapped fields in Settings → Inspect fields: ${filled.missing.join(", ")}.`);
  if (ai.note) notes.push(ai.note);
  return { bytes: ai.bytes, selected: input.selected, issuer: input.signature.name, mark: input.mark, mapped: input.mapped, applied: ai.applied, notes };
}

async function reserve() {
  const { data, errors } = await client.mutations.reserveCertificateNumber();
  if (errors?.length) throw new Error(errors[0].message);
  const value = typeof data === "string" ? JSON.parse(data) : data;
  if (!value?.certificateNumber) throw new Error("Could not reserve a certificate number. Try again.");
  return { certificateNumber: String(value.certificateNumber), id: crypto.randomUUID() };
}

export class ReviewExpired extends Error {}

/** Only substitute the ACORD number field. Never regenerate the reviewed content or call AI twice. */
export async function recordCertificate(
  accountId: string, profile: UserProfile, draft: CertificateDraft, review: CertificateReview,
  options: {
    resume?: Certificate;
    replaces?: Certificate;
    sourceCommunicationId?: string;
    reservation?: CertificateReservation;
    onReserved: (reservation: CertificateReservation) => void;
  },
) {
  const { replaces, resume, sourceCommunicationId } = options;
  if (replaces && !draft.reason.trim()) throw new Error("Add the reason for this replacement.");
  let input: Awaited<ReturnType<typeof source>>;
  try {
    input = await source(accountId, profile, draft);
  } catch (error) {
    throw new ReviewExpired(error instanceof Error ? error.message : "Review the certificate again.");
  }
  if (input.mark !== review.mark) throw new ReviewExpired("Your signature changed. Review the certificate again.");
  if (input.mapped !== review.mapped) throw new ReviewExpired("The client, policy details or date changed. Review a fresh PDF before issuing.");
  const pdf = await PDFDocument.load(review.bytes);
  const number = reviewNumberField(pdf, input.numberFields);
  if (resume && (!resume.certificateNumber || resume.s3Key || resume.accountId !== accountId ||
    (resume.issuedByUserId && resume.issuedByUserId !== profile.userId))) throw new Error("Check this unfinished record before continuing.");
  // The reservation belongs to the draft. Replacing the signed preview must not
  // lose the ID of a create that may already have succeeded on the server.
  const previous = options.reservation;
  const reservation = resume ? { id: resume.id, certificateNumber: resume.certificateNumber! } : previous ?? await reserve();
  if (!resume && !previous) options.onReserved(reservation);
  number.setText(reservation.certificateNumber);
  const bytes = await savePdf(pdf);
  if (resume?.issuedByUserId) {
    if (resume.issuedByProfileId && resume.issuedByProfileId !== profile.id) throw new Error("Use the original issuing profile to resume.");
    return { record: resume, bytes };
  }
  if (previous && !resume) {
    const check = await client.models.Certificate.get({ id: previous.id });
    if (check.errors?.length) throw new Error(check.errors[0].message);
    const saved = check.data;
    if (saved) {
      if (saved.id !== previous.id || saved.accountId !== accountId || saved.issuedByUserId !== profile.userId ||
          saved.issuedByProfileId !== profile.id || saved.certificateNumber !== previous.certificateNumber) {
        throw new Error("Refresh certificate history before retrying.");
      }
      // A retry can come from a fresh preview with edits. Never attach those
      // bytes to an earlier, immutable record for a different holder or policy.
      const details = input.details;
      if (saved.holderName !== details.holderName || (saved.holderAddress ?? "") !== (details.holderAddress ?? "") ||
          (saved.descriptionOfOperations ?? "") !== (details.descriptionOfOperations ?? "") ||
          JSON.stringify(saved.policyIds) !== JSON.stringify(details.policyIds) ||
          saved.issuedBy !== details.issuedBy || saved.formType !== details.formType ||
          (saved.sourceCommunicationId ?? undefined) !== sourceCommunicationId ||
          (saved.replacesCertificateId ?? undefined) !== replaces?.id ||
          (saved.replacementReason ?? "") !== (replaces ? draft.reason.trim() : "")) {
        throw new ReviewExpired(`${previous.certificateNumber} was saved with different details. Cancel this draft and check the original in certificate history.`);
      }
      return { record: saved, bytes };
    }
  }
  const { data, errors } = resume
    ? await client.models.Certificate.update({ id: resume.id, issuedByUserId: profile.userId, issuedByProfileId: profile.id, issuedBy: input.signature.name })
    : await client.models.Certificate.create({
        ...input.details, ...reservation, sourceCommunicationId, issuedAt: new Date().toISOString(),
        ...(replaces ? { replacesCertificateId: replaces.id, replacementReason: draft.reason.trim() } : {}),
      });
  if (errors?.length || !data) throw new Error(errors?.[0]?.message || "Could not save the certificate. Retry with this review.");
  return { record: data, bytes };
}

export const certificatePath = (cert: Certificate) => `certificates/${cert.accountId}/${cert.id}.pdf`;

/** Recovery never tries to overwrite an existing file. New uploads are conditional even for owners. */
export async function attachCertificate(cert: Certificate, bytes?: Uint8Array) {
  if (cert.s3Key) return cert;
  const path = certificatePath(cert);
  if (bytes) {
    await uploadData({
      path, data: new Blob([bytes as BlobPart], { type: "application/pdf" }),
      options: { contentType: "application/pdf" },
    }).result;
  }
  const { data, errors } = await client.models.Certificate.update({ id: cert.id, s3Key: path });
  if (errors?.length || !data || data.s3Key !== path) throw new Error(errors?.[0]?.message || "Could not attach the PDF.");
  return data;
}

export async function resumeCertificate(cert: Certificate, userId: string) {
  const { data, errors } = await client.models.Certificate.get({ id: cert.id });
  if (errors?.length || !data || data.accountId !== cert.accountId || data.issuedByUserId && data.issuedByUserId !== userId) {
    throw new Error("Only the issuing user can finish this record. Refresh certificate history.");
  }
  if (data.s3Key) return { complete: data };
  if (data.issuedByUserId && await certificateUploadExists(certificatePath(data))) return { complete: await attachCertificate(data) };
  return { unfinished: data };
}
