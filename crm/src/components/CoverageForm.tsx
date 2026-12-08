import { listAllPages } from "../lib/pagination";
import { useAsyncResource } from "../lib/useAsyncResource";
import { useEffect, useRef, useState } from "react";
import {
  client,
  friendlyError,
  LINES_OF_BUSINESS,
  type Carrier,
  type Policy,
  type Quote,
} from "../lib/client";
import { useFormState } from "../lib/useFormState";
import { SELECTABLE_QUOTE_STATUSES } from "../lib/quoteStatus";
import {
  AGGREGATE_APPLIES_TO_OPTIONS,
  POLICY_STATUSES,
  REPLACEMENT_COST_OPTIONS,
} from "../lib/enums";
import { DateInput, MoneyInput, PercentInput } from "./inputs";
import { ipfsFeeSplit, ipfsFinancedCents, needsIpfsClosure, usesIpfs } from "../../../shared/ipfsCollection";
import { brokerFeeCents } from "../../../shared/brokerFees";
import { normalizeClientConditions, normalizePassThroughCharges, type PassThroughCharge } from "../../../shared/passThroughCharges";
import { formatMoney } from "../lib/invoiceTotals";

const CHARGE_KINDS = [["CARRIER_FEE", "Carrier fee"], ["WHOLESALER_FEE", "Wholesaler fee"], ["TAX", "Tax"], ["SURPLUS_LINES", "Surplus lines tax"], ["STAMPING_FEE", "Stamping fee"]] as const;

/**
 * Shared create/edit form for quotes and policies.
 *
 * A Policy is a Quote plus a policy number and a different status set, so
 * both use one form — otherwise the two field lists drift apart every time a
 * term is added. Quotes can be created here; policies only ever come into
 * existence by binding a quote, so policy mode is edit-only.
 */

const num = (v: string) => (v.trim() === "" ? null : Number(v));
// Read side: column value → input string, seeding the form below. This runs
// the opposite way from `formCodec`'s same-named `str` (input → column);
// adopting that codec is a separate migration.
const str = (v: number | null | undefined) => (v == null ? "" : String(v));

export default function CoverageForm({
  kind,
  accountId,
  carriers,
  existing,
  initialCarrierId = "",
  onSaved,
  onCancel,
}: {
  kind: "quote" | "policy";
  accountId: string;
  carriers: Carrier[];
  existing: Quote | Policy | null;
  initialCarrierId?: string;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const savingNow = useRef(false), mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const isPolicy = kind === "policy";
  const policies = useAsyncResource(() => isPolicy ? Promise.resolve([]) : listAllPages(token => client.models.Policy.list({ filter: { accountId: { eq: accountId } }, nextToken: token })), [accountId, isPolicy], { initialData: [] });
  const editing = !!existing;
  const asPolicy = existing as Policy | null;

  const [initialCommission] = useState(() => str(carriers.find(carrier => carrier.id === initialCarrierId)?.standardCommissionPct));
  const defaultedCarrier = useRef(carriers.some(carrier => carrier.id === initialCarrierId) ? initialCarrierId : '');
  const { form, setF, patch } = useFormState({
    carrierId: existing?.carrierId ?? initialCarrierId,
    renewalPolicyId: (existing as Quote | null)?.renewalPolicyId ?? "",
    offerExpiresAt: (existing as Quote | null)?.offerExpiresAt ?? "",
    policyNumber: asPolicy?.policyNumber ?? "",
    billType: existing?.billType ?? "",
    financeWithIpfs: usesIpfs(existing),
    ipfsAmountFinanced: str(existing?.ipfsAmountFinanced),
    ipfsPriorBrokerFees: str(existing?.ipfsPriorBrokerFees),
    ipfsReleaseReference: "",
    ipfsQuoteRef: (isPolicy ? asPolicy?.ipfsAgreementRef : (existing as Quote | null)?.ipfsQuoteRef) ?? "",
    carrierBillToAgency: existing?.carrierBillToAgency === true,
    // MEP rides along as underwriting data. Its screen — and auditable's,
    // and producer-of-record's — all retired 2026-08-24 by signed decision;
    // the form no longer asks any of them.
    mepPct: str(existing?.minimumEarnedPremiumPct),
    status: (existing?.status ?? (isPolicy ? "ACTIVE" : "DRAFT")) as string,
    lines: (existing?.lines ?? []).filter((l): l is string => !!l),
    premium: str(existing?.premium),
    commissionPct: editing ? str(existing?.commissionPct) : initialCommission,
    brokerFee: str(existing?.brokerFee ?? 0),
    passThroughCharges: normalizePassThroughCharges(existing?.passThroughCharges).map(charge => ({ ...charge, amount: String(charge.amountCents / 100) })),
    clientConditions: existing?.clientConditions ?? "",
    perOccDed: str(existing?.perOccurrenceDeductible),
    perUnitDed: str(existing?.perUnitDeductible),
    blanketLimit: str(existing?.blanketLimit),
    coinsurance: str(existing?.coinsurancePct),
    rcType: existing?.replacementCostType ?? "",
    // GL limits — these are what actually print on a certificate.
    glEachOcc: str(existing?.glEachOccurrence),
    glRented: str(existing?.glDamageToRentedPremises),
    glMed: str(existing?.glMedicalExpense),
    glPersAdv: str(existing?.glPersonalAdvInjury),
    glGenAgg: str(existing?.glGeneralAggregate),
    glProdAgg: str(existing?.glProductsCompletedOps),
    glClaimsMade: !!existing?.glClaimsMade,
    glAggApplies: existing?.glAggregateAppliesTo ?? "POLICY",
    effectiveDate: existing?.effectiveDate ?? "",
    expirationDate: existing?.expirationDate ?? "",
    notes: existing?.notes ?? "",
  });
  // Only autofill the carrier's standard rate on an untouched new quote —
  // never clobber a rate already negotiated on an existing record.
  //
  // Deliberately *not* a field of `form`: it is interaction history, not a
  // value. Deriving it from the form (current ≠ initial) would re-arm the
  // autofill the moment someone typed the standard rate back by hand.
  const [commissionTouched, setCommissionTouched] = useState(editing);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    // Carrier rows may arrive after the shortlist opens the new quote form.
    // Seed once per carrier, never replace an existing or manually entered rate.
    const carrier = carriers.find(item => item.id === form.carrierId);
    if (editing || commissionTouched || !carrier || defaultedCarrier.current === carrier.id) return;
    defaultedCarrier.current = carrier.id;
    patch({ commissionPct: str(carrier.standardCommissionPct) });
  }, [carriers, form.carrierId, editing, commissionTouched, patch]);

  const leavingIpfs = needsIpfsClosure(existing) && !form.financeWithIpfs;
  const lockedCollection = existing?.status === "BOUND" || (isPolicy && (usesIpfs(existing) || !!asPolicy?.carrierBillType));
  const collector = form.financeWithIpfs ? "IPFS" : form.billType;
  let feeSplit: ReturnType<typeof ipfsFeeSplit> | undefined;
  try {
    if (form.financeWithIpfs && Number(form.ipfsAmountFinanced) > 0) {
      feeSplit = ipfsFeeSplit({ ipfsAmountFinanced: Number(form.ipfsAmountFinanced), ipfsPriorBrokerFees: num(form.ipfsPriorBrokerFees), brokerFee: num(form.brokerFee) });
    }
  } catch { /* Incomplete amounts are still editable. */ }

  function toggleLine(line: string) {
    setF("lines", (ls) =>
      ls.includes(line) ? ls.filter((l) => l !== line) : [...ls, line]
    );
  }

  function pickCarrier(id: string) {
    if (commissionTouched) {
      setF("carrierId", id);
      return;
    }
    const std = carriers.find((c) => c.id === id)?.standardCommissionPct;
    patch({ carrierId: id, commissionPct: std != null ? String(std) : "" });
  }

  async function save() {
    if (savingNow.current) return;
    let brokerFee: number, passThroughCharges: PassThroughCharge[], clientConditions: string;
    const ipfsAmount = form.financeWithIpfs ? Number(form.ipfsAmountFinanced) : null;
    try {
      ipfsFinancedCents(ipfsAmount);
      if (form.financeWithIpfs) brokerFeeCents(num(form.ipfsPriorBrokerFees));
      if (leavingIpfs && !form.ipfsReleaseReference.trim()) throw new Error("Enter the IPFS closure reference.");
      brokerFee = brokerFeeCents(form.brokerFee.trim() === "" ? 0 : Number(form.brokerFee)) / 100;
      passThroughCharges = normalizePassThroughCharges(form.passThroughCharges.map(({ id, kind, description, amount }) => ({ id, kind, description, amountCents: brokerFeeCents(Number(amount)) })));
      clientConditions = normalizeClientConditions(form.clientConditions);
    }
    catch (error) { setError(error instanceof Error ? error.message : "Check the broker fee."); return; }
    if (brokerFee > 0 && form.billType !== "AGENCY") {
      setError("HOA broker fees require agency billing. Choose HOA CRM or IPFS before saving.");
      return;
    }
    if (
      form.effectiveDate &&
      form.expirationDate &&
      form.effectiveDate > form.expirationDate
    ) {
      setError("Effective date can't be after the expiration date.");
      return;
    }
    savingNow.current = true;
    setSaving(true);
    setError("");

    const shared = {
      carrierId: form.carrierId || null,
      lines: form.lines,
      premium: num(form.premium),
      commissionPct: num(form.commissionPct),
      ...(!isPolicy && existing?.status !== "BOUND" ? { brokerFee,
        ...(!existing || existing.billType !== form.billType || usesIpfs(existing) !== form.financeWithIpfs || (existing as Quote | null)?.clientBillingSelected ? { clientBillingSelected: !!form.billType } : {}),
        ...((form.financeWithIpfs && form.ipfsQuoteRef.trim()) || (existing as Quote | null)?.ipfsQuoteRef ? { ipfsQuoteRef: form.financeWithIpfs ? form.ipfsQuoteRef.trim() || null : null } : {}),
        ...(form.financeWithIpfs || usesIpfs(existing) ? { ipfsAmountFinanced: ipfsAmount } : {}),
        ...((form.financeWithIpfs && form.ipfsPriorBrokerFees !== "") || existing?.ipfsPriorBrokerFees != null ? { ipfsPriorBrokerFees: form.financeWithIpfs ? num(form.ipfsPriorBrokerFees) : null } : {}),
        ...(form.carrierBillToAgency || existing?.carrierBillToAgency ? { carrierBillToAgency: form.carrierBillToAgency } : {}),
        ...(leavingIpfs ? { ipfsReleaseReference: form.ipfsReleaseReference.trim() } : {}),
        billType: (form.billType || null) as Quote["billType"],
        ...(!existing || existing.passThroughCharges != null || passThroughCharges.length > 0 ? { passThroughCharges: JSON.stringify(passThroughCharges) } : {}),
        clientConditions: clientConditions || null } : {}),
      perOccurrenceDeductible: num(form.perOccDed),
      perUnitDeductible: num(form.perUnitDed),
      blanketLimit: num(form.blanketLimit),
      coinsurancePct: num(form.coinsurance),
      replacementCostType: (form.rcType || null) as Quote["replacementCostType"],
      glEachOccurrence: num(form.glEachOcc),
      glDamageToRentedPremises: num(form.glRented),
      glMedicalExpense: num(form.glMed),
      glPersonalAdvInjury: num(form.glPersAdv),
      glGeneralAggregate: num(form.glGenAgg),
      glProductsCompletedOps: num(form.glProdAgg),
      glClaimsMade: form.glClaimsMade,
      glAggregateAppliesTo: form.glAggApplies as Quote["glAggregateAppliesTo"],
      effectiveDate: form.effectiveDate || null,
      expirationDate: form.expirationDate || null,
      notes: form.notes.trim() || null,
    };

    try {
      if (isPolicy) {
        if (!existing) throw new Error("Policies are created by binding a quote.");
        const { errors } = await client.models.Policy.update({
          id: existing.id,
          ...shared,
          ...(!asPolicy?.commissionSnapshotId ? { policyNumber: form.policyNumber.trim() || null } : {}),
          status: form.status as Policy["status"],
          // Nullable on the way back out: a policy bound before this field
          // existed opens with the box empty, and saving other edits must not
          // invent an answer for it.
          billType: (form.billType || null) as Policy["billType"],
          // MEP is underwriting data; blank stays null, never a confident 0.
          minimumEarnedPremiumPct: form.mepPct.trim() === "" ? null : Number(form.mepPct),
        });
        if (errors?.length) throw new Error(errors[0].message);
      } else if (existing) {
        const { errors } = await client.models.Quote.update({
          id: existing.id,
          ...shared,
          status: form.status as Quote["status"],
          renewalPolicyId: form.renewalPolicyId || null,
          offerExpiresAt: form.offerExpiresAt || null,
          ...(["QUOTED", "PRESENTED"].includes(form.status) && !(existing as Quote | null)?.readyAt ? { readyAt: new Date().toISOString() } : {}),
          ...(form.status === "PRESENTED" && !(existing as Quote | null)?.presentedAt ? { presentedAt: new Date().toISOString() } : {}),
          minimumEarnedPremiumPct: form.mepPct.trim() === "" ? null : Number(form.mepPct),
        });
        if (errors?.length) throw new Error(errors[0].message);
      } else {
        const { errors } = await client.models.Quote.create({
          accountId,
          ...shared,
          status: form.status as Quote["status"],
          renewalPolicyId: form.renewalPolicyId || null,
          offerExpiresAt: form.offerExpiresAt || null,
          ...(["QUOTED", "PRESENTED"].includes(form.status) && !(existing as Quote | null)?.readyAt ? { readyAt: new Date().toISOString() } : {}),
          ...(form.status === "PRESENTED" && !(existing as Quote | null)?.presentedAt ? { presentedAt: new Date().toISOString() } : {}),
          minimumEarnedPremiumPct: form.mepPct.trim() === "" ? null : Number(form.mepPct),
        });
        if (errors?.length) throw new Error(errors[0].message);
      }
      if (mounted.current) onSaved();
    } catch (err) {
      if (mounted.current) setError(friendlyError(err, "Save failed"));
    } finally {
      savingNow.current = false;
      if (mounted.current) setSaving(false);
    }
  }

  // A bound quote's status is owned by the policy — don't offer to unwind it
  // from here, but don't hide it either.
  const statusOptions = isPolicy
    ? [...POLICY_STATUSES]
    : existing?.status === "BOUND"
      ? ["BOUND"]
      : [...SELECTABLE_QUOTE_STATUSES];

  return (
    <div className="card" style={{ background: "#f8fafc" }}>
      <h3 style={{ marginTop: 0 }}>
        {editing ? "Edit" : "New"} {isPolicy ? "policy" : "quote"}
      </h3>
      <fieldset disabled={saving} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
      <div className="form-grid">
        <div className="field">
          <label htmlFor="coverage-carrier">Carrier</label>
          <select id="coverage-carrier" value={form.carrierId} onChange={(e) => pickCarrier(e.target.value)}>
            <option value="">—</option>
            {carriers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        {isPolicy && (
          <div className="field">
            <label htmlFor="coverage-policy-number">Policy number</label>
            <input
              id="coverage-policy-number"
              disabled={!!asPolicy?.commissionSnapshotId}
              value={form.policyNumber}
              onChange={(e) => setF("policyNumber", e.target.value)}
            />
            {asPolicy?.commissionSnapshotId && <p className="small muted">The Owner can update this number in <a href="/commissions">Commissions</a> to keep policy and payroll records consistent.</p>}
          </div>
        )}
        {/* The financing-eligibility facts, on quotes and policies alike:
            W8 bills — and offers financing on — a quote before bind, so the
            screens must be answerable where the offer is made. */}
        {(
          <>
            <div className="field">
              <label>Minimum earned premium % (from the {isPolicy ? "policy" : "quote"})</label>
              <PercentInput
                value={form.mepPct}
                onChange={(v) => setF("mepPct", v)}
              />
            </div>
          </>
        )}
        <label className="field">Client pays
          <select value={collector} disabled={lockedCollection} onChange={event => {
            const route = event.target.value;
            patch({ billType: (route === "IPFS" ? "AGENCY" : route) as typeof form.billType, financeWithIpfs: route === "IPFS",
              carrierBillToAgency: route === "DIRECT" || !route ? false : form.carrierBillToAgency });
          }}>
            <option value="" disabled={Number(form.brokerFee) > 0}>Select…</option>
            <option value="DIRECT" disabled={Number(form.brokerFee) > 0}>Carrier</option>
            <option value="AGENCY">HOA CRM</option>
            {(!isPolicy || usesIpfs(existing)) && <option value="IPFS">IPFS</option>}
          </select>
        </label>
        {form.financeWithIpfs && <label className="field">IPFS agreement amount financed ($)
          <MoneyInput value={form.ipfsAmountFinanced} disabled={lockedCollection} onChange={value => setF("ipfsAmountFinanced", value)} />
        </label>}
        {form.financeWithIpfs && <label className="field">IPFS reference
          <input value={form.ipfsQuoteRef} maxLength={200} disabled={lockedCollection} onChange={event => setF("ipfsQuoteRef", event.target.value)} />
        </label>}
        {form.financeWithIpfs && <details open={Number(existing?.ipfsPriorBrokerFees) > 0 || undefined}>
          <summary>Shared IPFS agreement</summary>
          <label className="field">Broker fees allocated before this policy ($)
            <MoneyInput value={form.ipfsPriorBrokerFees} disabled={lockedCollection} onChange={value => setF("ipfsPriorBrokerFees", value)} />
          </label>
        </details>}
        {leavingIpfs && <label className="field">IPFS closure reference
          <input value={form.ipfsReleaseReference} maxLength={200} onChange={event => setF("ipfsReleaseReference", event.target.value)} />
        </label>}
        {form.billType === "AGENCY" && (!isPolicy || form.carrierBillToAgency) && <label className="field">
          <span><input type="checkbox" checked={form.carrierBillToAgency} disabled={lockedCollection}
            onChange={event => setF("carrierBillToAgency", event.target.checked)} /> Carrier direct bill addressed to HOA</span>
        </label>}
        {!isPolicy && policies.data.length > 0 && <label className="field">Renewal of<select value={form.renewalPolicyId} onChange={e => { const p = policies.data.find(p => p.id === e.target.value); setF("renewalPolicyId", e.target.value); if (p?.expirationDate && !form.effectiveDate) setF("effectiveDate", p.expirationDate); }}><option value="">New business</option>{policies.data.map(p => <option value={p.id} key={p.id}>{p.policyNumber || "Policy"} · {p.lines?.join(", ")} · expires {p.expirationDate}</option>)}</select></label>}
        {!isPolicy && <label className="field">Offer valid through (if specified by carrier)<DateInput value={form.offerExpiresAt} onChange={v => setF("offerExpiresAt", v)} /></label>}
        <div className="field">
          <label>Status</label>
          <select
            value={form.status}
            onChange={(e) => setF("status", e.target.value)}
            disabled={statusOptions.length === 1}
          >
            {[...statusOptions].sort((a, b) => a.localeCompare(b)).map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="coverage-premium">Premium ($)</label>
          <MoneyInput
            id="coverage-premium"
            value={form.premium}
            onChange={(v) => setF("premium", v)}
          />
          <p className="small muted">Client premium before fees and taxes. Actual carrier or wholesaler remittance is recorded separately on the invoice.</p>
        </div>
        <div className="field">
          <label htmlFor="coverage-commission">Commission % (baked into premium)</label>
          <PercentInput id="coverage-commission"
            value={form.commissionPct}
            onChange={(v) => {
              setCommissionTouched(true);
              setF("commissionPct", v);
            }}
          />
        </div>
        <div className="field">
          <label htmlFor="coverage-broker-fee">HOA broker fee ($)</label>
          <MoneyInput id="coverage-broker-fee" value={form.brokerFee} disabled={isPolicy || existing?.status === "BOUND"} onChange={v => patch({ brokerFee: v, ...(Number(v) > 0 ? { billType: "AGENCY" } : {}) })} />
        </div>
        {feeSplit && feeSplit.feeCents > 0 && <p className="small" role="status">
          Broker fee: {formatMoney(feeSplit.financedFeeCents / 100)} financed · {formatMoney(feeSplit.downPaymentFeeCents / 100)} in down payment
        </p>}
        <div className="field full">
          <h4 style={{ margin: "6px 0" }}>Supplier charges and taxes</h4>
          <p className="small muted">Itemize charges from the carrier or wholesaler. These pass through at cost and do not increase agency revenue.</p>
          {form.passThroughCharges.map((charge, index) => <fieldset key={charge.id} disabled={isPolicy || existing?.status === "BOUND"} style={{ border: 0, padding: "8px 0", margin: 0 }}>
            <legend className="small">Charge {index + 1}</legend>
            <div className="form-grid">
              <label className="field">Charge type<select aria-label={`Charge ${index + 1} type`} value={charge.kind} onChange={e => setF("passThroughCharges", rows => rows.map(row => row.id === charge.id ? { ...row, kind: e.target.value as PassThroughCharge["kind"] } : row))}>{CHARGE_KINDS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
              <label className="field">Description<input aria-label={`Charge ${index + 1} description`} maxLength={160} value={charge.description} onChange={e => setF("passThroughCharges", rows => rows.map(row => row.id === charge.id ? { ...row, description: e.target.value } : row))} /></label>
              <label className="field" htmlFor={`charge-amount-${charge.id}`}>Charge {index + 1} amount<MoneyInput id={`charge-amount-${charge.id}`} value={charge.amount} onChange={amount => setF("passThroughCharges", rows => rows.map(row => row.id === charge.id ? { ...row, amount } : row))} /></label>
            </div>
            <button type="button" className="link danger" onClick={() => setF("passThroughCharges", rows => rows.filter(row => row.id !== charge.id))}>Remove charge {index + 1}</button>
          </fieldset>)}
          {!isPolicy && existing?.status !== "BOUND" && <button type="button" className="secondary" disabled={form.passThroughCharges.length >= 30} onClick={() => setF("passThroughCharges", rows => [...rows, { id: `charge-${crypto.randomUUID()}`, kind: "WHOLESALER_FEE", description: "", amountCents: 0, amount: "" }])}>Add supplier charge or tax</button>}
          <p className="small"><strong>Client policy total: {formatMoney((Number(form.premium) || 0) + form.passThroughCharges.reduce((sum, charge) => sum + (Number(charge.amount) || 0), 0) + (Number(form.brokerFee) || 0))}</strong> · Premium + supplier charges and taxes + HOA broker fee</p>
          <label className="field">Client conditions<textarea aria-label="Client conditions" maxLength={6000} rows={3} disabled={isPolicy || existing?.status === "BOUND"} value={form.clientConditions} onChange={e => setF("clientConditions", e.target.value)} /></label>
          <p className="small muted">Reviewed wording shown to the client with the quote, such as minimum earned premium, cancellation terms or coverage conditions. Keep internal notes below.</p>
        </div>
        <div className="field">
          <label>Effective date</label>
          <DateInput
            value={form.effectiveDate}
            onChange={(v) => setF("effectiveDate", v)}
          />
        </div>
        <div className="field">
          <label>Expiration date</label>
          <DateInput
            value={form.expirationDate}
            onChange={(v) => setF("expirationDate", v)}
          />
        </div>
        <div className="field">
          <label>Per-occurrence deductible ($)</label>
          <MoneyInput
            value={form.perOccDed}
            onChange={(v) => setF("perOccDed", v)}
          />
        </div>
        <div className="field">
          <label>Per-unit deductible ($)</label>
          <MoneyInput
            value={form.perUnitDed}
            onChange={(v) => setF("perUnitDed", v)}
          />
        </div>
        <div className="field">
          <label>Blanket limit ($)</label>
          <MoneyInput
            value={form.blanketLimit}
            onChange={(v) => setF("blanketLimit", v)}
          />
        </div>
        <div className="field">
          <label>Coinsurance %</label>
          <PercentInput
            value={form.coinsurance}
            onChange={(v) => setF("coinsurance", v)}
          />
        </div>
        <div className="field">
          <label>Replacement cost</label>
          <select value={form.rcType} onChange={(e) => setF("rcType", e.target.value)}>
            <option value="">—</option>
            {REPLACEMENT_COST_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
        <div className="field full">
          <h4 style={{ margin: "6px 0 0" }}>General liability limits</h4>
          <p className="muted small" style={{ margin: "2px 0 0" }}>
            These print on the certificate of insurance. A COI without limits
            is of no use to the holder.
          </p>
        </div>
        <div className="field">
          <label>Each occurrence ($)</label>
          <MoneyInput value={form.glEachOcc} onChange={(v) => setF("glEachOcc", v)} />
        </div>
        <div className="field">
          <label>Damage to rented premises ($)</label>
          <MoneyInput value={form.glRented} onChange={(v) => setF("glRented", v)} />
        </div>
        <div className="field">
          <label>Medical expense, any one person ($)</label>
          <MoneyInput value={form.glMed} onChange={(v) => setF("glMed", v)} />
        </div>
        <div className="field">
          <label>Personal &amp; advertising injury ($)</label>
          <MoneyInput value={form.glPersAdv} onChange={(v) => setF("glPersAdv", v)} />
        </div>
        <div className="field">
          <label>General aggregate ($)</label>
          <MoneyInput value={form.glGenAgg} onChange={(v) => setF("glGenAgg", v)} />
        </div>
        <div className="field">
          <label>Products &amp; completed ops aggregate ($)</label>
          <MoneyInput value={form.glProdAgg} onChange={(v) => setF("glProdAgg", v)} />
        </div>
        <div className="field">
          <label>Aggregate applies per</label>
          <select value={form.glAggApplies} onChange={(e) => setF("glAggApplies", e.target.value as typeof form.glAggApplies)}>
            {AGGREGATE_APPLIES_TO_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label>Coverage form</label>
          <label className="small" style={{ display: "flex", gap: 6, alignItems: "center", height: 38 }}>
            <input
              type="checkbox"
              checked={form.glClaimsMade}
              onChange={(e) => setF("glClaimsMade", e.target.checked)}
            />
            Claims made (otherwise occurrence)
          </label>
        </div>
        <div className="field full">
          <label>Lines</label>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "6px 14px" }}>
            {/* Vocabulary first, then any legacy value this record carries
                that the vocabulary no longer names (bare "Property",
                pre-rename spellings) — a value with no checkbox would be
                stuck checked forever, invisible and unremovable. */}
            {[...new Set([...LINES_OF_BUSINESS, ...form.lines])].map((l) => (
              <label
                key={l}
                className="small"
                style={{ display: "flex", gap: 4, alignItems: "center" }}
              >
                <input
                  type="checkbox"
                  checked={form.lines.includes(l)}
                  onChange={() => toggleLine(l)}
                />
                {l}
              </label>
            ))}
          </div>
        </div>
        <div className="field full">
          <label>Notes</label>
          <textarea rows={2} value={form.notes} onChange={(e) => setF("notes", e.target.value)} />
        </div>
      </div>
      <div className="form-actions">
        <button className="primary" disabled={saving} onClick={save}>
          {saving ? "Saving…" : editing ? "Save changes" : "Save quote"}
        </button>
        <button className="link" disabled={saving} onClick={() => { if (!savingNow.current) onCancel(); }}>
          Cancel
        </button>
        {error && <span className="error-text">{error}</span>}
      </div>
      </fieldset>
    </div>
  );
}
