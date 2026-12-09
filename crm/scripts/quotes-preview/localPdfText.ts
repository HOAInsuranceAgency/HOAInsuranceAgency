import {getDocument,GlobalWorkerOptions} from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
GlobalWorkerOptions.workerSrc=workerUrl;
/** Local preview only: read embedded text. Image-only pages require OCR elsewhere. */
export async function readLocalPdfText(url:string){
 const task=getDocument({url});
 try{
  const pdf=await task.promise;
  if(pdf.numPages>60)throw new Error('Split this PDF into offers of 60 pages or fewer.');
  const pages:string[]=[];
  for(let n=1;n<=pdf.numPages;n++){
   const page=await pdf.getPage(n),content=await page.getTextContent();let text='',lastY:number|undefined;
   for(const item of content.items){if(!('str' in item))continue;const y=item.transform[5];if(lastY!==undefined&&Math.abs(y-lastY)>2)text+='\n';text+=item.str+(item.hasEOL?'\n':' ');lastY=y;}
   if(text.replace(/\s/g,'').length<20)throw new Error(`Page ${n} has no usable embedded text. This local preview cannot OCR scanned pages; use a text-based PDF or enter the quote manually.`);
   pages.push(text.trim());
   if(pages.join('').length>350000)throw new Error('Split this PDF into smaller complete offers.');
  }
  return pages.map((text,index)=>`--- page ${index+1} ---\n${text}`).join('\n');
 }finally{await task.destroy();}
}
