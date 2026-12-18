import { privateApiRecord, privateApiError, ApiResponseError } from './apiResponse';
import { type CommissionOperationName, isCommissionOperationName } from '../../../shared/apiOperations';
import { client } from './client';
import { notifyPolicyNumberChange } from './policyNumberUpdates';
import type { CommissionOverview, CommissionBasis, CarrierPaymentArrangement } from '../../../shared/commissions';
import type { CommissionOperation, CommissionInput, CommissionResult, CommissionFileUpload, CommissionFileRead } from './commissionContracts';
export type { CommissionOperation, CommissionInput, CommissionResult } from './commissionContracts';
export interface CarrierPaymentPreview {
  setupPending?: boolean;
  carrierTermsVersion: number;
  basis: CommissionBasis | 'UNSPECIFIED';
  payment?: Pick<CarrierPaymentArrangement,
    'id' | 'payor' | 'trigger' | 'cadence' | 'lagDays' | 'cutoffDay' | 'paymentDay' | 'earningMethod'>;
}
export function commissionResponse<T>(response: {
  data?: unknown;
  errors?: readonly { message: string }[];
}): T {
  const value = privateApiRecord(response, { fallback: 'Commission request failed.' });
  return value as T;
}
export const readCommissions = async () =>
  commissionResponse<CommissionOverview>(await client.queries.commissionOverview().catch(privateApiError));
export const readCarrierPaymentPreview = async (quoteId: string, billType: string, issuedRenewal = false) =>
  commissionResponse<CarrierPaymentPreview>(
    await client.queries.carrierPaymentPreview({ quoteId, billType, ...(issuedRenewal ? { issuedRenewal } : {}) }).catch(privateApiError),
  );
export function commissionAction(operation: 'file', input: CommissionFileUpload): Promise<{ key: string; url: string }>;
export function commissionAction(operation: 'file', input: CommissionFileRead): Promise<{ url: string }>;
export function commissionAction<K extends CommissionOperation>(operation: K, input: NoInfer<CommissionInput<K>>): Promise<CommissionResult<K>>;
export async function commissionAction(operation: CommissionOperation | 'file', input: CommissionInput<CommissionOperation> | CommissionFileUpload | CommissionFileRead): Promise<unknown> {
  if (!isCommissionOperationName(operation)) throw new ApiResponseError('Unknown commission operation.', { code: 'INVALID_API_OPERATION' });
  const result = commissionResponse(await client.mutations.commissionAction({ operation, input: JSON.stringify(input) }).catch(privateApiError));
  if (operation === 'updatePolicyNumber') notifyPolicyNumberChange();
  return result;
}

/** Versioned workflow payloads are validated by their server operation. Existing
 * policy and binding callers retain their operation-specific typed contract. */
export async function commissionWorkflowAction<T = { ok: true }>(operation: CommissionOperationName, input: object): Promise<T> {
  if (!isCommissionOperationName(operation)) throw new ApiResponseError('Unknown commission operation.', { code: 'INVALID_API_OPERATION' });
  const result = commissionResponse<T>(await client.mutations.commissionAction({operation, input: JSON.stringify(input)}).catch(privateApiError));
  if (operation === 'updatePolicyNumber') notifyPolicyNumberChange();
  return result;
}

/** Narrow administrator action; does not expose the commission workspace. */
export async function reviewPolicyNumber(input:{accountId:string;policyId:string;version:number;requestId:string;decision:'APPROVE'|'REJECT';evidence:string}) {
 const result = commissionResponse<{version:number}>(await client.mutations.reviewPolicyNumber({input:JSON.stringify(input)}).catch(privateApiError));
 if (input.decision === 'APPROVE') notifyPolicyNumberChange();
 return result;
}
