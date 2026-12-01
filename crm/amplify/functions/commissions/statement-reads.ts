import type { IntakeSettlement, StatementIntake } from '../../../../shared/commissionIntake';
import { STATEMENT_INDEX_STATE, intakeSettlementsKind } from './statement-index';
import * as store from './store';
export async function requireStatementIndexes() {
  if (await store.get('INDEX_STATE', STATEMENT_INDEX_STATE)) return;
  const existing = await Promise.all(['STATEMENT_INTAKE', 'INTAKE_SETTLEMENT'].map(kind => store.page(kind, undefined, 1)));
  if (existing.some(p => p.items.length)) throw new Error('Statement history lookup upgrade is required. Ask the administrator to finish the commission statement backfill before continuing. No financial records were changed.');
}
async function referenced<T>(index: string, kind: string): Promise<T[]> {
  const refs = await store.list<{id:string}>(index);
  const rows = await store.getMany<T>(refs.map(r => ({kind, id:r.id})));
  if (rows.length !== refs.length) throw new Error('Statement lookup records are incomplete. Refresh before proceeding.');
  return rows;
}
export async function intakeSettlements(id: string) {
  await requireStatementIndexes();
  const rows = await referenced<IntakeSettlement>(intakeSettlementsKind(id), 'INTAKE_SETTLEMENT');
  if (rows.some(s => s.intakeId !== id)) throw new Error('Statement settlement references require repair.');
  return rows;
}

/** Bound partition queries while allowing independent statements to load together. */
export async function mapStatementReads<T, R>(items: T[], read: (item: T) => Promise<R>): Promise<R[]> {
  const result: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({length: Math.min(5, items.length)}, async () => {
    while (next < items.length) {
      const index = next++;
      result[index] = await read(items[index]);
    }
  }));
  return result;
}

/** Hydrate authoritative settlements in batches, not one BatchGet per statement. */
export async function intakeSettlementGroups(ids: string[], indexesVerified = false) {
  if (!indexesVerified) await requireStatementIndexes();
  const unique = [...new Set(ids)];
  const refs = await mapStatementReads(unique, id => store.list<{id:string}>(intakeSettlementsKind(id)));
  const keys = [...new Set(refs.flatMap(rows => rows.map(row => row.id)))];
  const rows: IntakeSettlement[] = [];
  for (let i = 0; i < keys.length; i += 5000) rows.push(...await store.getMany<IntakeSettlement>(keys.slice(i,i+5000).map(id => ({kind:'INTAKE_SETTLEMENT',id}))));
  const byId = new Map(rows.map(row => [row.id,row]));
  if (keys.some(id => !byId.has(id))) throw new Error('Statement lookup records are incomplete. Refresh before proceeding.');
  return new Map(unique.map((id,index) => [id,refs[index].map(ref => {
    const row = byId.get(ref.id)!;
    if (row.intakeId !== id) throw new Error('Statement settlement references require repair.');
    return row;
  })]));
}
export async function activeSettlementWork(indexesVerified = false) {
  if (!indexesVerified) await requireStatementIndexes();
  return (await referenced<IntakeSettlement>('INTAKE_SETTLEMENT_ACTIVE', 'INTAKE_SETTLEMENT')).filter(s => ['RECORDED','POSTING'].includes(s.status));
}
export async function activeIntakeWork(indexesVerified = false) {
  if (!indexesVerified) await requireStatementIndexes();
  return (await referenced<StatementIntake>('INTAKE_ACTIVE', 'STATEMENT_INTAKE')).filter(s => s.status === 'OPEN' && (!s.rowCount || s.completedRows !== s.rowCount));
}
export async function statementSourceLinks(ids: string[]) {
  const unique = [...new Set(ids)];
  const result: {id:string;intakeId:string}[] = [];
  for (let i=0;i<unique.length;i+=5000) result.push(...await store.getMany<{id:string;intakeId:string}>(unique.slice(i,i+5000).map(id => ({kind:'INTAKE_STATEMENT_LINK',id}))));
  return result;
}
