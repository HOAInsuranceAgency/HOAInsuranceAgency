import { recommendationReviewInput, recommendationReviewKey } from '../../../shared/proposalRecommendation';
import { expect, it } from 'vitest';
import { PDFArray, PDFDocument, PDFRawStream, decodePDFRawStream } from 'pdf-lib';
import { createBusinessProposalPdf, type BusinessProposalInput } from '../../amplify/functions/communications/businessProposalPdf';
import { emptyCoverageDetails, publicCoverageDetails } from '../../../shared/coverageDetails';
import {DEFAULT_PROPOSAL_TEMPLATE} from '../../../shared/proposalDesign';
import {proposalPaginationFixture} from './fixtures/proposalPagination';

const fixture = (): BusinessProposalInput => ({
  account: { name: 'Maple Grove Condominium', legalName: 'Maple Grove Condominium Trust', address: '100 Example Street', city: 'Worcester', state: 'MA', zip: '01608' },
  packageName: 'Reviewed property and liability', requiredLines: ['Property', 'General Liability'], reference: 'HOA-TESTPUBLIC1', preparedAt: '2026-11-04T03:00:00Z',
  quotes: [{ id: 'private-quote-id', carrierName: 'Example Mutual', lines: ['Property', 'General Liability'], premium: 12500.25, effectiveDate: '2027-01-01', expirationDate: '2028-01-01', offerExpiresAt: '2026-12-20', blanketLimit: 5000000, perOccurrenceDeductible: 10000, glEachOccurrence: 1000000, glClaimsMade: false }],
});
it('keeps short notes beside the matrix when the quotes have fewer liability terms',async()=>{
  const {input}=await proposalPaginationFixture();
  const {pages}=await contents((await createBusinessProposalPdf(input)).bytes);
  expect(pages).toHaveLength(6);
  const terms=pages.find(page=>page.includes('Know the terms behind the price'))!;
  expect(terms).toContain('Quote reference: FICTIONAL-PROP-2027');
  expect(terms).toContain('Pay the carrier directly');
  expect(terms).toContain('Program: Fictional comparison example');
});
it('uses short continuation space without dropping carrier notes or agency text',async()=>{
  const {input}=await proposalPaginationFixture();
  const imported=input.quotes.find(q=>q.id==='imported')!;
  imported.glDamageToRentedPremises=100000;
  imported.glMedicalExpense=5000;
  const recommendation=input.information!.recommendation!;
  recommendation.reviewKey=await recommendationReviewKey(recommendationReviewInput(recommendation,input.alternatives!,input.quotes,input.optionalQuotes!));
  const {pages,all}=await contents((await createBusinessProposalPdf(input)).bytes);
  expect(all).toContain('GL medical expense');
  expect(all).toContain('GL damage to rented premises');
  expect(pages).toHaveLength(6);
  expect(pages[0]).toContain('Your association insurance team');
  const continuation=pages.find(p=>p.includes('Quote reference: FICTIONAL-PROP-2027'))!;
  expect(continuation).toContain('Pay the carrier directly');
  expect(continuation).toContain('Consider the additions');
  for(const q of [...input.quotes,...input.optionalQuotes!]){
    expect(all).toContain(q.carrierName);
    const details=publicCoverageDetails(q.coverageDetails);
    if(details.quoteReference)expect(all).toContain(details.quoteReference);
  }
  for(const item of input.information!.coverageRequests)expect(all).toContain(item.label);
  expect(all).toContain('Agency compensation:');expect(all).toContain('Important information');
  expect(all).toContain('$46,250.00');expect(all).toContain('$15,000.00');
});
it('flows long agency and policy wording intact instead of forcing compact cards',async()=>{
  const {input}=await proposalPaginationFixture();
  input.design!.template={...input.design!.template,aboutAgency:'Agency service details. '.repeat(60)+'AGENCY-END'};
  input.optionalQuotes![0].clientConditions='Recorded carrier condition. '.repeat(130)+'CONDITION-END';
  const recommendation=input.information!.recommendation!;
  recommendation.reviewKey=await recommendationReviewKey(recommendationReviewInput(recommendation,input.alternatives!,input.quotes,input.optionalQuotes!));
  const {pages,all}=await contents((await createBusinessProposalPdf(input)).bytes);
  expect(pages.length).toBeGreaterThan(6);
  expect(all).toContain('AGENCY-END');expect(all).toContain('CONDITION-END');
  expect(all).toContain('Additional coverage review');expect(all).toContain('do not bind insurance');
});
it('renders the selected approved content while retaining mandatory wording',async()=>{
 const input=fixture();input.design={template:{...DEFAULT_PROPOSAL_TEMPLATE,contentTemplates:[{id:'renewal',name:'Renewal',title:'Renewal proposal',introduction:'Review these renewal choices.',aboutAgency:'Renewal agency text',nextSteps:'Discuss renewal next steps.'}]},templateVersion:4,version:1,customization:{personalMessage:'',sections:['nextSteps'],contentTemplateId:'renewal'},contact:{name:'Assigned Rep',email:'rep@example.invalid',phone:'508-233-2261',source:'ASSIGNED_REP'}};
 const {all}=await contents((await createBusinessProposalPdf(input)).bytes);
 expect(all).toContain('Renewal proposal');expect(all).toContain('Review these renewal choices.');expect(all).toContain('does not bind insurance');
 input.design.contentTemplateUnavailable=true;await expect(createBusinessProposalPdf(input)).rejects.toThrow('no longer available');
});
it('prints reviewed coverage and clearly distinguishes optional and excluded terms without leaking source notes', async () => {
  const input = fixture();
  input.quotes[0].coverageDetails = { ...emptyCoverageDetails(), terms: { directors: { limit: '$1,000,000', defenseCosts: 'Outside the limit' } }, endorsements: [
    { title: 'Water backup', form: 'WB123', edition: '01/26', status: 'OPTIONAL', explanation: 'Separate carrier confirmation required.' },
    { title: 'Earth movement', form: 'EM123', edition: '', status: 'EXCLUDED', explanation: '' },
  ], requirements: [{ description: 'Signed statement of values', dueDate: '2026-12-20', responsibleParty: 'Association', status: 'OPEN' }] };
  Object.assign(input.quotes[0].coverageDetails.endorsements[0], { source: 'PRIVATE SOURCE', page: 99, commission: 88 });
  const { all } = await contents((await createBusinessProposalPdf(input)).bytes);
  for (const expected of ['D&O limit: $1,000,000', 'Outside the limit', 'Optional - not included', 'Earth movement - Excluded', 'WB123', 'Signed statement of values', 'Responsible: Association']) expect(all).toContain(expected);
  expect(all).not.toContain('PRIVATE SOURCE');
});
async function contents(bytes: Uint8Array) {
  const pdf = await PDFDocument.load(bytes);
  const pages = pdf.getPages().map(page => {
    const value = page.node.Contents();
    if (!value) return '';
    const parts = value instanceof PDFArray ? value.asArray() : [value];
    return parts.map(part => {
      const stream = pdf.context.lookup(part);
      if (!(stream instanceof PDFRawStream)) throw new Error('Expected an actual PDF content stream.');
      return Buffer.from(decodePDFRawStream(stream).decode()).toString('latin1')
        .replace(/<([0-9A-Fa-f]+)>\s*Tj/g, (_, hex: string) => Buffer.from(hex, 'hex').toString('latin1'));
    }).join('\n');
  });
  return { pdf, pages, all: pages.join('\n') };
}
it('produces the complete public proposal with recorded terms and separate binding disclaimer', async () => {
  const output = await createBusinessProposalPdf(fixture());
  expect(output.contentType).toBe('application/pdf');
  expect(output.filename).toBe('Insurance proposal - Maple Grove Condominium Trust.pdf');
  const { all, pdf } = await contents(output.bytes);
  for (const expected of ['Maple Grove Condominium Trust', 'Example Mutual', '$12,500.25', '2027-01-01 to 2028-01-01', '$5,000,000.00', '$10,000.00', 'Occurrence', 'HOA-TESTPUBLIC1', 'November 3, 2026', 'Recorded premium subtotal:', 'do not bind insurance']) expect(all).toContain(expected);
  expect(pdf.getTitle()).toBe('Insurance proposal - Reviewed property and liability');
  expect(all).not.toContain('private-quote-id');
});
it('never exports extra model fields containing commissions, internal notes, or private identifiers', async () => {
  const input = fixture();
  Object.assign(input.quotes[0], { commissionPct: 88.876543, notes: 'PRIVATE UNDERWRITING NOTE', bindAuthorizedBy: 'PRIVATE STAFF IDENTIFIER' });
  Object.assign(input, { estimatedCents: 9876543, commissionCents: 456789, notes: 'PRIVATE PACKAGE NOTE' });
  const { all } = await contents((await createBusinessProposalPdf(input)).bytes);
  for (const privateValue of ['88.876543', '9876543', '456789', 'PRIVATE UNDERWRITING NOTE', 'PRIVATE STAFF IDENTIFIER', 'PRIVATE PACKAGE NOTE', 'Commission']) expect(all).not.toContain(privateValue);
});
it.each([
  { premium: 55541, charges: [{ id: 'rt', kind: 'WHOLESALER_FEE' as const, description: 'RT brokerage fee', amountCents: 25000 }, { id: 'tax', kind: 'SURPLUS_LINES' as const, description: 'Surplus lines tax', amountCents: 222164 }], expected: '$58,012.64' },
  { premium: 50000, charges: [{ id: 'carrier', kind: 'CARRIER_FEE' as const, description: 'Carrier fee', amountCents: 50000 }, { id: 'rt', kind: 'WHOLESALER_FEE' as const, description: 'RT brokerage fee', amountCents: 25000 }, { id: 'tax', kind: 'SURPLUS_LINES' as const, description: 'Surplus lines tax', amountCents: 200000 }], expected: '$52,750.00' },
  { premium: 21628, charges: [{ id: 'rt', kind: 'WHOLESALER_FEE' as const, description: 'RT program broker fee', amountCents: 246300 }, { id: 'carrier', kind: 'CARRIER_FEE' as const, description: 'Membership management fee', amountCents: 30000 }, { id: 'tax', kind: 'SURPLUS_LINES' as const, description: 'Surplus lines tax', amountCents: 86512 }], expected: '$25,256.12' },
])('reconciles the reference agency-billed cost $expected without inventing an HOA fee', async ({ premium, charges, expected }) => {
  const input = fixture();
  Object.assign(input.quotes[0], { premium, passThroughCharges: charges, billType: 'AGENCY', clientConditions: 'Carrier conditions: signed statement of values required before binding.' });
  const { all } = await contents((await createBusinessProposalPdf(input)).bytes);
  expect(all).toContain(expected);
  for (const charge of charges) expect(all).toContain(charge.description);
  expect(all).toContain('Conditions and requirements');
  expect(all).toContain('signed statement of values required before binding');
  expect(all).toContain('Agency billed - pay HOA Insurance Agency');
  expect(all).toContain('Agency compensation:');
  expect(all).not.toContain('HOA broker fee:');
  expect(all).not.toContain('separate signed fee agreement');
});
it('adds only the HOA fee to the complete policy cost while keeping third-party charges itemized', async () => {
  const input = fixture();
  Object.assign(input.quotes[0], { premium: 50000, brokerFee: 400, billType: 'AGENCY', passThroughCharges: [{ id: 'rt', kind: 'WHOLESALER_FEE', description: 'RT brokerage fee', amountCents: 25000 }, { id: 'tax', kind: 'SURPLUS_LINES', description: 'Surplus lines tax', amountCents: 200000 }] });
  const { all } = await contents((await createBusinessProposalPdf(input)).bytes);
  for (const value of ['$50,000.00', 'RT brokerage fee: $250.00', 'Surplus lines tax: $2,000.00', 'HOA broker fee: $400.00', '$52,650.00', 'Your HOA Insurance Agency invoice']) expect(all).toContain(value);
  expect(all).toContain('excluded from premium financing');
  expect(all).not.toContain('Carrier commission');
});
it('paginates long multi-carrier proposals with every quote, subtotal, and page footer intact', async () => {
  const input = fixture();
  input.quotes = Array.from({ length: 12 }, (_, index) => ({ ...input.quotes[0], id: `q${index}`, carrierName: `Carrier ${index + 1} with a long but readable association insurance name`, premium: 100.01 + index }));
  const { pages, all } = await contents((await createBusinessProposalPdf(input)).bytes);
  expect(pages.length).toBeGreaterThan(2);
  for (let i = 1; i <= 12; i++) expect(all).toContain(`Carrier ${i} with a long`);
  pages.forEach((page, index) => expect(page).toContain(`${index + 1} / ${pages.length}`));
  expect(all).toContain('$1,266.12');
});
it('uses the same per-policy cents for a multi-policy premium, supplier and HOA fee total', async () => {
  const input = fixture();
  input.quotes = [
    { ...input.quotes[0], premium: 100.104, brokerFee: 10.02, billType: 'AGENCY', passThroughCharges: [{ id: 'tax', kind: 'TAX', description: 'Supplier tax', amountCents: 503 }] },
    { ...input.quotes[0], id: 'private-second-quote', premium: 200.104, brokerFee: 0 },
  ];
  const { all } = await contents((await createBusinessProposalPdf(input)).bytes);
  for (const value of ['$115.15', '$200.10', '$300.20', '$5.03', '$10.02', '$315.25']) expect(all).toContain(value);
  expect(all).not.toContain('private-second-quote');
});
it.each<[string, (input: BusinessProposalInput) => void]>([
  ['invalid quote dates', (input: BusinessProposalInput) => { input.quotes[0].effectiveDate = '2026-02-30'; }],
  ['invalid financial terms', (input: BusinessProposalInput) => { input.quotes[0].perOccurrenceDeductible = -1; }],
  ['invalid percentages', (input: BusinessProposalInput) => { input.quotes[0].coinsurancePct = 101; }],
  ['missing carrier', (input: BusinessProposalInput) => { input.quotes[0].carrierName = ''; }],
  ['nonpositive premium', (input: BusinessProposalInput) => { input.quotes[0].premium = 0; }],
  ['malformed supplier charges', (input: BusinessProposalInput) => { input.quotes[0].passThroughCharges = [{ id: 'rt', kind: 'WHOLESALER_FEE', description: 'RT fee', amountCents: -100 }]; }],
  ['direct-billed broker fee', (input: BusinessProposalInput) => { input.quotes[0].billType = 'DIRECT'; input.quotes[0].brokerFee = 100; }],
  ['unsupported account glyphs', (input: BusinessProposalInput) => { input.account.legalName = '東京 Condominium'; }],
])('refuses %s rather than generating a misleading PDF', async (_, change) => {
  const input = fixture(); change(input);
  await expect(createBusinessProposalPdf(input)).rejects.toThrow();
});

it('routes an IPFS-only proposal to the finance company, including the excess broker fee in its down payment', async () => {
  const input = fixture();
  Object.assign(input.quotes[0], { brokerFee: 3500, billType: 'AGENCY', ipfsAmountFinanced: 10000 });
  const { all } = await contents((await createBusinessProposalPdf(input)).bytes);
  for (const expected of ['Pay IPFS', '$3,000.00', '$500.00', 'down payment', 'separate signed fee agreement']) expect(all).toContain(expected);
  expect(all).not.toMatch(/invoice payment link|Your HOA Insurance Agency invoice|excluded from premium financing/);
});

it('shows distinct payment instructions for IPFS, carrier and agency policies in the same proposal', async () => {
  const input = fixture(), quote = input.quotes[0];
  input.quotes = [
    { ...quote, billType: 'AGENCY', ipfsAmountFinanced: 10000, brokerFee: 250 },
    { ...quote, id: 'q2', billType: 'DIRECT' },
    { ...quote, id: 'q3', billType: 'AGENCY', brokerFee: 150 },
  ];
  const { all } = await contents((await createBusinessProposalPdf(input)).bytes);
  for (const expected of ['Pay IPFS', 'full $250.00 broker fee is financed', 'Pay the carrier directly', 'Agency billed - pay HOA Insurance Agency', 'broker fee is due in full']) expect(all).toContain(expected);
});

it('renders expanded coverage and exclusions without internal source references',async()=>{
 const input=fixture();input.quotes[0].coverageDetails={quoteReference:'CARRIER-2027',program:'',revisionDate:'',terms:{directors:{limit:'$2,000,000 each claim'}},endorsements:[{title:'Water exclusion',form:'EX-1',edition:'2027',status:'EXCLUDED',explanation:'Recorded exclusion'}],requirements:[]};
 const rendered=await contents((await createBusinessProposalPdf(input)).bytes);
 for(const value of ['CARRIER-2027','$2,000,000 each claim','Water exclusion','Excluded','Recorded exclusion'])expect(rendered.all).toContain(value);
});


it('combines costs, disclosures and next steps onto one closing page for a normal proposal',async()=>{
  const {pdf,pages}=await contents((await createBusinessProposalPdf(fixture())).bytes);
  expect(pdf.getPageCount()).toBe(3);
  expect(pages[0]).toContain('Your association insurance team');
  for(const expected of ['Proposal notes & next steps','Recorded premium subtotal','Agency compensation:','Next steps','Important information','Template version:'])expect(pages[2]).toContain(expected);
});


it('flows long approved wording and carrier conditions without losing their final paragraphs or optional terms', async () => {
  const input=fixture();
  input.quotes[0].clientConditions='Recorded carrier condition for review. '.repeat(140)+'\nFINAL CARRIER CONDITION';
  input.optionalQuotes=[{...input.quotes[0],id:'optional-private-id',carrierName:'Optional Crime Carrier',lines:['Crime'],premium:1250,clientConditions:'OPTIONAL FINAL CONDITION'}];
  input.design={template:{...DEFAULT_PROPOSAL_TEMPLATE,requiredWording:'Required wording for client review. '.repeat(100)+'\nFINAL REQUIRED WORDING',nextSteps:'Discuss all choices before authorization. '.repeat(35)+'\nFINAL NEXT STEP'},templateVersion:7,version:1,customization:{personalMessage:'Personal client information. '.repeat(50)+'\nFINAL PERSONAL NOTE',sections:['nextSteps']},contact:{name:'Assigned Rep',email:'rep@example.invalid',phone:'508-233-2261',source:'ASSIGNED_REP'}};
  const {all,pages}=await contents((await createBusinessProposalPdf(input)).bytes);
  for(const value of ['FINAL PERSONAL NOTE','FINAL CARRIER CONDITION','OPTIONAL FINAL CONDITION','FINAL REQUIRED WORDING','FINAL NEXT STEP','Optional coverage - not included in base cost','Template version: 7']) expect(all).toContain(value);
  expect(all).not.toContain('optional-private-id');
  expect(all).not.toContain('Your association insurance team');
  const closing=pages.findIndex(page=>page.includes('Recorded premium subtotal:'));
  expect(pages[closing]).toContain('$12,500.25');
  expect(pages[closing]).not.toContain('$13,750.25');
  pages.forEach((page,index)=>expect(page).toContain(`${index+1} / ${pages.length}`));
});

it('renders one comparison PDF with separate alternative totals instead of a combined premium',async()=>{
 const input=fixture();input.quotes=[{...input.quotes[0],id:'a',premium:1000,carrierName:'Harbor'},{...input.quotes[0],id:'b',premium:2000,carrierName:'Northfield',glEachOccurrence:2000000},{...input.quotes[0],id:'c',premium:3000,carrierName:'Coastal'}];input.alternatives=input.quotes.map(q=>({id:q.id,name:q.carrierName+' option',quoteIds:[q.id]}));
 const {all}=await contents((await createBusinessProposalPdf(input)).bytes);
 for(const value of ['Compare & choose one','Harbor option','Northfield option','Coastal option','$1,000.00','$2,000.00','$3,000.00','Make one base selection'])expect(all).toContain(value);
 expect(all).not.toContain('$6,000.00');
 expect(all).not.toContain('Paper selection: choose one');
});

it('retains long matrix terms across repeated headers without putting body text below the page',async()=>{
 const input=fixture();const details={...emptyCoverageDetails(),terms:{property:{schedule:'Scheduled building and reviewed limit. '.repeat(26)+'FINAL SCHEDULE'}}};
 input.quotes=[{...input.quotes[0],id:'a',coverageDetails:details},{...input.quotes[0],id:'b',carrierName:'Other carrier',perUnitDeductible:0,coinsurancePct:80,minimumEarnedPremiumPct:25,replacementCostType:'RC',glGeneralAggregate:2000000}];
 input.alternatives=input.quotes.map(q=>({id:q.id,name:q.carrierName,quoteIds:[q.id]}));
 const {all,pages}=await contents((await createBusinessProposalPdf(input)).bytes);
 for(const label of ['FINAL SCHEDULE','Per-unit deductible','Coinsurance','80%','Minimum earned premium','25%','Property valuation','GL general aggregate'])expect(all).toContain(label);
 expect(all.match(/Recorded coverage/g)?.length).toBeGreaterThan(1);
 for(const page of pages)for(const match of page.matchAll(/1 0 0 1 ([\d.]+) ([\d.]+) Tm/g)){
   const y=Number(match[2]);expect([10,17,22].includes(y)||y>=62).toBe(true);expect(y).toBeLessThan(770);
 }
});

it('keeps shared policies attributable across more than three alternatives',async()=>{
 const input=fixture();input.quotes=Array.from({length:5},(_,i)=>({...input.quotes[0],id:`q${i}`,carrierName:`Carrier ${i}`,premium:1000+i}));
 input.alternatives=Array.from({length:4},(_,i)=>({id:`o${i}`,name:`Coverage choice ${i+1}`,quoteIds:['q0',`q${i+1}`]}));
 const {all}=await contents((await createBusinessProposalPdf(input)).bytes);
 for(const value of ['Option 4','Coverage choice 4','$2,001.00','$2,004.00','Option 1, Option 2, Option 3, Option 4'])expect(all).toContain(value);
 expect(all).not.toContain('$5,010.00');
});

it('prints mapped mailing, annual comparisons and nine coverage requests without generic carrier forms',async()=>{
 const {assembleProposalInformation,defaultProposalPreparation}=await import('../../../shared/proposalPreparation');
 const input=fixture(),draft=defaultProposalPreparation();draft.mailing={mode:'OTHER',address:{address:'42 Mailing Avenue',city:'Worcester',state:'MA',zip:'01608'}};
 draft.expiring=[{source:'PRIOR_CARRIER',id:'prior',updatedAt:'v1',annualPremium:10000,scope:'Annual Property and GL before fees',optionIds:['base']}];
 input.information=assembleProposalInformation(input.account,input.quotes[0],draft,[{source:'PRIOR_CARRIER',id:'prior',updatedAt:'v1',carrierName:'Prior Mutual',lineOfBusiness:'Property',premium:30000,effectiveDate:'2024-01-01',expirationDate:'2027-01-01'}],['base']);
 const {all}=await contents((await createBusinessProposalPdf(input)).bytes);
 for(const value of ['42 Mailing Avenue','Understand your costs','Information summary','Additional coverage review','Cyber','Prior Mutual','$10,000.00','$2,500.25'])expect(all).toContain(value);
 expect(all).not.toContain('Carrier forms, when required');expect(all).not.toContain('Environmental Impairment');expect(all).not.toContain('Volunteer Accident');
 input.quotes[0].expirationDate='2030-01-01';const changed=(await contents((await createBusinessProposalPdf(input)).bytes)).all;
 expect(changed).toContain('Nonannual term');expect(changed).toContain('Not comparable');expect(changed).not.toContain('+$2,500.25');
});

it('omits retired building inventory from older proposal preparations',async()=>{
 const {defaultProposalPreparation,assembleProposalInformation}=await import('../../../shared/proposalPreparation');
 const {projectProposalBuildings}=await import('../../../shared/proposalBuildings');
 const input=fixture(),before=(await contents((await createBusinessProposalPdf(input)).bytes)).all;
 const buildings=projectProposalBuildings(Array.from({length:20},(_,i)=>({id:`b${i}`,accountId:'a',updatedAt:'v1',label:`REVIEWED BUILDING ${i+1}`,streetAddress:`${i+1} Maple Drive`,description:'Recorded inventory, not a new quote.',yearBuilt:1998,stories:3,sqft:42000,individualBuildingValue:i===0?0:null,notes:'PRIVATE BUILDING NOTE'})),'a');
 const prep={...defaultProposalPreparation(),buildingSchedule:buildings.map(({id,updatedAt})=>({id,updatedAt}))};
 input.information=assembleProposalInformation(input.account,input.quotes[0],prep,[],[],buildings);
 const {all,pages}=await contents((await createBusinessProposalPdf(input)).bytes);
 for(let i=1;i<=20;i++)expect(all).not.toContain(`REVIEWED BUILDING ${i}`);
 expect(all).not.toContain('Reviewed building inventory');expect(all).not.toContain('Property schedule');
 expect(all).not.toContain('PRIVATE BUILDING NOTE');expect(all).toContain('$12,500.25');expect(before).toContain('$12,500.25');
 expect(pages.filter(p=>p.includes('Building / location'))).toHaveLength(0);
});
it('dates newly generated proposals in the specified timezone',async()=>{
 const input={...fixture(),preparedAt:'2026-12-11T06:00:00Z',timezone:'America/Los_Angeles'};
 expect((await contents((await createBusinessProposalPdf(input)).bytes)).all).toContain('December 10, 2026');
 input.timezone='America/New_York';expect((await contents((await createBusinessProposalPdf(input)).bytes)).all).toContain('December 11, 2026');
});

it('compares explicit building terms across options and retains shared limits and exceptions in the PDF',async()=>{
 const input=fixture();
 const mapping={reviewed:true,source:'PRIVATE CARRIER PAGE',page:4,blankets:[{id:'shared',label:'Property blanket',limit:'$24,000,000',deductible:'$10,000 per occurrence',windHail:'2% of TIV; $25,000 minimum'}],buildings:[{buildingId:'a',buildingVersion:'v1',label:'Building A',address:'1 Maple Drive',blanketId:'shared',limit:'',deductible:'',windHail:''},{buildingId:'b',buildingVersion:'v1',label:'Building B',address:'2 Maple Drive',blanketId:'shared',limit:'',deductible:'$5,000 per occurrence',windHail:''}]};
 input.quotes[0].coverageDetails={...publicCoverageDetails({propertySchedule:mapping})};
 input.quotes.push({...input.quotes[0],id:'alternative',carrierName:'Alternative Carrier',coverageDetails:publicCoverageDetails({propertySchedule:{...mapping,blankets:[],buildings:mapping.buildings.map(b=>({...b,blanketId:'',limit:'$12,000,000',deductible:'$25,000 per building'}))}})});
 input.alternatives=[{id:'one',name:'Shared property blanket',quoteIds:[input.quotes[0].id]},{id:'two',name:'Scheduled buildings',quoteIds:['alternative']}];
 const {all}=await contents((await createBusinessProposalPdf(input)).bytes);
 expect(all).toContain('Compare covered buildings');expect(all).toContain('Building A - 1 Maple Drive');
 expect(all).toContain('not an additional');expect(all).toContain('building limit');expect(all).toMatch(/\$5,000 per[\s\S]*?occurrence/);expect(all).toMatch(/2% of TIV;[\s\S]*?\$25,000 minimum/);
 expect(all).toContain('Scheduled limit: $12,000,000');expect(all).not.toContain('PRIVATE CARRIER PAGE');expect(all).not.toContain('$48,000,000');
});

it('paginates large quoted building schedules with repeated comparison headings',async()=>{
 const input=fixture();
 input.quotes[0].coverageDetails=publicCoverageDetails({propertySchedule:{reviewed:true,source:'',page:null,blankets:[],buildings:Array.from({length:20},(_,i)=>({buildingId:`b${i}`,buildingVersion:'v1',label:`Mapped building ${i+1}`,address:`${i+1} Maple Drive`,blanketId:'',limit:'$1,000,000',deductible:'$10,000 per occurrence',windHail:'2% of building value, $25,000 minimum; subject to carrier conditions'}))}});
 const {pages,all}=await contents((await createBusinessProposalPdf(input)).bytes);
 expect(pages.filter(p=>p.includes('Building / location')).length).toBeGreaterThan(1);
 expect(all).toContain('Mapped building 20');expect(all).not.toContain('undefined');
});

it('leads with explicit recommendation and fee-inclusive additions without removing alternatives',async()=>{
 const {defaultProposalPreparation,assembleProposalInformation}=await import('../../../shared/proposalPreparation');
 const input=fixture();const original=input.quotes[0];
 input.quotes=[original,{...original,id:'alternative',carrierName:'Alternative Mutual',premium:20000}];
 input.alternatives=[{id:'recommended',name:'Balanced protection',quoteIds:[original.id]},{id:'other',name:'Other option',quoteIds:['alternative']}];
 input.optionalQuotes=[{...original,id:'crime',lines:['Crime'],premium:500,brokerFee:25,billType:'AGENCY',passThroughCharges:[{id:'tax',kind:'TAX',description:'Tax',amountCents:1000}]}];
 const preparation={...defaultProposalPreparation(),optionalQuoteIds:['crime'],recommendation:{optionId:'recommended',optionalQuoteIds:['crime'],rationale:'Recommended for the recorded coverage fit. Review the deductible tradeoff.'}};
 input.information=assembleProposalInformation(input.account,original,preparation,[],['recommended','other']);
 const r=input.information.recommendation!;
 await expect(createBusinessProposalPdf(input)).rejects.toThrow('Review the recommendation wording');
 r.reviewKey=await recommendationReviewKey(recommendationReviewInput(r,input.alternatives!,input.quotes,input.optionalQuotes!));
 const {all,pages}=await contents((await createBusinessProposalPdf(input)).bytes);
 expect(pages[1]).toContain('deductible');expect(pages[1]).toContain('per occurrence');
 expect(pages[1]).toContain('Our recommendation');expect(pages[1]).toContain('Balanced protection');expect(pages[1]).toContain('$13,035.25');
 expect(all).toContain('Other option');expect(all).toContain('$20,000.00');expect(all).toContain('Your options in detail');
 expect(all).not.toContain('Property schedule');expect(pages[1]).not.toContain('savings');
 input.information.recommendation!.optionId='missing';await expect(createBusinessProposalPdf(input)).rejects.toThrow('recommended option');
});

it('numbers coverage review immediately after terms without optional quotes', async () => {
  const {defaultProposalPreparation,assembleProposalInformation}=await import('../../../shared/proposalPreparation');
  const input=fixture();
  input.information=assembleProposalInformation(input.account,input.quotes[0],defaultProposalPreparation(),[],['base']);
  const {all}=await contents((await createBusinessProposalPdf(input)).bytes);
  expect(all).toMatch(/03 +[|] +COVERAGE REVIEW/);
});

it('compares GL side by side, charging the shared property once without leaking default GL fields',async()=>{
 const {assembleProposalInformation,defaultProposalPreparation}=await import('../../../shared/proposalPreparation');
 const {proposalComparisonRows}=await import('../../../shared/proposalComparison');
 const input=fixture(),property={...input.quotes[0],id:'prop',lines:['Property'],premium:16000,glAggregateAppliesTo:'POLICY'};
 const liability=[2200,3100,3800].map((premium,i)=>({
   ...input.quotes[0],id:'gl'+i,lines:['General Liability'],premium,carrierName:i===1?property.carrierName:'Carrier '+i,
   blanketLimit:null,perOccurrenceDeductible:null,glEachOccurrence:(i+1)*1000000,glGeneralAggregate:(i+1)*2000000,
 }));
 input.quotes=[property,...liability];
 input.alternatives=liability.map((q,i)=>({id:'opt'+i,name:'Property + GL '+(i+1),quoteIds:i===1?[q.id,'prop']:['prop',q.id]}));
 input.information=assembleProposalInformation(input.account,property,defaultProposalPreparation(),[],input.alternatives.map(a=>a.id));
 const {all,pages}=await contents((await createBusinessProposalPdf(input)).bytes);
 const page=pages.find(p=>p.includes('Same property policy'))!;
 for(const s of ['GL each occurrence','GL general aggregate','$16,000.00','$2,200.00','$3,100.00','$3,800.00','$18,200.00','$19,100.00','$19,800.00','Premium change'])expect(page).toContain(s);
 expect(all).not.toContain('GL aggregate applies to');
 expect(proposalComparisonRows([liability[1],property])).toMatchObject({
   'Liability each occurrence':'$2,000,000.00','Liability form':'Occurrence','Property premium':'$16,000.00',
   'Liability premium':'$3,100.00','Total quoted policy cost':'$19,100.00',
 });
 input.quotes.push({...property,id:'different'});
 input.alternatives[2].quoteIds[0]='different';
 expect((await contents((await createBusinessProposalPdf(input)).bytes)).all).not.toContain('Same property policy');
});
