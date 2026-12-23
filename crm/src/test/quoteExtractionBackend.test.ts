// @vitest-environment node
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
const h=vi.hoisted(()=>({billing:vi.fn(),ledger:vi.fn(),pdf:vi.fn(),archive:vi.fn(),account:vi.fn(),document:vi.fn(),carrier:vi.fn(),quote:vi.fn(),invoice:vi.fn(),loan:vi.fn(),get:vi.fn(),commit:vi.fn()}));
vi.mock('../../amplify/functions/communications/data',()=>({dataClient:async()=>({models:{Account:{get:h.account},Document:{get:h.document},Carrier:{get:h.carrier},Quote:{get:h.quote},Invoice:{list:h.invoice},PfLoan:{list:h.loan}}})}));
vi.mock('../../amplify/functions/communications/store',async original=>({...await original<typeof import('../../amplify/functions/communications/store')>(),get:h.get,commit:h.commit}));
vi.mock('../../amplify/functions/communications/archivedEvidence',()=>({readEvidencePdf:h.pdf,archiveEvidence:h.archive}));
vi.mock('../../amplify/functions/broker-fees/store',()=>({getRow:h.ledger,table:()=> 'BrokerFees'}));
vi.mock('../../amplify/functions/quote-source-billing',()=>({quoteSourceBillingHistory:h.billing}));
import { quoteExtractionOperation as action } from '../../amplify/functions/communications/quoteExtraction';
const document={id:'pdf',entityType:'ACCOUNT',entityId:'a',contentType:'application/pdf',name:'Carrier.pdf',s3Key:'documents/ACCOUNT/a/pdf/carrier.pdf',ocrStatus:'COMPLETE',ocrText:'Premium: $1000',updatedAt:'2026-12-01T15:00:00.000Z'};
const values={carrierId:'c',lines:['Property'],premium:'1000',effectiveDate:'2027-01-01',expirationDate:'2028-01-01'};
beforeEach(()=>{vi.clearAllMocks();h.billing.mockReset().mockResolvedValue({invoices:[],loans:[]});h.ledger.mockReset().mockResolvedValue(undefined);h.pdf.mockResolvedValue({bytes:new Uint8Array([1]),sha256:'pdf-sha',etag:'etag'});h.archive.mockResolvedValue({key:'archive',sha256:'pdf-sha'});vi.useFakeTimers();vi.setSystemTime(new Date('2026-12-01T15:00:00Z'));process.env.ACTIVITY_TABLE='Activities';process.env.QUOTE_TABLE='Quotes';process.env.DOCUMENT_TABLE='Documents';process.env.COMMUNICATION_TABLE='Communications';h.get.mockResolvedValue(undefined);h.account.mockResolvedValue({data:{id:'a'}});h.document.mockResolvedValue({data:document});h.carrier.mockResolvedValue({data:{id:'c'}});h.commit.mockResolvedValue(undefined);h.invoice.mockResolvedValue({data:[]});h.loan.mockResolvedValue({data:[]});});
afterEach(()=>vi.useRealTimers());
async function input(){const read=await action('quoteExtraction',{accountId:'a',documentId:'pdf'},'rep');return {accountId:'a',documentId:'pdf',sourceVersion:read.extraction!.sourceVersion,offerId:'offer-1',confirmed:true,values};}
it('extracts candidates without saving any quote',async()=>{const read=await action('quoteExtraction',{accountId:'a',documentId:'pdf'},'rep');expect(read.extraction?.offers[0].evidence[0].page).toBe(1);expect(h.commit).not.toHaveBeenCalled();});
it('does not read PDFs belonging to another account',async()=>{h.document.mockResolvedValue({data:{...document,entityId:'b'}});await expect(input()).rejects.toThrow('account PDF');expect(h.commit).not.toHaveBeenCalled();});
it('refuses incomplete OCR and explicit confirmation is required',async()=>{const request=await input();await expect(action('confirmQuoteExtraction',{...request,confirmed:false},'rep')).rejects.toThrow('Confirm');h.document.mockResolvedValue({data:{...document,ocrStatus:'PROCESSING'}});await expect(input()).rejects.toThrow('Wait');expect(h.commit).not.toHaveBeenCalled();});
it('refuses a source changed after review',async()=>{const request=await input();h.document.mockResolvedValue({data:{...document,ocrText:'Premium: $2000'}});await expect(action('confirmQuoteExtraction',request,'rep')).rejects.toThrow('PDF changed');expect(h.commit).not.toHaveBeenCalled();});
it('atomically saves only a reviewed draft with page evidence and a source version fence',async()=>{const request=await input();await action('confirmQuoteExtraction',{...request,values:{...values,status:'BOUND',commissionPct:99}},'rep');const writes=h.commit.mock.calls[0][0];expect(writes.find((w:any)=>w.Put?.TableName==='Quotes').Put.Item).toMatchObject({status:'DRAFT',premium:1000,accountId:'a',lastWriteBy:'rep'});expect(writes.find((w:any)=>w.Put?.TableName==='Quotes').Put.Item).not.toHaveProperty('commissionPct');expect(writes.find((w:any)=>w.Update?.TableName==='Documents').Update.ExpressionAttributeValues).toMatchObject({':version':document.updatedAt,':account':'a'});expect(writes.find((w:any)=>w.Put?.Item.kind==='QUOTE_EXTRACTION_REVIEW').Put.Item.data.offer.evidence[0]).toMatchObject({page:1,excerpt:'Premium: $1000'});});
it.each([{accountId:'b',status:'QUOTED'},{accountId:'a',status:'BOUND'},{accountId:'a',status:'QUOTED',ipfsRegisteredPolicyId:'bound-policy'}])('refuses cross-account and bound revisions: %j',async quote=>{const request=await input();h.quote.mockResolvedValue({data:{id:'old',updatedAt:document.updatedAt,...quote}});await expect(action('confirmQuoteExtraction',{...request,revisionQuoteId:'old',quoteVersion:document.updatedAt},'rep')).rejects.toThrow('unbound quote');expect(h.commit).not.toHaveBeenCalled();});
it('preserves prior values and requires the exact reviewed revision version',async()=>{const request=await input();const old={id:'old',accountId:'a',status:'QUOTED',premium:900,updatedAt:document.updatedAt};h.quote.mockResolvedValue({data:old});await expect(action('confirmQuoteExtraction',{...request,revisionQuoteId:'old',quoteVersion:'stale'},'rep')).rejects.toThrow('quote changed');await action('confirmQuoteExtraction',{...request,revisionQuoteId:'old',quoteVersion:document.updatedAt},'rep');const writes=h.commit.mock.calls[0][0];expect(writes.find((w:any)=>w.Put?.Item.kind==='QUOTE_EXTRACTION_REVIEW').Put.Item.data.previousQuote).toEqual(old);const update=writes.find((w:any)=>w.Update?.TableName==='Quotes').Update;expect(update.ConditionExpression).toContain('updatedAt = :old');expect(Object.values(update.ExpressionAttributeValues)).toContain('2026-12-01T15:00:00.001Z');const fields=Object.fromEntries(Object.entries(update.ExpressionAttributeNames).filter(([key])=>key.startsWith('#f')).map(([key,name])=>[name,update.ExpressionAttributeValues[key.replace('#',':')]]));expect(fields).toMatchObject({coverageReviewRequired:true,bindAuthorizedAt:null,bindAuthorizedBy:null,bindAuthorizedTerms:null});});
it('retries an identical reviewed offer without a second quote, and rejects changed retry values',async()=>{const request=await input();const first=await action('confirmQuoteExtraction',request,'rep');const saved=h.commit.mock.calls[0][0].find((w:any)=>w.Put?.Item.kind==='QUOTE_EXTRACTION_REVIEW').Put.Item;h.get.mockImplementation(async key=>key===saved.id?saved:undefined);h.commit.mockClear();h.quote.mockResolvedValue({data:{id:first.quoteId,accountId:'a'}});expect(await action('confirmQuoteExtraction',request,'rep')).toEqual(first);expect(h.commit).not.toHaveBeenCalled();await expect(action('confirmQuoteExtraction',{...request,values:{...values,premium:'1100'}},'rep')).rejects.toThrow('already saved');});

it.each([{brokerFee:50},{bindAuthorizedAt:'2026-12-01T12:00:00Z'},{ipfsAmountFinanced:1000}])('does not bypass existing financial or client authorization review: %j',async protectedFields=>{const request=await input();h.quote.mockResolvedValue({data:{id:'old',accountId:'a',status:'QUOTED',updatedAt:document.updatedAt,...protectedFields}});await expect(action('confirmQuoteExtraction',{...request,revisionQuoteId:'old',quoteVersion:document.updatedAt},'rep')).rejects.toThrow('new alternative');expect(h.commit).not.toHaveBeenCalled();});
it('checks indexed billing history before revising an existing quote',async()=>{const request=await input();h.quote.mockResolvedValue({data:{id:'old',accountId:'a',status:'QUOTED',updatedAt:document.updatedAt}});h.billing.mockResolvedValueOnce({invoices:[{id:'invoice'}],loans:[]});await expect(action('confirmQuoteExtraction',{...request,revisionQuoteId:'old',quoteVersion:document.updatedAt},'rep')).rejects.toThrow('billing history');expect(h.commit).not.toHaveBeenCalled();});

it('rejects bytes replaced under the same document key after review',async()=>{const request=await input();h.pdf.mockResolvedValue({bytes:new Uint8Array([2]),sha256:'changed-pdf',etag:'new'});await expect(action('confirmQuoteExtraction',request,'rep')).rejects.toThrow('PDF changed');expect(h.commit).not.toHaveBeenCalled();});
it('does not save a quote when immutable source retention fails',async()=>{const request=await input();h.archive.mockRejectedValueOnce(new Error('Storage unavailable'));await expect(action('confirmQuoteExtraction',request,'rep')).rejects.toThrow('Storage unavailable');expect(h.commit).not.toHaveBeenCalled();});

it('stores reviewed expanded fields in their native quote or coverage locations with source history',async()=>{
 const request=await input();
 await action('confirmQuoteExtraction',{...request,values:{...values,glMedicalExpense:'5000',coinsurancePct:'80',directorsLimit:'$1,000,000 each claim',windHail:'2% of TIV',quoteReference:'TEST-2027'}},'rep');
 const writes=h.commit.mock.calls[0][0],quote=writes.find((w:any)=>w.Put?.TableName==='Quotes').Put.Item;
 expect(quote).toMatchObject({status:'DRAFT',glMedicalExpense:5000,coinsurancePct:80});
 expect(quote).not.toHaveProperty('directorsLimit');
 expect(quote.coverageDetails).toMatchObject({quoteReference:'TEST-2027',terms:{directors:{limit:'$1,000,000 each claim'},property:{windHail:'2% of TIV'}}});
 expect(writes.find((w:any)=>w.Put?.Item.kind==='QUOTE_EXTRACTION_REVIEW').Put.Item.data.values).toMatchObject({directorsLimit:'$1,000,000 each claim',glMedicalExpense:5000});
});

it('retains quotes referenced by package broker fee history from main',async()=>{
 const request=await input();h.quote.mockResolvedValue({data:{id:'old',accountId:'a',status:'QUOTED',updatedAt:document.updatedAt}});h.ledger.mockResolvedValue({id:'package-fee-source:a:old'});
 await expect(action('confirmQuoteExtraction',{...request,revisionQuoteId:'old',quoteVersion:document.updatedAt},'rep')).rejects.toThrow('package broker fee');expect(h.ledger).toHaveBeenCalledWith('package-fee-source:a:old');expect(h.commit).not.toHaveBeenCalled();expect(h.archive).not.toHaveBeenCalled();
});
it('fails closed if package fee history cannot be checked',async()=>{
 const request=await input();h.quote.mockResolvedValue({data:{id:'old',accountId:'a',status:'QUOTED',updatedAt:document.updatedAt}});h.ledger.mockRejectedValue(new Error('History unavailable'));
 await expect(action('confirmQuoteExtraction',{...request,revisionQuoteId:'old',quoteVersion:document.updatedAt},'rep')).rejects.toThrow('History unavailable');expect(h.commit).not.toHaveBeenCalled();
});

it.each([{data:null},{data:{id:'saved',accountId:'other'}},{data:null,errors:[{message:'Unavailable'}]}])('does not claim a successful retry when the saved quote cannot be verified: %j',async response=>{
 const request=await input();await action('confirmQuoteExtraction',request,'rep');const saved=h.commit.mock.calls[0][0].find((w:any)=>w.Put?.Item.kind==='QUOTE_EXTRACTION_REVIEW').Put.Item;
 h.get.mockImplementation(async key=>key===saved.id?saved:undefined);h.quote.mockResolvedValue(response);h.commit.mockClear();
 await expect(action('confirmQuoteExtraction',request,'rep')).rejects.toThrow(/previously/);expect(h.commit).not.toHaveBeenCalled();
});

it('fences a package fee committed after the revision preflight in its own ledger',async()=>{
 const request=await input();h.quote.mockResolvedValue({data:{id:'old',accountId:'a',status:'QUOTED',updatedAt:document.updatedAt}});
 h.commit.mockImplementationOnce(async writes=>{
   const fence=writes.find((w:any)=>w.ConditionCheck?.Key.id==='package-fee-source:a:old')?.ConditionCheck;
   expect(fence).toEqual({TableName:'BrokerFees',Key:{id:'package-fee-source:a:old'},ConditionExpression:'attribute_not_exists(id)'});
   throw new Error('Concurrent package fee committed');
 });
 await expect(action('confirmQuoteExtraction',{...request,revisionQuoteId:'old',quoteVersion:document.updatedAt},'rep')).rejects.toThrow('Concurrent package fee');
 expect(h.invoice).not.toHaveBeenCalled();expect(h.loan).not.toHaveBeenCalled();
});

it('writes native AWSJSON maps and fee lists for imports and preserves untouched fields on revision', async () => {
  h.document.mockResolvedValue({data:{...document,ocrText:'Premium: $1000\nCarrier fee: $250'}});
  const read = await action('quoteExtraction',{accountId:'a',documentId:'pdf'},'rep');
  const offer = read.extraction!.offers[0];
  const extraIds = offer.extraCandidates!.filter(c => c.kind === 'CHARGE').map(c => c.id);
  expect(extraIds).toHaveLength(1);
  const request = {...await input(), extraIds};
  await action('confirmQuoteExtraction',request,'rep');
  const saved = h.commit.mock.calls[0][0].find((w:any)=>w.Put?.TableName==='Quotes').Put.Item;
  expect(saved.coverageDetails).toMatchObject({terms:{}});
  expect(saved.passThroughCharges).toMatchObject([{kind:'CARRIER_FEE',amountCents:25000}]);

  const prior = {...saved, coverageDetails:JSON.stringify(JSON.stringify({...saved.coverageDetails,program:'Retained program'})),
    passThroughCharges:JSON.stringify(JSON.stringify(saved.passThroughCharges))};
  h.quote.mockResolvedValue({data:prior});
  await action('confirmQuoteExtraction',{...request,revisionQuoteId:prior.id,quoteVersion:prior.updatedAt},'rep');
  const revision = h.commit.mock.calls[1][0].find((w:any)=>w.Update?.TableName==='Quotes').Update;
  const value = (key:string) => revision.ExpressionAttributeValues[Object.keys(revision.ExpressionAttributeNames)
    .find(k=>revision.ExpressionAttributeNames[k]===key)!.replace('#',':')];
  expect(value('coverageDetails')).toMatchObject({program:'Retained program'});
  expect(value('passThroughCharges')).toEqual(saved.passThroughCharges);
});
