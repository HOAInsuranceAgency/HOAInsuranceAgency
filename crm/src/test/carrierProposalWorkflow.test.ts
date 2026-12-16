import { describe, expect, it } from 'vitest';
import { extractQuoteOffers, quotePrefill } from '../../../shared/quoteExtraction';
import { linkQuoteDocument } from '../../../shared/quoteDocumentLinks';
import { currentManagerAddress, checkProposalSources, declineCandidate, carrierDocument } from '../../../shared/proposalSources';
import { defaultProposalPreparation, parseProposalPreparation } from '../../../shared/proposalPreparation';
import { eligibleApplicationReturn, distinctApplicationReturn } from '../../../shared/bindingWorkflow';
import { signerApplications, type PublishedProposal } from '../../../shared/proposalClient';
import { paymentExample, simulatedFeeStatus } from '../../scripts/integrated-preview/paymentExample';
import { invoiceBrokerFeeAllocations } from '../../amplify/functions/send-invoice/brokerFeeInvoice';
import { validateInvoiceSourceCharges } from '../../amplify/functions/send-invoice/passThroughInvoice';
import { quotePaymentInstructions } from '../../../shared/quotePaymentInstructions';

describe('Carrier file review',()=>{
  const source=`--- page 1 ---
Underwritten by: Example Insurance Company
Policy Period: 1/1/27 to 1/1/28
Total Businessowners Policy Premium $4,200.00
Total BOP Premium with a $50,000 Cyber Liability Limit $4,350.00
Total BOP Premium with a $100,000 Cyber Liability Limit $4,450.00
--- page 2 ---
Businessowners Property Coverage
Building Limit (Blanket)* $1,300,000
Deductible $5,000
Valuation Replacement Cost
--- page 3 ---
Businessowners Liability Coverage
Liability and Medical Expenses (Per Occurrence) $1,000,000
General Aggregate $2,000,000`;
  it.each([' ', '\n', ' | '])('reads inline or stacked totals independently (%j)',separator=>{
    const {offers}=extractQuoteOffers(source.replace(/ (?=\$[0-9,.]+$)/gm,separator));
    expect(offers.map(o=>Number(quotePrefill(o).premium))).toEqual([4200,4350,4450]);
    for(const offer of offers){
      expect(quotePrefill(offer)).toMatchObject({effectiveDate:'2027-01-01',expirationDate:'2028-01-01',blanketLimit:'1300000',perOccurrenceDeductible:'5000',glEachOccurrence:'1000000',glGeneralAggregate:'2000000'});
      expect(offer.evidence.find(e=>e.field==='glEachOccurrence')?.page).toBe(3);
    }
    expect(quotePrefill(offers[0]).clientConditions).toBe('');
    expect(quotePrefill(offers[2]).clientConditions).toContain('$100,000');
  });
  it('keeps the first quote and deduplicates multiple alternatives from one PDF',()=>{
    const first=linkQuoteDocument({category:'OTHER'},'one');
    expect(first).toMatchObject({category:'QUOTE_DOC',quoteId:'one'});
    expect(linkQuoteDocument(linkQuoteDocument(first,'two'),'one')).toMatchObject({quoteId:'one',quoteIds:['one','two']});
  });
  const updatedAt='2026-12-01T12:10:00Z';
  const party={id:'company',kind:'ORGANIZATION',name:'Example manager',revision:2,mailingStreet:'4 Example St',mailingCity:'Boston',mailingState:'MA',mailingZip:'02110'};
  const link={id:'link',revision:1,accountId:'a',partyId:party.id,role:'MANAGER'};
  it('accepts only a current, complete, unambiguous management address and rejects stale copies',()=>{
    for(const links of [[{...link,accountId:'b'}],[{...link,validUntil:'2020-01-01'}],[link,{...link,id:'duplicate'}]])expect(currentManagerAddress('a',links,[party])).toBeUndefined();
    expect(currentManagerAddress('a',[link],[{...party,archived:true}])).toBeUndefined();
    expect(currentManagerAddress('a',[link],[{...party,mailingZip:''}])).toBeUndefined();
    const manager=currentManagerAddress('a',[link],[party])!;
    const p=parseProposalPreparation({...defaultProposalPreparation(),mailing:{mode:'MANAGER',relationshipId:link.id,partyId:party.id,address:manager.address}});
    expect(()=>checkProposalSources(p,{manager,documents:[]},[])).not.toThrow();
    expect(()=>checkProposalSources(p,{manager:currentManagerAddress('a',[link],[{...party,mailingZip:'00000'}]),documents:[]},[])).toThrow(/management/);
  });
  it('includes a reviewed reason only. A declaration is not a decline',()=>{
    expect(declineCandidate('Declaration of Condominium\nDeclination notice')).toBeUndefined();
    expect(declineCandidate('We are unable to provide the requested certificate.')).toBeUndefined();
    const [doc]=carrierDocument({id:'file',entityType:'ACCOUNT',entityId:'a',name:'Decline.pdf',updatedAt,category:'OTHER',s3Key:'file',contentType:'application/pdf',ocrStatus:'COMPLETE',ocrText:'Carrier: Example Insurance\n--- page 2 ---\nWe are unable to quote due to roof age.'},'a');
    expect(doc.decline).toEqual({carrier:'Example Insurance',reason:'roof age.',page:2});
    const p=parseProposalPreparation({...defaultProposalPreparation(),declines:[{documentId:'file',updatedAt,carrier:doc.decline!.carrier,reason:'Roof age (reviewed)'}]});
    expect(()=>checkProposalSources(p,{documents:[]},[])).toThrow(/changed/);
    expect(()=>checkProposalSources({...p,applications:[{documentId:'file',updatedAt,quoteId:'q'}]},{documents:[doc]},['q'])).toThrow(/Match/);
  });
  it('guards against sending an original form or an unrelated policy as a signed return',()=>{
    expect(eligibleApplicationReturn({category:'OTHER',quoteId:'one'},'one')).toBe(true);
    for(const doc of [{category:'QUOTE_DOC'},{quoteId:'other'},{policyId:'bound'},{brokerFeeAgreementId:'fee'}])
      expect(eligibleApplicationReturn(doc,'one')).toBe(false);
    expect(distinctApplicationReturn([{documentId:'form',sha256:'same'}],'reupload','same')).toBe(false);
  });
  it('returns separate forms only to the correct authorizing signer for selected quotes',()=>{
    const p={quotes:[{id:'q1'},{id:'q2'}],alternatives:[{id:'a',quoteIds:['q1']},{id:'b',quoteIds:['q2']}],applications:[{quoteId:'q1'},{quoteId:'q2'}],
      signatures:[{signerId:'b',intent:'ACKNOWLEDGMENT'},{signerId:'a',intent:'BINDING_AUTHORIZATION',decision:{packageId:'b',elections:[]}}]} as unknown as PublishedProposal;
    expect(signerApplications(p,'a')).toEqual([{quoteId:'q2'}]);
    expect(signerApplications(p,'b')).toEqual([]);
  });
});

describe('Broker fee only',()=>{
  const q={id:'q',accountId:'a',status:'QUOTED',premium:4200,brokerFee:175.25,clientBillingSelected:true,billType:'DIRECT',lines:['Property']};
  it('excludes premium and supplier charges, and rejects missing, wrong or repeated fee lines',()=>{
    const line={kind:'BROKER_FEE',retailAmount:q.brokerFee,costAmount:0,brokerFeeQuoteId:q.id,accountId:q.accountId};
    const invoice={accountId:q.accountId,sourcePricingVersion:1,status:'DRAFT'};
    const data={invoice,source:q,quoteId:q.id,alreadySubmitted:false,lines:[line]};
    expect(invoiceBrokerFeeAllocations(data)).toEqual([{quoteId:q.id,amountCents:17525}]);
    expect(quotePaymentInstructions(q)).toContain('premium and carrier charges');
    expect(()=>validateInvoiceSourceCharges({...data,source:{...q,passThroughCharges:[{id:'t',kind:'TAX',amountCents:400,description:'Tax'}]}})).not.toThrow();
    for(const lines of [[],[line,line],[line,{...line,kind:'TAX'}],[{...line,brokerFeeQuoteId:'other'}],[{...line,retailAmount:175}]])
      expect(()=>invoiceBrokerFeeAllocations({...data,lines})).toThrow();
    expect(()=>invoiceBrokerFeeAllocations({...data,alreadySubmitted:true})).toThrow();
  });
  it('requires the local disclosure first and invalidates stale proof, failed or duplicate payments',()=>{
    const invoices:Record<string,unknown>[]=[],lines:Record<string,unknown>[]=[];
    const step=(next:string)=>paymentExample(invoices,lines,next,undefined,q);
    step('DRAFT');expect(step('SENT')).toBe('DISCLOSURE');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({kind:'BROKER_FEE',costAmount:0,retailAmount:175.25});
    expect(()=>step('PROCESSING')).toThrow();
    step('SIGNED');step('PROCESSING');step('PAYMENT_FAILED');
    expect(simulatedFeeStatus(q,invoices,lines)?.submittedCents).toBe(0);
    step('PROCESSING');step('PAID');
    expect(simulatedFeeStatus(q,invoices,lines)?.collectedCents).toBe(17525);
    expect(simulatedFeeStatus({...q,premium:100},invoices,lines)).toBeUndefined();
    expect(()=>step('PAID')).toThrow();
    lines.push({...lines[0],kind:'PREMIUM'});
    expect(simulatedFeeStatus(q,invoices,lines)).toBeUndefined();
  });
});
