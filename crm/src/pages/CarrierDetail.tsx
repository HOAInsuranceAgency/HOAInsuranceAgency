import { Button } from "../components/ui/Button";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { Tabs, TabPanel } from "../components/ui/Tabs";
import { LiveStatus } from "../components/LiveStatus";
import { MARKET_TYPE_LABELS } from "../../../shared/enums";
import "../components/RecordWorkspace.css";
const CARRIER_TABS = [
  { value: "details", label: "Appointment & contacts" },
  { value: "appetite", label: "Appetite guides" },
  { value: "documents", label: "Documents" },
] as const;
import { assertNoErrors, client, type Carrier } from "../lib/client";
import { Badge, flagBadge, CARRIER_APPOINTMENT_BADGE } from "../lib/badges";
import DocumentsPanel from "../components/DocumentsPanel";
import { CarrierForm } from "./carrier/CarrierForm";
import { AppetiteGuides } from "./carrier/AppetiteGuides";
import { useAsyncResource } from "../lib/useAsyncResource";

export default function CarrierDetail() {
  const { id } = useParams<{ id: string }>();
  const [params, setParams] = useSearchParams();
  const tab =
    CARRIER_TABS.find((t) => t.value === params.get("tab"))?.value ?? "details";
  const selectTab = (value: typeof tab) => {
    const next = new URLSearchParams(params);
    next.set("tab", value);
    setParams(next, { replace: true });
  };

  /**
   * `!carrier` used to be the whole state machine: in-flight, failed,
   * not-found and no-route-param all rendered "Loading…", the last three
   * forever. Each now has its own answer.
   */
  const res = useAsyncResource(
    async () => {
      if (!id) return null;
      const result = await client.models.Carrier.get({ id });
      assertNoErrors(result);
      return result.data;
    },
    [id],
    {
      initialData: null as Carrier | null,
      errorMessage: "Failed to load carrier",
      live: true,
    },
  );
  const carrier = res.data;

  if (!res.loaded) return <p className="muted">Loading…</p>;
  if (res.error)
    return (
      <p className="error-text" role="alert">
        {res.error} <Button onClick={() => void res.refetch()}>Retry</Button>
      </p>
    );
  if (!carrier) return <p>Carrier not found.</p>;

  return (
    <div className="carrier-record">
      <Link className="crm-back-link" to="/carriers">
        ← Carriers
      </Link>
      <header className="crm-page-header">
        <div>
          <p className="crm-eyebrow">Carrier workspace</p>
          <h1>
            {carrier.name}{" "}
            <Badge
              {...flagBadge(carrier.appointed, CARRIER_APPOINTMENT_BADGE)}
            />
          </h1>
          <p className="sub">
            Review the appointment, confirm appetite, then use the lead record
            to manage carrier work.
          </p>
        </div>
        <dl className="crm-record-facts">
          <div>
            <dt>Market</dt>
            <dd>
              {carrier.marketType
                ? MARKET_TYPE_LABELS[carrier.marketType]
                : "Not recorded"}
            </dd>
          </div>
          <div>
            <dt>Primary underwriter</dt>
            <dd>{carrier.primaryUnderwriterName || "Not recorded"}</dd>
          </div>
          <div>
            <dt>States covered</dt>
            <dd>
              {[...new Set((carrier.states ?? []).filter(Boolean))].join(
                ", ",
              ) || "Not recorded"}
            </dd>
          </div>
        </dl>
      </header>
      <LiveStatus resource={res} />
      <div className="crm-workspace">
        <Tabs
          id="carrier-record"
          label="Carrier record views"
          variant="workspace"
          items={CARRIER_TABS}
          value={tab}
          onChange={selectTab}
        />
        <TabPanel
          tabsId="carrier-record"
          value={tab}
          className="crm-workspace-panel"
        >
          <div hidden={tab !== "details"}>
            <CarrierForm
              key={carrier.id}
              carrier={carrier}
              onChange={res.setData}
            />
          </div>
          <div hidden={tab !== "appetite"}>
            <AppetiteGuides key={carrier.id} carrierId={carrier.id} />
          </div>
          <div hidden={tab !== "documents"}>
            <h2>Carrier documents</h2>
            <p className="muted small">
              Keep appointment letters, appetite references and other carrier
              documents together.
            </p>
            <DocumentsPanel
              key={carrier.id}
              entityType="CARRIER"
              entityId={carrier.id}
            />
          </div>
        </TabPanel>
      </div>
    </div>
  );
}
