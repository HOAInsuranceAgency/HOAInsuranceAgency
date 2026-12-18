import { useEffect, useRef, useState, type FormEvent } from "react";
import { PHONE, PHONE_HREF } from "../constants";
import { isUSStateCode, type USStateCode } from "../../../shared/usStates";
import { states } from "../data/states";
import { useLeadSubmission } from "../lib/crmLead";
import "./CoverageCalculator.css";

type Priority = "essential" | "recommended" | "consider";
type CalcStep = "address" | "units" | "results";

interface CoverageResult {
  name: string;
  icon: string;
  priority: Priority;
  reason: string;
}

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

/** The same unit-count bands as the association checklist organize discussion
 * topics. They never determine an insurance requirement or a dollar limit. */
function getCoverages(state: USStateCode, units: number): CoverageResult[] {
  const additional = units >= 20 ? "essential" : units >= 10 ? "recommended" : "consider";
  return [
    { name: "Master property", icon: "building", priority: "essential",
      reason: "Compare the building schedule with a current rebuilding estimate. Check garages, shared equipment and original unit finishes." },
    { name: "General liability", icon: "shield", priority: "essential",
      reason: "Ask how the policy would respond if a visitor were injured in a shared stairwell, parking area or lobby." },
    { name: "Directors & officers", icon: "briefcase", priority: "essential",
      reason: "Find out who is insured if an owner challenges a board decision and whether defense costs reduce the available limit." },
    { name: "Umbrella / excess", icon: "umbrella", priority: additional,
      reason: "Compare the liability policies listed under the umbrella with the policies the association actually carries." },
    { name: "Crime / fidelity", icon: "lock", priority: additional,
      reason: "Check reserve and operating balances against the limit. Ask whose actions are covered when a manager can transfer funds." },
    { name: "Ordinance or law", icon: "scale",
      priority: ["MA", "CT", "NH", "NY"].includes(state) ? "essential" : "recommended",
      reason: "Ask about the separate limits for demolition, undamaged portions and the additional cost of rebuilding to current codes." },
    { name: "Unit owner coordination", icon: "home", priority: units >= 10 ? "recommended" : "consider",
      reason: "Share the master deductible and unit boundaries with owners so they can review improvements and loss assessment limits with their HO-6 agent." },
  ];
}

/* ── Icons ── */
const ICONS: Record<string, JSX.Element> = {
  building: <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><rect x="4" y="3" width="16" height="18" rx="1"/><path d="M8 7h.01M12 7h.01M16 7h.01M8 11h.01M12 11h.01M16 11h.01M8 15h.01M12 15h.01M16 15h.01"/><path d="M10 21v-3h4v3"/></svg>,
  shield: <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2l8 4v6c0 5-3.5 9.5-8 10-4.5-.5-8-5-8-10V6l8-4z"/></svg>,
  briefcase: <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5a2 2 0 012-2h2a2 2 0 012 2v2"/><path d="M3 13h18"/></svg>,
  umbrella: <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2v2"/><path d="M2 12a10 10 0 0120 0H2z"/><path d="M12 12v7a3 3 0 01-6 0"/></svg>,
  lock: <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 018 0v4"/></svg>,
  scale: <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3v18"/><path d="M5 7h14"/><path d="M5 7l-2 6a4 4 0 008 0L9 7"/><path d="M19 7l-2 6a4 4 0 008 0l-2-6"/></svg>,
  home: <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/></svg>,
};

const PRIORITY_LABELS: Record<Priority, string> = {
  essential: "Core review",
  recommended: "Review",
  consider: "Consider",
};

/* ── Component ── */
export function CoverageCalculator() {
  const [step, setStep] = useState<CalcStep>("address");
  const [address, setAddress] = useState("");
  const [state, setState] = useState<USStateCode | "">("");
  const [unitInput, setUnitInput] = useState("");
  const [deductible, setDeductible] = useState("");
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const inFlight = useRef(false);
  const resultsHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (step === "results") resultsHeading.current?.focus();
  }, [step]);
  const leadSubmission = useLeadSubmission();
  const units = Number(unitInput);
  const validUnits = /^[1-9]\d*$/.test(unitInput) && units <= 100_000;
  const sending = status === "sending";
  const guide = states.find((entry) => entry.abbr === state);
  const coverages = step === "results" && state && validUnits ? getCoverages(state, units) : [];

  function reset() {
    if (inFlight.current) return;
    leadSubmission.reset();
    setStep("address");
    setAddress("");
    setState("");
    setUnitInput("");
    setDeductible("");
    setEmail("");
    setStatus("idle");
  }

  // Only the optional, explicit review request creates a CRM lead.
  async function requestReview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!state || !address.trim() || !validUnits || !email.trim() || inFlight.current || status === "sent") return;
    inFlight.current = true;
    setStatus("sending");
    try {
      await leadSubmission.submit({
        type: "ASSOCIATION",
        name: address.trim(),
        contactEmail: email.trim(),
        address: address.trim(),
        state,
        unitCount: String(units),
        notes: "Coverage checklist — board review requested",
        answerSnapshot: JSON.stringify({
          Source: "Coverage calculator",
          Email: email.trim(),
          Address: address.trim(),
          State: state,
          "Unit Count": String(units),
          "Coverages Shown": coverages.map((c) => c.name).join(", "),
        }),
      });
      setStatus("sent");
    } catch {
      setStatus("error");
    } finally {
      inFlight.current = false;
    }
  }

  function handOffAddress() {
    try {
      sessionStorage.setItem("pmc:hero-address", address.trim());
    } catch { /* The premium form also accepts manual entry. */ }
  }

  return (
    <section data-clarity-mask="true" className="section calc-section" id="calculator" aria-labelledby="calc-title">
      <div className="container">
        <div className="calc-header">
          <span className="calc-badge">Interactive tool</span>
          <h2 className="section-title" id="calc-title">What Coverage Does Your Association Need?</h2>
          <p className="section-subtitle">
            Enter your property address for a starting coverage checklist built on your state and unit count.
          </p>
        </div>

        {step === "address" && (
          <div className="calc-step calc-step--address">
            <form className="calc-address-wrap" action="/master-policy-review/" onSubmit={(event) => {
              event.preventDefault();
              if (address.trim() && state) setStep("units");
            }}>
              <div className="calc-field calc-field--large">
                <label htmlFor="calc-address">
                  <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0118 0z"/><circle cx="12" cy="10" r="3"/></svg>
                  Property Address
                </label>
                <input id="calc-address" type="text" placeholder="Start typing your association’s address…" autoComplete="street-address"
                  required maxLength={200} value={address} onChange={(event) => setAddress(event.target.value)} />
              </div>
              {address.trim() && (
                <>
                  <div className="calc-field">
                    <label htmlFor="calc-state">State</label>
                    <select id="calc-state" required value={state} autoComplete="address-level1" onChange={(event) => {
                      const code = event.target.value;
                      setState(isUSStateCode(code) ? code : "");
                    }}>
                      <option value="">Select a state…</option>
                      {states.map(({ name, abbr }) => <option key={abbr} value={abbr}>{name}</option>)}
                    </select>
                  </div>
                  <button type="submit" className="btn btn-primary calc-btn" disabled={!address.trim() || !state}>Continue</button>
                  <p className="calc-owner">Insuring one unit? <a className="text-link" href="/unit-owners/">Call about HO-6 coverage</a></p>
                </>
              )}
              <noscript><a href="/master-policy-review/">Request a board review</a></noscript>
            </form>
          </div>
        )}

        {step !== "address" && (
          <div className="calc-address-display">
            <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0118 0z"/><circle cx="12" cy="10" r="3"/></svg>
            <span>{address.trim()}, {state}{step === "results" && (units === 1 ? " · 1 unit" : " · " + units + " units")}</span>
            {step === "units"
              ? <button type="button" className="calc-change" onClick={() => setStep("address")}>Change</button>
              : <button type="button" className="calc-change" disabled={sending} onClick={reset}>Start over</button>}
          </div>
        )}

        {step === "units" && (
          <div className="calc-step calc-step--units">
            <form className="calc-units-form" onSubmit={(event) => {
              event.preventDefault();
              if (validUnits) setStep("results");
            }}>
              <div className="calc-field">
                <label htmlFor="calc-units">How many units are in the association?</label>
                <input id="calc-units" type="number" inputMode="numeric" min="1" max="100000" step="1"
                  placeholder="e.g. 48" required value={unitInput} onChange={(event) => setUnitInput(event.target.value)} autoFocus />
              </div>
              <button type="submit" className="btn btn-primary calc-btn" disabled={!validUnits}>See my checklist</button>
            </form>
            {unitInput && !validUnits && <p className="calc-unsupported" role="alert">Enter a whole number from 1 to 100,000.</p>}
          </div>
        )}

        {step === "results" && guide && (
          <div className="calc-results">
            <div className="calc-results-header">
              <h3 tabIndex={-1} ref={resultsHeading}>
                Your <strong>{units}-unit</strong> condo checklist for {guide.location}
              </h3>
              <p className="calc-email-note">
                Use these questions to compare policies. Your governing documents, policy and endorsements determine coverage.
              </p>
            </div>
            <div className="calc-grid">
              {coverages.map((coverage, index) => (
                <article key={coverage.name} className={`calc-card calc-card--${coverage.priority}`} style={{ animationDelay: `${index * 0.07}s` }}>
                  <div className="calc-card-top">
                    <span className="calc-card-icon" aria-hidden="true">{ICONS[coverage.icon]}</span>
                    <span className={`calc-priority calc-priority--${coverage.priority}`}>{PRIORITY_LABELS[coverage.priority]}</span>
                  </div>
                  <h4 className="calc-card-name">{coverage.name}</h4>
                  <p className="calc-card-reason">{coverage.reason}</p>
                </article>
              ))}
            </div>

            <div className="calc-callouts">
              <div className="calc-callout">
                <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/>
                </svg>
                <p><strong>Try a local example. </strong>{guide.example} <a className="text-link" href={"/condo-insurance-" + guide.slug + "/"}>Open the board guide</a></p>
              </div>
              <div className="calc-callout calc-split">
                <div className="calc-field">
                  <label htmlFor="calc-deductible">Master policy deductible in dollars (optional)</label>
                  <input id="calc-deductible" type="number" inputMode="decimal" min="0" max="1000000000" step="0.01"
                    value={deductible} onChange={(event) => setDeductible(event.target.value)} placeholder="e.g. 10000" />
                </div>
                <p aria-live="polite">
                  {!deductible ? "Enter a deductible to illustrate an equal split among all units."
                    : !/^\d+(?:\.\d{1,2})?$/.test(deductible) || Number(deductible) > 1_000_000_000 ? "Enter a dollar amount up to $1 billion with at most two decimal places."
                    : <><strong>{usd.format(Number(deductible) / units)} per unit</strong> if split equally. Actual shares depend on the governing documents, applicable law and the circumstances of the loss.</>}
                </p>
              </div>
            </div>

            {status === "sent" ? (
              <div role="status" className="calc-review calc-email-preview">
                <h3>We received your review request.</h3>
                <p>Our team will follow up by email about your association’s coverage.</p>
              </div>
            ) : (
              <>
                <div className="calc-review">
                  <div className="calc-email-preview">
                    <h3>Want an agent to review your master policy?</h3>
                    <p>Share your email to send the agency your address, state, unit count and checklist. The deductible example stays here.</p>
                  </div>
                  <form className="calc-email-form" onSubmit={requestReview}>
                    <label htmlFor="calc-email">Your email address</label>
                    <input id="calc-email" type="email" autoComplete="email" required maxLength={320} placeholder="you@example.com"
                      pattern="[^\s@]+@[^\s@]+\.[^\s@]+" title="Enter an email address with a full domain, such as you@example.com."
                      value={email} onChange={(event) => setEmail(event.target.value)} disabled={sending} className="calc-email-input" />
                    <button type="submit" className="btn btn-gold calc-email-btn" disabled={sending}>{sending ? "Sending…" : "Request a board review"}</button>
                    {status === "error" && <p role="alert" className="calc-unsupported">We couldn’t confirm your request. Try again or call <a href={PHONE_HREF}>{PHONE}</a>.</p>}
                    <p className="calc-email-note"><a href="/privacy/">Privacy policy</a></p>
                  </form>
                </div>
                {status === "idle" && <div className="calc-cta">
                  <a className="btn btn-primary calc-cta-btn" href={"/quote/condo/?state=" + state} onClick={handOffAddress}>
                    Get a premium indication
                    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14M12 5l7 7-7 7"/></svg>
                  </a>
                </div>}
              </>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
