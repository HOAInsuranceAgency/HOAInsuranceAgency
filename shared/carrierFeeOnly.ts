type BillingSource = {
  billType?: unknown; clientBillingSelected?: unknown; brokerFee?: unknown;
  ipfsAmountFinanced?: unknown; ipfsRegisteredPolicyId?: unknown;
};

/** Only a deliberately selected carrier route can split the premium from the HOA fee.
 * Never guess a collection route for a historical direct-bill record. */
export function carrierFeeOnly(source?: BillingSource | null) {
  return source?.billType === 'DIRECT' && source.clientBillingSelected === true &&
    source.ipfsAmountFinanced == null && source.ipfsRegisteredPolicyId == null &&
    typeof source.brokerFee === 'number' && Number.isFinite(source.brokerFee) && source.brokerFee > 0;
}
