import './PackageReadiness.css';
import { useState } from 'react';
import { communicationRequest } from '../lib/communications';
import { useAsyncResource } from '../lib/useAsyncResource';
import { PACKAGE_PROGRESS_LABELS } from '../../../shared/salesProgress';
import { accountPath } from '../../../shared/crmRoutes';
import { Button } from './ui/Button';
import './SalesProgress.css';

export default function PackageProgress({ accountId, optionId }: { accountId: string; optionId: string }) {
  const [opened, setOpened] = useState(false);
  return <details className="package-progress" onToggle={e => { if (e.currentTarget.open) setOpened(true); }}>
    <summary>Binding &amp; handoff progress <span>Across this package</span></summary>
    {opened && <Progress accountId={accountId} optionId={optionId} />}
  </details>;
}
function Progress({ accountId, optionId }: { accountId: string; optionId: string }) {
  const resource = useAsyncResource(() => communicationRequest('packageProgress', { accountId, optionId }), [accountId, optionId], { live: true, clearDataOnError: () => true });
  if (resource.error) return <p role="alert">{resource.error} <Button variant="link" onClick={() => void resource.refetch()}>Retry progress</Button></p>;
  if (!resource.data) return <p className="small muted">Checking package progress…</p>;
  const { items } = resource.data, recorded = items.filter(i => !!i.policyId).length, complete = items.filter(i => i.stage === 'COMPLETE').length;
  return <div className="package-progress__body">
    {!!resource.data.coverageProblems?.length && <div className="package-readiness"><strong>Package still needs review</strong><ul>{resource.data.coverageProblems.map(problem => <li key={problem}>{problem}</li>)}</ul><p>Existing policy records remain recorded. Resolve the remaining coverage before continuing.</p></div>}
    {!resource.data.selected && <p className="small muted">This option has not been selected for binding.</p>}
    <div className="package-progress__summary"><strong>{recorded} of {items.length} policy records</strong><span>{complete} handoffs complete</span></div>
    <ul>{items.map(item => <li key={item.quoteId}>
      <div><strong>{item.carrierName || item.lines.join(' / ') || 'Coverage to review'}</strong>{item.carrierName && <p>{item.lines.join(' / ') || 'Coverage to review'}</p>}{item.optional && <span className="workflow-tag">Optional · selected</span>}
        <p>{item.policyNumber || item.detail}</p>{item.policyNumber && <p>{item.detail}</p>}
        {item.followUpAt && <small>Carrier follow-up: {new Date(item.followUpAt).toLocaleDateString()}</small>}
      </div>
      <div className="package-progress__next"><span className={`progress-state${item.stage === 'COMPLETE' ? ' progress-state--complete' : ''}`}>{PACKAGE_PROGRESS_LABELS[item.stage]}</span>
        {item.policyId ? <a href={accountPath(accountId, { tab: 'policies' })}>Open handoff</a> : <a href="#quote-list">Review quote</a>}
      </div>
    </li>)}</ul>
    <p className="small muted">Each carrier requires its own confirmation. A partially bound package still has outstanding coverage work.</p>
  </div>;
}
