import {expect,it} from 'vitest';
import {extractQuoteOffers,quotePrefill} from '../../../shared/quoteExtraction';

const table = [
  'Quotation For Umbrella & Excess Liability Coverage',
  'Coverage Effective Dates: 5/15/2027 to 5/15/2028 Quotation Date: March 20, 2027',
  'Limits of Insurance Options:',
  'Insurance Company | Limit | Annual Premium | Terrorism Premium | Membership Fee | State Fees/Surcharges | Total',
  'Example Insurance Company | $ 5,000,000 | $1,300.00 | $13.00 | $200.00 | $0.00 | $1,513.00',
  'Example Insurance Company | $10,000,000 | $2,000.00 | $20.00 | $300.00 | $5.00 | $2,325.00',
  '* Terrorism premium is not optional and is already included in the total.',
].join('\n');

it('keeps umbrella rows and each separate premium, fee and source total distinct',()=>{
 const {offers}=extractQuoteOffers('--- page 2 ---\n'+table);
 expect(offers).toHaveLength(2);
 expect(offers.map(o=>o.carrierTotalCents)).toEqual([151300,232500]);
 expect(quotePrefill(offers[0])).toMatchObject({premium:'1300.00',umbrellaLimit:'$5,000,000',effectiveDate:'2027-05-15',expirationDate:'2028-05-15'});
 expect(quotePrefill(offers[1])).toMatchObject({premium:'2000.00',umbrellaLimit:'$10,000,000'});
 expect(offers[0].extraCandidates?.map(c=>c.amountCents)).toEqual([20000]);
 expect(offers[1].extraCandidates?.map(c=>c.amountCents)).toEqual([30000,500]);
 expect(offers[0].warnings.join(' ')).toContain('$13.00');
 expect(offers[1].evidence.every(e=>e.page===2)).toBe(true);
 expect(offers[0].identityEvidence?.some(e=>e.value==='Example Insurance Company')).toBe(true);
});
it('does not guess a missing column, inconsistent total, or mixed packet',()=>{
 for(const text of [table.replace('$ 5,000,000 | ',''),table.replace('$1,513.00','$1,517.00')]){
   const {offers}=extractQuoteOffers(text);
   expect(quotePrefill(offers[0]).premium).toBe('');
   expect(offers[0].warnings[0]).toMatch(/manually/);
   expect(quotePrefill(offers[1]).premium).toBe('2000.00');
 }
 expect(()=>extractQuoteOffers('Total Policy Premium $9500\n'+table)).toThrow(/separately/);
});
it('recognizes policy periods, company and square-bullet GL limits without importing column headings',()=>{
 const {offers:[offer]}=extractQuoteOffers([
  'For Policy Effective:','','01/02/2027 through 01/02/2028','Proposal Number:','BIP - LOCAL',
  'Company Quoted:','EXAMPLE INSURANCE COMPANY','--- page 2 ---','Total Policy Premium $12 ,300.00',
  '--- page 3 ---','■ General Aggregate ■ $2,000,000','■ Each Occurrence ■ $1,000,000',
  '■ Medical Expenses-Any One Person ■ $5,000','Crime Coverages','Coverage Description Limit/Time Frame',
 ].join('\n'));
 expect(quotePrefill(offer)).toMatchObject({effectiveDate:'2027-01-02',expirationDate:'2028-01-02',premium:'12300.00',quoteReference:'BIP - LOCAL',glGeneralAggregate:'2000000',glEachOccurrence:'1000000',glMedicalExpense:'5000',crimeCoverages:''});
 expect(offer.evidence.find(e=>e.field==='glEachOccurrence')?.excerpt).toContain('■');
});
it('distinguishes a package premium from upgrades and an application from a quote',()=>{
 const pkg=extractQuoteOffers('The annual package policy premium is $13,745.00. Our proposal is offered with:\n• A $10,000 basic deductible (applies to water damage and all other causes of\nloss)\nPackage Policy Premium Summary\n$83 $500,000 Upgrade\nEmployee Dishonesty coverage is available for employees\nQuotation Date Quotation - Policy Period\n01/01/2027 02/15/2027 - 02/15/2028');
 expect(quotePrefill(pkg.offers[0])).toMatchObject({premium:'13745.00',effectiveDate:'2027-02-15',expirationDate:'2028-02-15',crimeCoverages:'',otherDeductibles:expect.stringContaining('loss)')});
 expect(()=>extractQuoteOffers('Required Attachments:\nCAU GEN APP (08/25)\nPremium: $300')).toThrow(/application/);
});
it('keeps references distinct from neighboring proposal and insured columns',()=>{
 const {offers:[o]}=extractQuoteOffers('Quote Number : Q-123 Proposal Date: 01/01/2027\nQuote Number: Q-123 Named Insured: Example\nEffective Date: 01/02/2027 - 01/02/2028\nTotal Premium $1 ,500');
 expect(quotePrefill(o)).toMatchObject({quoteReference:'Q-123',premium:'1500',effectiveDate:'2027-01-02',expirationDate:'2028-01-02'});
});

it('keeps claims-made terms and other coverage aggregates out of general liability',()=>{
 const source=['Per “Occurrence” $1,000,000 “Bodily Injury” And “Property Damage”',
  '1. DIRECTORS AND OFFICERS LIABILITY - CLAIMS MADE',
  'Each “Wrongful Act” $2,000,000 Directors and Officers Liability','Aggregate $2,000,000','Retroactive Date: NONE',
  '--- page 2 ---','2. ENVIRONMENTAL IMPAIRMENT LIABILITY - CLAIMS MADE AND REPORTED',
  'Aggregate $500,000','Retroactive Date: 12/01/2020'].join('\n');
 const {offers:[o]}=extractQuoteOffers(source);
 expect(quotePrefill(o)).toMatchObject({glEachOccurrence:'1000000',glGeneralAggregate:'',directorsBasis:'Claims made',directorsLimit:'$2,000,000 each wrongful act',directorsRetroactiveDate:'NONE'});
});

it('reads amount-first CGL declarations in their own section and retains exact page evidence',()=>{
 const rows=['--- page 4 ---','COMMERCIAL GENERAL LIABILITY COVERAGE PART DECLARATIONS –','Limits of Insurance',
   '$2,000,000 General Aggregate Limit (Other Than Products - Completed Operations)',
   'Included Products/Completed Operations Aggregate Limit','$1,000,000 Personal and Advertising Injury Limit (Any One Person or Organization)',
   '$1,000,000 | Each Occurrence Limit','$100,000 Damage to Premises Rented To You Limit (Any One Premises)',
   '$5,000 Medical Expense Limit (Any One Person)','--- page 5 ---','COMMERCIAL EXCESS LIABILITY DECLARATIONS',
   'Each Occurrence Limit $3,000,000','Aggregate Limit $3,000,000'];
 const [offer]=extractQuoteOffers(rows.join('\n')).offers;
 expect(quotePrefill(offer)).toMatchObject({glGeneralAggregate:'2000000',glEachOccurrence:'1000000',glPersonalAdvInjury:'1000000',
   glDamageToRentedPremises:'100000',glMedicalExpense:'5000',glProductsCompletedOps:''});
 expect(offer.evidence.find(e=>e.field==='glEachOccurrence')).toMatchObject({page:4,excerpt:rows[6]});
 expect(offer.identityEvidence).toContainEqual(expect.objectContaining({value:'General Liability',page:4}));
 expect(offer.warnings).toContainEqual(expect.stringContaining('Included Products/Completed Operations Aggregate Limit'));
});
it('does not guess limits across headings, pages, offers or conflicting OCR rows',()=>{
 const heading='Commercial General Liability Coverage Part Declarations\nLimits of Insurance\n';
 const row='$900,000 Each Occurrence Limit';
 for(const gap of ['--- page 2 ---','Schedule of underlying insurance','Umbrella liability declarations','Option 2','Property']){
   const {offers}=extractQuoteOffers(heading+gap+'\n'+row);
   expect(offers.every(o=>!quotePrefill(o).glEachOccurrence)).toBe(true);
 }
 const [o]=extractQuoteOffers(heading+row+'\n$1,000,000 Each Occurrence Limit').offers;
 expect(quotePrefill(o).glEachOccurrence).toBe('');
 expect(o.warnings.some(w=>/conflicting/i.test(w))).toBe(true);
});
it('retains the policy-level deductible basis and per-offense limit without inferring per occurrence',()=>{
 const [o]=extractQuoteOffers('Property and Inland Marine Coverages and Options:\nPolicy Level Deductible: $25,000\nPer “Offense” $1,000,000 “Personal Injury” & “Advertising Injury”').offers;
 expect(quotePrefill(o)).toMatchObject({otherDeductibles:'Policy Level Deductible: $25,000',perOccurrenceDeductible:'',glPersonalAdvInjury:'1000000',glEachOccurrence:''});
});

it('keeps later readable cells after dropped OCR amounts and asks for a review',()=>{
 const [o]=extractQuoteOffers(['--- page 17 ---','Commercial General Liability Coverage Part Declarations -','Limits of Insurance',
  'General Aggregate Limit (Other Than Products - Completed Operations)','Included Products/Completed Operations Aggregate Limit',
  'Personal and Advertising Injury Limit (Any One Person or Organization)','Each Occurrence Limit',
  '$1 oo,ooo Damage to Premises Rented To You Limit (Any One Premises)','$5,000 Medical Expense Limit (Any One Person)'].join('\n')).offers;
 expect(quotePrefill(o)).toMatchObject({glGeneralAggregate:'',glEachOccurrence:'',glDamageToRentedPremises:'',glMedicalExpense:'5000'});
 expect(o.warnings.some(w=>w.includes('page 17'))).toBe(true);
});
it('uses the labeled GL cells in either package table direction and does not invent missing amounts',()=>{
 const [o]=extractQuoteOffers(['--- page 12 ---','"Bodily Injury" And "Property Damage" | $ 2,000,000 | Per "Occurrence"',
  'Per "Offense" | $1,000,000 | "Personal Injury" & "Advertising Injury"','Annual Aggregate $400,000'].join('\n')).offers;
 expect(quotePrefill(o)).toMatchObject({glEachOccurrence:'2000000',glPersonalAdvInjury:'1000000',glGeneralAggregate:''});
 expect(o.evidence.find(e=>e.field==='glEachOccurrence')).toMatchObject({page:12,excerpt:expect.stringContaining('| $ 2,000,000 |')});
 const [missing]=extractQuoteOffers('"Bodily Injury" And "Property Damage" Per "Occurrence"\nMedical Payments $5,000 Per "Occurrence"').offers;
 expect(quotePrefill(missing).glEachOccurrence).toBe('');
 expect(missing.warnings).toContain('Missing liability limit on page 1. Check the carrier table before saving.');
});

it('reads a split label and split month on a table row without merging values across columns',()=>{
 const {offers:[offer,alternative]}=extractQuoteOffers([
  '--- page 1 ---','Option 1 - Commercial Property and General Liability',
  'Total annual premium: | $45,000','Policy period: February | 1, 2027 to February 1, 2028',
  'Per-occurrence | deductible: $15,000','Damage to premises | rented to you: $100,000',
  'Wind/hail deductible: | 2% of TIV, minimum $25,000','--- page 2 ---','Option 2 - Alternative',
  'Policy period: February 1, 2027 | February 2, 2027 to February 2, 2028',
  'Per-occurrence deductible: $5,000 | $25,000','Total annual premium: $39,500',
 ].join('\n'));
 expect(quotePrefill(offer)).toMatchObject({premium:'45000',effectiveDate:'2027-02-01',expirationDate:'2028-02-01',
   perOccurrenceDeductible:'15000',glDamageToRentedPremises:'100000',windHail:'2% of TIV, minimum $25,000'});
 expect(offer.evidence.find(e=>e.field==='perOccurrenceDeductible')).toMatchObject({page:1,excerpt:'Per-occurrence | deductible: $15,000'});
 expect(quotePrefill(alternative)).toMatchObject({effectiveDate:'',expirationDate:'',perOccurrenceDeductible:'',premium:'39500'});
});
