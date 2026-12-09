import { expect, it } from 'vitest';
import { PDFArray, PDFDocument, PDFRawStream, decodePDFRawStream } from 'pdf-lib';
import { createBusinessProposalPdf, type BusinessProposalInput } from '../../amplify/functions/communications/businessProposalPdf';

const fixture = (): BusinessProposalInput => ({
  account: { name: 'Maple Grove Condominium', legalName: 'Maple Grove Condominium Trust', address: '100 Example Street', city: 'Worcester', state: 'MA', zip: '01608' },
  packageName: 'Reviewed property and liability', requiredLines: ['Property', 'General Liability'], reference: 'HOA-TESTPUBLIC1', preparedAt: '2026-11-04T03:00:00Z',
  quotes: [{ id: 'private-quote-id', carrierName: 'Example Mutual', lines: ['Property', 'General Liability'], premium: 12500.25, effectiveDate: '2027-01-01', expirationDate: '2028-01-01', offerExpiresAt: '2026-12-20', blanketLimit: 5000000, perOccurrenceDeductible: 10000, glEachOccurrence: 1000000, glClaimsMade: false }],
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
