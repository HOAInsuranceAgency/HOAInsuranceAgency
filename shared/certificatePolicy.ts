/** The policy handoff creates temporary identifiers until an approved
 * carrier number is available. They must never appear on a certificate. */
export function finalPolicyNumber(policy: { id?: unknown; policyNumber?: unknown }) {
  const number = typeof policy.policyNumber === "string" ? policy.policyNumber.trim() : "";
  return number && number !== policy.id && !/^(?:bound-|policy\s+number\s+pending$|pending$|tbd$)/i.test(number)
    ? number : null;
}

/** Former holder-only reservations can acquire a policy list once, on issuer claim. */
export function needsCertificatePolicies(certificate?: {
  s3Key?: unknown; issuedByUserId?: unknown; policyIds?: unknown;
}) {
  return !!certificate && !certificate.s3Key && !certificate.issuedByUserId &&
    (certificate.policyIds == null || (Array.isArray(certificate.policyIds) && !certificate.policyIds.length));
}
