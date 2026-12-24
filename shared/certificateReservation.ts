/** Former holder-only reservations can acquire a policy list once, on issuer claim. */
export function needsCertificatePolicies(certificate?: {
  s3Key?: unknown; issuedByUserId?: unknown; policyIds?: unknown;
}) {
  return !!certificate && !certificate.s3Key && !certificate.issuedByUserId &&
    (certificate.policyIds == null || (Array.isArray(certificate.policyIds) && !certificate.policyIds.length));
}
