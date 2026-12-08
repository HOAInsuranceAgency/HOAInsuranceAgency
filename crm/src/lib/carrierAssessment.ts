import { validCalendarDate } from '../../../shared/renewalPolicy';
import { LOSS_LOOKBACK_YEARS, order, type AppetiteCarrierCriteria, type AppetiteGuideCriteria, type AppetiteLoss, type AppetiteRisk } from './appetite';

export interface CarrierAssessment { reasons: string[]; missing: string[]; mismatches: string[]; status: 'MATCH' | 'REVIEW' | 'MISMATCH' }
/** Unknown facts are visible review items, never a clean loss history or a match. */
export function assessCarrier(guide: AppetiteGuideCriteria, carrier: AppetiteCarrierCriteria, risk: AppetiteRisk & { lossHistoryComplete?: boolean }): CarrierAssessment {
  const reasons: string[] = [], missing: string[] = [], mismatches: string[] = [];
  function rule(label: string, known: boolean, passes: boolean, detail: string) {
    if (!known) missing.push(label); else (passes ? reasons : mismatches).push(detail);
  }
  const states = (guide.states?.filter(Boolean).length ? guide.states : carrier.states)?.filter(Boolean) ?? [];
  if (states.length) rule('Property state', !!risk.state, states.includes(risk.state!), `State: ${risk.state || 'unknown'} · writes ${states.join(', ')}`);
  else missing.push('Carrier state appetite not configured');
  const range = (label: string, value: number | null | undefined, low: number | null | undefined, high: number | null | undefined) => {
    const [min, max] = order(low, high);
    const display = (number: number | null | undefined, fallback: string) => number == null ? fallback : number.toLocaleString('en-US', { useGrouping: label !== 'Year built' });
    if (min != null || max != null) rule(label, value != null && Number.isFinite(value), value != null && (min == null || value >= min) && (max == null || value <= max), `${label}: ${display(value, 'unknown')} · ${display(min, 'no minimum')}–${display(max, 'no maximum')}`);
  };
  range('Total insured value', risk.totalInsuredValue, guide.minValue, guide.maxValue);
  range('Year built', risk.yearBuilt, guide.minConstructionYear, guide.maxConstructionYear);
  range('Miles to coast', risk.milesToCoast, guide.minMilesToCoast, null);
  range('Rental percentage', risk.rentalPct, null, guide.maxRentalPct);
  if (guide.maxLosses != null || guide.maxLossIncurred != null) {
    if (!risk.lossHistoryComplete) missing.push('Complete five-year loss history');
    if (risk.lossHistoryComplete || (risk.lossCount != null && guide.maxLosses != null && risk.lossCount > guide.maxLosses)) range('Five-year loss count', risk.lossCount, null, guide.maxLosses);
    if (risk.lossHistoryComplete || (risk.lossIncurred != null && guide.maxLossIncurred != null && risk.lossIncurred > guide.maxLossIncurred)) range('Five-year loss incurred', risk.lossIncurred, null, guide.maxLossIncurred);
  }
  if (guide.writesCoastal === false) rule('Coastal exposure', risk.coastal != null, risk.coastal === false, risk.coastal === false ? 'Non-coastal property' : 'Coastal properties are excluded');
  const lines = guide.linesWritten?.filter(Boolean) ?? [];
  if (!lines.length) missing.push('Carrier coverage appetite not configured');
  else if (!risk.lines?.length) missing.push('Requested coverages');
  else {
    const covered = risk.lines.filter(line => lines.includes(line));
    const other = risk.lines.filter(line => !lines.includes(line));
    if (covered.length) reasons.push(`Requested coverages written: ${covered.join(', ')}`);
    else mismatches.push(`Requested coverages not listed: ${risk.lines.join(', ')}`);
    if (covered.length && other.length) missing.push(`Other requested coverages not listed in this guide: ${other.join(', ')}`);
  }
  if (risk.paperType && guide.paperType) rule('Paper type', true, risk.paperType === guide.paperType, `Paper: ${guide.paperType}`);
  return { reasons, missing, mismatches, status: mismatches.length ? 'MISMATCH' : missing.length || !reasons.length ? 'REVIEW' : 'MATCH' };
}

/** No loss-history completeness attestation exists yet, so empty records stay unknown. */
export function savedLossRisk(losses: readonly AppetiteLoss[], today: string): Pick<AppetiteRisk, 'lossCount' | 'lossIncurred'> & { lossHistoryComplete: false } {
  const cutoff = new Date(`${today}T00:00:00Z`); cutoff.setUTCFullYear(cutoff.getUTCFullYear() - LOSS_LOOKBACK_YEARS);
  const since = cutoff.toISOString().slice(0, 10);
  const dated = losses.filter(loss => validCalendarDate(loss.dateOfLoss) && loss.dateOfLoss! <= today);
  if (!dated.length) return { lossHistoryComplete: false };
  const recent = dated.filter(loss => loss.dateOfLoss! >= since);
  // Existing loss rows are not proof that all five years have been supplied.
  // Keep counts/amounts as lower bounds in the UI; do not use them to assert eligibility.
  return { lossHistoryComplete: false, lossCount: recent.length, lossIncurred: recent.reduce((sum, loss) => sum + Math.max(0, loss.amountPaid ?? 0) + Math.max(0, loss.amountReserved ?? 0), 0) };
}
