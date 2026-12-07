import { Button } from "./ui/Button";
import { communicationRequest } from "../lib/communications";
import { useAsyncResource } from "../lib/useAsyncResource";
import { client, type Activity } from "../lib/client";
import { assertGraphqlErrors } from "../lib/apiResponse";
import { useAgencyDay } from "../lib/useAgencyDay";
import { compactDateTime } from "../lib/communicationLabels";
import { leadRecommendation } from "../lib/leadRecordSummary";
import type { AccountTab } from "../../../shared/crmRoutes";
import "./LeadRecordBrief.css";

/** Existing saved workflow facts only; no inferred signing or binding completion. */
export default function LeadRecordBrief({ accountId, onNavigate }: {
  accountId: string;
  onNavigate: (tab: AccountTab) => void;
}) {
  const today = useAgencyDay();
  const context = useAsyncResource(() => communicationRequest("context", { accountId }), [accountId], {
    live: true, clearDataOnError: () => true, errorMessage: "Could not load the lead summary.",
  });
  const activity = useAsyncResource(async () => {
    const result = await client.models.Activity.listActivityByEntityIdAndOccurredAt(
      { entityId: accountId }, { sortDirection: "DESC", limit: 4 },
    );
    assertGraphqlErrors(result);
    return result.data;
  }, [accountId], {
    initialData: [] as Activity[], live: true, clearDataOnError: () => true,
    errorMessage: "Could not load record updates.",
  });
  const contextError = context.error || context.refreshError;
  const activityError = activity.error || activity.refreshError;
  const recommendation = !contextError && context.data ? leadRecommendation(context.data, today) : null;
  const recent = [
    ...(!contextError ? context.data?.communications ?? [] : [])
      .filter(c => !c.internalReport)
      .map(c => ({ id: `message:${c.id}`, at: c.at,
        title: c.subject || c.summary || c.text?.slice(0, 140) || (c.channel === "CALL" ? "Phone call" : "Message"),
        kind: c.channel === "NOTE" ? "Team note" : `${c.direction === "INBOUND" ? "Received" : c.direction === "OUTBOUND" ? "Sent" : "Internal"} ${c.channel.toLowerCase()}`,
      })),
    ...(!activityError ? activity.data : [])
      .filter(a => a.summary !== "Internal note added")
      .map(a => ({ id: `record:${a.id}`, at: a.occurredAt, title: a.summary || "Record updated", kind: a.actorName || "Record change" })),
  ].sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0)).slice(0, 4);

  return <div className="lead-record-brief">
    <section className={`lead-next-work${recommendation?.attention ? " needs-attention" : ""}`} aria-label="Next recommended step">
      <span className="lead-brief-eyebrow">Next recommended step</span>
      {contextError ? <p role="alert">{contextError} <Button variant="link" onClick={() => void context.refetch()}>Retry summary</Button></p>
        : !recommendation ? <p role="status">Checking current work…</p>
        : <><h2>{recommendation.title}</h2><p>{recommendation.detail}</p><Button variant="primary" onClick={() => onNavigate(recommendation.tab)}>{recommendation.action}</Button></>}
      <p className="lead-brief-footnote">Suggested from saved status and follow-up records.</p>
    </section>
    <section className="lead-recent-work" aria-label="Recent lead activity">
      <div className="lead-brief-heading"><h2>Recent activity</h2><Button variant="link" onClick={() => onNavigate("activity")}>View all activity</Button></div>
      {(contextError || activityError) && <p role="status">Recent activity may be incomplete. {activityError && <Button variant="link" onClick={() => void activity.refetch()}>Retry record updates</Button>}</p>}
      {!context.loaded || !activity.loaded ? <p role="status">Loading recent activity…</p>
        : recent.length ? <ol>{recent.map(item => <li key={item.id}><span className="lead-event-dot" aria-hidden="true"/><div><strong>{item.title}</strong><span>{item.kind} · {compactDateTime(item.at)}</span></div></li>)}</ol>
        : !contextError && !activityError ? <p className="lead-brief-empty">No activity available yet. Linked messages, team notes and record changes appear here.</p> : null}
      <Button variant="secondary" onClick={() => onNavigate("activity")}>Open activity & notes</Button>
    </section>
  </div>;
}
