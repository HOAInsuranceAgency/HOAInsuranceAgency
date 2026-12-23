import {useEffect,useRef,useState,type PointerEvent} from 'react';
import {createPortal} from 'react-dom';
import {getDocument,GlobalWorkerOptions,type PDFDocumentProxy} from 'pdfjs-dist';
import worker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {applicationLayout,type ApplicationField,type ApplicationLayout} from '../../../shared/carrierApplication';
import {client} from '../lib/client';
import {getUrl} from '../lib/scopedStorage';
import Modal from './Modal';
import {Button} from './ui/Button';
import {PdfFieldMarker} from './ui/PdfFieldMarker';
import {Select} from './ui/Select';
import './CarrierApplicationSetup.css';

GlobalWorkerOptions.workerSrc=worker;
const clamp=(v:number,w:number)=>Math.max(0,Math.min(v,1-w));
const label=(f:ApplicationField)=>f.kind==='DATE'?'Date':'Signature';
type Source={documentId:string;updatedAt:string;quoteId:string;layout?:ApplicationLayout};
export default function CarrierApplicationSetup({source,accountId,policy,onSave,onClose}:{
  source:Source;accountId:string;policy:string;onSave:(next:Source)=>void;onClose:()=>void
}){
  const [pdf,setPdf]=useState<PDFDocumentProxy>(),[hash,setHash]=useState(''),[error,setError]=useState('');
  const [page,setPage]=useState(source.layout?.fields[0]?.page??1),[rendered,setRendered]=useState(0);
  const [fields,setFields]=useState<ApplicationField[]>(source.layout?.fields??[]);
  const [kind,setKind]=useState<ApplicationField['kind']>('SIGNATURE'),[width,setWidth]=useState(.24);
  const [active,setActive]=useState(-1);
  const canvas=useRef<HTMLCanvasElement>(null);
  const drag=useRef<{id:number;left:number;top:number}|undefined>(undefined);
  useEffect(()=>{
    let alive=true,task:ReturnType<typeof getDocument>|undefined;
    void (async()=>{
      const {data:d}=await client.models.Document.get({id:source.documentId});
      if(!d||d.entityType!=='ACCOUNT'||d.entityId!==accountId||d.updatedAt!==source.updatedAt)
        throw new Error('Refresh the files and review the current application.');
      const response=await fetch((await getUrl({path:d.s3Key})).url,{credentials:'omit'});
      if(!response.ok)throw new Error('Could not open the application.');
      const data=await response.arrayBuffer();
      const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),v=>v.toString(16).padStart(2,'0')).join('');
      if(source.layout&&digest!==source.layout.sha256)throw new Error('The application changed. Unlink it and choose the current PDF.');
      if(!alive)return;
      task=getDocument({data});const doc=await task.promise;
      if(alive){setHash(digest);setPdf(doc);}
    })().catch(()=>{if(alive)setError('Cannot open this version. Refresh the files and choose an unlocked PDF.');});
    return()=>{alive=false;void task?.destroy();};
  },[source.documentId,source.updatedAt,source.layout,accountId]);
  useEffect(()=>{
    if(!pdf)return;
    let alive=true,task:ReturnType<Awaited<ReturnType<PDFDocumentProxy['getPage']>>['render']>|undefined;
    setRendered(0);
    void pdf.getPage(page).then(async target=>{
      const el=canvas.current;if(!alive||!el)return;
      const view=target.getViewport({scale:1600/target.getViewport({scale:1}).width});
      el.width=Math.round(view.width);el.height=Math.round(view.height);
      task=target.render({canvas:el,viewport:view});await task.promise;
      if(alive){setRendered(page);el.parentElement!.parentElement!.scrollTop=0;}
    }).catch(()=>{if(alive)setError('This page cannot be displayed. Choose another file or use paper return.');});
    return()=>{alive=false;task?.cancel();};
  },[page,pdf]);
  function place(x:number,y:number){
    if(page!==rendered||fields.length>=24)return;
    const w=kind==='SIGNATURE'?width:.15,h=kind==='SIGNATURE'?.032:.022;
    setActive(fields.length);setFields([...fields,{page,kind,x:clamp(x-w/2,w),y:clamp(y-h/2,h),width:w,height:h}]);setError('');
  }
  function move(i:number,x:number,y:number){
    setFields(prev=>prev.map((v,n)=>n===i?{...v,x:clamp(x,v.width),y:clamp(y,v.height)}:v));setError('');
  }
  function start(e:PointerEvent,i:number){
    const r=canvas.current!.getBoundingClientRect(),v=fields[i];
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current={id:i,left:e.clientX-v.x*r.width,top:e.clientY-v.y*r.height};setActive(i);
  }
  function save(){
    try{onSave({...source,layout:applicationLayout({sha256:hash,fields})});}
    catch(err){setError((err as Error).message);}
  }
  return createPortal(<div onKeyDownCapture={e=>{if(e.key==='Escape'){e.stopPropagation();onClose();}}}>
    <Modal title="Set up carrier e-signature" className="application-map" onClose={onClose}>
      <div className="application-layout">
        <div className="application-workbench">
          <div className="application-tools">
            <Button controlSize="compact" variant="secondary" disabled={page===1} onClick={()=>setPage(page-1)}>Previous</Button>
            <Select aria-label="Application page" value={page} disabled={!pdf} onChange={e=>setPage(Number(e.target.value))}>
              {Array.from({length:pdf?.numPages??1},(_,i)=><option value={i+1} key={i}>Page {i+1} of {pdf?.numPages??1}</option>)}
            </Select>
            <Button controlSize="compact" variant="secondary" disabled={!pdf||page>=pdf.numPages} onClick={()=>setPage(page+1)}>Next</Button>
          </div>
          <div className="application-paper">
            {rendered!==page&&!error&&<p role="status">Loading application…</p>}
            <div className="application-sheet" hidden={rendered!==page}>
              <canvas ref={canvas} tabIndex={0} role="button" aria-label="Place field on the application. Press Enter to place at center, then use the arrow keys on the field."
                onKeyDown={e=>{if(e.key==='Enter'){place(.5,.5);e.preventDefault();}}}
                onClick={e=>{const r=e.currentTarget.getBoundingClientRect();place((e.clientX-r.left)/r.width,(e.clientY-r.top)/r.height);}}/>
              {fields.map((f,i)=>page===f.page&&<PdfFieldMarker key={i} box={f} aria-pressed={i===active}
                onFocus={()=>setActive(i)} onPointerDown={e=>start(e,i)} onPointerUp={()=>{drag.current=undefined;}} onPointerCancel={()=>{drag.current=undefined;}}
                onPointerMove={e=>{const d=drag.current;if(d?.id===i){const r=canvas.current!.getBoundingClientRect();move(i,(e.clientX-d.left)/r.width,(e.clientY-d.top)/r.height);}}}
                onKeyDown={e=>{const k=e.key;if(!k.startsWith('Arrow'))return;e.preventDefault();
                  const step=e.shiftKey?.02:.002;move(i,f.x+(k==='ArrowRight'?step:k==='ArrowLeft'?-step:0),f.y+(k==='ArrowDown'?step:k==='ArrowUp'?-step:0));}}>
                {label(f)}
              </PdfFieldMarker>)}
            </div>
          </div>
        </div>
        <aside>
          <div className="application-side">
            <span className="application-kicker">Separate carrier PDF</span>
            <h3>{policy}</h3>
            <p>Choose a field and click just above its line. Drag to adjust. Only mark spaces for the client.</p>
            <div className="application-tools">
              <Button variant={kind==='SIGNATURE'?'primary':'secondary'} aria-pressed={kind==='SIGNATURE'} onClick={()=>setKind('SIGNATURE')}>Signature</Button>
              <Button variant={kind==='DATE'?'primary':'secondary'} aria-pressed={kind==='DATE'} onClick={()=>setKind('DATE')}>Date</Button>
            </div>
            {kind==='SIGNATURE'&&<label className="field">New signature width<Select value={width} onChange={e=>setWidth(+e.target.value)}>
              <option value="0.16">Short</option><option value="0.24">Standard</option><option value="0.36">Wide</option>
            </Select></label>}
            <h4>Placed fields · {fields.length}</h4>
            {fields.map((f,i)=><div className="application-tools" key={i}>
              <Button controlSize="compact" variant="link" onClick={()=>{setActive(i);setPage(f.page);}}>{label(f)} · Page {f.page}</Button>
              <Button controlSize="compact" variant="link" aria-label={'Remove '+label(f)+' '+(i+1)} onClick={()=>{setActive(-1);setFields(fields.filter((_,n)=>n!==i));setError('');}}>Remove</Button>
            </div>)}
            <p>Use an unsigned, completed form. The client reviews and signs separately after authorizing the binding request.</p>
          </div>
          <footer>{error&&<p role="alert">{error}</p>}
            <Button variant="primary" disabled={!pdf||rendered!==page||!fields.some(f=>f.kind==='SIGNATURE')} onClick={save}>Save signature locations</Button>
          </footer>
        </aside>
      </div>
    </Modal>
  </div>,document.body);
}
