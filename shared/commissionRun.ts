import type { CommissionPolicy } from './commissions';
import type { IntakeRow, IntakeSettlement, StatementIntake } from './commissionIntake';
import type { CommissionDeposit } from './commissionDeposits';
import type { PayrollCycle, PayrollWorkspace } from './commissionPayroll';

export interface RunHold {
  kind: 'settlement' | 'deposit'; id: string; sourceVersion: number;
  reference: string; receivedOn: string; amountCents: number; reason: string;
  heldAt: string; heldBy: string;
}
export interface CommissionRunState {
  id: string; version: number; holds: RunHold[];
}
export interface RunSource {
  intake: StatementIntake; rows: (IntakeRow & {suggestedPolicyId?: string; suggestedNote?: string})[]; settlements: IntakeSettlement[];
}
export interface RunCalculation {
  policyId: string; policyNumber: string; accountName: string; reference: string;
  receivedOn: string; producerId: string; producerName: string;
  agencyCents: number; producerBps: number; shareBps?: number; amountCents: number;
}
export interface CommissionRunPreview {
  token: string; cycleId: string; totalCents: number; agencyCents: number;
  employees: { id: string; name: string; amountCents: number }[];
  calculations: RunCalculation[];
  issues: { message: string; intakeId?: string; settlementId?: string; depositId?: string }[];
  held: RunHold[]; pendingCount: number;
}
export interface PayrollEvent {
  id: string; version: number; cycleId: string; revision: number; reportHash: string;
  kind: 'SUBMISSION' | 'PAYMENT'; occurredOn: string; reference: string;
  amountCents: number; batchId?: string; recordedAt: string; recordedBy: string;
}
export interface CommissionRunWorkspace {
  payroll: PayrollWorkspace; sources: RunSource[]; deposits: CommissionDeposit[];
  runState?: CommissionRunState; preview?: CommissionRunPreview; events: PayrollEvent[];
  groups: {key:string;carrierId:string;token:string;rows:{intakeId:string;rowId:string}[]}[];
}

/** Exact carrier + source number + policy term: an alias never crosses carriers or terms. */
export const rowDecisionKey = (carrierId: string, row: Pick<IntakeRow, 'policyNumber' | 'effectiveDate'>) =>
  JSON.stringify([carrierId, row.policyNumber.trim().toUpperCase(), row.effectiveDate]);
export const policyFactKey = (policy: CommissionPolicy) =>
  JSON.stringify([policy.id, policy.carrierId, policy.effectiveDate, policy.expirationDate, policy.producerId, policy.producerBps,policy.agreement,policy.planVersion,policy.assignment,policy.eligibility,policy.accountClassification,policy.transaction]);

export function changedRunAmounts(previous: CommissionRunPreview, next: CommissionRunPreview) {
  const ids = new Set([...previous.employees, ...next.employees].map(e => e.id));
  return [...ids].map(id => ({ id, name: next.employees.find(e => e.id === id)?.name ?? previous.employees.find(e => e.id === id)!.name,
    before: previous.employees.find(e => e.id === id)?.amountCents ?? 0,
    after: next.employees.find(e => e.id === id)?.amountCents ?? 0,
  })).filter(e => e.before !== e.after);
}

export function currentRun(cycles: PayrollCycle[], selected?: string) {
  if (selected) return cycles.find(c => c.id === selected && c.status !== 'CANCELLED');
  const open = cycles.filter(c => c.status === 'OPEN');
  return open.length === 1 ? open[0] : undefined;
}
