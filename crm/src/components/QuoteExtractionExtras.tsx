import type { QuoteExtraCandidate, QuoteIdentityEvidence } from '../../../shared/quoteExtractionExtras';
import { Button } from './ui/Button';
import { Input } from './ui/Input';

export default function QuoteExtractionExtras({candidates,selected,onChange,onPage}:{candidates:QuoteExtraCandidate[];selected:string[];onChange:(ids:string[])=>void;onPage:(page:number,excerpt:string)=>void}) {
  if(!candidates.length)return null;
  return <section className="quote-review-section"><h3>Additional details found · {candidates.length}</h3>
    <p className="small muted">Select the terms to carry into this draft. Requirements stay open; form wording and dates remain available for review in quote details.</p>
    {candidates.some(c=>c.kind==='CHARGE')&&<p className="small">Only select a fee or tax if it is payable in addition to the premium above. Included amounts must not be added twice. Agency fees and commission stay separate.</p>}
    <div className="quote-extracted-extras">{candidates.map(c=><div key={c.id} className="quote-extracted-extra"><label><Input type="checkbox" checked={selected.includes(c.id)} onChange={e=>onChange(e.target.checked?[...selected,c.id]:selected.filter(id=>id!==c.id))}/><span><strong>{c.label}</strong><span className="small muted">{c.kind==='CHARGE'?`${new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format((c.amountCents??0)/100)} · Additional client charge`:c.kind==='REQUIREMENT'?['Carrier requirement · Open',c.dueDate?`Due ${c.dueDate}`:'',c.responsibleParty].filter(Boolean).join(' · '):[c.form,c.edition,c.status==='CONFIRM'?'Confirm coverage status':c.status?.toLowerCase()].filter(Boolean).join(' · ')}</span></span></label><Button type="button" variant="link" onClick={()=>onPage(c.page,c.excerpt)}>Page {c.page}</Button></div>)}</div>
  </section>;
}
export function QuoteIdentitySources({evidence,onPage}:{evidence:QuoteIdentityEvidence[];onPage:(page:number,excerpt:string)=>void}) {
  if(!evidence.length)return null;
  return <details className="quote-source-notes"><summary>Carrier &amp; coverage source references</summary>{evidence.map((e,i)=><p className="small" key={i}>{e.value} <Button type="button" variant="link" onClick={()=>onPage(e.page,e.excerpt)}>Page {e.page}</Button></p>)}</details>;
}
