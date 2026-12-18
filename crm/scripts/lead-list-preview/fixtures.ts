import { agencyDay } from '../../../shared/agencyTime';
import { addCalendarDays } from '../../../shared/renewalPolicy';
import { emptyCommercialPlan, parseEstimate } from '../../../shared/quotePackages';
import { emptyLeadSnooze, validateLeadSnooze } from '../../../shared/leadSnooze';
import { leadProgressRequiresFollowUp, parseLeadProgress } from '../../../shared/leadProgress';
import { parseSavedAccountViews } from '../../../shared/accountViews';
import { formatUsdDollars } from '../../../shared/money';
import type { Account, Contact } from '../../src/lib/client';
import type { LeadWorkflow } from '../../../shared/leadWorkflow';
import type { CommercialEntry } from '../../src/lib/commercial';
export type { Account, Contact, Policy, Quote } from '../../src/lib/client';

export const scenario = new URLSearchParams(location.search).get('scenario') ?? 'admin';
export const useIsAdmin = () => scenario === 'admin';
export const fmtMoney = formatUsdDollars;
export const fmtNum = (n: number) => n.toLocaleString('en-US');
export const fmtDate = (date: string) => new Date(date.slice(0, 10) + 'T12:00:00').toLocaleDateString('en-US');
export const friendlyError = (error: unknown) => error instanceof Error ? error.message : 'Could not complete this local example.';
const today = agencyDay(new Date());
const copy = <T,>(value: T): T => structuredClone(value);
export const accounts = [
  { id: 'maple', source: 'website-condo-review', leadSource: 'ORGANIC_WEBSITE', name: 'Maple Grove Condominium (fictional)', city: 'Worcester', state: 'MA', unitCount: 84, totalInsuredValue: 24000000, currentPolicyExpiration: addCalendarDays(today, 55) },
  { id: 'willow', source: 'website-quote', leadSource: 'ORGANIC_WEBSITE', name: 'Willow Court Condominium (fictional)', city: 'Boston', state: 'MA', unitCount: 32, totalInsuredValue: 6850000, currentPolicyExpiration: addCalendarDays(today, 80) },
  { id: 'cedar', source: 'website-contact', leadSource: 'GOOGLE_AD_WEBSITE', name: 'Cedar Landing Association (fictional)', city: 'Providence', state: 'RI', unitCount: 120, totalInsuredValue: 31000000, currentPolicyExpiration: addCalendarDays(today, 22) },
  { id: 'harbor', name: 'Harbor Point Association (fictional)', city: 'New Haven', state: 'CT', unitCount: 60, totalInsuredValue: 17000000, currentPolicyExpiration: addCalendarDays(today, 110) },
  { id: 'pine', source: 'website-condo-review', leadSource: 'GOOGLE_AD_WEBSITE', name: 'Pine Ridge Condominium (fictional)', city: 'Portland', state: 'ME', unitCount: 18, totalInsuredValue: 4200000, currentPolicyExpiration: null },
  { id: 'oak', source: 'website-blog', leadSource: 'ORGANIC_WEBSITE', name: 'Oak Terrace Association (fictional)', city: 'Lowell', state: 'MA', unitCount: 45, totalInsuredValue: 12000000, currentPolicyExpiration: addCalendarDays(today, 14) },
].map(a => ({ ...a, stage: 'LEAD', type: 'ASSOCIATION', createdAt: today + 'T12:00:00Z', updatedAt: today + 'T12:00:00Z', address: '125 Sample Drive', zip: '01608', county: 'Sample County', notes: 'Fictional local review record.' })) as Account[];
const contacts = accounts.map((a, i) => ({ id: `contact-${a.id}`, accountId: a.id, name: ['Jordan Ellis', 'Riley Chen', 'Sam Rivera', 'Morgan Lee', 'Taylor Clark', 'Casey Kim'][i] + ' (fictional)', email: `${a.id}@example.invalid`, phone: '(617) 555-0100', isPrimary: true })) as Contact[];
const entries: Record<string, CommercialEntry> = Object.fromEntries(accounts.map((a, i) => [a.id, {
  accountId: a.id, plan: emptyCommercialPlan(a.id), salespersonId: i % 2 ? 'rep-jamie' : 'rep-alex', workflowVersion: 1, disposition: 'ACTIVE',
  leadProgress: ['NEW', 'CONTACTED', 'QUOTED', 'SUBMITTED', 'ZOMBIE', 'FOLLOW_UP'][i] as LeadWorkflow['leadProgress'],
  snooze: { ...emptyLeadSnooze(a.id), ...(i === 3 ? { followUpOn: addCalendarDays(today, 10) } : i === 5 ? { followUpOn: today } : {}) },
}]));
const team = [{userId:'rep-alex',name:'Alex Sales (fictional)'},{userId:'rep-jamie',name:'Jamie Sales (fictional)'}].map(t => ({...t, salesperson:true,enabled:true,available:true}));
const permitted = (id: string) => useIsAdmin() || scenario === 'read-only' || entries[id]?.salespersonId === 'rep-alex';
const model = <T extends { id: string; accountId?: string }>(rows: T[], account = false) => ({
  list: async () => ({ data: copy(rows.filter(r => permitted(account ? r.id : r.accountId ?? ''))) }),
  get: async ({id}: {id:string}) => ({data: copy(rows.find(r => r.id === id && permitted(account ? r.id : r.accountId ?? '')) ?? null)}),
  update: async (input: Partial<T> & {id:string}) => {
    if (scenario === 'read-only' || !permitted(input.id)) throw new Error('This account is read-only.');
    const row = rows.find(r => r.id === input.id); if (!row) throw new Error('Account unavailable.');
    Object.assign(row, input); return {data:copy(row)};
  },
});
export const client = { models: { Account:model(accounts,true), Contact:model(contacts), Policy:model([]), Quote:model([]) } };
const viewKey = (stage: unknown) => `hoa-list-review:private:${scenario}:${stage}`;
export async function communicationRequest(operation: string, input: Record<string, unknown> = {}) {
  if (operation === 'accountViews' || operation === 'saveAccountViews') {
    if (scenario === 'saved-error') throw new Error('Example: your saved views could not be loaded.');
    const key = viewKey(input.stage), stored = JSON.parse(localStorage.getItem(key) ?? '{"views":[],"version":0}');
    if (operation === 'accountViews') return stored;
    if (input.version !== stored.version) throw new Error('Your saved views changed on another device. Refresh before saving.');
    const next = {views:parseSavedAccountViews(input.views, input.stage as 'LEAD'|'CLIENT', useIsAdmin()), version:stored.version+1};
    localStorage.setItem(key, JSON.stringify(next)); return copy(next);
  }
  if (operation === 'team') return {team:copy(team)};
  if (operation === 'commercialTable') return {items:(input.accountIds as string[]).filter(permitted).map(id => copy(entries[id]))};
  const id = String(input.accountId), entry = entries[id];
  if (!entry || !permitted(id)) throw new Error('This local record is unavailable.');
  if (operation === 'accountPermissions') return {assigned:scenario!=='read-only',level:scenario==='read-only'?'READ':'OWN',edit:scenario!=='read-only',collaborate:false,send:false,invoice:false,bind:false};
  const workflow = () => ({accountId:id,name:accounts.find(a=>a.id===id)!.name,salespersonId:entry.salespersonId,leadProgress:entry.leadProgress,disposition:entry.disposition,version:entry.workflowVersion,updatedAt:new Date().toISOString()});
  if (operation === 'leadProgress') return copy({workflow:workflow(),snooze:entry.snooze});
  if (scenario === 'read-only') throw new Error('This account is read-only.');
  if (operation === 'saveLeadProgress') {
    const progress = parseLeadProgress(input.leadProgress);
    if (progress === 'BOUND') throw new Error('Use the binding workflow to mark a lead Bound.');
    if (input.version !== entry.workflowVersion) throw new Error('Refresh before saving.');
    if (leadProgressRequiresFollowUp(progress)) {
      if (!input.followUpOn || input.snoozeVersion !== entry.snooze!.version) throw new Error('Choose a current follow-up date.');
      entry.snooze = {...entry.snooze!,...validateLeadSnooze(input.followUpOn,'',today),version:entry.snooze!.version+1};
    }
    entry.leadProgress=progress; entry.workflowVersion!++;
    return copy({workflow:workflow(),snooze:entry.snooze});
  }
  if (operation === 'saveLeadSnooze') {
    if (input.version !== entry.snooze!.version) throw new Error('Refresh before saving.');
    if (!input.followUpOn && leadProgressRequiresFollowUp(entry.leadProgress)) throw new Error('Change the lead status before clearing its required follow-up.');
    entry.snooze={...entry.snooze!,...validateLeadSnooze(input.followUpOn,input.note,today),version:entry.snooze!.version+1};
    return copy({snooze:entry.snooze});
  }
  if (operation === 'setResponsibilities') {
    if (!useIsAdmin() || input.version !== entry.workflowVersion) throw new Error('Refresh before changing the salesperson.');
    entry.salespersonId=String(input.salespersonId);entry.workflowVersion!++;return copy({workflow:workflow()});
  }
  if (operation === 'saveCommercial' && input.action === 'ESTIMATE') {
    if (input.version !== entry.plan.version) throw new Error('Refresh before saving the estimate.');
    entry.plan={...entry.plan,estimatedCents:parseEstimate(String(input.amount ?? '')),version:entry.plan.version+1};
    return copy({plan:entry.plan});
  }
  throw new Error('This focused preview does not implement '+operation);
}
