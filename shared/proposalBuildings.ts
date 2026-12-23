/** Customer-safe recorded inventory, not a statement of newly quoted coverage. */
export const PROPOSAL_BUILDING_FIELDS = ['id','accountId','updatedAt','label','streetAddress','description','yearBuilt','stories','sqft','constructionType','individualBuildingValue'] as const;
export interface ProposalBuilding {
  id: string; updatedAt: string; label: string; streetAddress: string; description: string;
  yearBuilt: number | null; stories: number | null; sqft: number | null;
  constructionType: string; individualBuildingValue: number | null;
}
export function projectProposalBuildings(records: readonly object[], accountId: string): ProposalBuilding[] {
  return records.map(record => {
    const b = record as Record<string, unknown>;
    if (b.accountId !== accountId || typeof b.id !== 'string' || typeof b.updatedAt !== 'string' || !b.updatedAt) throw new Error('Could not verify a building on this account. Refresh the building schedule.');
    const text = (key: string) => typeof b[key] === 'string' ? (b[key] as string).trim() : '';
    const number = (key: string) => typeof b[key] === 'number' && Number.isFinite(b[key]) && (b[key] as number) >= 0 ? b[key] as number : null;
    return { id:b.id, updatedAt:b.updatedAt, label:text('label'), streetAddress:text('streetAddress'), description:text('description'), yearBuilt:number('yearBuilt'), stories:number('stories'), sqft:number('sqft'), constructionType:text('constructionType'), individualBuildingValue:number('individualBuildingValue') };
  });
}
export function selectProposalBuildings(selected: readonly {id:string;updatedAt:string}[], candidates: readonly ProposalBuilding[]): ProposalBuilding[] {
  return selected.map(ref => {
    const b = candidates.find(b => b.id === ref.id);
    if (!b || b.updatedAt !== ref.updatedAt) throw new Error('A selected building changed or is unavailable. Remove and re-select it after reviewing the current details.');
    return {...b};
  });
}
