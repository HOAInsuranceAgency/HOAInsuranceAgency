import { normalizeCoverageDetails } from '../../../shared/coverageDetails';
import { normalizePassThroughCharges } from '../../../shared/passThroughCharges';

/** Older or incomplete records must still be usable in the quote list. */
export function quoteReference(quote: { coverageDetails?: unknown }): string {
  try {
    return normalizeCoverageDetails(quote.coverageDetails).quoteReference;
  } catch {
    return '';
  }
}

/** Invalid saved terms must not become an editable draft with blank values. */
export function readStoredTerms(source?: { coverageDetails?: unknown; passThroughCharges?: unknown } | null) {
  try {
    const coverageDetails = normalizeCoverageDetails(source?.coverageDetails);
    const charges = normalizePassThroughCharges(source?.passThroughCharges);
    return { ok: true, coverageDetails, charges } as const;
  } catch {
    return { ok: false, message: 'The saved coverage or fees could not be read. Check the original document and contact an administrator before continuing.' } as const;
  }
}
