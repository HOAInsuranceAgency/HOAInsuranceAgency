import { useState } from 'react';
import { useAsyncResource } from '../lib/useAsyncResource';
import { communicationRequest } from '../lib/communications';
import { QUOTE_EXTRACT_FIELDS } from '../../../shared/quoteExtraction';
import { Table } from './ui/Table';
import { Button } from './ui/Button';

export default function QuoteExtractionHistory({ accountId }: { accountId: string }) {
  const [open, setOpen] = useState(false);
  return <details onToggle={e => setOpen(e.currentTarget.open)} className="coverage-entry-section"><summary>PDF review history</summary>{open && <History accountId={accountId} />}</details>;
}
function History({ accountId }: { accountId: string }) {
  const [source,setSource]=useState<{id:string;url:string}|null>(null),[error,setError]=useState('');
  async function openSource(reviewId:string){setError('');try{const result=await communicationRequest('quoteExtractionSource',{accountId,reviewId});setSource({id:reviewId,url:result.url});}catch(e){setError(e instanceof Error?e.message:'Could not open retained PDF.');}}
  const records = useAsyncResource(() => communicationRequest('quoteExtractionHistory', { accountId }), [accountId], { errorMessage: 'Could not load PDF reviews.' });
  if (records.error) return <p role="alert">{records.error} <Button onClick={() => void records.refetch()}>Retry</Button></p>;
  if (!records.data) return <p>Loading PDF reviews…</p>;
  if (!records.data.history.length) return <p className="muted">No carrier PDF offers have been confirmed on this account.</p>;
  return <div>{error&&<p role="alert">{error}</p>}{records.data.history.map(entry => <details key={entry.id} className="coverage-entry-section"><summary>{entry.documentName} · {entry.offer.label} · {new Date(entry.confirmedAt).toLocaleString()}</summary>
    <p className="muted small">Recorded source excerpts and confirmed values at the time of review. Later document or quote edits do not change this history.</p>
    {entry.hasArchivedSource?<p><Button variant="link" onClick={()=>void openSource(entry.id)}>Prepare retained source PDF</Button>{source?.id===entry.id&&<a href={source.url} target="_blank" rel="noopener noreferrer">Download retained PDF</a>}</p>:<p className="small muted">Earlier review: source excerpts retained; original PDF was not archived.</p>}
    <Table><thead><tr><th>Field</th>{entry.previousValues && <th>Previous</th>}<th>Confirmed</th><th>Source evidence</th></tr></thead><tbody>{Object.entries(QUOTE_EXTRACT_FIELDS).map(([field, label]) => <tr key={field}><th>{label}</th>{entry.previousValues && <td>{String(entry.previousValues[field] ?? 'Not recorded')}</td>}<td>{String(entry.values[field] ?? 'Not recorded')}</td><td>{entry.offer.evidence.filter(item => item.field === field).map((item, i) => <p key={i}>Page {item.page}: {item.excerpt}</p>)}</td></tr>)}</tbody></Table>
    {!!entry.extraIds?.length&&<div><h4>Additional details confirmed</h4>{entry.offer.extraCandidates?.filter(c=>entry.extraIds?.includes(c.id)).map(c=><p className="small" key={c.id}>Page {c.page}: {c.excerpt}</p>)}</div>}
  </details>)}</div>;
}
