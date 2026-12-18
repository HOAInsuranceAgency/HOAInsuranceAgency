/** Preliminary master-policy indication for condominium associations. The
 * CRM saves the enquiry even when a carrier indication is unavailable. */
import { useEffect, useRef, useState } from "react";
import PriceIndication from "./quote/PriceIndication";
import QuoteConfirmation from "./quote/QuoteConfirmation";
import NumberField from "./quote/NumberField";
import { BrandMark, PrimaryButton, SelectField, StepIndicator, SupportChip, ProgressBar } from "./quote/ui";
import { checkField, buildCrmLead, takePrefill } from "./quote/submission";
import { useLeadSubmission } from "../lib/crmLead";
import { captureLeadAttribution } from "../lib/webLead";
import { US_STATE_CATALOG } from "../../../shared/usStates";
import { AGENCY } from "../../../shared/agency";
import { PHONE, PHONE_HREF } from "../constants";

const STATE_OPTIONS = [...US_STATE_CATALOG]
  .sort((a, b) => a.name.localeCompare(b.name))
  .map((s) => ({ value: s.code, label: s.name }));

const ROLE_OPTIONS = [
  { value: "board", label: "Board member / trustee" },
  { value: "manager", label: "Property manager" },
];

type Field = {
  key: string;
  label: string;
  placeholder?: string;
  kind?: "text" | "number" | "select" | "email" | "tel";
  options?: { value: string; label: string }[];
  half?: boolean;
  help?: string;
  optional?: boolean;
};

const SCREENS: { question: string; sub?: string; fields: Field[] }[] = [
  {
    question: "Where is the condominium?",
    sub: "The building’s street address, so the carrier can rate its location.",
    fields: [
      { key: "propertyAddress", label: "Street address", placeholder: "Start typing the address" },
      { key: "city", label: "City", half: true },
      { key: "state", label: "State", kind: "select", options: STATE_OPTIONS, half: true },
      { key: "zip", label: "ZIP", half: true, optional: true },
      { key: "associationName", label: "Association name", half: true, optional: true, placeholder: "e.g. Harbor Point Condominium" },
    ],
  },
  {
    question: "About the building",
    sub: "Two figures drive the indication. Your best estimate is fine.",
    fields: [
      {
        key: "grossSquareFeet", label: "Gross building area (sq ft)", kind: "number", half: true, placeholder: "e.g. 25,000",
        help: "Include common areas and garages. Exclude basements.",
      },
      {
        key: "replacementValue", label: "Building replacement cost ($)", kind: "number", half: true, placeholder: "e.g. 5,000,000",
        help: "Cost to rebuild, excluding land. Not market value.",
      },
      { key: "unitCount", label: "Number of units", kind: "number", half: true, optional: true, placeholder: "e.g. 48" },
    ],
  },
  {
    question: "Where should we send it?",
    sub: "If available, your indication appears on the next screen. A licensed agent follows up.",
    fields: [
      { key: "contactName", label: "Full name", placeholder: "Full name" },
      { key: "role", label: "Your role", kind: "select", options: ROLE_OPTIONS, half: true },
      { key: "contactEmail", label: "Email", kind: "email", half: true, placeholder: "you@example.com" },
      { key: "contactPhone", label: "Phone", kind: "tel", half: true, placeholder: "(555) 555-5555" },
    ],
  },
];

export default function CondoEstimate() {
  const [screen, setScreen] = useState(0);
  const [data, setData] = useState<Record<string, string>>({});
  const stage = useRef<HTMLDivElement>(null);
  useEffect(() => {
    captureLeadAttribution(window);
    const prefill = takePrefill(window);
    setData(current => ({ ...prefill, ...current }));
  }, []);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<{ estimateToken?: string } | null>(null);
  const leadSubmission = useLeadSubmission();
  const current = SCREENS[screen];

  function focusStep() {
    requestAnimationFrame(() => {
      stage.current?.querySelector<HTMLElement>("h1, h2")?.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    });
  }

  const set = (key: string, value: string) => {
    setData((d) => ({ ...d, [key]: value }));
    setErrors((e) => ({ ...e, [key]: "" }));
  };

  function validate(): boolean {
    const errs: Record<string, string> = {};
    for (const f of current.fields) {
      const v = (data[f.key] ?? "").trim();
      if (!v) {
        if (!f.optional) errs[f.key] = "Please complete this field.";
        continue;
      }
      const msg = checkField(f.key, v);
      if (msg) errs[f.key] = msg;
    }
    setErrors(errs);
    const first = Object.keys(errs)[0];
    if (first) document.getElementById("ce-" + first)?.focus();
    return !first;
  }

  async function next() {
    if (submitting || !validate()) return;
    if (screen < SCREENS.length - 1) {
      setScreen(screen + 1);
      focusStep();
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      const result = await leadSubmission.submit(buildCrmLead(data));
      setDone({ estimateToken: result.estimateToken });
      focusStep();
    } catch {
      setError(`We couldn’t send your request. Please try again or call ${PHONE}.`);
    } finally {
      setSubmitting(false);
    }
  }

  const total = SCREENS.length;
  return (
    <div className={"qf-root" + (done ? " qf-root--submitted" : " qf-root--question")}>
      <ProgressBar current={done ? total : screen} total={total} />
      <header className="qf-bar">
        <div className="qf-bar-left">
          {screen > 0 && !done ? (
            <button type="button" className="qf-back-link" disabled={submitting} onClick={() => { setErrors({}); setError(""); setScreen(screen - 1); focusStep(); }}>← Back</button>
          ) : (
            <a className="qf-back-link" href="/">← Back<span className="qf-to-site"> to site</span></a>
          )}
        </div>
        <BrandMark small />
        <div className="qf-bar-right"><span className="qf-bar-spacer" aria-hidden="true" /></div>
      </header>
      {!done && <StepIndicator current={screen + 1} total={total} />}
      {!done && <SupportChip phone={PHONE} href={PHONE_HREF} />}

      <div className="qf-stage" ref={stage}>
        {done ? (
          <QuoteConfirmation estimate={<PriceIndication token={done.estimateToken} />} />
        ) : (
          <form method="post" noValidate onSubmit={event => { event.preventDefault(); void next(); }}>
            {screen === 0 && <p className="qf-sub-small qf-condo-kicker">Condominium associations · Premium indication in about a minute</p>}
            <h1 className="qf-question" tabIndex={-1}>{current.question}</h1>
            {current.sub && <p className="qf-sub-small">{current.sub}</p>}
            <div className="qf-group">
              {current.fields.map((f) => (
                <div key={f.key} className={"qf-group-field" + (f.half ? " qf-group-field--half" : "")}>
                  <label className="qf-label" htmlFor={`ce-${f.key}`}>
                    {f.label}
                    {f.optional && <span className="qf-optional"> · optional</span>}
                  </label>
                  {f.kind === "select" ? (
                    <SelectField id={`ce-${f.key}`} value={data[f.key] ?? ""} onChange={(v) => set(f.key, v)} disabled={submitting} options={f.options ?? []} />
                  ) : f.kind === "number" ? (
                    <NumberField
                      id={`ce-${f.key}`}
                      disabled={submitting}
                      className="qf-input"
                      inputMode={f.key === "unitCount" ? "numeric" : "decimal"}
                      value={data[f.key] ?? ""}
                      placeholder={f.placeholder}
                      aria-describedby={f.help ? `ce-${f.key}-help` : undefined}
                      autoComplete="off"
                      onChange={(v) => set(f.key, v)}
                    />
                  ) : (
                    <input
                      id={`ce-${f.key}`}
                      disabled={submitting}
                      className="qf-input"
                      maxLength={f.kind === "email" ? 320 : f.kind === "tel" ? 30 : f.key === "city" ? 100 : 200}
                      type={f.kind === "email" ? "email" : f.kind === "tel" ? "tel" : "text"}
                      value={data[f.key] ?? ""}
                      placeholder={f.placeholder}
                      autoComplete="off"
                      onChange={(e) => set(f.key, e.target.value)}
                    />
                  )}
                  {f.help && <p id={`ce-${f.key}-help`} className="qf-sub-small" style={{ margin: "6px 0 0", fontSize: 12 }}>{f.help}</p>}
                  {errors[f.key] && <p className="qf-error" role="alert">{errors[f.key]}</p>}
                </div>
              ))}
            </div>
            {screen === total - 1 && (
              <p className="qf-sub-small qf-condo-consent">
                By submitting, you agree that {AGENCY.name} may contact you about this request by
                phone, text or email. Consent is not a condition of purchase. The indication is
                preliminary and non-binding, and is not a quote or binder.
              </p>
            )}
            {error && <p className="qf-error" role="alert">{error}</p>}
            <PrimaryButton
              label={screen === total - 1 ? "See my premium indication" : "Continue"}
              disabled={submitting}
              loading={submitting}
            />
          </form>
        )}
      </div>

      <p className="qf-footer">
        {AGENCY.name} · {AGENCY.city}, {AGENCY.state}
      </p>
    </div>
  );
}
