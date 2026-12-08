import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Account } from '../../src/lib/client';
import type { LeadSnooze } from '../../../shared/leadSnooze';
import LeadWorkspaceHeader from '../../src/components/LeadWorkspaceHeader';
import LeadProgressSelect from '../../src/components/LeadProgressSelect';
import { AccountPermissions } from '../../src/components/AccountPermissions';
import { account } from './fixtures';
import '../../src/styles.css';
import './review.css';
function Review() {
  const [snooze, setSnooze] = useState<LeadSnooze | null | undefined>(undefined);
  const [destination, setDestination] = useState('');
  return <div className="header-review">
    <aside className="header-review-brand"><img src="/logo.png" alt="HOA Insurance Agency"/><span>LEAD WORKSPACE REVIEW</span></aside>
    <main><div className="header-review-tools"><div><p className="muted small">LOCAL REVIEW · FICTIONAL RECORD · NO CONNECTED SERVICES</p><h2>Lead status &amp; header</h2></div><nav aria-label="Review scenarios"><a href="/">Editable lead</a><a href="/?scenario=read-only">Read-only</a><a href="/?scenario=read-error">Read failure</a></nav></div>
      <AccountPermissions accountId={account.id}><LeadWorkspaceHeader account={account as Account}
        followUpOn={snooze?.followUpOn} followUpUnavailable={snooze === null}
        status={<LeadProgressSelect accountId={account.id} onSnoozeChange={setSnooze} onNavigate={setDestination}/>}/></AccountPermissions>
      <section className="card header-review-guide"><h2>Review this first release</h2><p>Change the status, then try Declined or Follow Up. A future follow-up date is required before either change saves. Bound stays controlled by the existing binding process.</p><p className="muted">The full record tabs remain unchanged in this PR. This focused preview uses the actual new header and status controls; sample changes reset on reload.</p>{destination && <p role="status">In the CRM, this action opens the {destination} tab.</p>}</section>
    </main></div>;
}
createRoot(document.getElementById('root')!).render(<Review/>);
