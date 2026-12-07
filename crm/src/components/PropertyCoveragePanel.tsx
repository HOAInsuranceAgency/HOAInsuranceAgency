import "./RecordTabStatus.css";
import BuildingsCard from "./property/BuildingsCard";
import BlanketsCard from "./property/BlanketsCard";
import GeneralLiabilityCard from "./property/GeneralLiabilityCard";
import DirectorsOfficersCard from "./property/DirectorsOfficersCard";

/** Underwriting schedules and applications retained through lead conversion. */
export default function PropertyCoveragePanel({
  accountId,
}: {
  accountId: string;
}) {
  return (
    <div className="coverage-workspace">
      <p className="record-section-intro">
        Review building values and requested coverage before submitting to
        carriers. Open the section you need; saved records and application
        fields stay together.
      </p>
      <details className="account-section" open>
        <summary>
          <span>
            Building schedule
            <small>Locations, construction and building values</small>
          </span>
        </summary>
        <BuildingsCard accountId={accountId} />
      </details>
      <details className="account-section">
        <summary>
          <span>
            Blanket coverage<small>Shared limits across buildings</small>
          </span>
        </summary>
        <BlanketsCard accountId={accountId} />
      </details>
      <details className="account-section">
        <summary>
          <span>
            General liability application
            <small>Requested limits, operations and class codes</small>
          </span>
        </summary>
        <GeneralLiabilityCard accountId={accountId} />
      </details>
      <details className="account-section">
        <summary>
          <span>
            Directors & officers application
            <small>Association details and requested coverage</small>
          </span>
        </summary>
        <DirectorsOfficersCard accountId={accountId} />
      </details>
    </div>
  );
}
