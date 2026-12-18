import { createHash } from 'node:crypto';
import { transactionReferences } from '../../../../shared/commissionSource';
import type { IntakeRow } from '../../../../shared/commissionIntake';
import * as store from './store';

export const settlementRefKey = (carrierId: string, reference: string) =>
  createHash('sha256').update(carrierId + '|' + reference.toLowerCase()).digest('hex');

export function transactionKeys(carrierId: string, row: IntakeRow) {
  return transactionReferences(row).map(reference => settlementRefKey(carrierId, reference));
}

// Check individual and grouped edits against the same original transaction claims.
// The final posting transaction independently enforces exclusivity under concurrency.
export async function checkReviewedReferences(carrierId: string, rows: IntakeRow[]) {
  if (!rows.length) return;
  const keys = rows.flatMap(row => transactionReferences(row).map(reference => ({
    row, reference, id: settlementRefKey(carrierId, reference),
  })));
  const uniqueKeys = [...new Set(keys.map(k=>k.id))];
  const [claims, legacy] = await Promise.all([
    store.getMany<{id:string; intakeId:string; rowId:string}>(uniqueKeys.map(id=>({kind:'INTAKE_TRANSACTION', id}))),
    store.getMany<{id:string}>(uniqueKeys.map(id=>({kind:'CARRIER_TRANSACTION', id}))),
  ]);
  const seen = new Set<string>();
  for (const {id, row, reference} of keys) {
    if (seen.has(id) || legacy.some(c => c.id === id) ||
        claims.some(c => c.id === id && (c.intakeId !== row.intakeId || c.rowId !== row.id))) {
      throw new Error('Transaction reference “'+reference+'” for '+row.policyNumber+' is already linked to another receipt for this carrier. Check the original statement before correcting it.');
    }
    seen.add(id);
  }
}
