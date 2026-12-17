import {getDocument,GlobalWorkerOptions} from 'pdfjs-dist';
import worker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

export async function pdfStatementText(file:File) {
  GlobalWorkerOptions.workerSrc=worker;
  const task=getDocument({data:new Uint8Array(await file.arrayBuffer())});
  try {
    const document=await task.promise;
    if (document.numPages>40) throw new Error('Check printed totals on the full statement.');
    let text='';
    for(let i=1;i<=document.numPages;i++) {
      const page=await document.getPage(i);
      const content=await page.getTextContent();
      for(const item of content.items) if('str' in item) {
        text+=item.str+(item.hasEOL?'\n':' ');
        if(text.length>800_000) throw new Error('Use the full statement review.');
      }
      text+='\n';
      page.cleanup();
    }
    return text;
  } finally { await task.destroy(); }
}
