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
  contact?: SelectedRow & FrontContact;
  carrier?: SelectedRow & { carrierName: string };
}
