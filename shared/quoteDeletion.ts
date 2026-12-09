/** Never delete the commercial record behind client or financial history. */
export function quoteDeletionReason(quote:Record<string,any>,links:{package?:boolean;proposal?:boolean;binding?:boolean;policy?:boolean;billing?:boolean;document?:boolean}={}):string|undefined{
 if(quote.status==='BOUND'||links.policy)return 'This quote has a bound policy. Keep it for policy servicing and history.';
 if(quote.bindAuthorizedAt||quote.presentedAt||quote.status==='PRESENTED'||links.proposal||links.binding)return 'This quote has proposal or binding history. Keep it in the record; revise or decline it instead.';
 if(quote.sourcePricingInvoiceId||quote.sourcePricingLoanId||quote.ipfsRegisteredPolicyId||quote.financeWithIpfs||quote.ipfsQuoteRef||links.billing)return 'This quote has billing or financing history. Resolve it through the billing workflow.';
 if(links.package)return 'Remove this quote from its package options before deleting it.';
 if(links.document)return 'This quote has linked documents. Review and unlink those documents before deleting it.';
 return undefined;
}
