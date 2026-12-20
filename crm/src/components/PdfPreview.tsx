import { useEffect, useRef, useState } from 'react';
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { evidenceItemIndexes } from '../lib/pdfEvidence';
import { Button, ButtonLink } from './ui/Button';
import { Select } from './ui/Select';
GlobalWorkerOptions.workerSrc = workerUrl;

/** Render locally, without a browser PDF plug-in or sending files to another service. */
export default function PdfPreview({url,title,page=1,onPageChange,evidence,onToggleFit,fitPage}:{onToggleFit?:()=>void;fitPage?:boolean;url:string;title:string;page?:number;onPageChange?:(page:number)=>void;evidence?:{page:number;excerpt:string}}) {
  const [document,setDocument]=useState<PDFDocumentProxy|null>(null),[current,setCurrent]=useState(page),[error,setError]=useState(''),[loading,setLoading]=useState(true),[width,setWidth]=useState(600),[text,setText]=useState('');
  const [highlighted,setHighlighted]=useState(false);
  const canvas=useRef<HTMLCanvasElement>(null),body=useRef<HTMLDivElement>(null);
  useEffect(()=>{setCurrent(page);},[page]);
  useEffect(()=>{
    let cancelled=false;setDocument(null);setError('');setLoading(true);setCurrent(page);
    const standardFontDataUrl = new URL(import.meta.env.BASE_URL + 'standard_fonts/', window.location.href).href;
    const task=getDocument({url,disableAutoFetch:true,standardFontDataUrl});
    void task.promise.then(pdf=>{if(!cancelled)setDocument(pdf);}).catch(failure=>{if(!cancelled){setLoading(false);setError(failure instanceof Error?failure.message:'The PDF could not be displayed.');}});
    return()=>{cancelled=true;void task.destroy();};
  // A page jump should not download the document again.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[url]);
  useEffect(()=>{const element=body.current;if(!element)return;const observer=new ResizeObserver(entries=>setWidth(Math.max(160,entries[0].contentRect.width-24)));observer.observe(element);return()=>observer.disconnect();},[]);
  useEffect(()=>{
    if(!document || !canvas.current)return;
    let cancelled=false,render:ReturnType<Awaited<ReturnType<PDFDocumentProxy['getPage']>>['render']>|undefined;
    setLoading(true);setText('');setError('');setHighlighted(false);
    const number=Math.max(1,Math.min(current,document.numPages));
    void document.getPage(number).then(async pdfPage=>{
      if(cancelled || !canvas.current)return;
      const natural=pdfPage.getViewport({scale:1}),viewport=pdfPage.getViewport({scale:Math.min(width/natural.width,2)}),ratio=Math.min(window.devicePixelRatio||1,2);
      canvas.current.width=Math.floor(viewport.width*ratio);canvas.current.height=Math.floor(viewport.height*ratio);canvas.current.style.width=`${viewport.width}px`;canvas.current.style.height=`${viewport.height}px`;
      render=pdfPage.render({canvas:canvas.current,viewport,transform:ratio===1?undefined:[ratio,0,0,ratio,0,0]});
      await render.promise;
      const content=await pdfPage.getTextContent();
      if(!cancelled && evidence?.page===number && canvas.current){
        const indices=evidenceItemIndexes(content.items.map(item=>'str' in item?item.str:''),evidence.excerpt);
        const boxes=indices.map(index=>{
          const item=content.items[index];
          if(!('str' in item)||item.dir!=='ltr'||item.transform[1]!==0||item.transform[2]!==0||item.height<=0||item.width<=0)return null;
          return [...viewport.convertToViewportPoint(item.transform[4],item.transform[5]),...viewport.convertToViewportPoint(item.transform[4]+item.width,item.transform[5]+item.height)];
        });
        const ctx=canvas.current.getContext('2d');
        if(ctx&&boxes.length&&boxes.every(box=>box!==null)){
          ctx.save();ctx.scale(ratio,ratio);ctx.fillStyle='rgba(211,172,90,0.30)';
          for(const box of boxes){if(box){const [x1,y1,x2,y2]=box;ctx.fillRect(Math.min(x1,x2),Math.min(y1,y2),Math.abs(x2-x1),Math.abs(y2-y1));}}
          ctx.restore();setHighlighted(true);
        }
      }
      if(!cancelled){setText(content.items.map(item=>'str' in item?item.str:'').join(' '));setLoading(false);}
    }).catch(failure=>{if(!cancelled){setLoading(false);setError(failure instanceof Error?failure.message:'The page could not be displayed.');}});
    return()=>{cancelled=true;render?.cancel();};
  },[document,current,width,evidence?.page,evidence?.excerpt]);
  const number=document?Math.max(1,Math.min(current,document.numPages)):current;
  const change=(next:number)=>{
    if (body.current) body.current.scrollTop=0;
    setCurrent(next);onPageChange?.(next);
  };
  return <section className="pdf-preview" aria-label={title}><div className="pdf-preview-toolbar"><Button variant="secondary" controlSize={onToggleFit?'compact':undefined} disabled={!document || number<=1} onClick={()=>change(number-1)}>Previous page</Button>{document && onToggleFit ? <div className="proposal-page-tools">
      <Select controlSize="compact" aria-label="Go to proposal page" value={number} onChange={event=>change(Number(event.target.value))}>
        {Array.from({length:document.numPages},(_,i)=><option key={i} value={i+1}>Page {i+1} of {document.numPages}</option>)}
      </Select>
      <Button variant="secondary" controlSize="compact" onClick={onToggleFit}>{fitPage?'Fit width':'Fit page'}</Button>
    </div> : <span aria-live="polite">{document?`Page ${number} of ${document.numPages}`:'Loading PDF…'}</span>}<Button variant="secondary" controlSize={onToggleFit?'compact':undefined} disabled={!document || number>=document.numPages} onClick={()=>change(number+1)}>Next page</Button></div><div className="pdf-preview-page" ref={body} aria-busy={loading}>{error?<p role="alert">Could not display this PDF. <ButtonLink href={url} target="_blank" rel="noopener noreferrer">Open original PDF</ButtonLink></p>:<><canvas ref={canvas} role="img" aria-label={`${title}, page ${number}`}/>{loading && <p role="status">Preparing page…</p>}</>}</div>{evidence?.page===number&&!loading&&!error&&<p className="muted small" role="status">{highlighted?"Source text highlighted. Confirm the surrounding terms.":"Exact source highlight unavailable. Check the page and quoted excerpt."}</p>}{text && <details className="pdf-preview-text"><summary>Page text</summary><p>{text}</p></details>}</section>;
}
