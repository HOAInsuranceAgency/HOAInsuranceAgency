import type { HandoffResources as Resources } from '../../../shared/salesProgress';
import { accountPath } from '../../../shared/crmRoutes';
import './SalesProgress.css';
const labels: Record<string, string> = { DRAFT: 'Draft', SENT: 'Awaiting payment', PAID: 'Paid', VOID: 'Voided', PROCESSING: 'Payment processing', PAYMENT_FAILED: 'Payment failed' };
export default function HandoffResources({ accountId, policyId, resource }: { accountId: string; policyId: string; resource?: Resources['policies'][number] }) {
  if (!resource) return <p className="small muted">Linked records could not be matched to this policy. Refresh the policy list before reviewing billing.</p>;
  const documents = resource.documents, invoices = resource.invoices;
  return <section className="handoff-resources" aria-label="Linked policy records">
    <div><div className="handoff-resources__heading"><strong>Policy documents</strong><a href={accountPath(accountId, { tab: 'documents', link: `policy:${policyId}` })}>Open documents</a></div>
      {!documents.length ? <p className="small muted">No documents linked to this policy yet.</p> : <details><summary>{documents.length} linked document{documents.length === 1 ? '' : 's'} · {documents.filter(d => !!d.deliveredAt).length} delivery records</summary>
        <ul>{documents.map(d => <li key={d.id}><a href={accountPath(accountId, { tab: 'documents', link: d.link || `policy:${policyId}` })}>{d.name}</a><small>{d.deliveredAt ? `Delivery recorded ${new Date(d.deliveredAt).toLocaleDateString()}` : 'Delivery not recorded'}</small></li>)}</ul>
      </details>}
    </div>
    <div><div className="handoff-resources__heading"><strong>Billing status</strong><a href={accountPath(accountId, { tab: 'invoices' })}>Open billing</a></div>
      {!invoices.length ? <p className="small muted">No CRM invoice linked to this policy.</p> : <ul>{invoices.map(i => <li key={i.id}><div><a href={accountPath(accountId, { tab: 'invoices', invoice: i.id })}>{i.number || 'Draft invoice'}</a>{i.shared && <small>Shared across policies</small>}</div><span className={`progress-state${i.status === 'PAID' ? ' progress-state--complete' : i.status === 'PAYMENT_FAILED' ? ' progress-state--attention' : ''}`}>{labels[i.status] || i.status}</span></li>)}</ul>}
    </div>
    <p className="handoff-resources__note">Billing updates automatically when all linked invoices are paid. Verify document delivery before recording it.</p>
  </section>;
}
