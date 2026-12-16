import { normalizePassThroughCharges } from '../../../shared/passThroughCharges';
import { normalizeCoverageDetails } from '../../../shared/coverageDetails';

/** Older or incomplete records must still be usable in the quote list. */
export function quoteReference(quote: { coverageDetails?: unknown }): string {
  try {
    return normalizeCoverageDetails(quote.coverageDetails).quoteReference;
  } catch {
    return '';
  }
}

/** Keep unreadable stored values distinct from genuinely empty fields. Never
 * let a partial editor replace the original quote terms or fees with blanks. */
export function readStoredTerms(source?: { coverageDetails?: unknown; passThroughCharges?: unknown } | null) {
  try {
    const coverageDetails = normalizeCoverageDetails(source?.coverageDetails);
    const charges = normalizePassThroughCharges(source?.passThroughCharges);
    return { ok: true, coverageDetails, charges } as const;
  } catch {
    return { ok: false, message: 'The saved coverage or fees could not be read. Check the original document and contact an administrator before continuing.' } as const;
  }
}
