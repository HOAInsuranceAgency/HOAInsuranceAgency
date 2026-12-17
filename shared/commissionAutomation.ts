import type { CarrierAliases, CarrierCommissionTerms } from './commissions';
import type { CarrierImportTemplate } from './commissionIntake';

type Carrier = Pick<CarrierCommissionTerms,'id'|'name'>;
export const nameKey = (value: string) => value.normalize('NFKC').toUpperCase()
  .replace(/[^\p{L}\p{N}]+/gu,' ').trim();

export function checkedAliases(input: unknown): string[] {
  if (!Array.isArray(input) || input.length > 30) throw new Error('Save up to 30 alternate names per carrier.');
  const names = input.map(value => {
    if (typeof value !== 'string' || value.length>100 || /[\r\n]/.test(value) ||
        nameKey(value).length<3 || !/\p{L}/u.test(value) ||
        /^(?:ACH|WIRE|PAYMENT|CHECK|DEPOSIT|INSURANCE|COMMISSION|STATEMENT|PREMIUM|TRANSFER)$/.test(nameKey(value)))
      throw new Error('Use a distinctive name or bank description of 3 to 100 characters.');
    return value.trim();
  });
  if (new Set(names.map(nameKey)).size !== names.length) throw new Error('Remove duplicate alternate names.');
  return names;
}

// Match entire phrases. Two possible carriers always require a choice, even
// when one came from a saved bank descriptor and the other from the file name.
export function carrierCandidates(value: string, carriers: readonly Carrier[], aliases: readonly CarrierAliases[] = []) {
  const text = ' '+nameKey(value)+' ';
  if (!text.trim()) return [];
  return carriers.filter(carrier => {
    const name = nameKey(carrier.name);
    const names = [name, ...(aliases.find(a=>a.id===carrier.id)?.names ?? []).map(nameKey)];
    if (/^GREATER NEW YORK( |$)/.test(name)) names.push('GNY');
    if (name==='RYAN SPECIALTY GROUP') names.push('RYAN SPECIALTY');
    return names.some(n=>n.length>=3 && text.includes(' '+n+' '));
  });
}

export const layoutKey = (headers: string[]) => JSON.stringify(headers.map(h=>h.trim().toLowerCase()));

export function matchingLayout(templates: CarrierImportTemplate[], carrierId: string, headers?: string[]) {
  if (!headers) return;
  const key = layoutKey(headers);
  const exact = templates.filter(t=>t.carrierId===carrierId && layoutKey(t.headers)===key);
  return exact.length===1 ? exact[0] : undefined;
}
