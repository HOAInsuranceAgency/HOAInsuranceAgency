/** The policy handoff creates temporary identifiers until an approved
 * carrier number is available. They must never appear on a certificate. */
export function finalPolicyNumber(policy: { id?: unknown; policyNumber?: unknown }) {
  const number = typeof policy.policyNumber === "string" ? policy.policyNumber.trim() : "";
  return number && number !== policy.id && !/^(?:bound-|policy\s+number\s+pending$|pending$|tbd$)/i.test(number)
    ? number : null;
}

export function requireCertificatePolicy(policy: { id?: unknown; policyNumber?: unknown; status?: unknown }) {
  if (policy.status === "CANCELLED") throw new Error("A selected policy is cancelled. Remove it before issuing a certificate.");
  if (!finalPolicyNumber(policy)) throw new Error("Confirm the final policy number in the policy handoff first.");
}
