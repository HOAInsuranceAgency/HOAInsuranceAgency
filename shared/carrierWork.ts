export interface CarrierWorkEntry {
  carrierId: string;
  addedAt: string;
  addedBy: string;
}
export interface CarrierWork {
  accountId: string;
  version: number;
  entries: CarrierWorkEntry[];
}

/** Only the loss facts needed to assess saved carrier appetite. */
export interface CarrierLossFact {
  dateOfLoss?: string | null;
  amountPaid?: number | null;
  amountReserved?: number | null;
}
