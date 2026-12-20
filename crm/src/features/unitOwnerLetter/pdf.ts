import { PDFDocument, StandardFonts, rgb, type PDFFont } from 'pdf-lib';
import logoUrl from './letterhead.png';
import { template as t } from './template';
import type { Letter } from './letter';

const ink = rgb(34 / 255, 34 / 255, 34 / 255);
const navy = rgb(26 / 255, 54 / 255, 93 / 255);
const header = rgb(32 / 255, 56 / 255, 100 / 255);
const shade = rgb(240 / 255, 243 / 255, 247 / 255);
const left = 48, right = 564, top = 116, bottom = 742;

async function asset(url: string) {
  const response = await fetch(url);
  if (!response.ok) throw new Error('Could not load the letterhead or fonts. Try again.');
  return response.arrayBuffer();
}

// Use the standard Arial-compatible metrics for the Word layout. Only load
// the embedded fonts when e.g. a name needs characters outside WinAnsi.
async function letterFonts(pdf: PDFDocument, text: string) {
  let normal = await pdf.embedFont(StandardFonts.Helvetica);
  let bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const characters = new Set([...text].map(c => c.codePointAt(0)!));
  const supports = (font: PDFFont) => {
    const supported = new Set(font.getCharacterSet());
    return [...characters].every(code => supported.has(code));
  };
  if (!supports(normal)) {
    const [fontkit, regularUrl, boldUrl] = await Promise.all([
      import('@pdf-lib/fontkit'),
      import('../../../amplify/functions/commissions/report-fonts/NotoSans-Regular.ttf?url'),
      import('../../../amplify/functions/commissions/report-fonts/NotoSans-Bold.ttf?url'),
    ]);
    pdf.registerFontkit(fontkit.default);
    [normal, bold] = await Promise.all([regularUrl, boldUrl].map(async font =>
      pdf.embedFont(await asset(font.default), { subset: true })));
    if (!supports(normal) || !supports(bold)) {
      throw new Error('Some characters cannot be printed in this PDF. Check the names and coverage text for unsupported symbols.');
    }
  }
  return { normal, bold };
}

type Run = { text: string; font: PDFFont; width: number };
function wrap(parts: [string, PDFFont][], width: number, size: number) {
  const lines: Run[][] = [[]];
  let x = 0;
  for (const [value, font] of parts) {
    const measure = (text: string) => font.widthOfTextAtSize(text, size);
    for (const word of value.trim().split(/\s+/)) {
      if (!word) continue;
      let piece = word;
      if (x && x + measure(' ' + word) > width) { lines.push([]); x = 0; }
      // Long identifiers may have no spaces. Never draw over the right edge.
      while (measure(piece) > width) {
        let chunk = '';
        for (const char of piece) {
          if (measure(chunk + char) > width) break;
          chunk += char;
        }
        lines.at(-1)!.push({ text: chunk, font, width: measure(chunk) });
        lines.push([]); x = 0;
        piece = piece.slice(chunk.length);
      }
      const text = (x ? ' ' : '') + piece;
      const run = lines.at(-1)!.at(-1);
      if (run?.font === font) {
        run.text += text;
        run.width += measure(text);
      } else {
        lines.at(-1)!.push({ text, font, width: measure(text) });
      }
      x += measure(text);
    }
  }
  return lines;
}

export async function renderLetter(letter: Letter) {
  const pdf = await PDFDocument.create();
  pdf.setTitle(t.title + ' - ' + letter.association);
  pdf.setAuthor(t.signature);
  const { normal, bold } = await letterFonts(pdf,
    [letter.association, letter.contact, ...letter.rows.flat()].join(' '));
  const logo = await pdf.embedPng(await asset(logoUrl));
  let y = top;
  function newPage() {
    y = top;
    const page = pdf.addPage([612, 792]);
    const rightText = (text: string, font: PDFFont, size: number, baseline: number) =>
      page.drawText(text, { x: right - font.widthOfTextAtSize(text, size), y: 792 - baseline, size, font, color: header });
    page.drawImage(logo, { x: left, y: 711, width: 175, height: 37 });
    [t.signature, '420 Lakeside Ave, Suite 202', 'Marlborough, MA 01752', 'insurance@protectmyhoa.com | (508) 233-2261']
      .forEach((line, i) => rightText(line, i ? normal : bold, 8.5, 50 + i * 10));
    page.drawLine({ start: { x: left, y: 705 }, end: { x: right, y: 705 }, thickness: 0.625, color: rgb(211/255, 172/255, 90/255) });
    page.drawText('HOA Insurance Agency', { x: left, y: 26, font: normal, size: 9, color: header });
    rightText('protectmyhoa.com  |  ' + pdf.getPageCount(), normal, 9, 766);
    return page;
  }
  let page = newPage();
  function ensure(height: number) {
    if (y + height > bottom) page = newPage();
  }
  function print(lines: Run[][], size: number, x: number, leading: number, color = ink) {
    for (const line of lines) {
      let position = x;
      for (const run of line) {
        page.drawText(run.text, { x: position, y: 792 - y - size * 0.89, font: run.font, size, color });
        position += run.width;
      }
      y += leading;
    }
  }
  function paragraph(text: string, lead = '', size = 10.5) {
    const lines = wrap([[lead, bold], [text, normal]], right - left, size);
    const leading = size * 1.16;
    ensure(lines.length * leading);
    print(lines, size, left, leading);
    y += 5.5;
  }
  function heading(text: string, size = 11.5) {
    ensure(56);
    if (y > top) y += 2;
    print(wrap([[text, bold]], right - left, size), size, left, size * 1.18, navy);
    y += 5;
  }

  page.drawText(letter.letterDate, { x: right - normal.widthOfTextAtSize(letter.letterDate, 10.5),
    y: 792 - y - 9, size: 10.5, font: normal, color: ink });
  y += 18;
  paragraph('', letter.association);
  heading(t.title, 18);
  paragraph('', 'Master policy renewal: ' + letter.term);
  paragraph(t.salutation);
  paragraph(t.introduction);
  heading(t.master);
  for (const [i, [label, value]] of letter.rows.entries()) {
    const lines = wrap([[value, normal]], 376, 9);
    const height = 10 + 10.5 * lines.length;
    if (height > bottom - top) throw new Error('Shorten the ' + label.toLowerCase() + ' summary so it fits on one page.');
    ensure(height);
    if (i % 2 === 0) page.drawRectangle({ x: left - 5, y: 792 - y - height, width: right - left, height, color: shade });
    y += 5;
    page.drawText(label, { x: left, y: 792 - y - 8, font: bold, size: 9, color: ink });
    print(lines, 9, left + 129.6, 10.5);
    y += 5;
  }
  y += 6;
  heading(t.inside);
  paragraph(t.insideIntro);
  paragraph(t.insideAdvice);

  page = newPage();
  heading(t.impact);
  paragraph(t.exposure.replace('[Property Deductible]', () => letter.deductible || 'the applicable deductible'));
  paragraph(t.agent);
  heading(t.review);
  paragraph(t.reviewIntro);
  for (const [lead, text] of t.coverages) {
    paragraph(text.replace('[Property Deductible] ', () => letter.deductible ? letter.deductible + ' ' : '')
      .replace('The master policy’s backup coverage applies', 'If included, the master policy’s backup coverage applies'), lead);
  }

  page = newPage();
  heading(t.endorsements);
  paragraph(t.endorsementsIntro);
  for (const [lead, text] of t.forms) paragraph(text, lead);
  heading(t.rental);
  paragraph(t.rentalText);
  heading(t.damage);
  paragraph(t.damageText.replace('[Property Management Company / Association Contact]', () => letter.contact));
  heading(t.certificates);
  paragraph(t.questions);
  ensure(80);
  paragraph(t.closing);
  paragraph(t.signature);
  y += 16;
  paragraph(t.disclaimer, '', 8);
  return new File([new Uint8Array(await pdf.save())], letter.filename, { type: 'application/pdf' });
}
