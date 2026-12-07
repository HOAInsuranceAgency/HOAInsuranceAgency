import { useRef, useState } from 'react';
import { client, type Account, type AppetiteGuide, type Carrier, type Loss } from '../lib/client';
import { listAllPages } from '../../../shared/pagination';
import { communicationRequest } from '../lib/communications';
import { useAsyncResource } from '../lib/useAsyncResource';
import { useAgencyDay } from '../lib/useAgencyDay';
import { assessCarrier, savedLossRisk } from '../lib/carrierAssessment';
import { useAccountPermissions } from './AccountPermissions';
import { Button } from './ui/Button';
import { Select } from './ui/Select';
import { isAuthorizationError } from '../../../shared/authorizationError';
import { useLiveUpdateBlock } from '../lib/useLiveUpdates';
import type { CarrierWork } from '../../../shared/carrierWork';
import './SuggestedCarriers.css';

type Props = { account: Account; compact?: boolean; onOpen?: () => void; onEnterQuote?: (carrierId: string) => void };
export default function SuggestedCarriers(props: Props) {
  return <SuggestedCarriersContent key={props.account.id} {...props} />;
}
function SuggestedCarriersContent({ account, compact = false, onOpen, onEnterQuote }: Props) {
  const today = useAgencyDay(), permissions = useAccountPermissions();
  const [filter, setFilter] = useState('all'), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const lock = useRef(false), saved = useRef<CarrierWork | null>(null);
  useLiveUpdateBlock(busy);
  const resource = useAsyncResource(async () => {
    const [carriers, guides, losses, commercial, shortlist] = await Promise.all([
      listAllPages<Carrier>(nextToken => client.models.Carrier.list({ nextToken })),
      listAllPages<AppetiteGuide>(nextToken => client.models.AppetiteGuide.list({ nextToken })),
      listAllPages<Loss>(nextToken => client.models.Loss.list({ filter: { accountId: { eq: account.id } }, nextToken })),
      communicationRequest('commercialTable', { accountIds: [account.id] }),
      communicationRequest('carrierWork', { accountId: account.id }),
    ]);
    const work = saved.current && saved.current.version > shortlist.work.version ? saved.current : shortlist.work;
    return { carriers, guides, losses, lines: commercial.items.find(item => item.accountId === account.id)?.plan?.requiredLines ?? [], work };
  }, [account.id], { initialData: null, errorMessage: 'Could not load saved carrier criteria.', clearDataOnError: () => true, live: true });
  async function update(carrierId: string, action: 'add' | 'remove') {
    if (lock.current || !resource.data || !permissions.edit) return;
    lock.current = true; setBusy(true); setError('');
    try {
      const result = await communicationRequest('updateCarrierWork', { accountId: account.id, carrierId, action, version: resource.data.work.version }, true);
      saved.current = result.work; resource.setData(data => data && ({ ...data, work: result.work }));
    } catch (failure) { if (isAuthorizationError(failure)) { saved.current = null; resource.invalidate(failure); } setError(failure instanceof Error ? failure.message : 'Could not update carrier work.'); }
    finally { lock.current = false; setBusy(false); }
  }
  const data = resource.data;
  if (!data || resource.error || resource.refreshError) return <section className="card suggested-carriers"><h2>Suggested carriers</h2><p role={resource.error || resource.refreshError ? 'alert' : 'status'}>{resource.error || resource.refreshError || 'Checking saved property, loss and appetite information…'}</p>{(resource.error || resource.refreshError) && <Button onClick={() => void resource.refetch()}>Retry carriers</Button>}</section>;
  const risk = { ...account, lines: data.lines, ...savedLossRisk(data.losses, today) };
  const carriers = [...data.carriers, ...data.work.entries.filter(entry => !data.carriers.some(carrier => carrier.id === entry.carrierId)).map(entry => ({ id: entry.carrierId, name: 'Unavailable carrier', appointed: false } as Carrier))];
  const results = carriers.filter(carrier => carrier.appointed || data.work.entries.some(entry => entry.carrierId === carrier.id)).map(carrier => {
    const guides = data.guides.filter(guide => guide.carrierId === carrier.id);
    const assessments = guides.map(guide => ({ guide, assessment: assessCarrier(guide, carrier, risk) }));
    assessments.sort((a,b) => ({ MATCH: 0, REVIEW: 1, MISMATCH: 2 }[a.assessment.status] - { MATCH: 0, REVIEW: 1, MISMATCH: 2 }[b.assessment.status]) || a.assessment.missing.length - b.assessment.missing.length);
    return { carrier, best: assessments[0], selected: data.work.entries.some(entry => entry.carrierId === carrier.id) };
  }).sort((a,b) => Number(b.selected) - Number(a.selected) || ({MATCH:0,REVIEW:1,MISMATCH:2}[a.best?.assessment.status ?? 'REVIEW'] - {MATCH:0,REVIEW:1,MISMATCH:2}[b.best?.assessment.status ?? 'REVIEW']) || a.carrier.name.localeCompare(b.carrier.name));
  const matching = results.filter(result => result.carrier.appointed && result.best?.assessment.status === 'MATCH').length;
  const review = results.filter(result => !result.carrier.appointed || !result.best || result.best.assessment.status === 'REVIEW').length;
  const shown = results.filter(result => filter === 'all' || (filter === 'work' ? result.selected : filter === 'match' ? result.carrier.appointed && result.best?.assessment.status === 'MATCH' : filter === 'review' ? !result.carrier.appointed || !result.best || result.best.assessment.status === 'REVIEW' : result.best?.assessment.status === 'MISMATCH'));
  return <section className="card suggested-carriers" aria-label="Suggested carriers">
    <div className="carrier-suggestions-heading"><div><h2>Suggested carriers</h2><p className="muted small">{matching} match saved criteria · {review} need information · {data.work.entries.length} in carrier work</p></div>{compact && onOpen && <Button variant="secondary" onClick={onOpen}>Review carriers</Button>}</div>
    {compact ? <p className="muted small">{results.filter(result => result.selected).map(result => result.carrier.name).join(' · ') || 'Review appetite and missing information before choosing your markets.'}</p> : <>
      <div className="carrier-suggestions-toolbar"><p className="muted small">Based on saved facts and configured appetite. Underwriter confirmation is still required. Adding a carrier sends nothing.</p><label>Show <Select value={filter} onChange={event => setFilter(event.target.value)}><option value="all">Appointed & shortlisted</option><option value="match">Matches saved criteria</option><option value="review">Needs information</option><option value="work">Carrier work</option><option value="mismatch">Outside saved criteria</option></Select></label></div>
      {!shown.length && <p className="muted">No carriers in this view.</p>}
      <div className="carrier-suggestions-grid">{shown.map(({ carrier, best, selected }) => <article key={carrier.id} className="carrier-suggestion">
        <div className="carrier-suggestion-title"><h3>{carrier.name}</h3><span className={`carrier-fit carrier-fit-${best?.assessment.status ?? 'REVIEW'}`}>{!carrier.appointed ? 'Appointment needs review' : !best ? 'No appetite guide' : best.assessment.status === 'MATCH' ? 'Matches saved criteria' : best.assessment.status === 'MISMATCH' ? 'Outside saved criteria' : 'Needs information'}</span></div>
        <p className="muted small">{best?.guide.linesWritten?.filter(Boolean).join(' · ') || 'Coverage appetite not recorded'}{best?.guide.paperType ? ` · ${best.guide.paperType}` : ''}</p>
        {best ? <div className="carrier-fit-evidence">{best.assessment.reasons.length > 0 && <div><strong>Matching reasons</strong><ul>{best.assessment.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul></div>}{best.assessment.mismatches.length > 0 && <div className="error-text"><strong>Outside criteria</strong><ul>{best.assessment.mismatches.map(reason => <li key={reason}>{reason}</li>)}</ul></div>}{best.assessment.missing.length > 0 && <div><strong>Review needed</strong><ul>{best.assessment.missing.map(reason => <li key={reason}>{reason}</li>)}</ul></div>}</div> : <p className="muted small">An administrator needs to configure this carrier’s appetite.</p>}
        {(best?.guide.notes || best?.guide.bestFitBusiness) && <details><summary>Underwriting notes</summary>{best.guide.bestFitBusiness && <p>{best.guide.bestFitBusiness}</p>}{best.guide.notes && <p>{best.guide.notes}</p>}</details>}
        <div className="carrier-suggestion-actions"><span className="muted small">{selected ? 'In carrier work' : 'Internal shortlist'}</span>{selected && onEnterQuote && <Button variant="primary" disabled={!permissions.edit || busy || !carrier.appointed} onClick={()=>onEnterQuote(carrier.id)}>Enter quote</Button>}<Button variant={selected ? 'secondary' : 'primary'} disabled={busy || !permissions.edit || (!selected && !carrier.appointed)} onClick={() => void update(carrier.id, selected ? 'remove' : 'add')}>{selected ? 'Remove from work' : 'Add to carrier work'}</Button></div>
      </article>)}</div>
    </>}
    {error && <p role="alert" className="error-text">{error} <Button onClick={() => void resource.refetch()}>Refresh carriers</Button></p>}
  </section>;
}
