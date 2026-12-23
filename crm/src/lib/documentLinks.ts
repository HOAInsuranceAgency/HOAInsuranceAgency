/**
 * Document → policy/quote links, as pure helpers.
 *
 * A document BELONGS to its account (entityType/entityId stay the storage
 * and query root); a link is one extra fact — "this paper is about that
 * policy/quote" — carried as nullable ids the same way invoices and loans
 * anchor. One string key ("policy:<id>" / "quote:<id>" / "") moves through
 * the select, the URL, and the update payload, so the three can never
 * disagree about what a link is.
 */

import { quoteReference } from "./quoteDisplay";

export interface DocLink {
  policyId?: string | null;
  quoteId?: string | null;
  policyIds?: (string | null)[] | null;
  quoteIds?: (string | null)[] | null;
}

/** The select/URL key for a document's current link. Policy wins after a
 * bind rollover leaves both ids set — the policy speaks for the anchor. */
export function linkKeyOf(d: DocLink): string {
  if (d.policyId) return `policy:${d.policyId}`;
  if (d.quoteId) return `quote:${d.quoteId}`;
  return "";
}

/**
 * The update payload for a chosen key. Both sides are explicit — null, not
 * undefined — so re-linking CLEARS the side it leaves: a document moved
 * from a quote to a policy must not keep pointing at both.
 */
export function linkFields(key: string): { policyId: string | null; quoteId: string | null } {
  const [kind, id] = key.split(":", 2);
  return {
    policyId: kind === "policy" && id ? id : null,
    quoteId: kind === "quote" && id ? id : null,
  };
}

/** "" matches everything; a link key matches its own documents only. */
export function matchesLink(d: DocLink, key: string): boolean {
  if (!key) return true;
  const [kind, id] = key.split(":", 2);
  if (kind === "policy" && id && d.policyIds?.includes(id)) return true;
  if (kind === "quote" && id && d.quoteIds?.includes(id)) return true;
  return linkKeyOf(d) === key;
}

/** The same identity rule the invoice anchor picker uses. */
export function policyLinkLabel(p: {
  policyNumber?: string | null;
  lines?: (string | null)[] | null;
  effectiveDate?: string | null;
}): string {
  const name =
    p.policyNumber?.trim() ||
    (p.lines ?? []).filter(Boolean).join(", ") ||
    "Policy";
  return p.effectiveDate ? `${name} (${p.effectiveDate})` : name;
}

/** Alternatives frequently share the same lines and term on a single source document. */
export function quoteLinkLabel(q: {
  coverageDetails?: unknown;
  premium?: number | null;
  lines?: (string | null)[] | null;
  effectiveDate?: string | null;
}): string {
  const name = `Quote — ${(q.lines ?? []).filter(Boolean).join(", ") || "coverage"}`;
  const reference = quoteReference(q);
  const premium = q.premium != null && Number.isFinite(q.premium)
    ? q.premium.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: Number.isInteger(q.premium) ? 0 : 2 })
    : "";
  return [q.effectiveDate ? name + " (" + q.effectiveDate + ")" : name, reference, premium].filter(Boolean).join(" · ");
}
