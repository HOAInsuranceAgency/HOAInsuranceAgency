import type { Policy } from "./client";

/** Select the rows this ACORD 25 mapping can represent without omitting a policy. */
export function acord25CoverageRows(policies: Policy[]) {
  const rowFor = (needle: string) =>
    policies.find((p) =>
      (p.lines ?? []).some((line) => line?.toLowerCase().includes(needle))
    );
  const gl = rowFor("general liability");
  const umbrella = rowFor("umbrella");
  const wc = rowFor("workers");
  const otherPolicies = policies.filter((p) => p !== gl && p !== umbrella && p !== wc);
  if (otherPolicies.length > 1) {
    throw new Error(
      "These selected policies need more than one OTHER row on ACORD 25. " +
      "Choose one OTHER policy per certificate and issue separate certificates for the remaining policies."
    );
  }
  return { gl, umbrella, wc, other: otherPolicies[0] };
}
