import type { ReactNode } from 'react';
import { fmtDate, fmtMoney, type Account } from '../lib/client';
import { Badge, statusBadge, ACCOUNT_STAGE_BADGE } from '../lib/badges';
import './LeadWorkspaceHeader.css';

export default function LeadWorkspaceHeader({ account, status, followUpOn, followUpUnavailable }: { account: Account; status?: ReactNode; followUpOn?: string | null; followUpUnavailable?: boolean }) {
  return <header className="lead-workspace-header">
    <div className="lead-workspace-title"><div><p className="lead-workspace-eyebrow">{account.stage === 'CLIENT' ? 'Client workspace' : 'Lead workspace'}</p><h1>{account.name} <Badge {...statusBadge(ACCOUNT_STAGE_BADGE, account.stage)} /></h1></div></div>
    <div className="lead-workspace-facts">
      <div className="lead-workspace-status">{status ?? <dl><dt>Status</dt><dd>{account.stage === 'CLIENT' ? 'Bound' : 'New'}</dd></dl>}</div>
      <dl><dt>Renewal date</dt><dd>{account.currentPolicyExpiration ? fmtDate(account.currentPolicyExpiration) : 'Not recorded'}</dd></dl>
      <dl><dt>Follow up date</dt><dd>{followUpUnavailable ? 'Unavailable' : followUpOn === undefined && account.stage === 'LEAD' ? 'Loading…' : followUpOn ? fmtDate(followUpOn) : 'Not scheduled'}</dd></dl>
      <dl><dt>City / State</dt><dd>{[account.city, account.state].filter(Boolean).join(', ') || 'Not recorded'}</dd></dl>
      <dl><dt># of Units</dt><dd>{account.unitCount ?? 'Not recorded'}</dd></dl>
      <dl><dt>Total Insured value</dt><dd>{account.totalInsuredValue != null ? fmtMoney(account.totalInsuredValue) : 'Not recorded'}</dd></dl>
    </div>
  </header>;
}
