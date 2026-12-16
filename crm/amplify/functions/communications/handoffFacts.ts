import {dataClient} from './data';
import {readCompleteModels} from './completeReads';

export async function readHandoffBilling(accountId:string){
  const client=await dataClient();
  const [invoices,lines]=await Promise.all([
    readCompleteModels(nextToken => client.models.Invoice.list({ filter: { accountId: { eq: accountId } }, nextToken }), 'relations', 'Could not load billing status.'),
    readCompleteModels(nextToken => client.models.InvoiceLine.list({ filter: { accountId: { eq: accountId } }, nextToken }), 'relations', 'Could not verify shared invoices.'),
  ]);
  return {invoices,lines};
}
