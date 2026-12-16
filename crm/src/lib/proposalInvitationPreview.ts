import { createContext } from 'react';

export type InvitationPreviewRequest = {
  accountId: string;
  optionId: string;
  proposalId: string;
  signerId: string;
  url: string;
};

/** Only the disconnected CRM preview provides this action. */
export const InvitationPreview = createContext<((input: InvitationPreviewRequest) => void) | null>(null);
