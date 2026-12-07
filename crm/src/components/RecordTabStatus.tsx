import type { ReactNode } from "react";
import "./RecordTabStatus.css";

/** A compact read-only summary; callers supply only successfully loaded facts. */
export default function RecordTabStatus({
  label,
  metrics,
  children,
}: {
  label: string;
  metrics: { label: string; value: ReactNode; attention?: boolean }[];
  children: ReactNode;
}) {
  return (
    <section className="record-tab-status" aria-label={label}>
      <dl>
        {metrics.map((metric) => (
          <div
            key={metric.label}
            className={metric.attention && metric.value !== 0 ? "needs-attention" : undefined}
          >
            <dt>{metric.label}</dt>
            <dd>{metric.value}</dd>
          </div>
        ))}
      </dl>
      <p>
        <strong>Next step</strong>
        <span>{children}</span>
      </p>
    </section>
  );
}
