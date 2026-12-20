/** The policy handoff creates temporary identifiers until an approved
 * carrier number is available. They must never appear on a certificate. */
export function finalPolicyNumber(policy: { id?: unknown; policyNumber?: unknown }) {
  const number = typeof policy.policyNumber === "string" ? policy.policyNumber.trim() : "";
  return number && number !== policy.id && !/^(?:bound-|policy\s+number\s+pending$|pending$|tbd$)/i.test(number)
    ? number : null;
}
