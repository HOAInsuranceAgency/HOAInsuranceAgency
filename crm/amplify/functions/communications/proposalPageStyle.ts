import { rgb, type PDFPage, type PDFImage, type PDFFont } from "pdf-lib";

export const PROPOSAL_PAGE = {
  navy: rgb(26 / 255, 54 / 255, 93 / 255),
  gold: rgb(211 / 255, 172 / 255, 90 / 255),
  ink: rgb(0.16, 0.2, 0.25),
  muted: rgb(0.38, 0.43, 0.48),
  pale: rgb(248 / 255, 250 / 255, 252 / 255),
  border: rgb(226 / 255, 232 / 255, 240 / 255),
  deep: rgb(19 / 255, 42 / 255, 74 / 255),
};

/** Shared interior-page identity for proposal terms, signing forms and audit records. */
export function proposalPageHeader(
  page: PDFPage,
  logo: PDFImage,
  bold: PDFFont,
  accountName: string,
) {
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
) {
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
