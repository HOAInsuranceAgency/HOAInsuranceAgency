import { useEffect, useRef, type ReactNode } from 'react';
import { Button } from '../../components/ui/Button';
import { useCommissionWorkflow, type CommissionDestination } from '../../lib/commissionWorkflow';

const sections = [
  ['queue', 'Work queue'],
  ['statements', 'Statements'],
  ['ledger', 'Ledger'],
  ['ipfs', 'IPFS fees'],
  ['exceptions', 'Corrections & exceptions'],
] as const;

const headings: Record<string, [string,string]> = {
  queue: ['Work queue', 'Review statements, follow up on payments and resolve outstanding payroll decisions.'],
  statements: ['Statements', 'Find a statement or match a deposit that arrived before its statement.'],
  ledger: ['Commission ledger', 'Look up posted receipts and employee payments. Review unposted carrier payments in the work queue.'],
  ipfs: ['IPFS fees', 'Record and reconcile premium finance fees separately from carrier statements.'],
  settings: ['Commission settings', 'Manage agreements, employee assignments, carriers, accounts, policy tracking and payroll schedules.'],
  exceptions: ['Corrections & exceptions', 'Review shared business, employee changes, adjustments and recoveries.'],
  payroll: ['Payroll records', 'Review saved schedules, report versions, submissions and employee payments.'],
};

type NavigationProps = {
  current: string;
  go: (destination: CommissionDestination) => void;
  history: () => void;
  busy?: boolean;
  historyDisabled?: boolean;
  backToStatement?: boolean;
  backToPayroll?: boolean;
  reviewingHistory?: boolean;
};

// One stable set of Owner destinations. Opening a section never starts a run.
export function CommissionNavigation({ current, go, history, busy, historyDisabled, backToStatement, backToPayroll, reviewingHistory }: NavigationProps) {
  const {target}=useCommissionWorkflow();
  const viewingDetail = (current==='statements' && !!(target.intakeId || target.statementId || target.depositId)) ||
    ((current==='ledger' || current==='ipfs') && !!target.policyId);
  const item=(key:string,label:string,select:()=>void,disabled=false) =>
    <Button key={key} id={'commission-'+key+'-link'} type="button" variant="link"
      aria-current={key===current || (key==='statements'&&current==='statement')?'page':undefined} disabled={busy||disabled} onClick={()=>{
        if (current!==key || viewingDetail || (key==='history'&&reviewingHistory)) select();
        else document.getElementById('commission-page-heading')?.focus();
      }}>{label}</Button>;
  return <nav className="commission-module-nav" aria-label="Commission workspace">
    {item('run',current==='run'?'Current payroll':backToPayroll?'Back to payroll':backToStatement?'Back to statement':'Back to current payroll',()=>go({tab:'run'}))}
    {sections.map(([tab,label])=>item(tab,label,()=>go(tab==='statements'?{tab,intakeId:''}:{tab})))}
    {item('history',reviewingHistory?'Back to history':'History',history,historyDisabled)}
    {item('settings','Commission settings',()=>go({tab:'settings'}))}
  </nav>;
}

export function CommissionSectionHeader({owner,backToStatement,children}:{
  owner:boolean; backToStatement:boolean; children?:ReactNode;
}) {
  const {target,navigate}=useCommissionWorkflow();
  const [heading,description]=owner?headings[target.tab]??headings.ledger:
    ['My commissions','Review your earnings, received commissions and payroll statements.'];
  const title=useRef<HTMLHeadingElement>(null);
  useEffect(()=>{
    // A direct link into an editor or setup section owns focus instead.
    if (target.settingsSection || target.policyId || target.intakeId || target.depositId || target.statementId ||
        target.earningId || target.adjustmentId || target.departureId) return;
    title.current?.focus({preventScroll:true});
    title.current?.closest('header')?.scrollIntoView?.({block:'start'});
  },[target.tab]);
  return <header className="lead-workspace-header commission-section-header">
    {owner&&<CommissionNavigation current={target.tab==='payroll'?'history':target.tab}
      go={navigate} history={()=>navigate({tab:'run',openHistory:true})} backToStatement={backToStatement}/>}
    <div className="lead-workspace-title crm-payroll-title">
      <div><p className="lead-workspace-eyebrow">{owner?'Commission workspace':'Employee workspace'}</p>
        <h1 ref={title} id="commission-page-heading" tabIndex={-1}>{heading}</h1>
        <p className="commission-page-description">{description}</p>
      </div>
      {owner&&<div className="monthly-actions">{children}
        <Button type="button" variant="primary" onClick={()=>navigate({tab:'run',newIntake:true,originTab:target.tab})}>Receive statement</Button>
      </div>}
    </div>
  </header>;
}
