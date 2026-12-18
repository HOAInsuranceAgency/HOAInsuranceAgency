import { LinkedPolicyNumber, type LinkedNumberEdit } from "./LinkedPolicyNumber";
import { carrierPolicyNumber } from "../lib/commissionPolicySearch";
import CoverageDetailsEditor from "./CoverageDetailsEditor";
import { readStoredTerms } from '../lib/quoteDisplay';
import { normalizeCoverageDetails, coverageGroups } from "../../../shared/coverageDetails";
import { str, inputValue } from "../lib/formCodec";
import { assertGraphqlErrors } from '../lib/apiResponse';
import { Select } from "./ui/Select";
import { Field } from "./ui/Field";
import { Input } from "./ui/Input";
import { Button } from "./ui/Button";
import { Textarea } from "./ui/Textarea";
import { listAllPages } from "../../../shared/pagination";
import { useAsyncResource } from "../lib/useAsyncResource";
import { useState, useEffect, useRef } from "react";
import { useSaveStatus } from "./SaveStatus";
import {
  client,
  LINES_OF_BUSINESS,
  type Carrier,
  type Policy,
  type Quote,
} from "../lib/client";
import { useFormState } from "../lib/useFormState";
import { SELECTABLE_QUOTE_STATUSES } from "../../../shared/quoteStatus";
import {
  AGGREGATE_APPLIES_TO_OPTIONS,
  POLICY_STATUSES,
  REPLACEMENT_COST_OPTIONS,
} from "../../../shared/enums";
import { DateInput, MoneyInput, PercentInput } from "./inputs";
import { ipfsFeeSplit, ipfsFinancedCents, needsIpfsClosure, usesIpfs } from "../../../shared/ipfsCollection";
import { brokerFeeCents } from "../../../shared/brokerFees";
import { clientChargeBreakdown } from "../../../shared/clientCharges";
import { normalizeClientConditions, normalizePassThroughCharges, type PassThroughCharge } from "../../../shared/passThroughCharges";
import { formatMoney } from "../../../shared/invoiceTotals";

// Draft monetary inputs preserve invalid intermediate text as NaN, so charge
// validation cannot mistake an unfinished amount for an absent stored value.
const num = (value: string) => value.trim() === '' ? null : Number(value);

const CHARGE_KINDS = [["CARRIER_FEE", "Carrier fee"], ["WHOLESALER_FEE", "Wholesaler fee"], ["TAX", "Tax"], ["SURPLUS_LINES", "Surplus lines tax"], ["STAMPING_FEE", "Stamping fee"]] as const;

/**
 * Shared create/edit form for quotes and policies.
 *
 * A Policy is a Quote plus a policy number and a different status set, so
 * both use one form — otherwise the two field lists drift apart every time a
 * term is added. Quotes can be created here; policies only ever come into
 * existence by binding a quote, so policy mode is edit-only.
 */


type CoverageFormProps = {
  kind: "quote" | "policy";
  onBusyChange?:(busy:boolean)=>void;onDirtyChange?:(dirty:boolean)=>void;compactHeader?:boolean;
  accountId: string;
  carriers: Carrier[];
  linkedNumberEdit?: LinkedNumberEdit;
  existing: Quote | Policy | null;
  onSaved: (addAnother?: boolean) => void;
  initialCarrierId?: string;
  onCancel: () => void;
};

export default function CoverageForm(props: CoverageFormProps) {
  const stored = readStoredTerms(props.existing);
  if (!stored.ok) return <div>
    <p className="error-text" role="alert">{stored.message} No changes were made.</p>
    <Button variant="secondary" onClick={props.onCancel}>Cancel</Button>
  </div>;
  return <CoverageEditor {...props} stored={stored} />;
}

function CoverageEditor({
  stored,
  kind,
  accountId,
  carriers,
  linkedNumberEdit,
  existing,
  onSaved,
  onCancel,
  initialCarrierId = "",
  onBusyChange, onDirtyChange, compactHeader=false,
}: CoverageFormProps & { stored: Extract<ReturnType<typeof readStoredTerms>, { ok: true }> }) {
  const saveStatus = useSaveStatus({ singleFlight: true });
  const { busy: saving } = saveStatus;
  const error = saveStatus.status.state === "error" ? saveStatus.status.message : "";
  const isPolicy = kind === "policy";
  const [numberState,setNumberState] = useState<'editing'|'saving'>();
  const asPolicy = existing as Policy | null;
  const managedNumber = isPolicy && !!(asPolicy?.commissionSnapshotId || asPolicy?.commissionSetupPending);
  const canSync = managedNumber && !!linkedNumberEdit && linkedNumberEdit.policy.id === existing?.id;
  const numberPending = canSync && !!numberState;
  const policies = useAsyncResource(() => isPolicy ? Promise.resolve([]) : listAllPages(token => client.models.Policy.list({ filter: { accountId: { eq: accountId } }, nextToken: token })), [accountId, isPolicy], { initialData: [] , live: true });
  const editing = !!existing;

  const [initialCommission] = useState(() => inputValue(carriers.find(carrier => carrier.id === initialCarrierId)?.standardCommissionPct));
  const defaultedCarrier = useRef(carriers.some(carrier => carrier.id === initialCarrierId) ? initialCarrierId : '');
  const { form, setF, patch, markSaved, dirty } = useFormState({
    carrierId: existing?.carrierId ?? initialCarrierId,
    renewalPolicyId: (existing as Quote | null)?.renewalPolicyId ?? "",
    offerExpiresAt: (existing as Quote | null)?.offerExpiresAt ?? "",
    policyNumber: asPolicy?.policyNumber ?? "",
    billType: existing?.billType ?? "",
    financeWithIpfs: usesIpfs(existing),
    ipfsAmountFinanced: inputValue(existing?.ipfsAmountFinanced),
    ipfsPriorBrokerFees: inputValue(existing?.ipfsPriorBrokerFees),
    ipfsReleaseReference: "",
    ipfsQuoteRef: (isPolicy ? asPolicy?.ipfsAgreementRef : (existing as Quote | null)?.ipfsQuoteRef) ?? "",
    carrierBillToAgency: existing?.carrierBillToAgency === true,
    // MEP rides along as underwriting data. Its screen — and auditable's,
    // and producer-of-record's — all retired 2026-08-24 by signed decision;
    // the form no longer asks any of them.
    mepPct: inputValue(existing?.minimumEarnedPremiumPct),
    status: (existing?.status ?? (isPolicy ? "ACTIVE" : "DRAFT")) as string,
    lines: (existing?.lines ?? []).filter((l): l is string => !!l),
    premium: inputValue(existing?.premium),
    commissionPct: editing ? inputValue(existing?.commissionPct) : initialCommission,
    brokerFee: inputValue(existing?.brokerFee ?? 0),
    passThroughCharges: stored.charges.map(charge => ({ ...charge, amount: String(charge.amountCents / 100) })),
    clientConditions: existing?.clientConditions ?? "",
    coverageDetails: stored.coverageDetails,
    coverageReviewRequired: (existing as Quote | null)?.coverageReviewRequired === true,
    perOccDed: inputValue(existing?.perOccurrenceDeductible),
    perUnitDed: inputValue(existing?.perUnitDeductible),
    blanketLimit: inputValue(existing?.blanketLimit),
    coinsurance: inputValue(existing?.coinsurancePct),
    rcType: existing?.replacementCostType ?? "",
    // GL limits — these are what actually print on a certificate.
    glEachOcc: inputValue(existing?.glEachOccurrence),
    glRented: inputValue(existing?.glDamageToRentedPremises),
    glMed: inputValue(existing?.glMedicalExpense),
    glPersAdv: inputValue(existing?.glPersonalAdvInjury),
    glGenAgg: inputValue(existing?.glGeneralAggregate),
    glProdAgg: inputValue(existing?.glProductsCompletedOps),
    glClaimsMade: !!existing?.glClaimsMade,
    glAggApplies: existing?.glAggregateAppliesTo ?? "POLICY",
    effectiveDate: existing?.effectiveDate ?? "",
    expirationDate: existing?.expirationDate ?? "",
    notes: existing?.notes ?? "",
  }, { onEdit: saveStatus.markDirty });
  // Only autofill the carrier's standard rate on an untouched new quote —
  // never clobber a rate already negotiated on an existing record.
  //
  // Deliberately *not* a field of `form`: it is interaction history, not a
  // value. Deriving it from the form (current ≠ initial) would re-arm the
  // autofill the moment someone typed the standard rate back by hand.
  const [commissionTouched, setCommissionTouched] = useState(editing);
  useEffect(() => {
    // Carrier rows may arrive after the shortlist opens the new quote form.
    // Seed once per carrier, never replace an existing or manually entered rate.
    const carrier = carriers.find(item => item.id === form.carrierId);
    if (editing || commissionTouched || !carrier || defaultedCarrier.current === carrier.id) return;
    defaultedCarrier.current = carrier.id;
    patch({ commissionPct: inputValue(carrier.standardCommissionPct) });
  }, [carriers, form.carrierId, editing, commissionTouched, patch]);

  // Draft labels and blank rows need not be complete before the amount preview
  // works. Only committed charges use their actual IDs/labels and strict save
  // validation below; unfinished numeric input simply has no preview yet.
  let clientTotal = "—";
  let feeSplit: ReturnType<typeof ipfsFeeSplit> | undefined;
  const leavingIpfs = needsIpfsClosure(existing) && !form.financeWithIpfs;
  const lockedCollection = existing?.status === "BOUND" || (isPolicy && (usesIpfs(existing) || !!asPolicy?.carrierBillType));
  const collector = form.financeWithIpfs ? "IPFS" : form.billType;
  try {
    const passThroughCharges = form.passThroughCharges.flatMap(({ kind, amount }, index) => {
      const amountCents = brokerFeeCents(num(amount));
      return amountCents ? [{ id: `preview-${index}`, kind, description: 'Supplier charge', amountCents }] : [];
    });
    clientTotal = formatMoney(clientChargeBreakdown({ premium: num(form.premium), brokerFee: num(form.brokerFee), passThroughCharges }).clientTotalCents / 100);
    if (form.financeWithIpfs && Number(form.ipfsAmountFinanced) > 0) {
      feeSplit = ipfsFeeSplit({ ipfsAmountFinanced: Number(form.ipfsAmountFinanced), ipfsPriorBrokerFees: num(form.ipfsPriorBrokerFees), brokerFee: num(form.brokerFee) });
    }
  } catch { /* Keep partially typed amounts editable without showing a false total. */ }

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

  useEffect(()=>{onBusyChange?.(saving);return()=>onBusyChange?.(false);},[saving,onBusyChange]);
  useEffect(()=>{onDirtyChange?.(dirty);return()=>onDirtyChange?.(false);},[dirty,onDirtyChange]);

  async function save(addAnother = false) {
    const submitted = form;
    if (saveStatus.isPending() || numberPending) return;
    let brokerFee: number, passThroughCharges: PassThroughCharge[], clientConditions: string;
    const ipfsAmount = form.financeWithIpfs ? Number(form.ipfsAmountFinanced) : null;
    try {
      ipfsFinancedCents(ipfsAmount);
      if (form.financeWithIpfs) brokerFeeCents(num(form.ipfsPriorBrokerFees));
      if (leavingIpfs && !form.ipfsReleaseReference.trim()) throw new Error("Enter the IPFS closure reference.");
      brokerFee = brokerFeeCents(form.brokerFee.trim() === "" ? 0 : Number(form.brokerFee)) / 100;
      passThroughCharges = normalizePassThroughCharges(form.passThroughCharges.map(({ id, kind, description, amount }) => ({ id, kind, description, amountCents: brokerFeeCents(Number(amount)) })));
      clientConditions = normalizeClientConditions(form.clientConditions);
      normalizeCoverageDetails(form.coverageDetails);
      if (form.coverageReviewRequired && ["QUOTED", "PRESENTED"].includes(form.status)) throw new Error("Review the retained terms before marking this revised offer ready.");
    }
    catch (error) { saveStatus.markError(error instanceof Error ? error.message : "Check the broker fee."); return; }
    if (brokerFee > 0 && form.billType !== "AGENCY") {
      saveStatus.markError("HOA broker fees require agency billing. Choose HOA CRM or IPFS before saving.");
      return;
    }
    if (
      form.effectiveDate &&
      form.expirationDate &&
      form.effectiveDate > form.expirationDate
    ) {
      saveStatus.markError("Effective date can't be after the expiration date.");
      return;
    }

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
        clientConditions: clientConditions || null,
        coverageDetails: JSON.stringify(normalizeCoverageDetails(form.coverageDetails)),
        coverageReviewRequired: form.coverageReviewRequired } : {}),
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
      notes: str(form.notes),
    };

    await saveStatus.run(async current => {
      if (isPolicy) {
        if (!existing) throw new Error("Policies are created by binding a quote.");
        const { errors } = await client.models.Policy.update({
          id: existing.id,
          ...shared,
          ...(!managedNumber ? { policyNumber: str(form.policyNumber) } : {}),
          status: form.status as Policy["status"],
          // Nullable on the way back out: a policy bound before this field
          // existed opens with the box empty, and saving other edits must not
          // invent an answer for it.
          billType: (form.billType || null) as Policy["billType"],
          // MEP is underwriting data; blank stays null, never a confident 0.
          minimumEarnedPremiumPct: form.mepPct.trim() === "" ? null : Number(form.mepPct),
        });
        assertGraphqlErrors({ errors: errors });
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
        assertGraphqlErrors({ errors: errors });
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
        assertGraphqlErrors({ errors: errors });
      }
      if (current()) { markSaved(submitted); onSaved(addAnother); }
    }, { errorMessage: "Save failed" });
  }

  // A bound quote's status is owned by the policy — don't offer to unwind it
  // from here, but don't hide it either.
  const statusOptions = isPolicy
    ? [...POLICY_STATUSES]
    : existing?.status === "BOUND"
      ? ["BOUND"]
      : [...SELECTABLE_QUOTE_STATUSES];

  return (
    <div className={compactHeader?"coverage-modal-form":"card"} style={compactHeader?undefined:{ background: "#f8fafc" }}>
      {!compactHeader&&<h3 style={{ marginTop: 0 }}>
        {editing ? "Edit" : "New"} {isPolicy ? "policy" : "quote"}
      </h3>}
      <fieldset disabled={saving} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
      <details className="coverage-entry-section" open><summary>Offer, dates & billing</summary><div className="form-grid">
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
                <Input
                  type="checkbox"
                  checked={form.lines.includes(l)}
                  onChange={() => toggleLine(l)}
                />
                {l}
              </label>
            ))}
          </div>
        </div>
        <Field label="Carrier">
          {control => <Select {...control} value={form.carrierId} onChange={(e) => pickCarrier(e.target.value)}>
            <option value="">—</option>
            {carriers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>}
        </Field>
        {canSync ? <LinkedPolicyNumber {...linkedNumberEdit} onPending={setNumberState}/> : isPolicy && (
          <Field label="Policy number" id="coverage-policy-number"
            help={asPolicy?.commissionSetupPending
              ? 'An Owner can update this number in Policies while commission setup is pending.'
              : asPolicy?.commissionSnapshotId && <>The Owner can update this number in <a href={'/commissions?tab=ledger&policyId='+encodeURIComponent(asPolicy.commissionSnapshotId)}>Commissions</a> to keep policy and payroll records consistent.</>}>
            {control => <Input {...control}
              disabled={managedNumber}
              value={managedNumber ? carrierPolicyNumber(form.policyNumber,existing?.id) : form.policyNumber}
              placeholder="Policy number pending"
              onChange={(e) => setF("policyNumber", e.target.value)}
            />}
          </Field>
        )}
        {/* The financing-eligibility facts, on quotes and policies alike:
            W8 bills — and offers financing on — a quote before bind, so the
            screens must be answerable where the offer is made. */}
        {(
          <>
            <Field label={<>Minimum earned premium % (from the {isPolicy ? "policy" : "quote"})</>}>
              {control => <PercentInput {...control}
                value={form.mepPct}
                onChange={(v) => setF("mepPct", v)}
              />}
            </Field>
          </>
        )}
        <Field label="Client pays" id="coverage-collector">
          {control => <Select {...control} value={collector} disabled={lockedCollection}
            onChange={event => {
              const route = event.target.value;
              patch({
                billType: (route === "IPFS" ? "AGENCY" : route) as typeof form.billType,
                financeWithIpfs: route === "IPFS",
                carrierBillToAgency: route === "DIRECT" || !route ? false : form.carrierBillToAgency,
              });
            }}>
            <option value="" disabled={Number(form.brokerFee) > 0}>Select…</option>
            <option value="DIRECT" disabled={Number(form.brokerFee) > 0}>Carrier</option>
            <option value="AGENCY">HOA CRM</option>
            {(!isPolicy || usesIpfs(existing)) && <option value="IPFS">IPFS</option>}
          </Select>}
        </Field>
        {form.financeWithIpfs && <Field label="IPFS agreement amount financed ($)" id="coverage-ipfs-amount">
          {control => <MoneyInput {...control} value={form.ipfsAmountFinanced} disabled={lockedCollection} onChange={value => setF("ipfsAmountFinanced", value)} />}
        </Field>}
        {form.financeWithIpfs && <Field label="IPFS reference" id="coverage-ipfs-ref">
          {control => <Input {...control} value={form.ipfsQuoteRef} maxLength={200} disabled={lockedCollection} onChange={event => setF("ipfsQuoteRef", event.target.value)} />}
        </Field>}
        {form.financeWithIpfs && <details key={existing?.id ?? "new"} open={Number(existing?.ipfsPriorBrokerFees) > 0 || undefined}>
          <summary>Shared IPFS agreement</summary>
          <Field label="Broker fees allocated before this policy ($)" id="coverage-ipfs-prior">
            {control => <MoneyInput {...control} value={form.ipfsPriorBrokerFees} disabled={lockedCollection} onChange={value => setF("ipfsPriorBrokerFees", value)} />}
          </Field>
        </details>}
        {leavingIpfs && <Field label="IPFS closure reference" id="coverage-ipfs-release">
          {control => <Input {...control} value={form.ipfsReleaseReference} maxLength={200} onChange={event => setF("ipfsReleaseReference", event.target.value)} />}
        </Field>}
        {form.billType === "AGENCY" && (!isPolicy || form.carrierBillToAgency) && <label className="field">
          <span><Input type="checkbox" checked={form.carrierBillToAgency} disabled={lockedCollection}
            onChange={event => setF("carrierBillToAgency", event.target.checked)} /> Carrier direct bill addressed to HOA</span>
        </label>}
        {!isPolicy && policies.data.length > 0 && <Field label="Renewal of">
          {control => <Select {...control} value={form.renewalPolicyId} onChange={e => { const p = policies.data.find(p => p.id === e.target.value); setF("renewalPolicyId", e.target.value); if (p?.expirationDate && !form.effectiveDate) setF("effectiveDate", p.expirationDate); }}><option value="">New business</option>{policies.data.map(p => <option value={p.id} key={p.id}>{p.policyNumber || "Policy"} · {p.lines?.join(", ")} · expires {p.expirationDate}</option>)}</Select>}
        </Field>}
        {!isPolicy && <Field label="Offer valid through (if specified by carrier)">
          {control => <DateInput {...control} value={form.offerExpiresAt} onChange={v => setF("offerExpiresAt", v)} />}
        </Field>}
        <Field label="Status">
          {control => <Select {...control}
            value={form.status}
            onChange={(e) => setF("status", e.target.value)}
            disabled={statusOptions.length === 1}
          >
            {[...statusOptions].sort((a, b) => a.localeCompare(b)).map((s) => (
              <option key={s}>{s}</option>
            ))}
          </Select>}
        </Field>
        <Field label="Premium ($)" id="coverage-premium" help={<> Client premium before fees and taxes. Actual carrier or wholesaler remittance is recorded separately on the invoice. </>}>
          {control => <MoneyInput {...control}
            value={form.premium}
            onChange={(v) => setF("premium", v)}
          />}
        </Field>
        <Field label="HOA broker fee ($)" id="coverage-broker-fee">
          {control => <MoneyInput {...control} value={form.brokerFee} disabled={isPolicy || existing?.status === "BOUND"} onChange={v => patch({ brokerFee: v, ...(Number(v) > 0 ? { billType: "AGENCY" } : {}) })} />}
        </Field>
        {feeSplit && feeSplit.feeCents > 0 && <p className="small" role="status">
          Broker fee: {formatMoney(feeSplit.financedFeeCents / 100)} financed · {formatMoney(feeSplit.downPaymentFeeCents / 100)} in down payment
        </p>}
        <div className="field full">
          <h4 style={{ margin: "6px 0" }}>Supplier charges and taxes</h4>
          <p className="small muted">Itemize charges from the carrier or wholesaler. These pass through at cost and do not increase agency revenue.</p>
          {form.passThroughCharges.map((charge, index) => <fieldset key={charge.id} disabled={isPolicy || existing?.status === "BOUND"} style={{ border: 0, padding: "8px 0", margin: 0 }}>
            <legend className="small">Charge {index + 1}</legend>
            <div className="form-grid">
              <Field label="Charge type">
                {control => <Select {...control} aria-label={`Charge ${index + 1} type`} value={charge.kind} onChange={e => setF("passThroughCharges", rows => rows.map(row => row.id === charge.id ? { ...row, kind: e.target.value as PassThroughCharge["kind"] } : row))}>{CHARGE_KINDS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</Select>}
              </Field>
              <Field label="Description">
                {control => <Input {...control} aria-label={`Charge ${index + 1} description`} maxLength={160} value={charge.description} onChange={e => setF("passThroughCharges", rows => rows.map(row => row.id === charge.id ? { ...row, description: e.target.value } : row))} />}
              </Field>
              <Field label={<>Charge {index + 1} amount</>} id={`charge-amount-${charge.id}`}>
                {control => <MoneyInput {...control} value={charge.amount} onChange={amount => setF("passThroughCharges", rows => rows.map(row => row.id === charge.id ? { ...row, amount } : row))} />}
              </Field>
            </div>
            <Button variant="danger" type="button"  onClick={() => setF("passThroughCharges", rows => rows.filter(row => row.id !== charge.id))}>Remove charge {index + 1}</Button>
          </fieldset>)}
          {!isPolicy && existing?.status !== "BOUND" && <Button variant="secondary" type="button"  disabled={form.passThroughCharges.length >= 30} onClick={() => setF("passThroughCharges", rows => [...rows, { id: `charge-${crypto.randomUUID()}`, kind: "WHOLESALER_FEE", description: "", amountCents: 0, amount: "" }])}>Add supplier charge or tax</Button>}
          <p className="small"><strong>Client policy total: {clientTotal}</strong> · Premium + supplier charges and taxes + HOA broker fee</p>
          <Field label="Client conditions" help="Reviewed wording shown to the client with the quote, such as minimum earned premium, cancellation terms or coverage conditions. Keep internal notes below.">
            {control => <Textarea {...control} aria-label="Client conditions" maxLength={6000} rows={3} disabled={isPolicy || existing?.status === "BOUND"} value={form.clientConditions} onChange={e => setF("clientConditions", e.target.value)} />}
          </Field>
        </div>
        <Field label="Effective date">
          {control => <DateInput {...control}
            value={form.effectiveDate}
            onChange={(v) => setF("effectiveDate", v)}
          />}
        </Field>
        <Field label="Expiration date">
          {control => <DateInput {...control}
            value={form.expirationDate}
            onChange={(v) => setF("expirationDate", v)}
          />}
        </Field>
      </div></details>
      {(coverageGroups(form.lines).includes("property") || form.perOccDed || form.perUnitDed || form.blanketLimit || form.coinsurance || form.rcType) && <details className="coverage-entry-section" open><summary>Property coverage terms</summary><div className="form-grid">
        <Field label="Per-occurrence deductible ($)">
          {control => <MoneyInput {...control}
            value={form.perOccDed}
            onChange={(v) => setF("perOccDed", v)}
          />}
        </Field>
        <Field label="Per-unit deductible ($)">
          {control => <MoneyInput {...control}
            value={form.perUnitDed}
            onChange={(v) => setF("perUnitDed", v)}
          />}
        </Field>
        <Field label="Blanket limit ($)">
          {control => <MoneyInput {...control}
            value={form.blanketLimit}
            onChange={(v) => setF("blanketLimit", v)}
          />}
        </Field>
        <Field label="Coinsurance %">
          {control => <PercentInput {...control}
            value={form.coinsurance}
            onChange={(v) => setF("coinsurance", v)}
          />}
        </Field>
        <Field label="Replacement cost">
          {control => <Select {...control} value={form.rcType} onChange={(e) => setF("rcType", e.target.value)}>
            <option value="">—</option>
            {REPLACEMENT_COST_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </Select>}
        </Field>
      </div></details>}
      {(coverageGroups(form.lines).includes("liability") || form.glEachOcc || form.glRented || form.glMed || form.glPersAdv || form.glGenAgg || form.glProdAgg) && <details className="coverage-entry-section" open><summary>General liability limits</summary><div className="form-grid">
        <div className="field full">
          <h4 style={{ margin: "6px 0 0" }}>General liability limits</h4>
          <p className="muted small" style={{ margin: "2px 0 0" }}>
            These print on the certificate of insurance. A COI without limits
            is of no use to the holder.
          </p>
        </div>
        <Field label="Each occurrence ($)">
          {control => <MoneyInput {...control} value={form.glEachOcc} onChange={(v) => setF("glEachOcc", v)} />}
        </Field>
        <Field label="Damage to rented premises ($)">
          {control => <MoneyInput {...control} value={form.glRented} onChange={(v) => setF("glRented", v)} />}
        </Field>
        <Field label="Medical expense, any one person ($)">
          {control => <MoneyInput {...control} value={form.glMed} onChange={(v) => setF("glMed", v)} />}
        </Field>
        <Field label="Personal &amp; advertising injury ($)">
          {control => <MoneyInput {...control} value={form.glPersAdv} onChange={(v) => setF("glPersAdv", v)} />}
        </Field>
        <Field label="General aggregate ($)">
          {control => <MoneyInput {...control} value={form.glGenAgg} onChange={(v) => setF("glGenAgg", v)} />}
        </Field>
        <Field label="Products &amp; completed ops aggregate ($)">
          {control => <MoneyInput {...control} value={form.glProdAgg} onChange={(v) => setF("glProdAgg", v)} />}
        </Field>
        <Field label="Aggregate applies per">
          {control => <Select {...control} value={form.glAggApplies} onChange={(e) => setF("glAggApplies", e.target.value as typeof form.glAggApplies)}>
            {AGGREGATE_APPLIES_TO_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </Select>}
        </Field>
        <div className="field">
          <label>Coverage form</label>
          <label className="small" style={{ display: "flex", gap: 6, alignItems: "center", height: 38 }}>
            <Input
              type="checkbox"
              checked={form.glClaimsMade}
              onChange={(e) => setF("glClaimsMade", e.target.checked)}
            />
            Claims made (otherwise occurrence)
          </label>
        </div>
      </div></details>}
      <CoverageDetailsEditor value={form.coverageDetails} lines={form.lines} disabled={isPolicy || existing?.status === "BOUND"} onChange={value => setF("coverageDetails", value)} />
      {(existing as Quote | null)?.coverageReviewRequired && <div className="notice"><p>This revision retains terms that were not extracted from the new PDF. Check all coverage terms, endorsements, charges and conditions against the current carrier offer.</p><label><Input type="checkbox" checked={!form.coverageReviewRequired} onChange={e => setF("coverageReviewRequired", !e.target.checked)} /> I reviewed the retained terms against the revised offer.</label></div>}
      <details className="coverage-entry-section"><summary>Internal notes & commission</summary><div className="form-grid">
        <Field label="Commission % (baked into premium)">
          {control => <PercentInput {...control}
            value={form.commissionPct}
            onChange={(v) => {
              setCommissionTouched(true);
              setF("commissionPct", v);
            }}
          />}
        </Field>
        <p className="muted small">Missing commission is an internal follow-up. It does not block proposal preparation.</p>
        <Field label="Notes" className="full">
          {control => <Textarea {...control} rows={2} value={form.notes} onChange={(e) => setF("notes", e.target.value)} />}
        </Field>
      </div></details>
      <div className="form-actions">
        {numberPending && <span className="small muted">Save or discard the policy number before saving other changes.</span>}
        <Button variant="primary"  disabled={saving || numberPending} onClick={() => void save()}>
          {saving ? "Saving…" : editing ? "Save changes" : "Save quote"}
        </Button>
        {!editing && !isPolicy && <Button variant="secondary" disabled={saving} onClick={() => void save(true)}>Save & add another quote</Button>}
        <Button variant="link" disabled={saving || numberState==='saving'} onClick={() => { if (!saveStatus.isPending()) onCancel(); }}>
          Cancel
        </Button>
        {error && <span className="error-text">{error}</span>}
      </div>
      </fieldset>
    </div>
  );
}
