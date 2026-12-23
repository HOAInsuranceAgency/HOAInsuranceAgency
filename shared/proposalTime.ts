import { agencyClock, agencyInstant } from './salesWorkflowCalendar';
import { DEFAULT_SALES_WORKFLOW_SETTINGS } from './salesWorkflowSettings';

/** Require an unambiguous wall clock time; never silently choose a DST offset. */
export function proposalEffectiveInstant(date: string, time: string, timezone: string): string {
  const settings = {...DEFAULT_SALES_WORKFLOW_SETTINGS, timezone};
  const instant = agencyInstant(date,time,settings);
  for (const minutes of [-120,-90,-60,-30,30,60,90,120]) {
    const other = agencyClock(new Date(Date.parse(instant)+minutes*60000).toISOString(),settings);
    if (other.date === date && other.time === time) throw new Error('This local time occurs twice when daylight saving time changes. Choose an unambiguous time before publishing.');
  }
  return instant;
}
/** Legacy snapshots retain their exact UTC display; current admin settings are never consulted. */
export function formatProposalEffectiveTime(instant: string, timezone?: string): string {
  if (!timezone) return `${instant} (UTC)`;
  const local = new Intl.DateTimeFormat('en-US',{timeZone:timezone,year:'numeric',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',timeZoneName:'short'}).format(new Date(instant));
  return `${local} (${timezone})`;
}
