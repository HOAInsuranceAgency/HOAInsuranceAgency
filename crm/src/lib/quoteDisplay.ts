import { normalizeCoverageDetails } from '../../../shared/coverageDetails';

/** Older or incomplete records must still be usable in the quote list. */
export function quoteReference(quote: { coverageDetails?: unknown }): string {
  try {
    return normalizeCoverageDetails(quote.coverageDetails).quoteReference;
  } catch {
    return '';
  }
}
