// Explicitly reviewed staging recipients. Login access does not authorize business mail.
export const STAGING_BUSINESS_RECIPIENTS = ["jake@getgim.com"];
export const STAGING_LOGIN_RECIPIENTS = [...STAGING_BUSINESS_RECIPIENTS, "ethanroden@getgim.com", "brian@protectmyhoa.com", "holly@protectmyhoa.com"];
export const STAGING_PROPOSAL_RECIPIENTS = [...STAGING_BUSINESS_RECIPIENTS, "ethanroden@getgim.com", "holly@protectmyhoa.com"];

// Proposal invitations and signed copies share "invite" with team administration.
// Verification codes share "login" with staff sign-in. Only the two staging
// signing functions carry this scope, also recorded on their SES feedback.
export function stagingRecipients(kind: string, proposalSender?: string): readonly string[] {
  if (proposalSender === undefined) return kind === "login" ? STAGING_LOGIN_RECIPIENTS : STAGING_BUSINESS_RECIPIENTS;
  if (proposalSender === "communications" && kind === "invite") return STAGING_PROPOSAL_RECIPIENTS;
  if (proposalSender === "proposalClient" && (kind === "login" || kind === "invite")) return STAGING_PROPOSAL_RECIPIENTS;
  return [];
}
