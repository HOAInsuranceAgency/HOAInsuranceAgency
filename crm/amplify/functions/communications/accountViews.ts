import { parseSavedAccountViews, type SavedAccountView } from '../../../../shared/accountViews';
import { get, put, row, commit } from './store';

export async function accountViewsOperation(operation: string, input: Record<string,unknown>, actor: string, role: string, admin: boolean) {
  if (!['LEAD','CLIENT'].includes(String(input.stage))) throw new Error('Choose leads or clients.');
  const stage = input.stage as 'LEAD' | 'CLIENT';
  // Caller identity and verified role are server supplied, never read from input.
  const key = `account-views:${actor}:${role}:${stage}`;
  const previous = await get<{views:SavedAccountView[]}>(key);
  if (operation === 'accountViews') return {views:parseSavedAccountViews(previous?.data.views ?? [],stage,admin),version:previous?.version ?? 0};
  if (operation !== 'saveAccountViews') throw new Error('Unknown view action.');
  if (!Number.isInteger(input.version) || input.version !== (previous?.version ?? 0)) throw new Error('Your saved views changed on another device. Refresh before saving.');
  const views = parseSavedAccountViews(input.views,stage,admin);
  const next = row('ACCOUNT_VIEWS',key,{views},{previous});
  await commit([put(next,previous)]);
  return {views,version:next.version};
}
