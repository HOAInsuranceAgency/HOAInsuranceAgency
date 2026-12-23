import { AGENCY } from "../../../../shared/agency";
import { rgb, PDFName, type PDFDocument, type PDFPage, type PDFImage, type PDFFont } from "pdf-lib";

export const PROPOSAL_PAGE = {
  navy: rgb(26 / 255, 54 / 255, 93 / 255),
  gold: rgb(211 / 255, 172 / 255, 90 / 255),
  ink: rgb(0.16, 0.2, 0.25),
  muted: rgb(0.38, 0.43, 0.48),
  pale: rgb(248 / 255, 250 / 255, 252 / 255),
  border: rgb(226 / 255, 232 / 255, 240 / 255),
  deep: rgb(19 / 255, 42 / 255, 74 / 255),
};

const accent = rgb(.68,.42,.06);
const slate = rgb(.27,.36,.48);
export function proposalKicker(page:PDFPage,font:PDFFont,y:number,label:string){
  page.drawText(label.toUpperCase(),{x:45,y,font,size:8,color:accent});
}

// Only the trailing, unsigned worksheet can be exchanged for a signer-specific
// packet. Never infer it from page count, headings, or previously issued PDFs.
export const printSheetKey = PDFName.of("HOAPrintAcknowledgment");
export function proposalBodyLength(pdf:PDFDocument) {
  const pages = pdf.getPages();
  let end = pages.length;
  while (end > 1 && pages[end-1].node.get(printSheetKey) === PDFName.of("Worksheet")) end--;
  return end;
}

export function paperSignatureLines(page:PDFPage,font:PDFFont,top:number,compact=false){
  const {navy} = PROPOSAL_PAGE;
  const fields: [string,number,number,number][] = compact ? [
    ["Printed full name",45,226,87],["Title / authority",240,364,87],
    ["Date and time signed (include time zone)",378,567,87]
  ] : [
    ["Printed full name",45,320,89],["Title / authority",339,567,89],
    ["Date and time signed",45,320,134],["Time zone",339,567,134]
  ];
  for(const [label,start,end,offset] of fields){
    page.drawText(label,{x:start,y:top-offset,font,size:9,color:navy});
    page.drawLine({start:{x:start,y:top-offset-24},end:{x:end,y:top-offset-24},thickness:.75,color:slate});
  }
  page.drawLine({start:{x:45,y:top-65},end:{x:567,y:top-65},thickness:.85,color:slate});
}

/** Shared interior-page identity for proposal terms, signing forms and audit records. */
export function proposalPageHeader(
  page: PDFPage,
  logo: PDFImage,
  bold: PDFFont,
  accountName: string,
  program = false,
) {
  if (program) {
    page.drawImage(logo, { x: 439, y: 738, width: 128, height: 128 * logo.height / logo.width });
    page.drawText("P R O P O S A L    /", { x: 45, y: 739, font: bold, size: 7, color: accent });
    const name = accountName.toUpperCase();
    let label = name;
    while (label && bold.widthOfTextAtSize(label, 7) > 308) label = label.slice(0,-1);
    page.drawText(label === name ? name : label + "...", { x: 114, y: 739, font: bold, size: 7, color: PROPOSAL_PAGE.navy });
    page.drawLine({ start: { x: 45, y: 726 }, end: { x: 567, y: 726 }, thickness: .75, color: PROPOSAL_PAGE.border });
    return;
  }
  page.drawImage(logo, {
    x: 45,
    y: 739,
    width: 120,
    height: (120 * logo.height) / logo.width,
  });
  let header = `INSURANCE PROPOSAL  |  ${accountName.toUpperCase()}`;
  if (bold.widthOfTextAtSize(header, 6.2) > 377) {
    while (header && bold.widthOfTextAtSize(header + "...", 6.2) > 377)
      header = header.slice(0, -1);
    header += "...";
  }
  page.drawText(header, {
    x: 565 - bold.widthOfTextAtSize(header, 6.2),
    y: 749,
    font: bold,
    size: 6.2,
    color: PROPOSAL_PAGE.muted,
  });
  page.drawLine({
    start: { x: 45, y: 730 },
    end: { x: 567, y: 730 },
    thickness: 0.7,
    color: PROPOSAL_PAGE.gold,
  });
}

export function proposalPageFooter(
  page: PDFPage,
  font: PDFFont,
  bold: PDFFont,
  label: string,
  count: string,
  program = false,
) {
  if (program) {
    page.drawLine({start:{x:45,y:44},end:{x:567,y:44},thickness:.8,color:PROPOSAL_PAGE.border});
    page.drawText([AGENCY.siteLabel,AGENCY.email,AGENCY.phone].join("    ·    "), {
      x:45,y:26,font:bold,size:6.8,color:slate,
    });
    const id = label + "     ·     " + count;
    const size = Math.min(6.8, 257 / Math.max(1,bold.widthOfTextAtSize(id,1)));
    page.drawText(id, {x:567-bold.widthOfTextAtSize(id,size),y:26,font:bold,size,color:slate});
    return;
  }
  page.drawRectangle({
    x: 0,
    y: 0,
    width: 612,
    height: 39,
    color: PROPOSAL_PAGE.deep,
  });
  page.drawText(label, { x: 45, y: 17, font, size: 7, color: rgb(1, 1, 1) });
  page.drawText(count, {
    x: 567 - bold.widthOfTextAtSize(count, 8),
    y: 17,
    font: bold,
    size: 8,
    color: PROPOSAL_PAGE.gold,
  });
}

export function proposalCard(
  page: PDFPage,
  top: number,
  height: number,
  fill = PROPOSAL_PAGE.pale,
) {
  const width = 522,
    r = 8;
  page.drawSvgPath(
    `M ${r} 0 H ${width - r} Q ${width} 0 ${width} ${r} V ${height - r} Q ${width} ${height} ${width - r} ${height} H ${r} Q 0 ${height} 0 ${height - r} V ${r} Q 0 0 ${r} 0 Z`,
    {
      x: 45,
      y: top,
      color: fill,
      borderColor: PROPOSAL_PAGE.border,
      borderWidth: 0.65,
    },
  );
}
