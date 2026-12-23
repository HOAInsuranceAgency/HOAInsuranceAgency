import { createContext, useContext, type ReactNode } from 'react';
import type { Account } from './model';

// Optional so the normal CRM bundle never needs the offline service or its data.
export interface DuplicateIntegration {
  offline?: boolean;
  notice: ReactNode;
  queue: ReactNode;
  audit: ReactNode;
  flagged: ReadonlySet<string>;
  pickAccount?: (value: string, onChange: (id: string) => void, disabled: boolean) => ReactNode;
  watchAccounts?: (ids: string[]) => void;
  update?: (
    input: Record<string, unknown> & { id: string },
  ) => Promise<{ data: import('../../lib/client').Account | null; errors?: { message: string }[] }>;
  version: (account: object) => { duplicateVersion?: number };
  check: (id?: string, edits?: Record<string, unknown>, session?: string, salesperson?: string) => ReactNode;
  beforeEdit?: (
    values: Record<string, unknown> & { id: string },
    requestId: string,
    signal?: AbortSignal,
  ) => Promise<{ proof?: string } | null>;
  beforeCreate: (
    values: Record<string, string>,
    salesperson: string,
    session: string,
    signal?: AbortSignal,
  ) => Promise<{ draft: Account; proof?: string; recoveredId?: string } | null>;
}
export const DuplicateContext = createContext<DuplicateIntegration | null>(null);
export const useDuplicates = () => useContext(DuplicateContext);
