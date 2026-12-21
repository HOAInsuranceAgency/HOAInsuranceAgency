import { Input } from "../../components/ui/Input";
import { Select } from "../../components/ui/Select";
import { Textarea } from "../../components/ui/Textarea";
import { Button } from "../../components/ui/Button";
import { useId } from "react";
import { acquisitionLabel, websiteFormLabel } from "../../../../shared/leadSource";
import {
  client,
  unwrap,
  validateAccountFields,
  type Account,
} from "../../lib/client";
import { SaveStatus, useSaveStatus } from "../../components/SaveStatus";
import { useFormState } from "../../lib/useFormState";
import { useUnsavedChanges } from "../../lib/editProtection";
import { inputValue, num, str } from "../../lib/formCodec";
import { DateInput, FeinInput, MoneyInput } from "../../components/inputs";
import { LEGAL_ENTITY_OPTIONS } from "../../../../shared/enums";
import "./OverviewTab.css";
import { useDuplicates } from "../../features/duplicates/integration";

export function OverviewTab({
  account,
  onChange,
}: {
  account: Account;
  onChange: (a: Account) => void;
}) {
  // `useSaveStatus` owns the confirmation here — it carries saving and error
  // as well, which the two local flags used to split between them.
  // `useFormState`'s own `saved` is deliberately not destructured: two flags
  // answering "is the confirmation still true" is the bug this replaces.
  const fieldId = useId();
  const duplicates = useDuplicates();
  const saveStatus = useSaveStatus();
  const { form, setF, dirty, markSaved, reset } = useFormState({
    name: account.legalName?.trim() || account.name,
    fein: inputValue(account.fein),
    sicCode: inputValue(account.sicCode),
    naicsCode: inputValue(account.naicsCode),
    legalEntityType: inputValue(account.legalEntityType),
    annualRevenue: inputValue(account.annualRevenue),
    totalInsuredValue: inputValue(account.totalInsuredValue),
    currentAgent: inputValue(account.currentAgent),
    currentPolicyExpiration: inputValue(account.currentPolicyExpiration),
    notes: inputValue(account.notes),
  }, { onEdit: saveStatus.markDirty });
  useUnsavedChanges(dirty || saveStatus.busy, { busy: saveStatus.busy, onDiscard: reset });

  async function save() {
    const name = str(form.name);
    if (!name) {
      saveStatus.markError("Enter a name.");
      return;
    }
    const problems = validateAccountFields(form);
    if (problems.length) {
      saveStatus.markError(problems.join(" "));
      return;
    }
    await saveStatus.run(
      async () => {
        const submitted = { ...form };
        const changes = {
          id: account.id,
          ...duplicates?.version(account),
          name: duplicates && name === account.legalName?.trim() ? account.name : name,
          legalName: duplicates && !account.legalName && name === account.name ? null : name,
          fein: str(form.fein),
          sicCode: str(form.sicCode),
          naicsCode: str(form.naicsCode),
          legalEntityType: str(
            form.legalEntityType
          ) as Account["legalEntityType"],
          annualRevenue: num(form.annualRevenue),
          totalInsuredValue: num(form.totalInsuredValue),
          currentAgent: str(form.currentAgent),
          currentPolicyExpiration: str(form.currentPolicyExpiration),
          notes: str(form.notes),
        };
        const result = duplicates?.update ? await duplicates.update(changes) : await client.models.Account.update(changes);
        onChange(unwrap(result));
        // Only the submitted snapshot is saved. Edits made while waiting stay dirty.
        markSaved(submitted);
      },
      { errorMessage: "Save failed" }
    );
  }

  const websiteForm = websiteFormLabel(account.source);
  const leadSource = [acquisitionLabel(account.leadSource, account.source),
    ...(websiteForm === "Not recorded" ? [] : [websiteForm])].join(" · ");

  return (
    <section className="card overview-details" aria-label="Account details">
      <div className="overview-details-heading">
        <h2>Account details</h2>
        <dl className="overview-source">
          <dt>Lead source</dt>
          <dd>{leadSource}</dd>
        </dl>
      </div>
      <div className="overview-details-grid">
        <div className="field overview-field-wide">
          <label htmlFor={`${fieldId}-name`}>Name</label>
          <Input id={`${fieldId}-name`} value={form.name} onChange={(e) => setF("name", e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor={`${fieldId}-entity`}>Legal entity type</label>
          <Select id={`${fieldId}-entity`} value={form.legalEntityType} onChange={(e) => setF("legalEntityType", e.target.value)}>
            {/* Blank associations use Not For Profit on the ACORD 125. */}
            <option value="">{account.type === "ASSOCIATION" ? "— (Not For Profit)" : "—"}</option>
            {LEGAL_ENTITY_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </Select>
        </div>
        <div className="field">
          <label htmlFor={`${fieldId}-fein`}>FEIN</label>
          <FeinInput id={`${fieldId}-fein`} value={form.fein} onChange={(v) => setF("fein", v)} />
        </div>
        {dirty && duplicates?.check(account.id, form)}
        <div className="field">
          <label htmlFor={`${fieldId}-sic`}>SIC</label>
          <Input id={`${fieldId}-sic`} value={form.sicCode} onChange={(e) => setF("sicCode", e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor={`${fieldId}-naics`}>NAICS</label>
          <Input id={`${fieldId}-naics`} value={form.naicsCode} onChange={(e) => setF("naicsCode", e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor={`${fieldId}-revenue`}>Annual revenue ($)</label>
          <MoneyInput id={`${fieldId}-revenue`} value={form.annualRevenue} onChange={(v) => setF("annualRevenue", v)} />
        </div>
        <div className="field">
          <label htmlFor={`${fieldId}-tiv`}>Total insured value ($)</label>
          <MoneyInput id={`${fieldId}-tiv`} value={form.totalInsuredValue} onChange={(v) => setF("totalInsuredValue", v)} />
        </div>
        <div className="field overview-field-wide">
          <label htmlFor={`${fieldId}-agent`}>Current agent / broker</label>
          <Input id={`${fieldId}-agent`} value={form.currentAgent} onChange={(e) => setF("currentAgent", e.target.value)} />
        </div>
        {/* Lead-only: once bound, the Policy records are authoritative. */}
        {account.stage !== "CLIENT" && (
          <div className="field overview-field-wide">
            <label htmlFor={`${fieldId}-expiration`}>Current policy expiration</label>
            <DateInput id={`${fieldId}-expiration`} value={form.currentPolicyExpiration} onChange={(v) => setF("currentPolicyExpiration", v)} />
          </div>
        )}
        <div className="field overview-field-full">
          <label htmlFor={`${fieldId}-notes`}>Notes</label>
          <Textarea id={`${fieldId}-notes`} rows={3} value={form.notes} onChange={(e) => setF("notes", e.target.value)} />
        </div>
      </div>
      <div className="form-actions overview-details-actions">
        <Button variant="primary"  disabled={saveStatus.busy} onClick={save}>
          {saveStatus.busy ? "Saving…" : "Save changes"}
        </Button>
        <SaveStatus {...saveStatus.status} />
      </div>
    </section>
  );
}
