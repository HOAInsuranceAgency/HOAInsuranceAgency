import { brokerFeeCents } from './brokerFees';

export interface PackageFeeReceipt {
  id: string; kind: 'RECEIPT' | 'REFUND'; amountCents: number; receivedOn: string;
  reference: string; documentId: string; actor: string; recordedAt: string;
}
/** One fee for a coverage package, independent of the carrier premiums. */
export interface PackageBrokerFee {
  id: string; kind: 'PACKAGE_FEE'; accountId: string; version: number;
  name: string; quoteIds: string[]; policyIds: string[]; amountCents: number;
  effectiveDate: string; collectionMethod: 'DIRECT' | 'IPFS' | 'HOA_FINANCE';
  financingReference: string; documentId: string; sourceReference: string;
  coverageConfirmed: boolean; receipts: PackageFeeReceipt[];
  bookedAt?: string; boundQuoteIds?: string[];
  policyCostCents?: number;
  policyCostBasis?: 'RECORDED_COVERAGE' | 'AGREEMENT';
  createdAt: string; updatedAt: string; updatedBy: string;
}
export interface PackageFeeSource { id: string; accountId: string; brokerFee?: number | null; status?: string | null; quoteId?: string | null }
export type PackageFeeView = PackageBrokerFee & { booked: boolean; collectedCents: number; refundedCents: number };
export function packageFeeBooked(fee: PackageBrokerFee, quotes: readonly PackageFeeSource[]) {
  return !!fee.bookedAt || fee.receipts.length > 0 || fee.coverageConfirmed || fee.policyIds.length > 0 || fee.quoteIds.length > 0 && fee.quoteIds.every(id => quotes.some(q => q.id === id && q.status === 'BOUND'));
}
export function packageFeeView(fee: PackageBrokerFee, quotes: readonly PackageFeeSource[]): PackageFeeView {
  const collectedCents = fee.receipts.filter(r => r.kind === 'RECEIPT').reduce((n,r) => n + r.amountCents,0);
  const refundedCents = fee.receipts.filter(r => r.kind === 'REFUND').reduce((n,r) => n + r.amountCents,0);
  if (![collectedCents,refundedCents].every(Number.isSafeInteger) || refundedCents > collectedCents || collectedCents > fee.amountCents) throw new Error('Package fee receipts need reconciliation.');
  return { ...fee, booked: packageFeeBooked(fee,quotes), collectedCents, refundedCents };
}
export function packageFeeReport(fee: PackageFeeView) {
  return { id: fee.id, accountId: fee.accountId, brokerFee: fee.amountCents / 100,
    brokerFeeCollected: fee.collectedCents / 100, brokerFeeRefunded: fee.refundedCents / 100,
    status: 'ACTIVE', effectiveDate: fee.effectiveDate, packageFee: true as const, premium: 0, commissionPct: 0 };
}
const day = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;
export function packageFeeDate(value: unknown): string {
  if (!day(value)) throw new Error('Enter a valid date.');
  return value;
}
export function packageFeeAmount(value: unknown) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) throw new Error('Enter a positive fee in cents.');
  brokerFeeCents(value / 100);
  return value;
}
export function assertPackageSources(accountId: string, sources: readonly PackageFeeSource[]) {
  if (!sources.length || sources.length > 25 || sources.some(s => s.accountId !== accountId)) throw new Error('Select up to 25 coverage records belonging to this account.');
  if (sources.some(s => brokerFeeCents(s.brokerFee) > 0)) throw new Error('A selected policy or quote already includes an HOA broker fee. Reconcile it before adding a package fee.');
}
