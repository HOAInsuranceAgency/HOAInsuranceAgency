import type { ReactNode } from 'react';
import { fmtDate, fmtMoney, type Account } from '../lib/client';
import { Badge, statusBadge, ACCOUNT_STAGE_BADGE } from '../lib/badges';
import { ACCOUNT_TYPE_OPTIONS } from '../../../shared/enums';
import './LeadWorkspaceHeader.css';

export function AccountHeading({ account }: { account: Account }) {
  const type = ACCOUNT_TYPE_OPTIONS.find((option) => option.value === account.type)?.label ?? account.type;
  const lead = account.stage === 'LEAD';
  return (
    <div className="account-heading">
      <h1>{account.name} <Badge {...statusBadge(ACCOUNT_STAGE_BADGE, account.stage)} /></h1>
      <div className="account-heading-meta">
        {type && <span className="account-heading-type">{type}</span>}
        {!lead && <span>{[account.city, account.state].filter(Boolean).join(', ') || 'No location'}</span>}
        {lead && account.createdAt && <span>Entered {fmtDate(account.createdAt.slice(0, 10))}</span>}
        {account.convertedAt && <span>Client since {fmtDate(account.convertedAt.slice(0, 10))}</span>}
      </div>
    </div>
  );
}

export default function LeadWorkspaceHeader({ account, status, followUpOn, followUpUnavailable }: { account: Account; status?: ReactNode; followUpOn?: string | null; followUpUnavailable?: boolean }) {
  return <header className="lead-workspace-header">
    <div className="lead-workspace-title">
      <p className="lead-workspace-eyebrow">{account.stage === 'CLIENT' ? 'Client workspace' : 'Lead workspace'}</p>
      <AccountHeading account={account} />
    </div>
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
