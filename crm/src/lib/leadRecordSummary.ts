import type { AccountTab } from "../../../shared/crmRoutes";
import { displayedLeadProgress } from "../../../shared/leadProgress";
import { followUpDescription } from "../../../shared/leadSnooze";
import type { WorkflowContext } from "../../../shared/leadWorkflow";
export interface LeadRecommendation {
  title: string;
  detail: string;
  action: string;
  tab: AccountTab;
  attention?: boolean;
}
const steps: Record<string, LeadRecommendation> = {
  NEW: {
    title: "Make the first contact",
    detail:
      "Review the association and its contacts, then record the conversation and agree on a follow-up.",
    action: "Contact & activity",
    tab: "activity",
  },
  CONTACTED: {
    title: "Complete the submission information",
    detail:
      "Review property details, coverage needs and documents before approaching carriers.",
    action: "Review documents",
    tab: "documents",
  },
  SUBMITTED: {
    title: "Follow up with your markets",
    detail:
      "Review submissions and carrier responses; enter each offer as it arrives.",
    action: "Review submissions",
    tab: "submissions",
  },
  QUOTED: {
    title: "Compare offers and prepare the proposal",
    detail:
      "Review terms, coverage gaps and package options before presenting them to the client.",
    action: "Review quotes & packages",
    tab: "quotes",
  },
  PRESENTED: {
    title: "Follow up on the proposal",
    detail:
      "Review the client's questions and confirm the next decision or signing step.",
    action: "Review quotes & proposal",
    tab: "quotes",
  },
  PENDING_SIGNATURE: {
    title: "Review outstanding signatures",
    detail:
      "Confirm the outstanding signatures with the client and record the next follow-up.",
    action: "Review client follow-up",
    tab: "activity",
  },
  BOUND: {
    title: "Review confirmed coverage",
    detail:
      "Review the recorded binding and coordinate policy issuance, delivery and billing.",
    action: "Review confirmed quotes",
    tab: "quotes",
  },
  DECLINED: {
    title: "Review the scheduled follow-up",
    detail:
      "Keep the reason and next follow-up current before resuming contact.",
    action: "Review follow-up",
    tab: "activity",
  },
  FOLLOW_UP: {
    title: "Prepare the next follow-up",
    detail:
      "Review the last conversation and agreed next action before contacting the client.",
    action: "Review follow-up",
    tab: "activity",
  },
  ZOMBIE: {
    title: "Review whether to re-engage",
    detail:
      "Check the history and renewal timing, then decide the next status and follow-up.",
    action: "Review activity",
    tab: "activity",
  },
};
export function leadRecommendation(
  context: WorkflowContext,
  today: string,
): LeadRecommendation {
  if (
    context.workflow &&
    ["LOST", "DISQUALIFIED"].includes(context.workflow.disposition)
  )
    return {
      title: "Review this inactive lead",
      detail: "Review the history and reopen the lead if work should resume.",
      action: "Review account controls",
      tab: "activity",
    };
  if (context.workflow?.assignmentIssue || context.issues.length)
    return {
      title: "Resolve an item needing attention",
      detail: context.workflow?.assignmentIssue || context.issues[0].message,
      action: "Review activity",
      tab: "activity",
      attention: true,
    };
  if (context.snooze?.followUpOn && context.snooze.followUpOn <= today)
    return {
      title:
        context.snooze.followUpOn < today
          ? "Follow-up is overdue"
          : "Follow-up is due today",
      detail:
        followUpDescription(context.snooze) ||
        "Review the last conversation, make contact and update the follow-up date.",
      action: "Review follow-up",
      tab: "activity",
      attention: true,
    };
  return steps[
    displayedLeadProgress(
      context.workflow?.leadProgress,
      context.workflow?.disposition,
    )
  ];
}
