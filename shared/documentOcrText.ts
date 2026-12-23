/** Minimal Textract projection; no service access is needed to test reading order. */
interface OcrBlock {
  Id?:string; BlockType?:string; Text?:string; Page?:number; RowIndex?:number; ColumnIndex?:number;
  SelectionStatus?:string; Geometry?:{BoundingBox?:{Top?:number;Left?:number;Height?:number}};
  Relationships?:{Type?:string;Ids?:string[]}[];
}
export function requireCompleteOcr(status:string|undefined) {
  if(status!=='SUCCEEDED')throw new Error('OCR did not read every page. Upload a complete readable document and retry.');
}
/** Keep table labels beside their values, in their original page/offer position. */
export function documentOcrText(blocks:readonly OcrBlock[]):string {
  const byId=new Map(blocks.map(b=>[b.Id,b])),pages=new Map<OcrBlock,number>();let currentPage=1;
  for(const b of blocks){if(b.BlockType==='PAGE')currentPage=b.Page??(pages.size?currentPage+1:1);pages.set(b,b.Page??currentPage);}
  const children=(b:OcrBlock)=>(b.Relationships??[]).filter(r=>r.Type==='CHILD').flatMap(r=>r.Ids??[]).map(id=>byId.get(id)).filter((c):c is OcrBlock=>!!c);
  const entries:{page:number;top:number;bottom:number;left:number;index:number;text:string}[]=[],tableWords=new Set<string>();
  const add=(b:OcrBlock,text:string)=>entries.push({page:pages.get(b)??1,top:b.Geometry?.BoundingBox?.Top??1,bottom:(b.Geometry?.BoundingBox?.Top??1)+(b.Geometry?.BoundingBox?.Height??0),left:b.Geometry?.BoundingBox?.Left??0,index:blocks.indexOf(b),text});
  for(const b of blocks){
    if(b.BlockType!=='TABLE')continue;
    const cells=children(b).filter(c=>c.BlockType==='CELL'),rows=new Map<number,Map<number,string>>();
    for(const cell of cells){
      const words=children(cell).filter(c=>c.BlockType==='WORD'||c.BlockType==='SELECTION_ELEMENT');
      const value=words.map(c=>c.BlockType==='WORD'?c.Text??'':c.SelectionStatus==='SELECTED'?'[x]':'[ ]').join(' ');
      const row=rows.get(cell.RowIndex??1)??new Map<number,string>();row.set(cell.ColumnIndex??1,value);rows.set(cell.RowIndex??1,row);
      for(const word of words)if(word.Id)tableWords.add(word.Id);
    }
    const rendered=[...rows].sort(([a],[b])=>a-b).map(([,cells])=>{
      const width=Math.max(...cells.keys());return Array.from({length:width},(_,i)=>cells.get(i+1)??'').join(' | ');
    });
    if(rendered.length)add(b,rendered.join('\n'));
  }
  for(const b of blocks){
    if(b.BlockType!=='LINE'||!b.Text)continue;
    const words=children(b).filter(c=>c.BlockType==='WORD');
    if(words.length&&words.every(w=>w.Id&&tableWords.has(w.Id)))continue;
    add(b,b.Text);
  }
  entries.sort((a,b)=>a.page-b.page||a.top-b.top||a.left-b.left||a.index-b.index);
  const out:string[]=[];let page=0,bottom=0;
  for(const entry of entries){if(entry.page!==page){page=entry.page;out.push(`--- page ${page} ---`);}else if(entry.top-bottom>.04)out.push('');out.push(entry.text);bottom=entry.bottom;}
  return out.join('\n');
}

/** Embedded-text preview parity: one logical row, with meaningful paragraph gaps retained. */
export function embeddedPdfTextRows(items:readonly {str:string;transform:number[];height?:number}[]):string {
  const rows:string[]=[];let line='',lastY:number|undefined,lastHeight=10;
  for(const item of items){
    if(!item.str.trim())continue;
    const y=item.transform[5];
    if(lastY!==undefined&&Math.abs(y-lastY)>2){rows.push(line.trim());line='';if(Math.abs(y-lastY)>Math.max(28,lastHeight*2.8))rows.push('');}
    line+=`${item.str} `;lastY=y;lastHeight=item.height||Math.abs(item.transform[3])||10;
  }
  if(line.trim())rows.push(line.trim());return rows.join('\n');
}
