import {lazy,Suspense,useState} from 'react';
const CarrierApplicationSetup=lazy(()=>import('./CarrierApplicationSetup'));
import type {ProposalPreparation} from '../../../shared/proposalPreparation';
import type {ProposalFormData} from '../../../shared/proposalFormData';
import {Button} from './ui/Button';
import {Input} from './ui/Input';
import {Select} from './ui/Select';
import {uploadDocument} from '../lib/storage';
import {client} from '../lib/client';
import {getUrl} from '../lib/scopedStorage';

export default function ProposalCarrierFiles({value,data,onChange,reload}:{
  value:ProposalPreparation;data:ProposalFormData;onChange:(next:ProposalPreparation)=>void;reload?:()=>void;
}){
  const [message,setMessage]=useState(''),[busy,setBusy]=useState(false),[docId,setDoc]=useState(''),[quoteId,setQuote]=useState('');
  const [mapping,setMapping]=useState<NonNullable<ProposalPreparation['applications']>[number]|null>(null);
  const declines=value.declines??[],apps=value.applications??[],files=data.sources?.documents??[];
  const available=files.filter(f=>![...declines,...apps].some(a=>a.documentId===f.id));
  const suggested=available.filter(f=>f.decline);
  const quotes=[...new Map([...data.alternatives.flatMap(a=>a.policies.map(p=>p.quote)),...data.optionalCandidates.flatMap(c=>value.optionalQuoteIds.includes(c.id)&&c.quote?[c.quote]:[])].map(q=>[q.id,q])).values()];
  const label=(id:string)=>{const q=quotes.find(q=>q.id===id);return q? q.carrierName+' · '+q.lines.join(', ')+' · '+Number(q.premium).toLocaleString('en-US',{style:'currency',currency:'USD'}):'Quote removed — unlink this application';};
  const selected=available.find(d=>d.id===docId);
  async function upload(file?:File){
    if(!file)return;
    setBusy(true);setMessage('');
    try{
      if(file.size>20*1024*1024||await file.slice(0,5).text()!=='%PDF-')throw new Error('Choose a PDF up to 20 MB.');
      const d=await uploadDocument({entityType:'ACCOUNT',entityId:data.accountId,category:'OTHER',file:file.type==='application/pdf'?file:new File([file],file.name,{type:'application/pdf'})});
      setDoc(d.id);setQuote("");reload?.();setMessage('File saved. Review its contents before including anything. Refresh after text extraction if needed.');
    }catch(e){setMessage(e instanceof Error?e.message:'Could not upload this file.');}finally{setBusy(false);}
  }
  async function open(id:string){
    try{
      const {data:doc}=await client.models.Document.get({id});
      if(!doc||doc.entityType!=='ACCOUNT'||doc.entityId!==data.accountId)throw new Error();
      const result=await getUrl({path:doc.s3Key});
      window.open(result.url.toString(),'_blank','noopener,noreferrer');
    }catch{setMessage('Unable to open this PDF. Refresh files and review the current document.');}
  }
  function include(id:string){
    const d=available.find(f=>f.id===id);if(!d)return;
    onChange({...value,declines:[...declines,{documentId:id,updatedAt:d.updatedAt,carrier:d.decline?.carrier??'',reason:d.decline?.reason??''}]});setDoc('');setMessage('');
  }
  return <details className="proposal-carrier-files">
    <summary>Carrier declines &amp; applications <span>{declines.length+apps.length} included{suggested.length?' · '+suggested.length+' possible declines':''}</span></summary>
    <p className="small muted">Only the carrier and edited reason appear in the proposal. Applications are separate files for the selected policy.</p>
    {suggested.filter(d=>d.id!==docId).map(d=><div className="carrier-source-row" key={d.id}><span>{d.name} · p. {d.decline!.page}</span>
      <Button variant="link" onClick={()=>void open(d.id)}>View PDF</Button>
      <Button variant="secondary" onClick={()=>include(d.id)}>Add decline</Button></div>)}
    {declines.map(d=>{
      const change=(patch:Partial<typeof d>)=>onChange({...value,declines:declines.map(v=>v===d?{...v,...patch}:v)});
      return <div key={d.documentId} className="carrier-source-item">
        <div className="carrier-source-row"><strong>Declined to quote</strong>
          <Button variant="link" onClick={()=>void open(d.documentId)}>View source</Button>
          <Button variant="link" onClick={()=>onChange({...value,declines:declines.filter(v=>v!==d)})}>Remove decline</Button>
        </div>
        <label className="field">Carrier name<Input required maxLength={140} value={d.carrier} onChange={e=>change({carrier:e.target.value})}/></label>
        <label className="field">Reason shown to client<Input required maxLength={320} value={d.reason} onChange={e=>change({reason:e.target.value})}/></label>
      </div>;
    })}
    {apps.map(f=><div className="carrier-source-row" key={f.documentId}>
      <strong>{f.layout?'E-sign · '+f.layout.fields.length+(f.layout.fields.length===1?' field':' fields'):'Paper return'} · {label(f.quoteId)}</strong>
      <Button variant="secondary" onClick={()=>setMapping(f)}>{f.layout?'Edit signature locations':'Set up e-signing'}</Button>
      <Button variant="link" onClick={()=>void open(f.documentId)}>View form</Button>
      <Button variant="link" onClick={()=>onChange({...value,applications:apps.filter(v=>v!==f)})}>Unlink</Button>
    </div>)}
    <div className="carrier-source-row">
      <label className="field">Carrier document<Select value={docId} onChange={e=>{setDoc(e.target.value);setQuote('');setMessage('');}}><option value="">Choose a PDF…</option>{available.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</Select></label>
      {reload&&<><label className="field">Upload PDF<Input className="ui-document-picker" type="file" accept="application/pdf" disabled={busy} onChange={e=>{void upload(e.target.files?.[0]);e.target.value='';}}/></label>
      <Button variant="link" onClick={reload}>Refresh files</Button></>}
    </div>
    {selected&&<div className="carrier-source-item">
      <div className="carrier-source-row">{selected.decline&&<span>Possible decline · p. {selected.decline.page}</span>}<Button variant="link" onClick={()=>void open(docId)}>Review PDF</Button><Button variant="secondary" onClick={()=>include(docId)}>Use for decline</Button></div>
      {!selected.decline&&<>
        <label className="field">Require this application after signing<Select value={quoteId} onChange={e=>setQuote(e.target.value)}><option value="">Choose the applicable quote…</option>
          {quotes.filter(q=>!apps.some(f=>f.quoteId===q.id)&&(!selected.quoteIds.length||selected.quoteIds.includes(q.id))).map(q=><option key={q.id} value={q.id}>{label(q.id)}</option>)}
        </Select></label>
        {quoteId&&<><p className="small">Confirm this completed form is ready for the client. {value.program?'This form goes with the included policy.':'Only clients who choose this quote will receive it.'}</p>
        <div className="carrier-source-row">
        <Button variant="primary" onClick={()=>setMapping({documentId:docId,updatedAt:selected.updatedAt,quoteId})}>Set up e-signing</Button>
        <Button variant="secondary" onClick={()=>{onChange({...value,applications:[...apps,{documentId:docId,updatedAt:selected.updatedAt,quoteId}]});setQuote('');setDoc('');setMessage('');}}>Link for paper return</Button></div></>}
      </>}
    </div>}
    {mapping&&<Suspense fallback={<p role="status">Loading application…</p>}><CarrierApplicationSetup source={mapping} accountId={data.accountId} policy={label(mapping.quoteId)}
      onClose={()=>setMapping(null)} onSave={form=>{
        onChange({...value,applications:[...apps.filter(v=>v.quoteId!==form.quoteId),form]});
        setMapping(null);setQuote('');setDoc('');setMessage('');
      }}/></Suspense>}
    {message&&<p role="status" className="small">{message}</p>}
  </details>;
}
