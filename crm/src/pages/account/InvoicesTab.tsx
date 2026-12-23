import { carrierFeeOnly } from '../../../../shared/carrierFeeOnly';
import RecordTabStatus from "../../components/RecordTabStatus";
import { invoiceDisplayStatus, isNonpayableAdjustmentStatement } from '../../../../shared/invoicePaymentStatus';
import { usesIpfs } from "../../../../shared/ipfsCollection";
import { useAccountPermissions } from '../../components/AccountPermissions';
import { assertGraphqlErrors } from '../../lib/apiResponse';
import { reserveInvoiceNumber } from '../../lib/billingApi';
import { Button } from "../../components/ui/Button";
import { Select } from "../../components/ui/Select";
import { Table } from "../../components/ui/Table";
import { useRef, useState } from "react";
import { client, fmtDate, type Contact, type Invoice, type InvoiceLine, type Policy, type Quote } from "../../lib/client";
import { listAllPages } from "../../../../shared/pagination";
import { isAuthorizationError } from "../../../../shared/authorizationError";
import { allWithAuthorizationPriority } from "../../lib/allWithAuthorizationPriority";
import { useAsyncResource } from "../../lib/useAsyncResource";
import { SaveStatus, useSaveStatus } from "../../components/SaveStatus";
import { BillingFlowchart } from "../../components/billing-flowchart/BillingFlowchart";
import { InvoiceEditor } from "../../components/InvoiceEditor";
import { formatMoney, invoiceTotals, premiumLineFromPolicy } from "../../../../shared/invoiceTotals";
import {
  brokerFeeLineFromSource,
  findAdjustmentOriginal,
  passThroughLinesFromSource,
  sourceChargeLineId,
  invoiceableQuotes,
  liveAnchorIds,
  seededLineDescription,
  seededQuoteLineDescription,
  unbilledAgencyPolicies,
} from "../../lib/invoiceSeed";
import { isOpenQuoteStatus } from "../../../../shared/quoteStatus";
import { isGroupedInvoice } from "../../../../shared/groupedInvoiceGuard";
import { Badge, INVOICE_STATUS_BADGE, statusBadge } from "../../lib/badges";

/**
 * Everything this association has been billed.
 *
 * ## Why the account and not the policy
 *
 * Billing first lived on a policy page, because an invoice usually bills a
 * policy. But `Invoice.accountId` is required and `policyId` is not — a fee, a
 * cancellation adjustment, or a bill spanning two policies has no single policy
 * to sit under, and those had nowhere to be created at all. Worse, the account
 * is the thing a producer actually opens: answering "what does this association
 * owe us" meant opening each policy in turn and holding the answer in your head.
 *
 * ## One row each, opened on request
 *
 * Every invoice used to render its whole editor, so an account with six of them
 * was six stacked tables and six Send blocks — several screens of controls for
 * records that are finished and are only being looked up. The table answers the
 * lookup; expanding answers the edit.
 */

/** ISO day, `days` from the given ISO day. */
export function addDays(isoDay: string, days: number): string {
  // Parsed as UTC and shifted in whole days, so a machine west of Greenwich
  // cannot land the result on the day before the one it printed.
  const d = new Date(`${isoDay}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** How long an association gets to pay, unless a producer changes it. */
export const DEFAULT_TERM_DAYS = 14;

export function InvoicesTab({ accountId, initialInvoiceId }: { accountId: string; initialInvoiceId?: string }) {
  return (
    <>
      <BillingFlowchart />
      <InvoicesTabContent key={`${accountId}:${initialInvoiceId ?? ""}`} accountId={accountId} initialInvoiceId={initialInvoiceId} />
    </>
  );
}

function InvoicesTabContent({ accountId, initialInvoiceId }: { accountId: string; initialInvoiceId?: string }) {
  const res = useAsyncResource(
    async () => {
      /**
       * Invoices, their lines, the policies and the contacts, together.
       *
       * The lines are needed by the table — every total on it is computed from
       * them, since no total is stored — and by the seeding rule, which has to
       * know which policies are already billed. Fetching them per-invoice would
       * be one round trip per row to render a summary.
       */
      const [invoices, lines, policies, quotes, contacts] = await allWithAuthorizationPriority([
        listAllPages((nextToken) =>
          client.models.Invoice.list({
            filter: { accountId: { eq: accountId } },
            nextToken,
          })
        ),
        listAllPages((nextToken) =>
          client.models.InvoiceLine.list({
            filter: { accountId: { eq: accountId } },
            nextToken,
          })
        ),
        listAllPages((nextToken) =>
          client.models.Policy.list({
            filter: { accountId: { eq: accountId } },
            nextToken,
          })
        ),
        listAllPages((nextToken) =>
          client.models.Quote.list({
            filter: { accountId: { eq: accountId } },
            nextToken,
          })
        ),
        listAllPages((nextToken) =>
          client.models.Contact.list({
            filter: { accountId: { eq: accountId } },
            nextToken,
          })
        ),
      ]);
      return {
        invoices: invoices as Invoice[],
        lines: lines as InvoiceLine[],
        policies: policies as Policy[],
        quotes: quotes as Quote[],
        contacts: contacts as Contact[],
      };
    },
    [accountId],
    { initialData: null, errorMessage: "Failed to load invoices", clearDataOnError: isAuthorizationError, live: { intervalMs: 30_000 } }
  );

  const permissions = useAccountPermissions();
  const createStatus = useSaveStatus();
  const creating = useRef(false);
  const [openId, setOpenId] = useState<string | null>(initialInvoiceId ?? null);
  const [editorBusy, setEditorBusy] = useState(false);
  /** "policy:<id>" | "quote:<id>" — the anchor the next invoice bills. */
  const [anchorKey, setAnchorKey] = useState("");
  /**
   * W8: every invoice bills exactly one policy or quote, chosen HERE, and an
   * anchor carries one live invoice at a time — PAID and VOID free the slot
   * for endorsement and audit billing. The picker below simply doesn't offer
   * a busy anchor; the send Lambda enforces the same rule again.
   */
  async function newInvoice() {
    const loaded = res.data;
    if (!loaded || !anchorAvailable || creating.current) return;
    creating.current = true;
    const [kind, anchorId] = anchorKey.split(":", 2);
    await createStatus.run(
      async () => {
        const policy = kind === "policy" ? loaded.policies.find((p) => p.id === anchorId) : null;
        const quote = kind === "quote" ? loaded.quotes.find((q) => q.id === anchorId) : null;
        const source = policy ?? quote;
        const adjustment = policy ? findAdjustmentOriginal(policy, loaded.invoices, loaded.lines) : null;
        if (usesIpfs(source)) throw new Error("IPFS collects from the client. Skip the HOA CRM invoice.");
        if ((source?.brokerFee ?? 0) > 0 && source?.billType !== "AGENCY") throw new Error("Broker fees require agency billing. Correct the source quote before invoicing.");
        /**
         * The number is reserved before the row exists, so two producers
         * clicking at once cannot collide. If the create then fails the number
         * is spent and the sequence has a gap — the trade this scheme makes
         * deliberately: gaps are explainable, reuse is not.
         */
        const number = await reserveInvoiceNumber();

        const today = new Date().toISOString().slice(0, 10);
        const { data, errors } = await client.models.Invoice.create({
          accountId,
          number,
          status: "DRAFT",
          sourcePricingVersion: adjustment ? 2 : 1,
          ...(adjustment ?? {}),
          issuedAt: today,
          dueAt: !adjustment && (source?.brokerFee ?? 0) > 0 ? today : addDays(today, DEFAULT_TERM_DAYS),
          ...(kind === "policy" ? { policyId: anchorId } : { quoteId: anchorId }),
        });
        assertGraphqlErrors({ errors });
        if (!data) throw new Error(errors?.[0]?.message ?? "Couldn't create the invoice.");
        // Creation has committed even if seeding fails. Show that invoice and
        // remove its anchor from the picker before attempting another write.
        res.setData(cur => cur ? { ...cur, invoices: [data, ...cur.invoices] } : cur);
        setAnchorKey("");

        // Seed the client's recorded premium; actual supplier remittance stays
        // blank until reviewed in the existing cost column.
        const created: InvoiceLine[] = [];
        if (adjustment) {
          try {
            const line = await client.models.InvoiceLine.create({ id: `invoice:${data.id}:adjustment`, invoiceId: data.id,
              accountId, policyId: policy!.id, kind: "ENDORSEMENT", description: "Endorsement or audit adjustment",
              retailAmount: null, costAmount: null, sortOrder: 0 });
            assertGraphqlErrors(line);
            if (!line.data) throw new Error("Adjustment line was not saved.");
            created.push(line.data);
          } catch {
            setOpenId(data.id);
            throw new Error("Adjustment invoice created, but its blank adjustment line could not be saved. Reopen this invoice before sending; do not create another invoice.");
          }
        } else if (source && source.billType !== "DIRECT") {
          const { retailAmount, costAmount } = premiumLineFromPolicy(source);
          try {
          const line = await client.models.InvoiceLine.create({
            invoiceId: data.id,
            accountId,
            ...(policy ? { policyId: policy.id } : {}),
            kind: "PREMIUM",
            id: `invoice:${data.id}:premium`,
            description: policy
              ? seededLineDescription(policy)
              : seededQuoteLineDescription(quote!),
            sortOrder: 0,
            retailAmount,
            costAmount,
          });
          if (line.errors?.length || !line.data) {
            throw new Error("Premium line was not saved.");
          }
          created.push(line.data);
          } catch {
            setOpenId(data.id);
            throw new Error("Invoice created, but its premium line couldn't be added. Reopen this invoice to refresh its source charges; do not create another invoice.");
          }
        }

        if (source && !adjustment) {
          try {
            for (const charge of passThroughLinesFromSource(source, policy?.id)) {
              const line = await client.models.InvoiceLine.create({ id: sourceChargeLineId(data.id, charge.sourceQuoteChargeId), invoiceId: data.id, accountId, ...charge, sortOrder: created.length });
              assertGraphqlErrors(line);
              if (!line.data) throw new Error("Supplier charge was not saved.");
              created.push(line.data);
            }
          } catch {
            setOpenId(data.id);
            await res.refetch();
            throw new Error("Invoice created, but its supplier charges and taxes could not all be saved. Reopen this invoice before sending; do not create another invoice.");
          }
          const feeLine = brokerFeeLineFromSource(source, policy?.id);
          const paidInvoices = new Set(loaded.invoices.filter(i => i.status === "PAID").map(i => i.id));
          const alreadyCollected = feeLine && (Number(policy?.brokerFeeCollected ?? 0) > 0 || loaded.lines.some(l => l.brokerFeeQuoteId === feeLine.brokerFeeQuoteId && paidInvoices.has(l.invoiceId)));
          if (feeLine && !alreadyCollected) {
            const fee = await client.models.InvoiceLine.create({ id: `invoice:${data.id}:broker-fee`, invoiceId: data.id, accountId, ...feeLine, sortOrder: created.length });
            if (fee.errors?.length || !fee.data) {
              setOpenId(data.id);
              await res.refetch();
              throw new Error("Invoice created, but its broker fee line could not be saved. Reopen the invoice before sending.");
            }
            created.push(fee.data);
          }
        }
        res.setData((cur) =>
          cur
            ? {
                ...cur,
                lines: [...cur.lines, ...created],
              }
            : cur
        );
        setOpenId(data.id);
        return adjustment ? "Adjustment invoice created — enter only the endorsement or audit change and its actual supplier cost."
          : source?.billType === "DIRECT" ? "HOA broker fee invoice created." : "Invoice created — enter actual carrier/wholesaler remittance cost.";
      },
      { errorMessage: "Couldn't create an invoice." }
    );
    creating.current = false;
  }

  if (!res.loaded) return <p className="muted small">Loading…</p>;
  const readError = res.error && <p className="error-text">{res.error} <Button type="button" disabled={res.loading} onClick={() => void res.refetch()}>Retry invoices</Button></p>;
  if (!res.data) return readError || null;

  const { invoices, lines, policies, quotes, contacts } = res.data;
  // Newest first: the one someone came here for is almost always the last made.
  const ordered = [...invoices].sort((a, b) =>
    (b.createdAt ?? "").localeCompare(a.createdAt ?? "")
  );
  const open = ordered.find((i) => i.id === openId) ?? null;

  // PAID and VOID free the slot — voiding a bill is how a policy gets
  // billed again. The rule itself is the pure module's, with its tests.
  const busyAnchors = liveAnchorIds(invoices, lines);
  // Payment releases a premium invoice slot for adjustments, never a second original fee.
  const paidIds = new Set(invoices.filter(i=>i.status==='PAID').map(i=>i.id));
  const settledFees = new Set(lines.filter(l=>l.kind==='BROKER_FEE' && paidIds.has(l.invoiceId)).map(l=>l.brokerFeeQuoteId));
  for (const policy of policies) {
    if (policy.groupedDraftInvoiceId) busyAnchors.add(policy.id);
    if (policy.quoteId && (policy.groupedDraftInvoiceId || (!carrierFeeOnly(policy) && policy.carrierBillType === "DIRECT" && policy.carrierBillToAgency !== true))) busyAnchors.add(policy.quoteId);
  }
  const adjustmentOriginals = new Map(policies.map(policy => [policy.id, findAdjustmentOriginal(policy, invoices, lines)]));
  const initialPolicyIds = new Set(unbilledAgencyPolicies(policies, busyAnchors).map(policy => policy.id));
  const openPolicies = policies.filter(policy => carrierFeeOnly(policy)
    ? policy.status === "ACTIVE" && !!policy.quoteId && !settledFees.has(policy.quoteId) && !policy.brokerFeeCollected && !busyAnchors.has(policy.id) && !busyAnchors.has(policy.quoteId)
    : !usesIpfs(policy) && policy.billType !== "DIRECT" && (policy.carrierBillType !== "DIRECT" || policy.carrierBillToAgency === true) && !busyAnchors.has(policy.id)
    && (!policy.quoteId || !busyAnchors.has(policy.quoteId))
    && (initialPolicyIds.has(policy.id) || adjustmentOriginals.get(policy.id)));
  const openQuotes = invoiceableQuotes(quotes, busyAnchors, isOpenQuoteStatus)
    .filter(quote=>!carrierFeeOnly(quote) || !settledFees.has(quote.id));
  const anchorAvailable = openPolicies.some(policy => anchorKey === `policy:${policy.id}`) ||
    openQuotes.some(quote => anchorKey === `quote:${quote.id}`);
  return (
    <>
      {readError}
      {res.refreshError && <p className="error-text" role="alert">Payment status could not refresh. Showing the last loaded invoices. <Button variant="link" disabled={res.loading || res.refreshing} onClick={() => void res.refetch()}>Retry payment status</Button></p>}
      {!res.error && !res.refreshError && <RecordTabStatus label="Invoice work summary" metrics={[
        {label:"Drafts",value:invoices.filter(i=>i.status==='DRAFT').length},
        {label:"Awaiting payment",value:invoices.filter(i=>['SENT','PAYMENT_FAILED'].includes(invoiceDisplayStatus(i))&&!isNonpayableAdjustmentStatement(i)).length},
        {label:"Processing",value:invoices.filter(i=>i.status==='PROCESSING').length},
        {label:"Failed invoices",value:invoices.filter(i=>invoiceDisplayStatus(i)==='PAYMENT_FAILED').length,attention:true},
        {label:"Paid",value:invoices.filter(i=>i.status==='PAID').length},
      ]}>{invoices.some(i=>invoiceDisplayStatus(i)==='PAYMENT_FAILED') ? "Open failed invoices to review the payment attempt and client follow-up. A failed attempt leaves the invoice outstanding." : invoices.some(i=>i.status==='PROCESSING') ? "Payment is processing. Wait for confirmation before following up with the client." : invoices.some(i=>i.status==='DRAFT') ? "Open draft invoices to confirm charges, recipient and payment terms before sending." : "Review invoice status and due dates below. Choose an eligible policy or quote when you need a new invoice."}</RecordTabStatus>}
      <div className="card invoice-record-list">
        <div className="card-head">
          <h2>Invoices</h2>
          <div className="inline-actions">
            <SaveStatus {...createStatus.status} />
            <Select
              aria-label="Bill which policy or quote"
              value={anchorKey}
              disabled={createStatus.busy}
              onChange={(e) => setAnchorKey(e.target.value)}
            >
              <option value="">Bill which policy or quote…</option>
              {openPolicies.map((p) => (
                <option key={p.id} value={`policy:${p.id}`}>
                  {p.policyNumber?.trim() ||
                    (p.lines ?? []).filter(Boolean).join(", ") ||
                    "Policy"}
                  {p.effectiveDate ? ` (${p.effectiveDate})` : ""}
                  {p.billType ? "" : " — bill type not recorded"}
                  {p.status && p.status !== "ACTIVE" ? ` — ${p.status.replaceAll("_", " ").toLowerCase()}` : ""}
                  {carrierFeeOnly(p) ? " — HOA broker fee only" : adjustmentOriginals.get(p.id) ? " — endorsement/audit adjustment" : ""}
                </option>
              ))}
              {openQuotes.map((q) => (
                <option key={q.id} value={`quote:${q.id}`}>
                  Quote — {(q.lines ?? []).filter(Boolean).join(", ") || "coverage"}
                  {q.effectiveDate ? ` (${q.effectiveDate})` : ""}{carrierFeeOnly(q) && " — HOA broker fee only"}
                </option>
              ))}
            </Select>
            <Button variant="primary"
              type="button"

              disabled={!permissions.invoice || createStatus.busy || editorBusy || !anchorAvailable}
              onClick={() => void newInvoice()}
            >
              New invoice
            </Button>
          </div>
        </div>
        {openPolicies.length === 0 && openQuotes.length === 0 && (
          <p className="muted small">
            Every policy and open quote either has a live invoice already or
            isn't agency-billed. One live invoice per policy or quote — void
            or collect the existing one to bill again.
          </p>
        )}

        {ordered.length === 0 ? (
          <p className="muted small">
            Nothing billed yet. Choose the policy or quote to bill — the
            invoice opens with its premium line ready to price.
          </p>
        ) : (
          <div className="table-wrap">
            <Table>
              <thead>
                <tr>
                  <th>Invoice</th>
                  <th>Issued</th>
                  <th>Due</th>
                  <th>Status</th>
                  <th className="num">Total</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {ordered.map((inv) => {
                  const own = lines.filter((l) => l.invoiceId === inv.id);
                  const isOpen = inv.id === openId;
                  return (
                    <tr key={inv.id} className={isOpen ? "ui-table-row-selected" : undefined}>
                      <td>{inv.number ?? "—"}{isGroupedInvoice(inv) && <span className="muted small"> · {inv.status === "DRAFT" ? "Combined draft" : "Combined invoice"}</span>}</td>
                      <td>{fmtDate(inv.issuedAt)}</td>
                      <td>{fmtDate(inv.dueAt)}</td>
                      <td>
                        <Badge {...statusBadge(INVOICE_STATUS_BADGE, invoiceDisplayStatus(inv))} />
                      </td>
                      <td className="num">
                        {formatMoney(invoiceTotals(own).retail)}
                      </td>
                      <td className="row-action">
                        <Button variant="link"
                          type="button"

                          aria-expanded={isOpen}
                          disabled={createStatus.busy || editorBusy}
                          onClick={() => setOpenId(isOpen ? null : inv.id)}
                        >
                          {isOpen ? "Close" : "Open"}
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          </div>
        )}
      </div>

      {open && (
        <InvoiceEditor
          // Keyed, so opening a different invoice remounts rather than carrying
          // the previous one's unsaved input across.
          key={open.id}
          invoice={open}
          onBusyChange={setEditorBusy}
          onGroupedRestored={res.refetch}
          policies={policies}
          quotes={quotes}
          contacts={contacts}
          onChange={(next) =>
            res.setData((cur) =>
              cur
                ? {
                    ...cur,
                    invoices: cur.invoices.map((i) => (i.id === next.id ? next : i)),
                  }
                : cur
            )
          }
          onLinesChange={(invoiceId, next) =>
            res.setData((cur) =>
              cur
                ? {
                    ...cur,
                    lines: [
                      ...cur.lines.filter((l) => l.invoiceId !== invoiceId),
                      ...next,
                    ],
                  }
                : cur
            )
          }
          onDeleted={() => {
            setOpenId(null);
            res.setData((cur) =>
              cur
                ? { ...cur, invoices: cur.invoices.filter((i) => i.id !== open.id) }
                : cur
            );
          }}
        />
      )}
    </>
  );
}

export default InvoicesTab;
