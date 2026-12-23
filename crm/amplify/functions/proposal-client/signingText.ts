import type { Color, PDFDocument, PDFFont, PDFPage } from 'pdf-lib';
import type { reportFonts } from '../commissions/report-fonts';

type FontSet = Awaited<ReturnType<typeof reportFonts>>;
type Label = { x: number; y: number; font: PDFFont; size: number; color: Color };
const embedded = new WeakMap<PDFDocument, Promise<FontSet>>();

// Keep the original typography for WinAnsi. For other names, embed only the
// glyphs needed in this packet, once across the signature and audit pages.
export async function signingText(pdf: PDFDocument, bold: PDFFont, values: unknown[]) {
  let unicode: FontSet | undefined;
  if (/[^\x00-\x7f]/.test(JSON.stringify(values))) {
    // The standard fonts also support Western accents, quotes and dashes.
    const text = JSON.stringify(values).replace(/[\x00-\x7f]/g, '');
    try {
      bold.encodeText(text);
    } catch {
      let pending = embedded.get(pdf);
      if (!pending) {
        pending = import('../commissions/report-fonts').then(m => m.reportFonts(pdf));
        embedded.set(pdf, pending);
      }
      unicode = await pending;
    }
  }
  function runs(value: string, font: PDFFont) {
    if (unicode) {
      try { font.encodeText(value); }
      catch { return unicode.runs(value.normalize('NFC'), font === bold); }
    }
    return [{font, text: value}];
  }
  function width(font: PDFFont, value: string, size: number) {
    return runs(value, font).reduce((n, run) => n + run.font.widthOfTextAtSize(run.text, size), 0);
  }
  function draw(page: PDFPage, value: string, options: Label) {
    let x = options.x;
    for (const part of runs(value, options.font)) {
      page.drawText(part.text, {...options, font: part.font, x});
      x += part.font.widthOfTextAtSize(part.text, options.size);
    }
  }
  return { width, draw };
}
