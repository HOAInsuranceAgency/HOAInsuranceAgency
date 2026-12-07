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
