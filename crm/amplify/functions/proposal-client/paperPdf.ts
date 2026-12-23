import { PDFDocument } from "pdf-lib";
import type {
  PublishedProposal,
  PaperProposalPacket,
} from "../../../../shared/proposalClient";
import { appendSigningForm } from "./signingFormPdf";
/** Printable intent, never a claim that a client has signed. */
export async function paperPacketPdf(
  p: PublishedProposal,
  packet: PaperProposalPacket,
  original: Uint8Array,
) {
  const pdf = await PDFDocument.load(original);
  await appendSigningForm(pdf, p, {
    intent: packet.intent,
    decision: packet.decision,
    blankDecisions: packet.blankDecisions,
    signerName: p.snapshot.signers.find((s) => s.id === packet.signerId)?.name,
    packetId: packet.id,
  });
  return pdf.save();
}
