import {get} from './store';
import {archivedEvidenceDownload,type ArchivedEvidence} from './archivedEvidence';
import type { QuoteExtractionHistory } from '../../../../shared/quoteExtraction';
import { deliveryAccount, deliveryId } from './businessDeliverySources';
import { accountRows } from './workflow';

export async function quoteExtractionHistory(input: Record<string, unknown>) {
  const accountId = deliveryId(input.accountId, 'account');
  await deliveryAccount(accountId);
  const entries = await accountRows<QuoteExtractionHistory>(accountId, 'QUOTE_EXTRACTION_REVIEW');
  // Explicit projection: previousQuote may contain commission and other internal fields.
  return { history: entries.map(({ id, data: d }) => ({ id, quoteId: d.quoteId, documentId: d.documentId,
    documentName: d.documentName || 'Carrier PDF', sourceVersion: d.sourceVersion, confirmedAt: d.confirmedAt, actor: d.actor,
    hasArchivedSource:!!(d as QuoteExtractionHistory & {archivedSource?:ArchivedEvidence}).archivedSource, offer: d.offer, extraIds:d.extraIds??[], values: d.values, previousValues: d.previousValues,
  })).sort((a, b) => b.confirmedAt.localeCompare(a.confirmedAt)) };
}

export async function quoteExtractionSource(input:Record<string,unknown>){
 const accountId=deliveryId(input.accountId,'account'); await deliveryAccount(accountId);
 if(typeof input.reviewId!=='string'||!/^quote-extraction-review:[a-f0-9]{64}$/.test(input.reviewId))throw new Error('Choose a retained PDF review.');
 const review=await get<{archivedSource?:ArchivedEvidence}>(input.reviewId);
 if(!review||review.accountId!==accountId||!review.data.archivedSource)throw new Error('This review has no archived PDF. Earlier excerpts remain available.');
 return {url:await archivedEvidenceDownload(accountId,review.data.archivedSource)};
}
