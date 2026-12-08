import { useRef, useState } from 'react';
import { client, fmtMoney } from '../lib/client';
import { listAllPages } from '../../../shared/pagination';
import { packageFeeRequest, savePackageFee } from '../lib/packageBrokerFees';
import { useAsyncResource } from '../lib/useAsyncResource';
import { useLiveUpdateBlock } from '../lib/useLiveUpdates';
import { useIsAdmin } from '../lib/auth';
import { Button } from './ui/Button';
import { Input } from './ui/Input';
import { Select } from './ui/Select';
import { Field } from './ui/Field';
import type { PackageFeeView } from '../../../shared/packageBrokerFees';

type Editor={id:string;version:number;name:string;amount:string;policyCost:string;effectiveDate:string;collectionMethod:string;financingReference:string;documentId:string;sourceReference:string;coverageConfirmed:boolean;selected:string[]};
type Data={packages:PackageFeeView[];sources:{key:string;label:string}[];documents:{id:string;name?:string|null}[]};
export default function PackageBrokerFees({accountId}:{accountId:string}) {
  const admin=useIsAdmin();
  const resource=useAsyncResource<Data>(async()=>{
    const [result,quotes,policies,documents]=await Promise.all([
      packageFeeRequest({op:'packageList',accountId}),
      listAllPages(nextToken=>client.models.Quote.list({filter:{accountId:{eq:accountId}},nextToken,selectionSet:['id','status','lines','effectiveDate']})),
      listAllPages(nextToken=>client.models.Policy.list({filter:{accountId:{eq:accountId}},nextToken,selectionSet:['id','quoteId','policyNumber','lines','effectiveDate']})),
      listAllPages(nextToken=>client.models.Document.listDocumentByEntityId({entityId:accountId},{filter:{entityType:{eq:'ACCOUNT'}},nextToken,selectionSet:['id','name','s3Key']})),
    ]);
    const boundQuotes=new Set(policies.map(p=>p.quoteId).filter(Boolean));
    const sources=[...policies.map(p=>({key:`P:${p.id}`,label:`Policy · ${p.policyNumber??(p.lines??[]).join(', ')} · ${p.effectiveDate??''}`})),
      ...quotes.filter(q=>!boundQuotes.has(q.id)).map(q=>({key:`Q:${q.id}`,label:`${q.status} · ${(q.lines??[]).join(', ')} · ${q.effectiveDate??''}`}))];
    return {...result,sources,documents:documents.filter(d=>d.s3Key&&d.s3Key!=='pending').map(d=>({id:d.id,name:d.name}))};
  },[accountId],{live:true,errorMessage:'Could not load package broker fees.'});
  const [editor,setEditor]=useState<Editor|null>(null),[receipt,setReceipt]=useState<{fee:PackageFeeView;kind:string;amount:string;receivedOn:string;reference:string;documentId:string}|null>(null);
  const [error,setError]=useState(''),[saving,setSaving]=useState(false);const busy=useRef(false);
  useLiveUpdateBlock(!!editor||!!receipt||saving);
  const data=resource.data;
  async function submit(input:Record<string,unknown>) {
    if(busy.current)return;busy.current=true;setSaving(true);setError('');
    try {const saved=await savePackageFee({...input,accountId});resource.setData(old=>old?{...old,packages:[...old.packages.filter(f=>f.id!==saved.id),saved]}:old);setEditor(null);setReceipt(null);}
    catch(e){setError(e instanceof Error?e.message:'Could not save package fee.');}finally{busy.current=false;setSaving(false);}
  }
  const docs=(value:string,onChange:(value:string)=>void)=><Field label="Supporting document">{p=><Select {...p} required value={value} onChange={e=>onChange(e.target.value)}><option value="">Select an account document…</option>{data?.documents.map(d=><option key={d.id} value={d.id}>{d.name??d.id}</option>)}</Select>}</Field>;
  return <section className="card" aria-label="Package broker fees" id="package-broker-fees">
    <div className="card-head"><div><h2>Package broker fees</h2><p className="small muted">One agency fee for the selected coverage. Supplier charges and commissions remain separate.</p></div>
      {admin&&<Button disabled={!data||saving||!!editor||!!receipt} onClick={()=>setEditor({id:`package-fee:${crypto.randomUUID()}`,version:0,name:'Insurance package',amount:'',policyCost:'',effectiveDate:'',collectionMethod:'IPFS',financingReference:'',documentId:'',sourceReference:'',coverageConfirmed:false,selected:[]})}>Add / reconcile package fee</Button>}</div>
    {resource.error&&<p role="alert">{resource.error} <Button onClick={()=>void resource.refetch()}>Retry</Button></p>}
    {!resource.loaded&&<p role="status">Loading package fees…</p>}
    {error&&<p role="alert">{error}</p>}
    {data&&!data.packages.length&&!editor&&<p className="muted">No package broker fees recorded.</p>}
    {data?.packages.map(f=><article key={f.id} className="card"><h3>{f.name} · {f.booked?'Booked':'Quoted'}</h3>
      {f.policyCostCents!=null&&<p>{f.policyCostBasis==='AGREEMENT'?'Agreement coverage cost':'Recorded coverage cost'}, including supplier charges and taxes: {fmtMoney(f.policyCostCents/100)} · Total including HOA fee: <strong>{fmtMoney((f.policyCostCents+f.amountCents)/100)}</strong></p>}
      <p>{fmtMoney(f.amountCents/100)} fee · {fmtMoney(f.collectedCents/100)} received · {fmtMoney(f.refundedCents/100)} refunded · {fmtMoney((f.amountCents-f.collectedCents)/100)} awaiting collection</p>
      <p className="small">{f.collectionMethod} {f.financingReference} · Effective {f.effectiveDate} · {f.quoteIds.length+f.policyIds.length} coverage records</p>
      <p className="small">Source: {f.sourceReference||'Current quoted coverage'} · Document: {data.documents.find(d=>d.id===f.documentId)?.name??'Not attached'}</p>
      {admin&&!f.booked&&<Button disabled={saving||!!editor||!!receipt} onClick={()=>setEditor({id:f.id,version:f.version,name:f.name,amount:String(f.amountCents/100),policyCost:f.policyCostBasis==='AGREEMENT'?String((f.policyCostCents??0)/100):'',effectiveDate:f.effectiveDate,collectionMethod:f.collectionMethod,financingReference:f.financingReference,documentId:f.documentId,sourceReference:f.sourceReference,coverageConfirmed:f.coverageConfirmed,selected:[...f.quoteIds.map(id=>`Q:${id}`),...f.policyIds.map(id=>`P:${id}`)]})}>Edit package fee</Button>}
      {admin&&f.booked&&<Button disabled={saving||!!editor||!!receipt} onClick={()=>setReceipt({fee:f,kind:'RECEIPT',amount:'',receivedOn:'',reference:'',documentId:''})}>Record receipt / refund</Button>}
      {!!f.receipts.length&&<details><summary>Receipt history</summary>{f.receipts.map(r=><p key={r.id}>{r.receivedOn} · {r.kind} · {fmtMoney(r.amountCents/100)} · {r.reference}</p>)}</details>}
    </article>)}
    {editor&&<form onSubmit={e=>{e.preventDefault();void submit({op:'savePackage',...editor,amountCents:Math.round(Number(editor.amount)*100),...(editor.policyCost?{policyCostCents:Math.round(Number(editor.policyCost)*100)}:{}),quoteIds:editor.selected.filter(s=>s.startsWith('Q:')).map(s=>s.slice(2)),policyIds:editor.selected.filter(s=>s.startsWith('P:')).map(s=>s.slice(2))});}}>
      <h3>Package fee details</h3><div className="form-grid">
      <Field label="Package name">{p=><Input {...p} required value={editor.name} onChange={e=>setEditor({...editor,name:e.target.value})}/>}</Field>
      <Field label="HOA package broker fee ($)">{p=><Input {...p} required type="number" min="0.01" step="0.01" value={editor.amount} onChange={e=>setEditor({...editor,amount:e.target.value})}/>}</Field>
      <Field label="Effective date">{p=><Input {...p} required type="date" value={editor.effectiveDate} onChange={e=>setEditor({...editor,effectiveDate:e.target.value})}/>}</Field>
      <Field label="Collection method">{p=><Select {...p} value={editor.collectionMethod} onChange={e=>setEditor({...editor,collectionMethod:e.target.value})}><option value="IPFS">IPFS</option><option value="DIRECT">Direct payment</option><option value="HOA_FINANCE">HOA financing</option></Select>}</Field>
      <Field label="Financing reference">{p=><Input {...p} required={editor.collectionMethod!=='DIRECT'} value={editor.financingReference} onChange={e=>setEditor({...editor,financingReference:e.target.value})}/>}</Field>
      <Field label="Source reference / agreement">{p=><Input {...p} required value={editor.sourceReference} onChange={e=>setEditor({...editor,sourceReference:e.target.value})}/>}</Field>
      {docs(editor.documentId,documentId=>setEditor({...editor,documentId}))}</div>
      {editor.coverageConfirmed&&<Field label="Coverage cost from agreement ($), if legacy records omit charges" help="Optional: premium, supplier charges and taxes, excluding this HOA fee. The attached agreement must support the amount.">{p=><Input {...p} type="number" min="0.01" step="0.01" value={editor.policyCost} onChange={e=>setEditor({...editor,policyCost:e.target.value})}/>}</Field>}
      <fieldset><legend>Included coverage</legend>{data?.sources.map(s=><label key={s.key}><Input type="checkbox" checked={editor.selected.includes(s.key)} onChange={e=>setEditor({...editor,selected:e.target.checked?[...editor.selected,s.key]:editor.selected.filter(id=>id!==s.key)})}/>{s.label}<br/></label>)}</fieldset>
      <label><Input type="checkbox" checked={editor.coverageConfirmed} onChange={e=>setEditor({...editor,coverageConfirmed:e.target.checked})}/>Existing coverage is confirmed bound; the document supports this fee.</label>
      <p className="small muted">Quoted fees become booked when all included quotes are bound. Reconciliation records existing coverage without sending a bind request, creating an invoice or collecting payment. Booked fee terms are locked.</p>
      <Button type="submit" disabled={saving}>Save package fee</Button> <Button type="button" disabled={saving} onClick={()=>setEditor(null)}>Cancel</Button>
    </form>}
    {receipt&&<form onSubmit={e=>{e.preventDefault();void submit({op:'packageReceipt',id:receipt.fee.id,version:receipt.fee.version,kind:receipt.kind,amountCents:Math.round(Number(receipt.amount)*100),receivedOn:receipt.receivedOn,reference:receipt.reference,documentId:receipt.documentId});}}><h3>Record actual fee settlement</h3><div className="form-grid">
      <Field label="Settlement type">{p=><Select {...p} value={receipt.kind} onChange={e=>setReceipt({...receipt,kind:e.target.value})}><option value="RECEIPT">Received</option><option value="REFUND">Refunded</option></Select>}</Field>
      <Field label="Fee portion ($)">{p=><Input {...p} required type="number" min="0.01" step="0.01" value={receipt.amount} onChange={e=>setReceipt({...receipt,amount:e.target.value})}/>}</Field>
      <Field label="Settlement date">{p=><Input {...p} required type="date" value={receipt.receivedOn} onChange={e=>setReceipt({...receipt,receivedOn:e.target.value})}/>}</Field>
      <Field label="Unique payment / remittance reference">{p=><Input {...p} required value={receipt.reference} onChange={e=>setReceipt({...receipt,reference:e.target.value})}/>}</Field>
      {docs(receipt.documentId,documentId=>setReceipt({...receipt,documentId}))}</div><p className="small muted">Record only the broker-fee portion of a verified settlement. A financing approval or expected disbursement is not a receipt.</p>
      <Button type="submit" disabled={saving}>Record settlement</Button> <Button type="button" disabled={saving} onClick={()=>setReceipt(null)}>Cancel</Button></form>}
  </section>;
}
