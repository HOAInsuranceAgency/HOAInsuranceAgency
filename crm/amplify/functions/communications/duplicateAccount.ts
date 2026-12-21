import { attributes, blank, keys } from '../../../../shared/duplicates/model';
import { normalizedFein } from '../../../../shared/duplicateRules';
const string = (v: unknown) => (v == null ? '' : String(v));
/** Normalize nullable DynamoDB fields identically for index seeds, candidate reads and saves. */
export function fromRecord(value: Record<string, unknown>) {
  const a = blank();
  for (const k of keys) a[k] = string(value[k]);
  a.id = string(value.id);
  a.stage = value.stage === 'CLIENT' ? 'CLIENT' : 'LEAD';
  a.type = value.type === 'PERSONAL' || value.type === 'COMMERCIAL_OTHER' ? value.type : 'ASSOCIATION';
  a.createdAt = string(value.createdAt);
  a.updatedAt = string(value.updatedAt);
  a.version = Date.parse(a.updatedAt) || 1;
  a.source = string(value.source || value.leadSource || 'CRM');
  a.fein = normalizedFein(a.fein) ?? a.fein;
  a.attributes = Object.fromEntries(attributes.filter((k) => value[k] != null).map((k) => [k, value[k]]));
  return a;
}
