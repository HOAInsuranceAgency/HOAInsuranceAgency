import CommissionSetupQueue from './CommissionSetupQueue';
import CrmCommissionWorkspace from './CrmCommissionWorkspace';
import { getCommissionStorageKey } from '../../lib/commissionSession';
import { useEffect,useRef,useState } from 'react';
import CommissionExceptions from '../../components/CommissionExceptions';
import CommissionIntake from '../../components/CommissionIntake';
import CommissionPanel from '../../components/CommissionPanel';
import CommissionPolicyLink from '../../components/CommissionPolicyLink';
import CommissionWorkQueue from '../../components/CommissionWorkQueue';
import { LiveStatus } from '../../components/LiveStatus';
import { ReportContext } from '../../components/ReportDownload';
import { Button } from '../../components/ui/Button';
import { useIsOwner } from '../../lib/auth';
import { useEditProtection } from '../../lib/commissionEditProtection';
import { readCommissions } from '../../lib/commissions';
import { CommissionWorkflowContext,type CommissionDestination } from '../../lib/commissionWorkflow';
import { useAsyncResource } from '../../lib/useAsyncResource';
import { liveUpdates } from '../../lib/liveUpdates';

import { AccountClassificationResource } from './AccountClassifications';
import { IpfsFees } from './IpfsFees';
import { Ledger } from './CommissionLedger';
import { Settings } from './CommissionSettings';
import { CommissionAccessContext,FinancialStale } from './context';
import { BatchList,Payroll } from './Payroll';
import { Statements } from './StatementReconciliation';

export default function Commissions() {
  const owner = useIsOwner();
  // Unmount private data/forms immediately on role switch, including pending requests.
  return <CommissionView key={owner ? 'owner' : 'self'} owner={owner} />;
}

export function CommissionView({ owner }: { owner: boolean }) {
  // This staging shell predates the app-wide live provider. Keep commission
  // polling scoped to the signed-in user and stop it when this view unmounts.
  useEffect(() => {
    let active = true;
    let stop: (() => void) | undefined;
    void getCommissionStorageKey().then(key => {
      if (active) stop = liveUpdates.start(`${key}:${owner ? 'owner' : 'self'}`);
    }).catch(() => {});
    return () => { active = false; stop?.(); };
  }, [owner]);
  const { requestLeave } = useEditProtection();
  const resource = useAsyncResource(readCommissions, [], {
    errorMessage: 'Could not load commissions.',
    clearDataOnError: () => true,
    live: { topics: ['CRM', 'OWNER', 'PERSONAL'] },
  });
  const [target, setTarget] = useState<CommissionDestination>(() => ({ tab: owner ? (new URLSearchParams(window.location.search).get('tab') === 'settings' ? 'settings' : 'run') : 'ledger' }));
  const [storageKey, setStorageKey] = useState<string>();
  const tab = target.tab;
  const interacted = useRef(false);
  const navigate = (next: CommissionDestination) => requestLeave(() => {
    interacted.current = true;
    setTarget(next);
    if (storageKey) try { localStorage.setItem(storageKey + ':location', JSON.stringify(next)); } catch { /* Optional browser preferences. */ }
  });
  const remember = (patch: Partial<CommissionDestination>) => setTarget(previous => {
    interacted.current = true;
    const next={...previous,...patch};
    if(storageKey) try{localStorage.setItem(storageKey+':location',JSON.stringify(next));}catch{/* Optional preferences. */}
    return next;
  });
  useEffect(() => {
    if (!owner) return;
    let active = true;
    void getCommissionStorageKey().then(key => {
      if (!active) return;
      setStorageKey(key);
      try {
        const saved = JSON.parse(localStorage.getItem(key + ':location') ?? 'null') as CommissionDestination | null;
        if (!interacted.current && saved && !window.location.search.includes('tab=settings')) setTarget({tab:'run'});
      } catch { /* Optional browser preferences. */ }
    }).catch(() => {});
    return () => { active = false; };
  }, [owner]);
  useEffect(() => {
    if (storageKey && interacted.current) try { localStorage.setItem(storageKey + ':location', JSON.stringify(target)); } catch { /* Optional browser preferences. */ }
  }, [storageKey, target]);
  const snapshot = resource.data;
  return (
    <FinancialStale.Provider value={!!resource.refreshError || !!resource.error}><ReportContext.Provider value={{ disabled: resource.loading || !!resource.refreshing || !!resource.refreshError || !!resource.error, asOf: resource.updatedAt ? new Date(resource.updatedAt) : null }}><CommissionAccessContext.Provider value={resource.invalidate}><CommissionWorkflowContext.Provider value={{ target, navigate, storageKey, remember }}><div className={"commissions"+(owner&&tab==='run'?" commissions-run-page":"")}>
      {!(owner&&tab==='run')&&<header>
        <p className="muted small">
          {owner ? 'Owner · private commission management' : 'Your commission statements'}
        </p>
        <div className="commission-page-heading"><h1>Commissions</h1>
        </div>
        <p className="muted">
          Track expected revenue, carrier receipts, producer earnings, and confirmed payments.
        </p>
      </header>}
      {owner&&tab!=='run'&&<nav className="commission-record-navigation" aria-label="Commission workspace"><Button onClick={()=>navigate({tab:'run'})}>Back to current payroll</Button>{[{value:'statements',label:'Statement history'},{value:'queue',label:'All unfinished statements'},{value:'ledger',label:'Ledger'},{value:'ipfs',label:'IPFS fees'},{value:'exceptions',label:'Corrections & exceptions'},{value:'settings',label:'Agreements & setup'}].map(item=><Button variant="link" key={item.value} onClick={()=>navigate({tab:item.value})}>{item.label}</Button>)}</nav>}
      <LiveStatus resource={resource} />
      {resource.error && (
        <p className="error-text" role="alert">
          {resource.error}
        </p>
      )}
      <fieldset id={owner ? "commissions-panel" : undefined} aria-label="Commission workspace content" className="commission-workspace" disabled={!!resource.refreshError || !!resource.error}>
      {!snapshot ? (
        !resource.error && <p>Loading commissions…</p>
      ) : (
        <>
          {owner && tab==='run' && !!snapshot.pendingSetups?.length &&
            <CommissionSetupQueue items={snapshot.pendingSetups} refresh={resource.refetch} stale={!!resource.refreshError||!!resource.error}/>}
          {owner && tab === 'run' && <CrmCommissionWorkspace data={snapshot} refresh={resource.refetch} denied={resource.invalidate}
            renderPolicySetup={(policyNumber, carrierId, adopted) => <CommissionPolicyLink policyNumber={policyNumber} carrierId={carrierId} data={snapshot} refresh={resource.refetch} adopted={adopted} denied={resource.invalidate} renderAccountSetup={(id, saved) => <AccountClassificationResource id={id} onSaved={saved} />} />} />}
          {owner && tab === 'queue' && <CommissionWorkQueue data={snapshot} onAccessDenied={resource.invalidate} />}
          {tab === 'ledger' && <Ledger data={snapshot} owner={owner} refresh={resource.refetch} />}
          {owner && tab === 'ipfs' && <IpfsFees key={target.policyId ?? 'all'} initialPolicyId={target.policyId} policies={snapshot.policies} refresh={resource.refetch} />}
          {owner && tab === 'settings' && <Settings data={snapshot} refresh={resource.refetch} />}
          {owner && ['statements', 'payroll'].includes(tab) && <div className="commission-action-bar"><Button variant="secondary" onClick={() => navigate({tab:'statements',intakeId:''})}>Statement inbox</Button><Button variant="secondary" onClick={() => navigate({tab:'payroll'})}>All payroll cycles & history</Button></div>}
          {owner && tab === 'statements' && (
            <><CommissionIntake data={snapshot} refreshLedger={resource.refetch} onAccessDenied={resource.invalidate}
              renderPolicySetup={(policyNumber, carrierId, adopted) => <CommissionPolicyLink policyNumber={policyNumber} carrierId={carrierId} data={snapshot} refresh={resource.refetch} adopted={adopted} denied={resource.invalidate} renderAccountSetup={(id, saved) => <AccountClassificationResource id={id} onSaved={saved} />} />} />
            <CommissionPanel open={!!target.statementId} title="Earlier reconciliation records" hint="Review existing drafts and posted statement history"><Statements data={snapshot} refresh={resource.refetch} /></CommissionPanel></>
          )}
          {owner && tab === 'exceptions' && <CommissionExceptions refreshLedger={resource.refetch} onAccessDenied={resource.invalidate} />}
          {owner && tab === 'payroll' && <Payroll data={snapshot} refresh={resource.refetch} reviewStatements={() => navigate({ tab: 'statements' })} />}
          {!owner && <BatchList batches={snapshot.batches} />}
        </>
      )}
    </fieldset></div></CommissionWorkflowContext.Provider></CommissionAccessContext.Provider></ReportContext.Provider></FinancialStale.Provider>
  );
}
