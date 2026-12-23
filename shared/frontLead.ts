/** An individual thread is a CRM bookmark owned by the signed-in user.
 * It is never a provider identifier, evidence of access, or a routing target. */
export function isIndividualThread(value: unknown): boolean {
  return typeof value === 'string' && /^pvt_[a-f0-9]{64}$/.test(value);
}

export function sidebarLinkKey(actor: string, conversationId: string) {
  return isIndividualThread(conversationId)
    ? 'front-bookmark:' + actor + ':' + conversationId
    : 'front-link:' + conversationId;
}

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

// These sidebar fields affect the CRM duplicate index. Contact and coverage
// suggestions alone leave the account's matching keys unchanged.
export function changesFrontIdentity(fields: object) {
  return ['name', 'address', 'city', 'state', 'zip'].some(key => Object.hasOwn(fields, key));
}

export interface FrontLeadUpdate {
  duplicateCheck?: { requestId: string; proof?: string };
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

export type HandoffQueueItem = Pick<FrontHandoff, 'accountId' | 'conversationId' | 'at'> & {
  name: string;
  review?: HandoffDetails & { from: string; version: number; handoffVersion: number };
};
