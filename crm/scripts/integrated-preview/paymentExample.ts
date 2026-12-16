import { carrierFeeOnly } from '../../../shared/carrierFeeOnly';
import { authorizedQuoteTerms } from '../../../shared/quoteAuthorization';
import { invoiceDisplayStatus } from '../../../shared/invoicePaymentStatus';
import { clientChargeBreakdown } from '../../../shared/clientCharges';

type Row = Record<string,any>;
export const demoInvoiceId = 'local-maple-payment';
export const nextPaymentSteps:Record<string,Record<string,string>> = {
  NONE: { DRAFT:'Start invoice example' },
  DRAFT: { SENT:'Simulate sent' },
  DISCLOSURE: { SIGNED:'Simulate signed disclosure' },
  SENT: { PROCESSING:'Start payment' },
  PROCESSING: { PAYMENT_FAILED:'Fail payment', PAID:'Confirm paid' },
  PAYMENT_FAILED: { PROCESSING:'Retry payment' },
  PAID: {},
};

export function paymentTarget(policy?:Row) {
  if (!policy) return { id:demoInvoiceId, accountId:'demo', number:'LOCAL-DEMO-001',
    policyId:undefined, quoteId:undefined, premium:1250, charges:0, label:'Payment test' };
  // Keep the fee anchored to the quote before and after policy creation.
  if (carrierFeeOnly(policy) && policy.id && policy.accountId && ['QUOTED','PRESENTED','BOUND'].includes(policy.status)) {
    const fee = clientChargeBreakdown(policy).brokerFeeCents / 100;
    if (!fee) throw new Error('Enter the reviewed broker fee.');
    return {id:'local-fee-'+policy.id,accountId:policy.accountId,policyId:policy.policyId || undefined,quoteId:policy.id,
      number:'LOCAL-FEE-'+policy.id.slice(-8).toUpperCase(), premium:0,charges:fee,
      label:'HOA broker fee only · '+(policy.lines?.join(', ') || 'Carrier billed')+' · '+(policy.quoteReference || policy.id.slice(-8))};
  }
  if (!policy.id || !policy.accountId || !policy.quoteId || policy.billType !== 'AGENCY' || policy.status !== 'ACTIVE')
    throw new Error('Choose a bound agency-billed policy.');
  const {premiumCents,passThroughCents,brokerFeeCents} = clientChargeBreakdown(policy);
  if (!premiumCents || brokerFeeCents) throw new Error('Choose a priced policy without broker fees for the local payment test.');
  return {id:'local-payment-'+policy.id, accountId:policy.accountId, policyId:policy.id, quoteId:policy.quoteId,
    number:'LOCAL-'+policy.id.slice(0,8).toUpperCase(), premium:premiumCents/100, charges:passThroughCents/100,
    label:policy.policyNumber || policy.lines?.join(', ') || 'Bound policy'};
}

export function paymentExample(invoices:Row[], lines:Row[], next?:string, at=new Date().toISOString(), policy?:Row){
  const { id, accountId, number, policyId, quoteId, premium, charges, label } = paymentTarget(policy);
  const existing=invoices.find(i=>i.id===id);
  if(existing && (existing.accountId!==accountId || existing.policyId!==policyId || existing.quoteId!==quoteId))
    throw new Error('Check the invoice and policy link.');
  const feeOnly=carrierFeeOnly(policy);
  const status=existing?.status==='SENT' && feeOnly && !existing.localSignedAt ? 'DISCLOSURE' : existing?invoiceDisplayStatus(existing):'NONE';
  if(!next)return status;
  const lineId=feeOnly ? id+'-fee' : policyId ? id+'-premium' : 'local-maple-line';
  if(next==='RESET'){
    if(feeOnly && policyId)throw new Error('Reset the entire scenario to remove a bound fee.');
    if(existing)invoices.splice(invoices.indexOf(existing),1);
    for(let i=lines.length-1;i>=0;i--){
      const line=lines[i];
      if(line.invoiceId===id && line.accountId===accountId && (line.id===lineId || line.id===id+'-charges'))lines.splice(i,1);
    }
    return 'NONE';
  }
  if(!Object.hasOwn(nextPaymentSteps[status]??{},next))throw new Error('This payment step is no longer available.');
  if (feeOnly && !existing && (policyId || invoices.some(i=>i.accountId===accountId && i.status!=='VOID' && i.quoteId===quoteId)))
    throw new Error('Use the existing invoice for this term.');
  if (feeOnly && existing && !verifiedFeeInvoice(policy!, invoices, lines))throw new Error('The fee or quote changed. Reset the test invoice for this quote.');
  if(!existing){
    invoices.push({id,accountId,number,policyId,quoteId,status:'DRAFT',...(feeOnly?{localFeeTerms:authorizedQuoteTerms(policy!),sourcePricingVersion:1}:{}),issuedAt:at.slice(0,10),
      dueAt:new Date(Date.parse(at)+(feeOnly?0:14)*86400000).toISOString().slice(0,10),createdAt:at,updatedAt:at});
    const link={invoiceId:id,accountId,policyId};
    if(feeOnly){
      lines.push({...link,id:lineId,kind:'BROKER_FEE',description:'HOA broker fee',brokerFeeQuoteId:quoteId,retailAmount:charges,costAmount:0});
      return next;
    }
    lines.push({...link,id:lineId,kind:'PREMIUM',description:policyId?label:'Fictional payment example',retailAmount:premium,costAmount:premium});
    if(charges)lines.push({...link,id:id+'-charges',kind:'FEE',description:'Supplier charges and taxes',retailAmount:charges,costAmount:charges});
  }else{
    if (next==='SIGNED'){existing.localSignedAt=at;existing.updatedAt=at;return 'SENT';}
    existing.status=next==='PAYMENT_FAILED'?'SENT':next;
    existing.updatedAt=at;
    if(next==='SENT')existing.sentAt=at;
    if(next==='PROCESSING')delete existing.stripePaymentIntentId;
    if(next==='PAYMENT_FAILED')existing.stripePaymentIntentId='local-failed-example';
    if(next==='PAID')existing.paidAt=at;
  }
  return next==='SENT' && feeOnly ? 'DISCLOSURE' : next;
}

/** This runs only against the in-memory preview. A change in price or terms voids the simulated proof. */
export function verifiedFeeInvoice(q:Row,invoices:Row[],lines:Row[]){
  if(!carrierFeeOnly(q))return;
  const current=invoices.filter(i=>i.accountId===q.accountId && i.quoteId===q.id && i.status!=='VOID');
  const invoice=current[0];
  if(current.length!==1 || invoice.id!=='local-fee-'+q.id || invoice.localFeeTerms!==authorizedQuoteTerms(q) ||
      (invoice.policyId||null)!==(q.policyId||null))return;
  const items=lines.filter(l=>l.invoiceId===invoice.id), fee=items[0];
  if(items.length!==1 || fee.kind!=='BROKER_FEE' || fee.brokerFeeQuoteId!==q.id || fee.accountId!==q.accountId ||
      (fee.policyId||null)!==(q.policyId||null) || fee.retailAmount!==q.brokerFee || fee.costAmount!==0)return;
  return invoice;
}
export function simulatedFeeStatus(q:Row,invoices:Row[],lines:Row[]){
  const invoice=verifiedFeeInvoice(q,invoices,lines);
  if(!invoice)return;
  const cents=clientChargeBreakdown(q).brokerFeeCents;
  const paid=invoice.status==='PAID';
  return {quoteId:q.id,amountCents:cents,terms:invoice.localFeeTerms,signedAt:invoice.localSignedAt,
    submittedCents:paid || invoice.status==='PROCESSING'?cents:0,collectedCents:paid?cents:0,refundedCents:0};
}
