type Source = {category?:string|null;quoteId?:string|null;quoteIds?:readonly (string|null)[]|null};
/** Retain the first anchor for existing consumers and all alternatives for shared PDFs. */
export function linkQuoteDocument(doc:Source,quoteId:string) {
  const ids=[...new Set([doc.quoteId,...(doc.quoteIds??[]),quoteId].filter((v):v is string=>!!v))];
  return {category:!doc.category||doc.category==='OTHER'?'QUOTE_DOC':doc.category,quoteId:ids[0],...(ids.length>1||doc.quoteIds?.length?{quoteIds:ids}:{})};
}
