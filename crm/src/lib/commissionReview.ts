import {ownerWrittenReason as ownerReason, type IntakeRow} from '../../../shared/commissionIntake';
import { transactionReferences } from '../../../shared/commissionSource';
export const ownerChoice = 'OWNER_ONLY';

export function eligibilityChoice(status:string, note:string) {
  return status === 'INELIGIBLE' && note.startsWith(ownerReason) ? ownerChoice : status;
}

// Preserve the existing receipt-only contract. This decision never reassigns the policy.
export function chooseEligibility(choice:string, note:string) {
  const existing = note.startsWith(ownerReason) ? note.slice(ownerReason.length).trimStart() : note;
  return {
    reviewStatus: (choice === ownerChoice ? 'INELIGIBLE' : choice) as IntakeRow['reviewStatus'],
    note: choice === ownerChoice ? [ownerReason,existing].filter(Boolean).join(' ') : existing,
  };
}
export const paymentOptions = [
  'Check deposit transaction ID included',
  'ACH credit verified against bank activity',
  'Wire transfer confirmed',
  'Commission retained per settlement record',
] as const;

export function paymentEvidenceType(value: string) {
  return paymentOptions.find(option => value === option || value.startsWith(option + ' ')) ?? (value ? 'other' : '');
}

export function changePaymentEvidence(value: string, next: string) {
  const previous = paymentEvidenceType(value);
  const details = previous && previous !== 'other' ? value.slice(previous.length).trimStart() : value;
  return [next === 'other' ? '' : next, details].filter(Boolean).join(' ');
}

export function repeatedReferences(rows: IntakeRow[]) {
  const seen = new Map<string,number>();
  for (const row of rows) {
    if (row.deleted || row.summaryLabel) continue;
    for (const value of transactionReferences(row)) {
      const key = value.toLowerCase();
      if (key) seen.set(key,(seen.get(key) ?? 0)+1);
    }
  }
  return [...seen].filter(([,count])=>count>1);
}
