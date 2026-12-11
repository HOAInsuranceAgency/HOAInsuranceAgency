import { day, integer, MONEY_MAX, required, sum, type CommissionStatement } from './commissions';
import type { IntakeSettlement, StatementIntake } from './commissionIntake';

export interface CommissionDeposit {
  id: string; version: number; payor: string; carrierId?: string; reference: string;
  receivedOn: string; totalCents: number; evidence: string;
  status: 'AWAITING_REMITTANCE' | 'LINKED' | 'NO_EMPLOYEE_COMMISSION' | 'VOID';
  intakeId?: string; settlementId?: string; resolutionReason?: string;
  /** Confirmed noncommissionable remainder stays resolved when a linked portion is voided. */
  excludedCents?: number;
  exclusions?: {amountCents:number;reason:string;resolvedAt:string;resolvedBy:string}[];
  /** One bank receipt, with independently posted statement portions. Never duplicate its total. */
  allocations?: {intakeId:string;settlementId:string;amountCents:number;voided?:boolean}[];
  createdAt: string; createdBy: string;
}
const allocatedCents = (d: CommissionDeposit) => d.allocations
  ? sum(d.allocations.filter(a=>!a.voided).map(a=>a.amountCents)) : d.status === 'LINKED' ? d.totalCents : 0;
/** Legacy resolved deposits predate the explicit excluded amount. Freeze it before changing allocations. */
export const depositExcludedCents = (d: CommissionDeposit) => d.excludedCents ?? (d.status === 'NO_EMPLOYEE_COMMISSION' ? d.totalCents - allocatedCents(d) : 0);
export const depositRemainingCents = (d: CommissionDeposit) => d.totalCents - allocatedCents(d) - depositExcludedCents(d);
export const depositReference = (reference: string) => reference.trim().toLowerCase();
export function validateDeposit(input: Record<string, unknown>, today: string) {
  const receivedOn = day(input.receivedOn);
  if (receivedOn > today) throw new Error('Record a deposit only after it arrives.');
  if (input.confirmed !== true) throw new Error('Confirm the actual bank deposit and evidence.');
  return {
    payor: required(input.payor, 'the bank payor description', 200),
    reference: required(input.reference, 'a unique bank deposit reference', 200),
    receivedOn, totalCents: integer(input.totalCents, 1, MONEY_MAX, 'deposit amount'),
    evidence: required(input.evidence, 'bank receipt evidence', 2000),
    ...(input.carrierId ? { carrierId: required(input.carrierId, 'a carrier', 128) } : {}),
  };
}
export function statementReceiptBalance(intake: StatementIntake, settlements: IntakeSettlement[], recordedCents?: number) {
  return intake.totalCents === undefined ? undefined : intake.totalCents - (recordedCents ?? sum(settlements.filter(s => s.intakeId === intake.id && s.status !== 'VOID').map(s => s.totalCents)));
}
/** Suggestions never establish a match, actual receipt or employee eligibility. */
export function depositSuggestions(deposit: CommissionDeposit, intakes: StatementIntake[], settlements: IntakeSettlement[], receiptTotals?: Record<string,number>) {
  return intakes.filter(s => s.status === 'OPEN' && (!deposit.carrierId || s.carrierId === deposit.carrierId))
    .map(intake => ({ intake, balance: statementReceiptBalance(intake, settlements, receiptTotals?.[intake.id]) }))
    .filter(x => x.balance !== undefined && x.balance > 0)
    .map(x => ({ ...x, exact: x.balance === depositRemainingCents(deposit), reason: (deposit.carrierId ? 'Same carrier; ' : 'Carrier must be confirmed; ') + (x.balance === depositRemainingCents(deposit) ? 'amount matches unpaid statement balance' : 'review the remittance allocation') }))
    .sort((a,b) => Number(b.exact) - Number(a.exact) || a.intake.documentReceivedOn.localeCompare(b.intake.documentReceivedOn) || a.intake.id.localeCompare(b.intake.id));
}
/** Unclassified received money participates in the existing cutoff reconciliation guard. */
export function depositPayrollStatements(deposits: CommissionDeposit[]): CommissionStatement[] {
  return deposits.filter(d => d.status === 'AWAITING_REMITTANCE').map(d => ({
    id: 'deposit:' + d.id, version: d.version, carrierId: d.carrierId ?? '',
    reference: 'unmatched deposit ' + d.reference + ' (awaiting remittance)', source: '',
    receivedOn: d.receivedOn, settlementRef: d.reference, settlementType: 'DEPOSIT',
    totalCents: depositRemainingCents(d), lines: [], status: 'DRAFT',
  }));
}
