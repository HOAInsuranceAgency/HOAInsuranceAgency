import { CommissionNavigation, CommissionSectionHeader } from './CommissionNavigation';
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
import { usePolicyNumberRefresh } from '../../lib/policyNumberUpdates';

import { AccountClassificationResource } from './AccountClassifications';
import { IpfsFees } from './IpfsFees';
import { Ledger } from './CommissionLedger';
import { Settings } from './CommissionSettings';
import { CommissionAccessContext,FinancialStale } from './context';
import { BatchList,Payroll } from './Payroll';
import { Statements } from './StatementReconciliation';
import './CommissionWorkspace.css';

export default function Commissions() {
  const owner = useIsOwner();
  // Unmount private data/forms immediately on role switch, including pending requests.
  return <CommissionView key={owner ? 'owner' : 'self'} owner={owner} />;
}

export function CommissionView({ owner }: { owner: boolean }) {
  const [session, setSession]=useState(0);
  return <CommissionSession key={session} owner={owner} freshAccount={session>0} restart={()=>setSession(previous=>previous+1)} />;
}

function CommissionSession({ owner, freshAccount, restart }: { owner:boolean; freshAccount:boolean; restart:()=>void }) {
  const identity=useRef<string>();
  const [storageKey, setStorageKey] = useState<string>();
  const [checking, setChecking]=useState(false);
  const [sessionError,setSessionError]=useState('');
  // This staging shell predates the app-wide live provider. Keep commission
  // polling scoped to the signed-in user and stop it when this view unmounts.
  useEffect(() => {
    let active = true;
    let stop: (() => void) | undefined;
    void getCommissionStorageKey().then(key => {
      if (!active) return;
      identity.current=key;
      if (owner) setStorageKey(key);
      stop = liveUpdates.start(`${key}:${owner ? 'owner' : 'self'}`);
    }).catch(() => {});
    return () => { active = false; stop?.(); };
  }, [owner]);
  const { requestLeave } = useEditProtection();
  const resource = useAsyncResource(readCommissions, [], {
    errorMessage: 'Could not load commissions.',
    live: { topics: ['CRM', 'OWNER', 'PERSONAL'] },
  });
  // A linked-number correction should reach an open match even during an edit,
  // when unrelated background reads are deliberately paused.
  usePolicyNumberRefresh(resource.refetch);
  const [target, setTarget] = useState<CommissionDestination>(() => {
    if (!owner) return {tab:'ledger'};
    if (freshAccount) return {tab:'run'};
    const query = new URLSearchParams(window.location.search);
    const policyId = query.get('policyId');
    if(query.get('tab')==='ledger' && policyId) return {tab:'ledger',policyId};
    const section=query.get('tab');
    if (section==='history') return {tab:'run',openHistory:true};
    if (section==='statements') return {tab:'statements',intakeId:''};
    return {tab:section && ['queue','settings','ledger','ipfs','exceptions'].includes(section)?section:'run'};
  });
  const tab = target.tab;
  const interacted = useRef(false);
  // Only keep a route back to the current user's work for this session.
  // The payroll and statement screens re-read saved data on return.
  const returnRun = useRef<CommissionDestination>();
  const navigate = (next: CommissionDestination) => requestLeave(() => {
    if (tab === 'run' && next.tab !== 'run' && next.payrollPhase) {
      const { cycleId, payrollPhase, intakeId, intakeStep, decisionRowId, originTab } = next;
      returnRun.current = { tab:'run', cycleId, payrollPhase, intakeId, intakeStep, decisionRowId, originTab };
      next = { ...next, intakeId:next.tab==='statements'?'':undefined, cycleId:undefined, payrollPhase:undefined,
        intakeStep:undefined, decisionRowId:undefined, originTab:undefined };
    } else if (next.tab === 'run') {
      if (returnRun.current && !next.cycleId && !next.openHistory && !next.newIntake && !next.intakeId) next = returnRun.current;
      returnRun.current = undefined;
    }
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
  async function retryAccess() {
    if (resource.data) { await resource.refetch(); return; }
    setChecking(true);
    setSessionError('');
    try {
      const verified=await getCommissionStorageKey();
      // A different identity gets new navigation, live subscriptions and
      // authorization reads. Never continue the previous account's editor.
      if (verified!==identity.current) { restart(); return; }
      await resource.refetch();
    } catch {
      setSessionError('Sign in to the CRM, then retry commission access.');
    } finally { setChecking(false); }
  }
  useEffect(() => {
    if (storageKey && interacted.current) try { localStorage.setItem(storageKey + ':location', JSON.stringify(target)); } catch { /* Optional browser preferences. */ }
  }, [storageKey, target]);
  const snapshot = resource.data;
  return (
    <FinancialStale.Provider value={!!resource.refreshError || !!resource.error}><ReportContext.Provider value={{ disabled: resource.loading || !!resource.refreshing || !!resource.refreshError || !!resource.error, asOf: resource.updatedAt ? new Date(resource.updatedAt) : null }}><CommissionAccessContext.Provider value={resource.invalidate}><CommissionWorkflowContext.Provider value={{ target, navigate, storageKey, remember }}><div className={"commissions "+(owner&&tab==='run'?"commissions-run-page":"commissions-section-page")} data-commission-page={tab}>
      {!(owner&&tab==='run') && <CommissionSectionHeader owner={owner}>
        {tab==='ledger'&&target.settingsSection&&<Button onClick={()=>navigate({tab:'settings',settingsSection:target.settingsSection})}>Back to policy tracking</Button>}
      </CommissionSectionHeader>}
      <LiveStatus resource={resource} />
      {(resource.error || resource.refreshError) && <div className="commission-notice" role="alert">
        {resource.error && (/^no (?:current )?user[.!]?$/i.test(resource.error.trim())
          ? 'We could not verify your session. Sign in again if needed, then retry. Your saved drafts remain private.'
          : resource.error)}
        {sessionError && <p>{sessionError}</p>}
        <Button disabled={checking||resource.loading} onClick={()=>void retryAccess()}>{checking?'Checking access…':'Retry commission access'}</Button>
      </div>}
      <div className={owner&&tab!=='run'?'commission-workspace-frame':undefined}>
      {owner&&tab!=='run'&&<CommissionNavigation current={tab==='payroll'?'history':tab}
        go={navigate} history={()=>navigate({tab:'run',openHistory:true})} backToStatement={!!returnRun.current?.intakeId}/>}
      <fieldset id={owner ? "commissions-panel" : undefined} aria-label="Commission workspace content" className="commission-workspace" disabled={!!resource.refreshError || !!resource.error}>
      {!snapshot ? (
        !resource.error && <p>Loading commissions…</p>
      ) : (
        <>
          {owner && tab === 'run' && <CrmCommissionWorkspace data={snapshot} stale={!!resource.refreshError||!!resource.error} refresh={resource.refetch} denied={resource.invalidate}
            renderPolicySetup={(policyNumber, carrierId, adopted, sourceContext) => <CommissionPolicyLink sourceContext={sourceContext} policyNumber={policyNumber} carrierId={carrierId} data={snapshot} refresh={resource.refetch} adopted={adopted} denied={resource.invalidate} renderAccountSetup={(id, saved) => <AccountClassificationResource id={id} onSaved={saved} />} />} />}
          {owner && tab === 'queue' && <CommissionWorkQueue data={snapshot} onAccessDenied={resource.invalidate} />}
          {tab === 'ledger' && <Ledger data={snapshot} owner={owner} refresh={resource.refetch} />}
          {owner && tab === 'ipfs' && <IpfsFees key={target.policyId ?? 'all'} initialPolicyId={target.policyId} policies={snapshot.policies} refresh={resource.refetch} />}
          {owner && tab === 'settings' && <Settings data={snapshot} refresh={resource.refetch} />}
          {owner && tab==='payroll' && <div className="commission-action-bar"><Button onClick={()=>navigate({tab:'statements',intakeId:''})}>Statement inbox</Button></div>}
          {owner && tab === 'statements' && (
            <><CommissionIntake guided data={snapshot} refreshLedger={resource.refetch} onAccessDenied={resource.invalidate}
              renderPolicySetup={(policyNumber, carrierId, adopted, sourceContext) => <CommissionPolicyLink sourceContext={sourceContext} policyNumber={policyNumber} carrierId={carrierId} data={snapshot} refresh={resource.refetch} adopted={adopted} denied={resource.invalidate} renderAccountSetup={(id, saved) => <AccountClassificationResource id={id} onSaved={saved} />} />} />
            {!target.intakeId&&!target.depositId&&<CommissionPanel open={!!target.statementId} title="Earlier reconciliation records" hint="Review existing drafts and posted statement history"><Statements data={snapshot} refresh={resource.refetch} /></CommissionPanel>}
            {!target.intakeId&&!target.depositId&&<div className="commission-action-bar"><Button onClick={()=>navigate({tab:'payroll'})}>All payroll cycles & history</Button></div>}</>
          )}
          {owner && tab === 'exceptions' && <CommissionExceptions refreshLedger={resource.refetch} onAccessDenied={resource.invalidate} />}
          {owner && tab === 'payroll' && <Payroll data={snapshot} refresh={resource.refetch} reviewStatements={() => navigate({ tab: 'statements' })} />}
          {!owner && <BatchList batches={snapshot.batches} />}
        </>
      )}
    </fieldset></div></div></CommissionWorkflowContext.Provider></CommissionAccessContext.Provider></ReportContext.Provider></FinancialStale.Provider>
  );
}
