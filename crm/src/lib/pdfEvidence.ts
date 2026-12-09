/** Match complete PDF text items only; repeated/partial OCR matches never get guessed rectangles. */
export function evidenceItemIndexes(items: string[], excerpt: string): number[] {
  const normalize = (value: string) => value.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
  const needle = normalize(excerpt); if (!needle) return [];
  let text = ''; const spans: {index:number;start:number;end:number}[] = [];
  items.forEach((value,index) => { const part=normalize(value);if(!part)return;if(text)text+=' ';const start=text.length;text+=part;spans.push({index,start,end:text.length}); });
  const start=text.indexOf(needle),end=start+needle.length;
  if(start<0 || text.indexOf(needle,start+1)>=0 || !spans.some(s=>s.start===start) || !spans.some(s=>s.end===end))return [];
  return spans.filter(s=>s.start>=start&&s.end<=end).map(s=>s.index);
}
