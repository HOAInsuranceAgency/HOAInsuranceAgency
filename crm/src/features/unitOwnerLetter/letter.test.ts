// @vitest-environment node
import { readFile } from 'node:fs/promises';
import { PDFArray, PDFDocument, PDFRawStream, decodePDFRawStream } from 'pdf-lib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HandoffView } from '../../../../shared/policyHandoff';
import type { Carrier, Policy } from '../../lib/client';
import { choice, coverage, excluded, genericContact, letterSources, optionsFor, prepareLetter, propertyDefaults, unavailable } from './letter';
import { renderLetter } from './pdf';

const today = '2026-12-20';
const property = {
  id: 'p', accountId: 'a', carrierId: 'c', status: 'ACTIVE', lines: ['Commercial Property'],
  policyNumber: 'P-100', issuingCompanyName: 'Property Insurance Company',
  effectiveDate: '2027-01-01', expirationDate: '2028-01-01', replacementCostType: 'RC',
  blanketLimit: 24000000, perOccurrenceDeductible: 12500, premium: 77777, notes: 'private broker note',
  coverageDetails: JSON.stringify({ terms: { property: { schedule: 'Buildings A and B' } } }),
} as Policy;
const liability = { ...property, id: 'gl', lines: ['General Liability'], policyNumber: 'GL-112',
  issuingCompanyName: 'Other Company', glEachOccurrence: 1000000, glGeneralAggregate: 2000000 };
const directors = { ...property, id: 'do', lines: ['D&O'], policyNumber: 'DO-123', issuingCompanyName: null,
  coverageDetails: JSON.stringify({ terms: { directors: { limit: '$5,000,000' } } }) };
const carriers = [{ id: 'c', name: 'Brand' } as Carrier];
const sources = letterSources('a', [property, liability, directors], carriers, today, []);
const [master, gl, dO] = sources;
const draft = () => ({
  property: { ...propertyDefaults(master, 'Park & Lake Association', today), backup: '$40,000 subject to $500 deductible', contact: 'Lake Management' },
  liability: choice('liability', gl),
  directors: { selection: 'do', values: { each: '$3,000,000', aggregate: '$5,000,000' } },
});

describe('bound policy projection', () => {
  it('includes bound future and legacy policies but excludes other accounts, old terms and open discrepancies', () => {
    const original = [property, { ...property, id: 'other', accountId: 'b' },
      { ...property, id: 'old', expirationDate: today }, { ...property, id: 'cancelled', status: 'CANCELLED' as const },
      { ...property, id: 'former', status: 'NON_RENEWED' as const }, { ...property, id: 'issue' }];
    const handoff = { accountId: 'a', policyId: 'issue', discrepancy: { description: 'Review terms' } } as HandoffView;
    expect(letterSources('a', original, carriers, today, [handoff]).map(s => s.policy.id)).toEqual(['p']);
    expect(optionsFor(sources, 'property', draft().property)).toEqual([master]);
    expect(optionsFor(sources, 'directors', draft().property)).toEqual([dO]);
    expect(optionsFor(sources, 'liability', { ...draft().property, expiration: '2027-01-01' })).toEqual([]);
  });

  it('uses the legal issuer, source dates and exact terms, never assigning a combined D&O limit to two limits', () => {
    const data = draft();
    expect(data.property).toMatchObject({ company: 'Property Insurance Company', limit: '$24,000,000 blanket',
      buildings: 'Buildings A and B', valuation: 'Replacement Cost', deductible: '$12,500', basis: 'per occurrence' });
    expect(choice('directors', dO).values).toEqual({ each: '', aggregate: '' });
    expect(coverage(dO)?.terms.directors?.limit).toBe('$5,000,000');
    const letter = prepareLetter(data, master, sources, today);
    expect(letter.term).toBe('January 1, 2027 - January 1, 2028');
    expect(letter.rows[6][1]).toContain('Other Company · GL-112');
    expect(letter.rows[6][1]).toContain('$1,000,000 each occurrence; $2,000,000 general aggregate');
    expect(letter.rows[7][1]).toContain('Brand · DO-123');
    expect(JSON.stringify(letter.rows)).not.toMatch(/private|77777/);
  });

  it('never prints internal bound identifiers, ambiguous deductibles or unauthorised number proposals', () => {
    const candidate = { ...property, policyNumber: 'bound-tmp', perUnitDeductible: 2500 };
    const change = { accountId: 'a', policyId: 'p', policyNumberChange: { status: 'PENDING', proposedNumber: 'PROPOSAL' } } as HandoffView;
    const [result] = letterSources('a', [candidate], [], today, [change]);
    expect(propertyDefaults(result, 'Park', today)).toMatchObject({ number: '', deductible: '', basis: '' });
    change.policyNumberChange!.status = 'APPLIED';
    expect(letterSources('a', [candidate], [], today, [change])[0].number).toBe('PROPOSAL');
  });

  it('prefills paired D&O amounts only when both are labelled and never treats an optional endorsement as included', () => {
    const detail = {
      terms: { directors: { limit: '$1,000,000 each claim / $2,000,000 aggregate' } },
      endorsements: [{ title: 'Sewer backup', status: 'OPTIONAL', explanation: '$5,000 limit, $500 deductible' }],
    };
    const combined = { ...property, lines: ['Property', 'D&O'], coverageDetails: JSON.stringify(detail) };
    const [source] = letterSources('a', [combined], carriers, today, []);
    expect(choice('directors', source).values).toEqual({ each: '$1,000,000', aggregate: '$2,000,000' });
    expect(propertyDefaults(source, 'Park', today).backup).toBe('');
    detail.endorsements[0].status = 'INCLUDED';
    combined.coverageDetails = JSON.stringify(detail);
    expect(propertyDefaults(source, 'Park', today).backup).toBe('$5,000 limit, $500 deductible');
  });

  it.each(['liability', 'directors'] as const)('requires separate %s details and prints explicit omissions', line => {
    const original = line === 'liability' ? gl : dO;
    const missing = { ...original, company: '', number: '', policy: {
      ...original.policy, policyNumber: 'bound-internal', effectiveDate: null, expirationDate: null,
    } };
    const options = sources.map(s => s === original ? missing : s);
    const data = draft();
    expect(() => prepareLetter(data, master, options, today)).toThrow(/separate policy details/);
    const answer = { company: 'Other Insurance', number: 'bound-temp', effective: unavailable, expiration: '2027-09-01' };
    const withDetails = { ...data, details: { [missing.policy.id]: answer } };
    expect(() => prepareLetter(withDetails, master, options, today)).toThrow(/carrier policy number/);
    answer.number = unavailable;
    const letter = prepareLetter(withDetails, master, options, today);
    const text = letter.rows[line === 'liability' ? 6 : 7][1];
    expect(text).toContain('Other Insurance · Policy number not provided');
    expect(text).toContain('Effective date not provided · Expires 2027-09-01');
    expect(letter.expiresOn).toBe('2027-09-01');
    answer.effective = '2027-10-01';
    expect(() => prepareLetter(withDetails, master, options, today)).toThrow(/overlap/);
    answer.effective = '2026-01-01';
    answer.expiration = '2026-12-20';
    expect(() => prepareLetter(withDetails, master, options, today)).toThrow(/after today/);
  });

  it('rejects a manual property expiration on or before today even with a backdated letter', () => {
    const legacy = { ...master, policy: { ...master.policy, effectiveDate: '2025-01-01', expirationDate: null } };
    const data = draft();
    data.property.letterDate = '2025-01-01';
    data.property.effective = '2025-01-01';
    data.liability.selection = data.directors.selection = excluded;
    for (const expiration of ['2026-01-01', today]) {
      data.property.expiration = expiration;
      expect(() => prepareLetter(data, legacy, [legacy], today)).toThrow(/after today/);
    }
    data.property.expiration = '2027-01-01';
    expect(prepareLetter(data, legacy, [legacy], today).expiresOn).toBe('2027-01-01');
  });

  it('requires actual input or an explicit choice, and rejects wrong-line and stale selections', () => {
    const d = draft();
    d.property.backup = '  ';
    expect(() => prepareLetter(d, master, sources, today)).toThrow(/Complete/);
    d.property.backup = unavailable;
    d.directors.selection = 'gl';
    expect(() => prepareLetter(d, master, sources, today)).toThrow(/source/);
    d.directors.selection = excluded;
    expect(() => prepareLetter(d, master, [master], today)).toThrow(/source/);
    d.liability.selection = unavailable;
    d.property.contact = genericContact;
    expect(prepareLetter(d, master, sources, today).rows.slice(-2)).toEqual([['General liability', unavailable], ['Directors and officers', excluded]]);
    d.property.expiration = d.property.effective;
    expect(() => prepareLetter(d, master, sources, today)).toThrow(/Expiration/);
  });
});

afterEach(() => vi.unstubAllGlobals());
async function pdfPages(data: ReturnType<typeof draft>) {
  const bytes = await readFile(new URL('./letterhead.png', import.meta.url));
  vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array(bytes))));
  const file = await renderLetter(prepareLetter(data, master, sources, today));
  expect(file.type).toBe('application/pdf');
  expect(file.name).toContain('P-100');
  const pdf = await PDFDocument.load(await file.arrayBuffer());
  expect(pdf.getPageCount()).toBe(3);
  for (const page of pdf.getPages()) expect(page.getSize()).toEqual({ width: 612, height: 792 });
  return pdf.getPages().map(page => {
    const contents = page.node.Contents();
    return (contents instanceof PDFArray ? contents.asArray() : [contents]).map(ref => {
      const stream = pdf.context.lookup(ref);
      if (!(stream instanceof PDFRawStream)) throw new Error('Missing PDF stream');
      const commands = Buffer.from(decodePDFRawStream(stream).decode()).toString('latin1');
      return [...commands.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)].map(m => Buffer.from(m[1], 'hex').toString('latin1')).join(' ');
    }).join(' ');
  });
}

it('renders the template, repeats the reviewed deductible and excludes placeholders and private policy fields', async () => {
  const pages = await pdfPages(draft());
  expect(pages[0]).toContain('Park & Lake Association');
  for (const number of ['P-100', 'GL-112', 'DO-123']) expect(pages[0]).toContain(number);
  expect(pages[0]).toContain('$12,500 per occurrence');
  expect(pages[1].match(/\$12,500/g)).toHaveLength(2);
  expect(pages[2]).toContain('Notify Lake Management');
  expect(pages[2]).toContain('This letter summarizes selected provisions');
  expect(pages.join(' ')).not.toMatch(/\[|\]|private broker note|77777|undefined/);
});

it('embeds the browser fonts when the association name uses characters outside WinAnsi', async () => {
  const data = draft();
  data.property.association = 'Łąka Condominium Association';
  const fetchAsset = vi.fn(async (url: string) => {
    const asset = url.startsWith('/fonts/') ? '../../../public' + url : './letterhead.png';
    return new Response(new Uint8Array(await readFile(new URL(asset, import.meta.url))));
  });
  vi.stubGlobal('fetch', fetchAsset);
  const file = await renderLetter(prepareLetter(data, master, sources, today));
  const pdf = await PDFDocument.load(await file.arrayBuffer());
  expect(pdf.getTitle()).toContain(data.property.association);
  expect(fetchAsset).toHaveBeenCalledWith('/fonts/unit-owner-letter/NotoSans-Regular.ttf');
  expect(fetchAsset).toHaveBeenCalledWith('/fonts/unit-owner-letter/NotoSans-Bold.ttf');
});

it('uses readable wording for explicitly unavailable amounts and a generic contact', async () => {
  const data = draft();
  data.property.deductible = unavailable;
  data.property.contact = genericContact;
  const pages = await pdfPages(data);
  expect(pages[1]).toContain('above the applicable deductible');
  expect(pages[1]).not.toMatch(/Not provided|\[|\]/);
  expect(pages[2]).toContain('Notify your property manager or association representative');
});
