import { useState } from 'react';
import { formatUsdCents } from "../../../shared/money";
import type { IntakeWorkspace } from '../../../shared/commissionIntake';
import { payrollApprovalIssues,payrollCutoffIssue,type PayrollWorkspace } from '../../../shared/commissionPayroll';
import { batchPaidCents,type CommissionOverview } from '../../../shared/commissions';
import { allWithAuthorizationPriority } from '../lib/allWithAuthorizationPriority';
import { isAuthorizationError } from '../../../shared/authorizationError';
import { commissionWorkflowAction as commissionAction } from '../lib/commissions';
import { displayPolicyNumber } from '../lib/commissionPolicySearch';
import { statementProgress } from '../lib/commissionStatementProgress';
import { useCommissionPreference, useCommissionWorkflow,type CommissionDestination } from '../lib/commissionWorkflow';
import { useAsyncResource } from '../lib/useAsyncResource';
import type { CommissionExceptionWorkspace } from './CommissionExceptions';
import { Button } from './ui/Button';
import { Input } from './ui/Input';

const categories = { all:'All work', statement:'Source review', payment:'Carrier payments', payroll:'Payroll', review:'Other decisions' };
type Category = Exclude<keyof typeof categories, 'all'>;
type Work = {
  id: string; category: Category; priority: number; due: string; dateLabel: string;
  title: string; detail: string; action: string; target: CommissionDestination; keywords?: string;
};

export default function CommissionWorkQueue({ data, onAccessDenied }: { data: CommissionOverview; onAccessDenied: (error: unknown) => void }) {
  const { navigate } = useCommissionWorkflow();
  const [filter, setFilter] = useCommissionPreference<keyof typeof categories>('queue-category','all');
  const [query, setQuery] = useState('');
  const resource = useAsyncResource(async () => {
    try {
      const [inbox, payroll, reviews] = await allWithAuthorizationPriority([
        commissionAction<IntakeWorkspace>('intakeWorkspace', {}),
        commissionAction<PayrollWorkspace>('payrollWorkspace', {}),
        commissionAction<CommissionExceptionWorkspace>('commissionExceptions', {}),
      ]);
      if (![inbox.intakes,inbox.settlements,payroll.cycles,reviews.departures,reviews.adjustments,reviews.earnings].every(Array.isArray)) throw new Error('Commission work is unavailable. Refresh to load the complete queue.');
      return { inbox, payroll, reviews };
    } catch (error) { if (isAuthorizationError(error)) onAccessDenied(error); throw error; }
  }, [], { live: { topics: ['OWNER'], protectEdits: true } });
  if (!resource.data) return <section className="card"><h2>Work queue</h2><p role={resource.error ? 'alert' : 'status'}>{resource.error || 'Loading current work…'}</p>{resource.error && <Button onClick={() => void resource.refetch()}>Retry work queue</Button>}</section>;
  const { inbox, payroll, reviews } = resource.data;
  const cycles = payroll.cycles.filter(c => c.status === 'OPEN').sort((a,b) => a.cutoff.localeCompare(b.cutoff));
  // A date can suggest a monthly run. Only its actual run preview can
  // establish coverage, eligibility and employee amounts.
  const monthly = cycles.filter(c => c.cycleType !== 'OFF_CYCLE' && !c.sourceSettlementIds &&
    !c.selectedEarningKeys && !c.producerIds?.length);
  const items: Work[] = [];
  for (const s of inbox.intakes) {
    if (s.status !== 'OPEN') continue;
    const {review,complete,pending,partial,balance,bankPending} = statementProgress(s,inbox.settlements,inbox.receiptTotals?.[s.id]);
    if (complete) continue;
    const first = pending[0];
    const affected = first && monthly.find(c => first.receivedOn <= c.cutoff);
    const detail = [
      first && 'Payment recorded '+first.receivedOn,
      partial && formatUsdCents(balance!)+' remaining',
      review ? 'Review source and policy matches' :
        bankPending ? 'Bank activity pending · check again after it clears' :
        first ? 'Check payroll calculations' : !partial && 'Awaiting carrier payment',
    ].filter(Boolean).join(' · ');
    items.push({
      id:'statement:'+s.id, category:review?'statement':'payment',
      priority:affected?0:first?1:review?3:4, due:affected?.cutoff??first?.receivedOn??s.documentReceivedOn,
      dateLabel:affected?'Next monthly cutoff':first?'Received':'Statement arrived',
      title:s.reference, detail, keywords:[s.carrierName,s.statementDate,s.documentReceivedOn].join(' '),
      action:review?'Review source rows':partial?'Review balance':bankPending?'Check bank activity':first?'Review settlement':'Review carrier payment',
      target:{tab:'run',intakeId:s.id,originTab:'queue',...(affected?{cycleId:affected.id}:{}),
        ...(!review && (!first || partial)?{intakeStep:2}:{})}
    });
  }
  for (const d of inbox.deposits ?? []) if (d.status === 'AWAITING_REMITTANCE') {
    const affected = monthly.find(c => d.receivedOn <= c.cutoff);
    items.push({id:'deposit:'+d.id,category:'payment',dateLabel:affected?'Next monthly cutoff':'Received',priority:affected?0:1,due:affected?.cutoff??d.receivedOn,title:d.payor+' · '+formatUsdCents(d.totalCents),detail:'Awaiting remittance · '+d.reference,action:'Match deposit',target:{tab:'statements',depositId:d.id,intakeId:''}});
  }
  for (const s of data.statements.filter(s => s.status === 'DRAFT')) {
    const affected = monthly.find(c => s.receivedOn <= c.cutoff);
    items.push({id:'legacy:'+s.id,category:'statement',dateLabel:affected?'Next monthly cutoff':'Received',priority:affected?0:1,due:affected?.cutoff??s.receivedOn,title:s.reference,detail:'Earlier received statement needs reconciliation',action:'Review reconciliation',target:{tab:'statements',statementId:s.id}});
  }
  for (const c of payroll.cycles.filter(c => c.status === 'APPROVED')) {
    const issue=(payroll.deliveries??[]).some(d=>d.cycleId===c.id&&d.cycleRevision===c.revision&&(d.status==='FAILED'||d.status==='UNKNOWN'||!!d.failureState));
    const paid=(payroll.batches??[]).filter(b=>c.batchIds.includes(b.id)).reduce((n,b)=>n+batchPaidCents(b),0);
    items.push({id:'approved:'+c.id,category:'payroll',dateLabel:'Payday',priority:2,due:c.payDate,
      title:'Approved payroll · '+(c.reason||c.id),detail:issue?'Review report delivery evidence':c.reviewRequired||
        (c.totalCents>paid?formatUsdCents(c.totalCents-paid)+' employee payment remaining':'Check recorded payments against the approved report'),
      action:issue?'Review delivery':'Review approved payroll',
      target:issue?{tab:'payroll',cycleId:c.id}:{tab:'run',cycleId:c.id,originTab:'queue'}});
  }
  for (const c of cycles) {
    const cutoffWait = payrollCutoffIssue(c);
    const reviewCount = payrollApprovalIssues(c).filter(issue => issue !== cutoffWait).length;
    const detail = reviewCount ? reviewCount + ' review item' + (reviewCount === 1 ? '' : 's') + ' to resolve' :
      cutoffWait ? 'Waiting for the ' + c.cutoff + ' receipt cutoff to end' :
      c.preview?.entryCount === 0 ? 'No earnings in this preview. Check for unposted receipts or an unused run.' :
      'Check included receipts and employee amounts before approval.';
    items.push({ id:'cycle:'+c.id,category:'payroll',dateLabel:'Receipt cutoff', priority:2, due:c.cutoff,
      title:(c.cycleType==='OFF_CYCLE'?'Supplemental payroll · ':'Payroll · ')+(c.reason||c.payDate||c.id), detail,
      action:'Review payroll', target:{tab:'run',cycleId:c.id,originTab:'queue'}});
  }
  for (const c of reviews.departures.filter(c => c.status !== 'CLOSED')) items.push({ id:'departure:'+c.id,category:'review',dateLabel:'Review on',priority:2,due:c.reviewOn,title:c.producerName+' · departure review',detail:'Review terms, held earnings and payment decisions',action:'Resolve departure',target:{tab:'exceptions',departureId:c.id}});
  for (const a of reviews.adjustments.filter(a => a.status === 'DRAFT')) items.push({id:'adjustment:'+a.id,category:'review',dateLabel:'Effective',priority:2,due:a.effectiveOn,title:'Compensation adjustment',detail:a.reason,action:'Review adjustment',target:{tab:'exceptions',adjustmentId:a.id}});
  for (const p of data.policies) for (const hold of p.reviewHolds ?? []) if (hold.status === 'OPEN') items.push({id:'hold:'+p.id+':'+hold.id,category:'review',dateLabel:'Due',priority:2,due:hold.dueOn,title:displayPolicyNumber(p.policyNumber,p.id)+' · '+hold.category.toLowerCase(),detail:hold.note,action:'Resolve policy review',target:{tab:'ledger',policyId:p.id}});
  for (const e of reviews.earnings.filter(e => e.status === 'REVIEW')) items.push({id:'earning:'+e.id,category:'review',dateLabel:'Received',priority:2,due:e.receivedOn,title:e.producerName+' · '+e.policyNumber,detail:'Review carrier adjustment or recovery evidence',action:'Resolve earnings review',target:{tab:'exceptions',earningId:e.id}});
  items.sort((a,b) => a.priority-b.priority || a.due.localeCompare(b.due) || a.id.localeCompare(b.id));
  const needle = query.trim().toLowerCase();
  const results = items.filter(item => [item.title,item.detail,item.due,item.keywords].join(' ').toLowerCase().includes(needle));
  const visible = filter==='all' ? results : results.filter(item=>item.category===filter);
  const stale = resource.error || resource.refreshError;
  return <section className="card commission-work-queue" aria-label="Outstanding work">
    <div className="commission-section-heading">
      <div><h2>Outstanding work</h2><p>Recorded receipts come first. Open a payroll to confirm which receipts it includes.</p></div>
      <div className="intake-actions">
        <Button disabled={!!stale} onClick={() => navigate({tab:"statements",depositId:"new",intakeId:""})}>Log carrier deposit</Button>
        <Button disabled={resource.loading} onClick={() => void resource.refetch()}>Refresh work queue</Button>
      </div>
    </div>
    {stale&&<p role="alert" className="commission-notice">Updates paused. Refresh the work queue to continue. {stale}</p>}
    <div className="commission-queue-filters">
      <label className="field">Search work queue
        <Input type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Carrier, reference, employee or date"/>
      </label>
      <div role="group" aria-label="Work type" className="intake-actions">
        {(Object.keys(categories) as (keyof typeof categories)[]).map(key=><Button key={key} className="ui-button--choice"
          aria-pressed={filter===key} onClick={()=>setFilter(key)}>
          {categories[key]} ({key==='all'?results.length:results.filter(item=>item.category===key).length})
        </Button>)}
      </div>
    </div>
    <p className="small muted" role="status">{!items.length?'No unfinished commission work.':
      !visible.length?'No matching work.':visible.length+' of '+items.length+' items'}
      {(query||filter!=='all')&&<Button variant="link" onClick={()=>{setQuery('');setFilter('all');}}>Clear filters</Button>}
    </p>
    {visible.map(item => <div className="commission-work-item" key={item.id}>
      <div><strong>{item.title}</strong><p>{item.detail}</p><small>{item.dateLabel} · {item.due}</small></div>
      <Button disabled={!!stale} onClick={() => navigate(item.target)}>{item.action}</Button>
    </div>)}
  </section>;
}
