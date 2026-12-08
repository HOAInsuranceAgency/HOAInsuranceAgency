import { agencyDay } from '../../../shared/agencyTime';
import { parseLeadProgress, leadProgressRequiresFollowUp } from '../../../shared/leadProgress';
import { emptyLeadSnooze, validateLeadSnooze } from '../../../shared/leadSnooze';
import type { LeadWorkflow } from '../../../shared/leadWorkflow';
import { formatUsdDollars } from '../../../shared/money';
export type { Account } from '../../src/lib/client';
export const scenario = new URLSearchParams(location.search).get('scenario') || 'editable';
export const account = { id: 'maple-grove-review', name: 'Maple Grove Condominium Association (fictional)', stage: 'LEAD' as const, city: 'Worcester', state: 'MA', unitCount: 84, totalInsuredValue: 24000000, currentPolicyExpiration: '2027-02-01' };
let workflow: LeadWorkflow = { accountId: account.id, name: account.name, salespersonId: 'sample-rep', disposition: 'ACTIVE', version: 1, updatedAt: new Date().toISOString(), leadProgress: 'NEW' };
let snooze = emptyLeadSnooze(account.id);
export const fmtMoney = formatUsdDollars;
export const fmtDate = (date: string) => new Date(date.slice(0, 10) + 'T12:00:00').toLocaleDateString('en-US');
export const friendlyError = (error: unknown) => error instanceof Error ? error.message : 'Could not complete this local example.';
export async function communicationRequest(operation: string, input: Record<string, unknown>) {
  if (input.accountId !== account.id) throw new Error('This preview contains only the fictional Maple Grove record.');
  if (operation === 'accountPermissions') return { assigned: scenario !== 'read-only', level: scenario === 'read-only' ? 'READ' : 'OWN', edit: scenario !== 'read-only', collaborate: false, send: false, invoice: false, bind: false };
  if (operation === 'leadProgress') {
    if (scenario === 'read-error') throw new Error('Example: lead status could not be loaded.');
    return structuredClone({ workflow, snooze });
  }
  if (operation === 'saveLeadProgress') {
    if (scenario === 'read-only') throw new Error('This record is read-only.');
    const value = parseLeadProgress(input.leadProgress);
    if (value === 'BOUND') throw new Error('Use the existing binding workflow to mark a lead Bound.');
    if (input.version !== workflow.version) throw new Error('Refresh before saving.');
    if (leadProgressRequiresFollowUp(value)) {
      if (!input.followUpOn || input.snoozeVersion !== snooze.version) throw new Error('Choose a current follow-up date.');
      snooze = { ...snooze, ...validateLeadSnooze(input.followUpOn, '', agencyDay(new Date())), version: snooze.version + 1 };
    }
    workflow = { ...workflow, leadProgress: value, version: workflow.version + 1, updatedAt: new Date().toISOString() };
    return structuredClone({ workflow, snooze });
  }
  throw new Error('This focused preview does not implement ' + operation);
}
