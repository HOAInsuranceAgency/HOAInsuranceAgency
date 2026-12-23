import type { ReactNode } from "react";

const paths = {
  check: "M4 12.5 9 17 20 6",
  next: "M5 12h14m-6-6 6 6-6 6",
  down: "m6 9 6 6 6-6",
  lock: "M5 10h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1ZM7 10V7a5 5 0 0 1 10 0v3m-5 4v3",
  file: "M5 2h9l5 5v15H5ZM14 2v6h5M9 12h6m-6 4h6",
  download: "M12 2v13m-5-5 5 5 5-5M4 15v5h16v-5",
  mail: "M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm-2 2 10 7L22 6",
  calendar: "M3 6a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v14H3ZM7 3v4m10-4v4M3 10h18m-14 5h2m3 0h2",
  building: "M2 21h20M4 21V3h11v18m0-12h5v12M8 7h3m-3 4h3m-3 4h3m-3 6v-2h3v2",
  shield: "M12 2 4 5v6c0 5 3 8 8 11 5-3 8-6 8-11V5Zm-4 9 3 3 5-5",
  people:
    "M14 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM2 21v-2a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v2M17 5a3 3 0 0 1 0 6m2 3a5 5 0 0 1 3 5v2",
  pen: "M4 15 15 4q2-2 4 0l1 1q2 2 0 4L9 20l-6 1ZM13 6l5 5M13 21h8",
  info: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM12 11v5m0-9v.4",
  phone: "M6 3h2l2 5-2.5 2a16 16 0 0 0 6.5 6.5l2-2.5 5 2v2c0 2-1.5 3-3.5 3C11 21 3 13 3 6.5 3 4.5 4 3 6 3Z",
};

export function Icon({ name, size = 19 }: { name: keyof typeof paths; size?: number }) {
  return (
    <svg
      className="portal-icon"
      width={size}
      height={size}
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}

type PortalProps = {
  children: ReactNode;
  association?: string;
  reference?: string;
  version?: number;
  step?: number;
  carrierStep?: boolean;
  term?: string;
};

function Progress({ current, carrierStep }: { current: number; carrierStep?: boolean }) {
  const steps = [
    "Verify email",
    "Review & acknowledge",
    "Authorize request",
    ...(carrierStep ? ["Carrier application"] : []),
    "Done",
  ];
  return (
    <nav className="portal-progress" aria-label="Proposal progress">
      <div className="portal-width">
        {steps.map((label, i) => (
          <span
            key={label}
            aria-current={current === i + 1 ? "step" : undefined}
            className={i + 1 < current ? "complete" : ""}
            data-number={i + 1}
          >
            {i + 1 < current && <Icon name="check" size={16} />}
            {label}
          </span>
        ))}
        <small>
          Step {current} of {steps.length}
        </small>
      </div>
    </nav>
  );
}

export function ProposalPortal({
  children,
  association,
  reference,
  version,
  step,
  carrierStep,
  term,
}: PortalProps) {
  return (
    <div className="hoa-proposal-client">
      <header className="portal-brand">
        <div className="portal-width">
          <img src="/logo.png" alt="HOA Insurance Agency" width="184" />
          <span>
            <Icon name="lock" size={16} />
            Private client portal
          </span>
        </div>
      </header>
      <div className="portal-banner">
        <div className="portal-width">
          <div className="portal-title">
            <p>
              {association ? "Insurance proposal" : "Private review"}
              {reference && (
                <span>
                  {reference}
                  {version != null && <> · Version {version}</>}
                </span>
              )}
            </p>
            <h1>{association || "Your insurance proposal"}</h1>
            {term && (
              <div>
                <Icon name="calendar" size={17} />
                Policy term <strong>{term}</strong>
              </div>
            )}
          </div>
        </div>
      </div>
      {step && <Progress current={step} carrierStep={carrierStep} />}
      <div className="portal-width portal-body">{children}</div>
    </div>
  );
}
