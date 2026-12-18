import { useState, type CSSProperties } from "react";
import { Icon } from "./icons";

const c = {
  card: "#ffffff",
  border: "#e8d5a8",
  borderActive: "#d4a940",
  accent: "#1a365d",
  accentHover: "#132a4a",
  accentGlow: "rgba(26,54,93,0.20)",
  text: "#0b0d10",
  textMuted: "#5c6470",
  white: "#ffffff",
};

export function ProgressBar({ current, total }: { current: number; total: number }) {
  const pct = Math.max(0, Math.min(100, Math.round((current / total) * 100)));
  return (
    <div className="qf-progress">
      <div className="qf-progress-fill" style={{ width: `${pct}%` }} />
    </div>
  );
}

export function StepIndicator({ current, total }: { current: number; total: number }) {
  if (total < 1) return null;
  const clamped = Math.max(0, Math.min(current, total));
  return (
    <div className="qf-steps" role="group" aria-label={`Step ${clamped} of ${total}`}>
      <div className="qf-steps-track">
        {Array.from({ length: total }, (_, i) => {
          const done = i < clamped - 1;
          const active = i === clamped - 1;
          return (
            <span
              key={i}
              className={
                "qf-step-seg" +
                (done ? " qf-step-seg--done" : "") +
                (active ? " qf-step-seg--active" : "")
              }
              style={{
                background: done || active ? c.borderActive : c.border,
                opacity: done ? 1 : active ? 1 : 0.45,
              }}
            />
          );
        })}
      </div>
      <span className="qf-steps-label" style={{ color: c.textMuted }}>
        Step {clamped} of {total}
      </span>
    </div>
  );
}

/** Wordmark shown on every screen, so the form never looks detached from the site. */
export function BrandMark({ small = false }: { small?: boolean }) {
  return (
    <a
      href="/"
      className={"qf-brand" + (small ? " qf-brand--small" : "")}
      aria-label="Condo Insurance Agency home"
    >
      <img src="/logo.svg" alt="Condo Insurance Agency" draggable={false} />
    </a>
  );
}

/** Persistent support line. A form that can be abandoned should offer a human. */
export function SupportChip({ phone, href }: { phone: string; href: string }) {
  return (
    <a
      className="qf-support"
      href={href}
      style={{ borderColor: c.border, color: c.text, background: c.card }}
    >
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M22 16.9v3a2 2 0 01-2.2 2 19.8 19.8 0 01-8.6-3.1 19.5 19.5 0 01-6-6A19.8 19.8 0 012.1 4.2 2 2 0 014.1 2h3a2 2 0 012 1.7c.1.9.3 1.8.6 2.6a2 2 0 01-.5 2.1L8.1 9.6a16 16 0 006 6l1.2-1.1a2 2 0 012.1-.5c.8.3 1.7.5 2.6.6a2 2 0 011.7 2z" />
      </svg>
      <span className="qf-support-label">Support</span>
      <span className="qf-support-num">{phone}</span>
    </a>
  );
}

export function SelectField({ id, value, onChange, options, disabled }: {
  id: string; value: string; onChange: (v: string) => void;
  options: { value: string; label: string }[];
  disabled?: boolean;
}) {
  return (
    <select id={id} className="qf-input qf-select" value={value} disabled={disabled} onChange={e => onChange(e.target.value)}>
      <option value="">Select…</option>
      {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}

export function PrimaryButton({
  label = "Continue",
  disabled = false,
  loading = false,
}: {
  label?: string;
  disabled?: boolean;
  loading?: boolean;
}) {
  const [hov, setHov] = useState(false);
  const style: CSSProperties = {
    background: disabled ? c.border : hov ? c.accentHover : c.accent,
    color: disabled ? c.textMuted : c.white,
    boxShadow: disabled ? "none" : hov ? `0 14px 32px ${c.accentGlow}` : `0 8px 22px ${c.accentGlow}`,
    transform: hov && !disabled ? "translateY(-1px)" : "translateY(0)",
    cursor: disabled ? "default" : "pointer",
    opacity: disabled ? 0.55 : 1,
  };
  return (
    <button
      type="submit"
      disabled={disabled}
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      className="qf-primary-btn"
      style={style}
    >
      <span>{loading ? "Sending…" : label}</span>
      {!loading && <Icon.ArrowRight size={18} />}
    </button>
  );
}
