import { finalPolicyNumber } from './certificatePolicy';

/** Forms use an empty value when a carrier number is still pending. */
export function carrierPolicyNumber(value?: string | null, id?: string): string {
  return finalPolicyNumber({ id, policyNumber: value }) ?? '';
}
