import {markSignedProgram} from '../communications/programPages';
import { appendSigningForm, signingSection } from "./signingFormPdf";
import { PDFDocument, StandardFonts, type PDFFont } from "pdf-lib";
import type { PublishedProposal } from "../../../../shared/proposalClient";
import type { ProposalSignedRecord } from "../../../../shared/proposalAcceptance";
import { HOA_PROPOSAL_DARK_LOGO } from "../communications/proposalBrandAssets";
import {
  PROPOSAL_PAGE,
  proposalPageHeader,
  proposalPageFooter,
} from "../communications/proposalPageStyle";
export type SignedRecordProposal = Pick<
  PublishedProposal,
  | "accountName"
  | "packageName"
  | "quotes"
  | "optionalQuotes"
  | "wording"
  | "alternatives"
  | "information"
> & {
  snapshot: Pick<
    PublishedProposal["snapshot"],
    "reference" | "version" | "requestedEffectiveAt" | "requestedTimezone" | "options"
  > & {
    signers?: Pick<
      PublishedProposal["snapshot"]["signers"][number],
      "id" | "email" | "authorityBasis"
    >[];
  };
};
/** Pure renderer shared with the fictional preview; never fetches or signs a record. */
export async function renderSignedRecordPdf(
  proposal: SignedRecordProposal,
  record: ProposalSignedRecord,
  original: Uint8Array,
  returnedScan?: Uint8Array,
) {
  const pdf = await PDFDocument.load(original);
  const program=proposal.information?.program;
  if(program?.choiceMode==='BIND_OR_DECLINE'){
    for(const id of program.removableQuoteIds){
      const choice=proposal.snapshot.options.find(item=>item.quoteId===id||item.id===id);
      if(!choice||!record.decision.elections.some(e=>e.optionId===choice.id&&e.choice==='SELECT'))
        throw new Error('The signed record is missing a required premium decision.');
    }
    markSignedProgram(pdf.getPages(),program.removableQuoteIds.length);
  }
  const regular = await pdf.embedFont(StandardFonts.Helvetica),
    bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const logo = await pdf.embedPng(HOA_PROPOSAL_DARK_LOGO);
  const { navy, ink } = PROPOSAL_PAGE;
  const first = pdf.getPageCount();
  const signature = await appendSigningForm(pdf, proposal, {
    intent: record.intent,
    decision: record.decision,
    record,
  });
  const auditFirst = pdf.getPageCount();
  let page = pdf.addPage([612, 792]),
    y = 687,
    section = "SIGNATURE RECORD";
  function heading() {
    proposalPageHeader(page, logo, bold, proposal.accountName);
    y = 701;
  }
  function next() {
    page = pdf.addPage([612, 792]);
    heading();
  }
  function room(height: number) {
    if (y - height < 58) next();
  }
  function lines(raw: string, font: PDFFont, size: number, width = 522) {
    font.encodeText(raw.replace(/\n/g, " "));
    const result: string[] = [];
    for (const line of raw.split("\n")) {
      let pending = "";
      for (const word of line.split(/\s+/).filter(Boolean)) {
        const candidate = pending ? `${pending} ${word}` : word;
        if (font.widthOfTextAtSize(candidate, size) <= width) {
          pending = candidate;
          continue;
        }
        if (pending) {
          result.push(pending);
          pending = "";
        }
        for (const ch of word) {
          if (font.widthOfTextAtSize(pending + ch, size) > width) {
            result.push(pending);
            pending = "";
          }
          pending += ch;
        }
      }
      result.push(pending);
    }
    return result;
  }
  function text(raw: string, strong = false, size = 10) {
    const font = strong ? bold : regular;
    for (const value of lines(raw, font, size)) {
      if (!value) {
        y -= 6;
        continue;
      }
      room(size + 4);
      page.drawText(value, {
        x: 45,
        y,
        size,
        font,
        color: strong ? navy : ink,
      });
      y -= size + 4;
    }
    y -= 5;
  }
  function sectionHeading(label: string, keep = 60) {
    room(keep);
    page.drawRectangle({ x: 45, y: y - 17, width: 522, height: 22, color: PROPOSAL_PAGE.pale });
    page.drawLine({
      start: { x: 45, y: y + 5 },
      end: { x: 45, y: y - 17 },
      thickness: 2,
      color: PROPOSAL_PAGE.gold,
    });
    page.drawText(label, { x: 55, y: y - 9.5, font: bold, size: 9.5, color: navy });
    y -= 31;
  }
  const intent =
    record.intent === "ACKNOWLEDGMENT"
      ? "Signed proposal acknowledgment"
      : "Signed authorization to request binding";
  section =
    record.method === "PAPER_VERIFIED" ? "PAPER VERIFICATION RECORD" : "E-SIGNATURE AUDIT TRAIL";
  heading();
  text(`${signingSection(proposal, 2)}  |  ${section}`, true, 8);
  y -= 16;
  text("Signing record & audit trail", true, 25);
  text(`${proposal.snapshot.reference} | Version ${proposal.snapshot.version}`, false, 10);
  const signer = proposal.snapshot.signers?.find((s) => s.id === record.signerId),
    audit = record.audit;
  sectionHeading("Signer & authority");
  text(
    `Intent: ${intent}\nSigner: ${record.name} | ${record.title}\nDesignated signer email: ${signer?.email ?? "Not recorded"}\nRecorded authority basis: ${signer?.authorityBasis ?? record.title}`,
    false,
    9,
  );
  sectionHeading(
    record.method === "PAPER_VERIFIED" ? "Return verification" : "Verification & signing",
  );
  text(
    record.method === "PAPER_VERIFIED"
      ? `Verification: Agency-verified paper record\nAgency review completed (UTC): ${record.verifiedAt}\nWritten signature dated (UTC): ${record.signedAt}\nWording version: ${record.wordingVersion}`
      : `Verification: Individual email code\nVerified at (UTC): ${record.verifiedAt}\nProposal download link prepared (UTC): ${audit?.documentAccessedAt ?? "Not recorded"}\nSignature adopted and signed (UTC): ${record.signedAt}\nConsent recorded at (UTC): ${record.electronicConsentAt ?? "Not applicable"}\nSignature method: ${record.signature?.kind === "DRAWN" ? "Drawn signature" : record.signature?.kind === "TYPED" ? "Typed full name" : "Legacy name entry"} | Wording version: ${record.wordingVersion}`,
    false,
    8.5,
  );
  if (audit || record.paperEvidence) sectionHeading("Document references");
  if (audit) {
    text(
      `Record ID: ${audit.recordId}${audit.previousRecordId ? `\nPrior acknowledgment ID: ${audit.previousRecordId}` : ""}${audit.requestId ? `\nService request ID: ${audit.requestId}` : ""}`,
      false,
      8,
    );
    text(
      `Original proposal SHA-256: ${audit.documentSha256}\nSigning record SHA-256: ${audit.recordSha256}`,
      false,
      7.5,
    );
    if (audit.clientUserAgent)
      text(`Browser information (client reported): ${audit.clientUserAgent}`, false, 7.5);
  }
  if (record.paperEvidence)
    text(
      `Paper packet: ${record.paperEvidence.packetId}\nReturned PDF SHA-256: ${record.paperEvidence.sourceSha256}\nVerified by: ${record.paperEvidence.verifiedBy}\nVerification reference: ${record.paperEvidence.verificationEvidence}`,
      false,
      8,
    );
  sectionHeading(
    record.method === "PAPER_VERIFIED" ? "Paper signing" : "Electronic-signature consent",
    78,
  );
  if (record.electronicConsentAt) text(proposal.wording.electronicConsent, false, 8.5);
  text(
    record.method === "PAPER_VERIFIED"
      ? "The agency verified the returned paper signature and recorded decisions. This record does not claim email-code verification or electronic consent. The written signature is retained in the attached scan."
      : "This trail records the signing event and integrity references. Email verification is recorded separately from the signer’s explicit intent. IP address was not collected.",
    false,
    8,
  );
  const pages = pdf.getPages();
  const label = record.intent === "ACKNOWLEDGMENT" ? "Acknowledgment" : "Binding authorization";
  for (let i = first; i < pages.length; i++)
    proposalPageFooter(
      pages[i],
      regular,
      bold,
      `${proposal.snapshot.reference} | Version ${proposal.snapshot.version} | ${i < auditFirst ? label : "Signing audit trail"}`,
      `Signing record  ${i - first + 1} / ${pages.length - first}`,
    );
  // The scan can contain one page or an entire packet. Link to its actual first
  // page without assuming where the client put the signature or marking the scan.
  if (returnedScan && record.method === "PAPER_VERIFIED" && signature) {
    const scan = await PDFDocument.load(returnedScan);
    const start = pdf.getPageCount() + 1;
    const copied = await pdf.copyPages(scan, scan.getPageIndices());
    if (!copied.length) throw new Error("The returned PDF has no pages.");
    for (const sheet of copied) pdf.addPage(sheet);
    const range = copied.length === 1 ? `page ${start}` : `pages ${start}-${pdf.getPageCount()}`;
    const caption = `View returned scan (PDF ${range})`;
    const right = 552,
      left = right - bold.widthOfTextAtSize(caption, 9),
      baseline = signature.top - 36;
    signature.page.drawText(caption, { x: left, y: baseline, font: bold, size: 9, color: navy });
    signature.page.drawLine({
      start: { x: left, y: baseline - 2 },
      end: { x: right, y: baseline - 2 },
      color: navy,
      thickness: 0.6,
    });
    signature.page.node.addAnnot(
      pdf.context.register(
        pdf.context.obj({
          Type: "Annot",
          Subtype: "Link",
          Rect: [left - 2, baseline - 4, right + 2, baseline + 10],
          Border: [0, 0, 0],
          Dest: [copied[0].ref, "Fit"],
        }),
      ),
    );
  }
  pdf.setModificationDate(new Date(record.signedAt));
  return pdf.save();
}
