/** Only fields a rep can change from a single Front conversation. */
export interface FrontContact {
  name: string;
  email?: string;
  phone?: string;
}

export interface FrontLeadCreation {
  conversationId: string;
  contact?: FrontContact;
  carrierName?: string;
}

type SelectedRow = { id: string; updatedAt: string } | { id?: never; updatedAt?: never };

export interface FrontLeadUpdate {
  accountId: string;
  conversationId: string;
  updatedAt: string;
  fields: Partial<{
    name: string;
    address: string | null;
    city: string | null;
    state: string | null;
    zip: string | null;
    unitCount: number | null;
    currentPolicyExpiration: string | null;
  }>;
  contact?: SelectedRow & FrontContact & { addContact?: boolean };
  carrier?: SelectedRow & { carrierName: string };
}

export interface HandoffDetails {
  to: string;
  summary: string;
  outstanding: string;
  nextAction: string;
}

export interface FrontHandoff extends HandoffDetails {
  accountId: string;
  conversationId: string;
  from: string;
  requestedBy: string;
  status: 'PENDING' | 'COMPLETED' | 'CANCELLED' | 'DECLINED';
  at: string;
  version: number;
}

export type FrontHandoffInput = {
  accountId: string;
  conversationId: string;
  version: number;
  handoffVersion: number;
} & ({ decision: 'REQUEST' | 'TRANSFER'; details: HandoffDetails } |
     { decision: 'APPROVE' | 'CANCEL' | 'DECLINE' });

export type HandoffQueueItem = Pick<FrontHandoff, 'accountId' | 'conversationId' | 'at'> & { name: string };
