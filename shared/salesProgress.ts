export interface HandoffResources {
  policies: {
    policyId: string;
    documents: { id: string; name: string; category: string | null; deliveredAt: string | null; link?: string }[];
    invoices: { id: string; number: string | null; status: string; dueAt: string | null; shared: boolean }[];
  }[];
  checkedAt: string;
}
export type PackageProgressStage = 'REVIEW' | 'AUTHORIZATION' | 'REQUEST' | 'CONFIRMATION' | 'POLICY' | 'HANDOFF' | 'COMPLETE';
export interface PackageProgress {
  name: string;
  selected: boolean;
  /** Current coverage blockers, separate from policy records already created. */
  coverageProblems?: string[];
  items: {
    quoteId: string;
    carrierName?: string;
    lines: string[];
    optional: boolean;
    stage: PackageProgressStage;
    detail: string;
    policyId?: string;
    policyNumber?: string;
    outstanding?: number;
    followUpAt?: string;
  }[];
  checkedAt: string;
}
export const PACKAGE_PROGRESS_LABELS: Record<PackageProgressStage, string> = {
  REVIEW: 'Review needed', AUTHORIZATION: 'Client authorization', REQUEST: 'Carrier request',
  CONFIRMATION: 'Carrier confirmation', POLICY: 'Create policy record', HANDOFF: 'Servicing handoff', COMPLETE: 'Handoff complete',
};
