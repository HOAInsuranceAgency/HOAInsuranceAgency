import {ownerTerms,selectCarrierPaymentTerms,selectCommissionTerms,type PendingPolicySetup,type CommissionOverview} from './commissions';

// Recompute from owner data on every refresh. Issues saved at bind time are a
// historical record. Saving still requires a fresh server check of the policy.
export function checkPendingSetup(item:PendingPolicySetup,data?:CommissionOverview) {
  if(!data || !item.accountId || !item.carrierId || item.version==null) return;
  const account=data.accounts?.find(a=>a.id===item.accountId);
  const plan=data.plans.find(p=>p.producerId===item.producerId);
  const carrier=data.carriers.find(c=>c.id===item.carrierId);
  const rateDate=item.transaction==='NEW'?item.boundOn:item.effectiveDate;
  const blockers:string[]=[];
  const facts:string[]=[];
  if(!account) blockers.push('Classify this account in Settings.');
  if(account?.neverBound || (account?.firstBoundOn && account.firstBoundOn>item.boundOn))
    blockers.push('Check the account’s first bind date against this policy.');
  if(item.ownerWritten && account) {
    try { facts.push(ownerTerms(account,rateDate).agreement); }
    catch(e) { blockers.push(e instanceof Error?e.message:'Check account classification.'); }
  }
  if(!item.ownerWritten && !plan) blockers.push('Assign a plan to the original producer in Settings.');
  if(account && plan && !item.ownerWritten) {
    try {
      const terms=selectCommissionTerms(plan,account,rateDate,item.transaction,account.firstBoundOn);
      facts.push(plan.name+' · '+(terms.assignment?.planName??terms.agreement)+' · '+terms.producerBps/100+'% employee rate');
      if(terms.eligibility?.eligible===false) facts.push('Outside the original account eligibility dates.');
      if(terms.receiptsFrom) facts.push('Eligible receipts from '+terms.receiptsFrom);
    } catch(e) {blockers.push(e instanceof Error?e.message:'Check the producer agreement.');}
  }
  if(!carrier) blockers.push('Configure carrier terms in Settings.');
  else try {
    const selected=selectCarrierPaymentTerms(carrier,{transaction:item.transaction,effectiveDate:item.effectiveDate,
      lines:item.lines,billType:item.carrierBillType});
    facts.push(carrier.name+' · '+(selected.receiptOnly?'Actual receipts only':selected.payment?.evidence??selected.schedule));
  } catch(e) {blockers.push(e instanceof Error?e.message:'Check the carrier arrangement.');}
  const versions={pending:item.version,account:account?.version,plan:item.ownerWritten?0:plan?.version,carrier:carrier?.version};
  return {facts,blockers,versions,label:blockers.length?'Setup needed':item.agencyRateUnits==null?'Check agency rate':'Ready to confirm'};
}
