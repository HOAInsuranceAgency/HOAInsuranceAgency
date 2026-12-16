import {useEffect,useRef,useState,type ReactNode} from 'react';
import type {ClientProposalView} from '../../../shared/proposalClient';
import {APPLICATION_CONSENT} from '../../../shared/carrierApplication';
import {parseProposalSignature,type ProposalSignature} from '../../../shared/proposalSignature';
import ProposalSignatureInput from './ProposalSignature';
import type {proposalClientRequest} from '../lib/proposalClient';

type Application=NonNullable<NonNullable<ClientProposalView['proposal']>['applicationForms']>[number];
export default function CarrierApplicationSigning({form,index,count,request,token,session,local,blocked,signerName,
    onDownload,onSign,consentTerms,recovery}:{
  form:Application;index:number;count:number;request:typeof proposalClientRequest;token:string;session:string;
  local:boolean;blocked:boolean;signerName:string;onDownload:()=>void;onSign:(signature:ProposalSignature)=>void;
  consentTerms:ReactNode;recovery:ReactNode;
}){
  const [url,setUrl]=useState(''),[error,setError]=useState(''),[retry,setRetry]=useState(0);
  const [signature,setSignature]=useState<ProposalSignature|null>(null),[agreed,setAgreed]=useState(false);
  const loader=useRef(request);
  loader.current=request;
  useEffect(()=>{
    let active=true,blob='';
    setUrl('');setAgreed(false);setError('');
    const timer=setTimeout(()=>{
      loader.current({action:'reviewApplication',token,session,quoteId:form.quoteId,sourceSha256:form.sha256}).then(({url})=>{
        if(typeof url!=='string'||!(/^https:\/\//.test(url)||(local&&url.startsWith('blob:'))))throw new Error('Unable to open this application.');
        if(url.startsWith('blob:'))blob=url;
        if(active)setUrl(url);else if(blob)URL.revokeObjectURL(blob);
      }).catch(e=>{if(active)setError(e instanceof Error?e.message:'Refresh this carrier application.');});
    },0);
    return ()=>{active=false;clearTimeout(timer);if(blob)URL.revokeObjectURL(blob);};
  },[form.quoteId,form.sha256,session,token,local,retry]);
  let invalid='';
  try{parseProposalSignature(signature,signerName);}catch(e){invalid=(e as Error).message;}
  const locations=(form.fields??[]).filter(f=>f.kind==='SIGNATURE');
  const pages=[...new Set(locations.map(f=>f.page))].sort((a,b)=>a-b);
  return <div className="carrier-sign-layout">
    <section className="carrier-sign-view" aria-label="Review the carrier application">
      <div><strong>Application {index} of {count}</strong>
        <button className="secondary" disabled={blocked} onClick={onDownload}>Download original PDF</button></div>
      {error?<p role="alert">{error} <button className="secondary" onClick={()=>setRetry(v=>v+1)}>Retry preview</button></p>:
        url?<iframe referrerPolicy="no-referrer" src={url+'#view=Fit&navpanes=0'} title="Carrier application PDF"/>:<p role="status">Opening your carrier application…</p>}
    </section>
    <section className="carrier-sign-action">
      <span className="proposal-eyebrow">Separate signature required</span>
      <h3>{signerName}</h3>
      <p>Review the entire form before signing. If anything is incorrect, contact your representative for a corrected copy.</p>
      <p className="carrier-sign-pages">Your signature will appear on {pages.length===1?'page':'pages'} {pages.join(', ')}{locations.length>pages.length?' ('+locations.length+' places)':''}.</p>
      <ProposalSignatureInput disabled={blocked||!url} onChange={s=>{setSignature(s);setAgreed(false);}}/>
      {signature&&invalid&&<p role="status">{invalid}</p>}
      <label className="carrier-sign-consent"><input type="checkbox" checked={agreed} disabled={blocked||!!invalid||!url} onChange={e=>setAgreed(e.target.checked)}/>
        <span>{APPLICATION_CONSENT}</span>
      </label>
      <button className="carrier-sign-submit" disabled={blocked||!!invalid||!agreed||!url} onClick={()=>signature&&onSign(signature)}>Sign carrier application</button>
      <p className="proposal-muted">Your signed application stays separate from the proposal. Coverage requires carrier confirmation.</p>
      {recovery}
      {consentTerms}
    </section>
  </div>;
}
