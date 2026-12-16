import {dataClient} from './data';
import {createCompleteReadBudget, readCompleteModels} from './completeReads';
import type {LineLink} from '../../../../shared/handoffFacts';

export async function readHandoffBilling(accountId:string){
  const client=await dataClient();
  const {data:account,errors}=await client.models.Account.get({id:accountId});
  if(errors?.length||!account||account.id!==accountId)throw new Error('Could not verify account billing status.');
  // Use the account and invoice relationships so a busy agency cannot exhaust
  // the page budget with unrelated bills. Reject a partial set on any failure.
  const budget=createCompleteReadBudget();
  const invoices=(await readCompleteModels(nextToken=>account.invoices({nextToken}),
    'relations','Could not load billing status.',{budget})).filter(i=>i.accountId===accountId);
  const lines:LineLink[]=[];
  for(let n=0;n<invoices.length;n+=6){
    const batch=await Promise.all(invoices.slice(n,n+6).map(async invoice=>{
      const items=await readCompleteModels(nextToken=>invoice.lines({nextToken}),
        'relations','Could not verify shared invoices.',{budget,relationshipRoots:invoices.length});
      // Older lines may lack the denormalized accountId. Their parent
      // invoice is already scoped to the account.
      return items.filter(line=>line.invoiceId===invoice.id&&(!line.accountId||line.accountId===accountId))
        .map(line=>({accountId,invoiceId:line.invoiceId,policyId:line.policyId}));
    }));
    lines.push(...batch.flat());
  }
  return {invoices,lines};
}
