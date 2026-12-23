import { usesIpfs } from "../../../../shared/ipfsCollection";
import RecordTabStatus from "../../components/RecordTabStatus";
import type {HandoffView} from '../../../../shared/policyHandoff';
import PolicyHandoffs from '../../components/PolicyHandoff';
import { useRef, useState } from "react";
import { useIsOwner } from "../../lib/auth";
import { usePolicyNumberRefresh } from "../../lib/policyNumberUpdates";
import { displayPolicyNumber, carrierPolicyNumber } from "../../lib/commissionPolicySearch";
import {
  client,
  fmtDate,
  fmtMoney,
  friendlyError,
  listAllPages,
  type Carrier,
  type Policy,
} from "../../lib/client";
import { useAsyncResource } from "../../lib/useAsyncResource";
import { BILL_TYPE_SHORT, POLICY_STATUSES } from "../../lib/enums";
import { useSort, SortTh } from "../../lib/useSort";
import { commissionCell, termsSummary } from "../../components/QuotesPanel";
import PolicyCharges from "../../components/PolicyCharges";
import CoverageForm from "../../components/CoverageForm";
import { SaveStatus, type SaveStatusValue } from "../../components/SaveStatus";
import { isAuthorizationError } from "../../lib/authorizationError";
import { Button } from "../../components/ui/Button";
import { useAccountPermissions } from "../../components/AccountPermissions";
import { useAgencyDay } from "../../lib/useAgencyDay";
import UnitOwnerLetter from "../../features/unitOwnerLetter/UnitOwnerLetter";
import { letterSources, type Source } from "../../features/unitOwnerLetter/letter";

type PoliciesProps = { accountId: string; accountName?: string };

export function PoliciesTab(props: PoliciesProps) {
  return <AccountPolicies key={props.accountId} {...props} />;
}

function AccountPolicies({ accountId, accountName = "" }: PoliciesProps) {
  const owner = useIsOwner();
  const { edit } = useAccountPermissions();
  const today = useAgencyDay();
  const [letter, setLetter] = useState<{ sources: Source[]; initialId?: string }>();
  const [documentRevision, setDocumentRevision] = useState(0);
  const [work,setWork]=useState<HandoffView[]>();
  const [handoffPolicyIds,setHandoffPolicyIds]=useState<string[]>([]);
  const [editing, setEditing] = useState<Policy | null>(null);
  const updates = useRef(new Set<string>());
  const [rowStatus, setRowStatus] = useState<Record<string, SaveStatusValue>>({});
  const saving = Object.values(rowStatus).some(status => status.state === "saving");

  const policyRes = useAsyncResource(
    () =>
      listAllPages((nextToken) =>
        client.models.Policy.list({
          filter: { accountId: { eq: accountId } },
          nextToken,
        })
      ),
    [accountId],
    { initialData: [] as Policy[], errorMessage: "Failed to load policies", clearDataOnError: isAuthorizationError }
  );
  const policies = policyRes.data;
  const setPolicies = policyRes.setData;
  // Identity-stable, so CoverageForm's `onSaved` no longer closes over a
  // fresh function every render.
  const refresh = policyRes.refetch;
  usePolicyNumberRefresh(refresh, { includeCurrentTab: true });
  const currentPolicy = policies.find(p=>p.id===editing?.id);

  // A separate resource keeps policy refreshes from re-reading the carriers.
  const carrierRes = useAsyncResource(
    () => listAllPages(nextToken => client.models.Carrier.list({ nextToken })),
    [],
    { initialData: [] as Carrier[], errorMessage: "Failed to load carriers", clearDataOnError: isAuthorizationError }
  );
  const carrierRows = carrierRes.data;

  async function updatePolicy(id: string, patch: Partial<Policy>) {
    // Each row owns its request and feedback. Rapid clicks on one policy
    // cannot duplicate its write or suppress a distinct policy's change.
    if (updates.current.has(id)) return;
    updates.current.add(id);
    setRowStatus(previous => ({ ...previous, [id]: { state: "saving" } }));
    try {
      const { data, errors } = await client.models.Policy.update({ id, ...patch });
      if (errors?.length || !data) throw new Error(errors?.[0]?.message);
      setPolicies(ps => ps.map(p => p.id === id ? data : p));
      setRowStatus(previous => ({ ...previous, [id]: { state: "saved", message: "Policy updated." } }));
    } catch (error) {
      setRowStatus(previous => ({ ...previous, [id]: {
        state: "error", message: friendlyError(error, "Couldn't update that policy."),
      } }));
    } finally { updates.current.delete(id); }
  }

  // Carrier picker order only — no header to click, so the default stands.
  const { sorted: carriers } = useSort(carrierRows, { name: (c) => c.name }, "name");

  const carrierName = (id: string | null | undefined) =>
    carriers.find((c) => c.id === id)?.name ?? "—";

  // Most recently effective policy first, as the fetch used to order them.
  const { sorted, sortKey, dir, toggle } = useSort(
    policies,
    {
      number: (p) => p.policyNumber,
      carrier: (p) => (p.carrierId ? carrierName(p.carrierId) : null),
      lines: (p) => (p.lines ?? []).filter(Boolean).join(", "),
      billType: (p) => usesIpfs(p) ? "IPFS" : p.billType,
      premium: (p) => p.premium,
      commission: (p) => p.commissionPct,
      effective: (p) => p.effectiveDate,
      expires: (p) => p.expirationDate,
      bound: (p) => p.datePolicyBound,
      status: (p) => p.status,
    },
    "effective",
    "desc"
  );

  const handoffs=work?.filter(h=>h.accountId===accountId&&policies.some(p=>p.id===h.policyId))??[];
  const sources = edit ? letterSources(accountId, sorted, carriers, today, handoffs) : [];
  const propertyIds = sources.filter(s => s.lines.includes('property')).map(s => s.policy.id);
  const letterDisabled = saving || !!editing || policyRes.loading || !carrierRes.loaded || carrierRes.loading ||
    !!(policyRes.error || policyRes.refreshError || carrierRes.error || carrierRes.refreshError);
  const letterAction = (id: string, disabled = false) => propertyIds.includes(id) && (
    <Button variant="pill" controlSize="compact" disabled={disabled || letterDisabled}
      onClick={() => setLetter({ sources, initialId: id })}>Prepare unit owner letter</Button>
  );
  const remaining=handoffs.flatMap(h=>h.tasks.filter(t=>t.status!=='DONE'));
  const billingOpen=remaining.some(t=>t.id==='invoicePreparation');
  const setupOpen=remaining.some(t=>t.id==='commissionSetup');
  const handoffSummary=remaining.some(t=>t.id!=='invoicePreparation'&&t.id!=='commissionSetup') ? 'Follow the open servicing tasks below for each policy.'
    : billingOpen ? 'Review linked invoices and any outstanding payments. Billing updates automatically.'
    : setupOpen ? 'HR needs to review commission terms. The handoff updates as each policy is set up.'
    : handoffs.length===policies.length ? 'Handoff complete. No outstanding tasks for these policies.' : undefined;
  return (
    <div className="card">
      <h2>Policies</h2>
      {letter && edit && <UnitOwnerLetter {...letter} {...{ accountId, accountName, today, carriers }}
        onClose={() => setLetter(undefined)} onSaved={() => setDocumentRevision(n => n + 1)} />}
      <p className="record-section-intro">Review recorded coverage, then track issuance, policy review and delivery in the handoff checklist.</p>
      {policyRes.loaded && !policyRes.error && !policyRes.refreshError && <RecordTabStatus label="Policy work summary" metrics={[
        {label:'Recorded policies',value:policies.length},
        {label:'Marked active',value:policies.filter(p=>p.status==='ACTIVE').length},
        {label:'Number not recorded',value:policies.filter(p=>!carrierPolicyNumber(p.policyNumber,p.id)).length,attention:true},
      ]}>{!policies.length ? 'Policies appear after binding is recorded. Review client authorization and carrier confirmation in Quotes.'
        : handoffs.some(h=>h.discrepancy&&!h.discrepancy.resolvedAt) ? 'Resolve the policy discrepancy before review and delivery.'
        : handoffs.some(h=>h.policyNumberChange?.status==='PENDING') ? 'A final policy number is awaiting review.'
        : policies.some(p=>!carrierPolicyNumber(p.policyNumber,p.id)) ? 'Obtain missing policy numbers from the carrier. For managed handoffs, propose the final number for review before delivery.'
        : handoffSummary ?? 'Confirm policy issuance, review and delivery. A recorded policy number alone does not confirm that these steps are complete.'}</RecordTabStatus>}
      <PolicyHandoffs onSummary={setWork} onLoaded={setHandoffPolicyIds} accountId={accountId}
        documentRevision={documentRevision} letterAction={letterAction}
        policyNumbers={Object.fromEntries(policies.map(p=>[p.id,displayPolicyNumber(p.policyNumber,p.id)]))}/>

      {editing && currentPolicy && (
        <CoverageForm
          key={editing.id}
          kind="policy"
          managedPolicyNumber={handoffPolicyIds.includes(editing.id)}
          linkedNumberEdit={owner && currentPolicy.commissionSnapshotId && !handoffPolicyIds.includes(editing.id) ? {
            policy: currentPolicy, refresh,
            saved: (policyNumber,updatedAt) => setPolicies(rows=>rows.map(row=>
              row.id===editing.id ? {...row,policyNumber,updatedAt} : row)),
          } : undefined}
          accountId={accountId}
          carriers={carriers}
          existing={editing}
          onSaved={() => {
            setEditing(null);
            refresh();
          }}
          onCancel={() => setEditing(null)}
        />
      )}

      {/* Surfaced rather than ignored: without carriers every row's carrier
          column reads "—", indistinguishable from a policy with none set. */}
      {carrierRes.error && <p className="error-text" role="alert">
        {carrierRes.error}{" "}
        <button className="secondary" disabled={carrierRes.loading} onClick={() => void carrierRes.refetch()}>Retry carriers</button>
      </p>}
      {policyRes.error && <p className="error-text" role="alert">
        {policyRes.error}{" "}
        <button className="secondary" disabled={policyRes.loading} onClick={() => void refresh()}>Retry policies</button>
      </p>}

      {!policyRes.loaded || (policyRes.loading && policies.length === 0) ? (
        <p className="muted small">Loading…</p>
      ) : policies.length === 0 ? (
        !policyRes.error && <p className="muted small">
          No policies. Policies are created by binding a quote.
        </p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <SortTh label="Policy #" colKey="number" sortKey={sortKey} dir={dir} onToggle={toggle} />
                <SortTh label="Carrier" colKey="carrier" sortKey={sortKey} dir={dir} onToggle={toggle} />
                <SortTh label="Lines" colKey="lines" sortKey={sortKey} dir={dir} onToggle={toggle} />
                <SortTh label="Bill" colKey="billType" sortKey={sortKey} dir={dir} onToggle={toggle} />
                <SortTh label="Premium" colKey="premium" sortKey={sortKey} dir={dir} onToggle={toggle} />
                <SortTh label="Commission" colKey="commission" sortKey={sortKey} dir={dir} onToggle={toggle} />
                <th>Terms</th>
                <SortTh label="Effective" colKey="effective" sortKey={sortKey} dir={dir} onToggle={toggle} />
                <SortTh label="Expires" colKey="expires" sortKey={sortKey} dir={dir} onToggle={toggle} />
                <SortTh label="Bound" colKey="bound" sortKey={sortKey} dir={dir} onToggle={toggle} />
                <SortTh label="Status" colKey="status" sortKey={sortKey} dir={dir} onToggle={toggle} />
                <th></th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((p) => (
                <tr key={p.id}>
                  {/* Not a link any more. The policy page existed to host
                      billing, and billing is now the account's Invoices tab —
                      what remained was a read-only restatement of this row.
                      Editing is the button at the end of it. */}
                  <td>{displayPolicyNumber(p.policyNumber,p.id)}</td>
                  <td className="small">{carrierName(p.carrierId)}</td>
                  <td className="small">{(p.lines ?? []).filter(Boolean).join(", ") || "—"}</td>
                  {/* Blank for anything bound before the field existed, which
                      is honest — "Direct" would be a guess about money. */}
                  <td className="small">{usesIpfs(p) ? "IPFS" : BILL_TYPE_SHORT[p.billType ?? ""] ?? "—"}{p.carrierBillToAgency && " · carrier direct"}{usesIpfs(p) && p.ipfsAgreementRef && <div>Agreement {p.ipfsAgreementRef}</div>}</td>
                  <td>{fmtMoney(p.premium)}<PolicyCharges source={p} />{(p.brokerFeeRefunded ?? 0) > 0 && <div className="small muted">{fmtMoney(p.brokerFeeRefunded)} HOA broker fee refunded</div>}</td>
                  <td className="small">{commissionCell(p)}</td>
                  <td className="small">{termsSummary(p)}</td>
                  <td>{fmtDate(p.effectiveDate)}</td>
                  <td>{fmtDate(p.expirationDate)}</td>
                  {/* Stamped by the bind flow; blank for policies bound
                      before the field existed. */}
                  <td>{fmtDate(p.datePolicyBound?.slice(0, 10))}</td>
                  <td>
                    <select
                      aria-label={`Status for policy ${displayPolicyNumber(p.policyNumber,p.id)}`}
                      disabled={rowStatus[p.id]?.state === "saving" || policyRes.loading || Boolean(policyRes.error) || Boolean(editing)}
                      value={p.status}
                      onChange={(e) =>
                        updatePolicy(p.id, { status: e.target.value as Policy["status"] })
                      }
                    >
                      {POLICY_STATUSES.map((s) => (
                        <option key={s}>{s}</option>
                      ))}
                    </select>
                    <SaveStatus {...(rowStatus[p.id] ?? { state: "idle" })} />
                  </td>
                  <td>
                    <button className="link" disabled={saving || policyRes.loading || Boolean(policyRes.error) || Boolean(editing) || !carrierRes.loaded || carrierRes.loading || Boolean(carrierRes.error)} onClick={() => setEditing(p)}>
                      Edit
                    </button>
                    {/* Older policies can predate handoffs. Wait for the handoff list before offering a row action. */}
                    {work && !handoffPolicyIds.includes(p.id) && letterAction(p.id)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
