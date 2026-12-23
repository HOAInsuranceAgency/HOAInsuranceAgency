import {includedDecision} from '../../../../shared/proposalProgram';
import { proposalInvitationContent } from "../../../../shared/proposalInvitation";
import { createHash } from "node:crypto";
import { SendEmailCommand } from "@aws-sdk/client-sesv2";
import { TransactionalMailClient } from "../transactional-mail/client";
import { get, row, put, commit, check, absent, audit, hash } from "./store";
import { deliveryId } from "./businessDeliverySources";
import {
  proposalKey,
  currentProposal,
  proposalPdfBytes,
} from "../proposal-client/store";
import { assertAcceptanceCurrent } from "../../../../shared/proposalAcceptance";
import type {
  PublishedProposal,
  PaperProposalPacket,
} from "../../../../shared/proposalClient";
import { paperProposalOperation } from "./paperProposal";
const mail = new TransactionalMailClient("invite");
/** Staff sends one version-specific invitation per designated signer; retries reuse its frozen packet and mail key. */
export async function sendProposalInvitation(
  input: Record<string, unknown>,
  actor: string,
  admin: boolean,
) {
  const accountId = deliveryId(input.accountId, "account"),
    optionId = deliveryId(input.optionId, "package"),
    proposalId = deliveryId(input.proposalId, "proposal"),
    signerId = deliveryId(input.signerId, "signer");
  const stored = await get<PublishedProposal>(proposalKey(proposalId));
  if (
    !stored ||
    stored.data.snapshot.accountId !== accountId ||
    stored.data.optionId !== optionId
  )
    throw new Error("Choose the current proposal on this account.");
  const p = stored.data,
    pointer = await get<{ proposalId: string }>(
      `proposal-current:${accountId}:${optionId}`,
    );
  if (!pointer || pointer.data.proposalId !== proposalId)
    throw new Error(
      "The proposal changed. Create a new invitation for the current version.",
    );
  const current = await currentProposal(stored);
  assertAcceptanceCurrent(
    p.snapshot,
    current.fingerprint,
    new Date().toISOString(),
  );
  let url: URL, base: URL;
  try {
    url = new URL(String(input.url));
    base = new URL(process.env.SITE_BASE_URL!);
  } catch {
    throw new Error("Use the private link created for this signer.");
  }
  if (
    url.protocol !== "https:" ||
    url.origin !== base.origin ||
    url.pathname !== "/proposal/" ||
    url.search ||
    url.username ||
    url.password
  )
    throw new Error("Use the private link created for this signer.");
  const token = new URLSearchParams(url.hash.slice(1)).get("token") ?? "";
  if (!/^[A-Za-z0-9_-]{43}$/.test(token))
    throw new Error("Use the private link created for this signer.");
  const link = await get<{ proposalId: string; signerId: string }>(
    `proposal-token:${hash(token)}`,
  );
  if (
    !link ||
    link.data.proposalId !== proposalId ||
    link.data.signerId !== signerId
  )
    throw new Error(
      "The private link does not belong to this signer and proposal.",
    );
  const message = proposalInvitationContent(p, signerId, url.toString());
  const invitationId = `proposal-invitation:${proposalId}:${signerId}`;
  let invitation = await get<{
    packetId: string;
    pdfKey: string;
    linkHash: string;
  }>(invitationId);
  if (invitation && invitation.data.linkHash !== hash(url.toString()))
    throw new Error(
      "Use the original invitation link or publish a reviewed replacement proposal.",
    );
  if (!invitation) {
    // Blank choices let the signer complete the acknowledgment by hand; staff must transcribe and verify the returned form.
    const packet = await paperProposalOperation(
      "preparePaperProposal",
      {
        accountId,
        proposalId,
        signerId,
        intent: "ACKNOWLEDGMENT",
        blankDecisions: !p.snapshot.singleProgram,
        decision: p.snapshot.singleProgram?includedDecision(optionId,p.snapshot.options):{
          packageId: optionId,
          elections: p.snapshot.options.map((o) => ({
            optionId: o.id,
            choice: "UNDECIDED",
          })),
          questions: "",
        },
      },
      actor,
      admin,
    );
    const saved = await get<PaperProposalPacket>(
      `paper-packet:${"packetId" in packet ? packet.packetId : ""}`,
    );
    if (
      !saved ||
      saved.accountId !== accountId ||
      saved.data.signerId !== signerId
    )
      throw new Error("The paper signing attachment could not be prepared.");
    invitation = row(
      "PROPOSAL_INVITATION",
      invitationId,
      {
        packetId: saved.data.id,
        pdfKey: saved.data.pdfKey,
        linkHash: hash(url.toString()),
      },
      { accountId },
    );
    await commit([
      put(invitation),
      check(stored),
      check(pointer),
      check(link),
      ...current.checks,
      absent(`deleted-account:${accountId}`),
    ]);
  }
  const attachment = await get<PaperProposalPacket>(
    `paper-packet:${invitation.data.packetId}`,
  );
  if (
    !attachment ||
    attachment.accountId !== accountId ||
    attachment.data.proposalId !== proposalId ||
    attachment.data.signerId !== signerId ||
    attachment.data.pdfKey !== invitation.data.pdfKey ||
    attachment.data.intent !== "ACKNOWLEDGMENT" ||
    !!attachment.data.blankDecisions===!!p.snapshot.singleProgram
  )
    throw new Error(
      "The retained invitation attachment does not match this signer and proposal.",
    );
  const bytes = await proposalPdfBytes(invitation.data.pdfKey);
  if (
    createHash("sha256").update(bytes).digest("hex") !==
    attachment.data.pdfSha256
  )
    throw new Error(
      "The invitation attachment failed its integrity check. Prepare a reviewed replacement proposal.",
    );
  // Recheck the proposal and source versions immediately before handing off to the existing durable mail transport.
  await commit([
    check(stored),
    check(pointer),
    check(link),
    ...current.checks,
    absent(`deleted-account:${accountId}`),
  ]);
  const result = await mail.send(
    new SendEmailCommand({
      FromEmailAddress: message.from,
      Destination: { ToAddresses: [message.to] },
      ReplyToAddresses: [message.replyTo],
      Content: {
        Simple: { Subject: { Data: message.subject }, Body: { Text: { Data: message.text }, Html: { Data: message.html } }, Attachments: [{ FileName: message.filename, ContentType:"application/pdf", RawContent:bytes }] },
      },
    }),
    {
      idempotencyKey: invitationId,
      attachments: [
        {
          filename: message.filename,
          contentType: "application/pdf",
          content: bytes,
        },
      ],
    },
  );
  await commit([
    audit(
      accountId,
      actor,
      "Sent proposal invitation with version-matched paper acknowledgment",
      {
        proposalId,
        signerId,
        packetId: invitation.data.packetId,
        messageId: result.MessageId,
      },
    ),
  ]);
  return { sent: true as const, signerId, reference: p.snapshot.reference };
}
