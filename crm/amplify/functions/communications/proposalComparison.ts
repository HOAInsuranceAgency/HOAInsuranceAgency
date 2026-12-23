import { deliveryId, loadDeliverySource } from './businessDeliverySources';
/** Freeze all reviewed alternatives as one customer decision; shared quotes are counted only once. */
export async function loadProposalComparison(accountId:string, optionId:string, requested:unknown) {
  const ids = requested === undefined ? [optionId] : requested;
  if(!Array.isArray(ids)||!ids.length||ids.length>6||new Set(ids).size!==ids.length||ids[0]!==optionId)throw new Error('Choose one to six distinct alternatives, keeping the first proposal option first.');
  const sources: Awaited<ReturnType<typeof loadDeliverySource>>[]=[];
  for(const value of ids)sources.push(await loadDeliverySource({accountId,kind:'PACKAGE',recordId:deliveryId(value,'comparison option')}));
  const first=sources[0];
  const quotes=new Map(first.quotes.map(q=>[q.id,q]));
  const versions=new Map(first.versions.map(v=>[`${v.model}:${v.id}`,v]));
  const quoteTerms={...first.quoteTerms};
  for(const source of sources.slice(1)) {
    if(source.commercial?.version!==first.commercial?.version)throw new Error('The comparison changed. Refresh and review again.');
    for(const v of source.versions){const old=versions.get(`${v.model}:${v.id}`);if(old&&old.updatedAt!==v.updatedAt)throw new Error('The comparison changed. Refresh and review again.');versions.set(`${v.model}:${v.id}`,v);}
    for(const q of source.quotes){if(q.effectiveDate!==first.quotes[0].effectiveDate||q.expirationDate!==first.quotes[0].expirationDate)throw new Error('Comparison alternatives must have matching policy dates.');quotes.set(q.id,q);}
    Object.assign(quoteTerms,source.quoteTerms);
  }
  if(quotes.size>12)throw new Error('Use up to 12 distinct quotes across the comparison.');
  return {source:{...first,quotes:[...quotes.values()],versions:[...versions.values()],quoteTerms,packageName:sources.length>1?'Coverage options for your association':first.packageName},alternatives:ids.map((id,index)=>({id,name:sources[index].packageName!,quoteIds:sources[index].quotes.map(q=>q.id)}))};
}
