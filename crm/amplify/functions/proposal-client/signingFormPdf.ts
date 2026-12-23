import { signingText } from "./signingText";
import { markSignedProgram } from "../communications/programPages";
import {programOrder,coverageName} from '../../../../shared/proposalProgramLayout';
import { formatProposalEffectiveTime } from "../../../../shared/proposalTime";
import { selectedProposalQuotes } from "../../../../shared/proposalComparison";
import { publicCoverageDetails } from "../../../../shared/coverageDetails";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import type {
  ProposalDecision,
  ProposalSignedRecord,
  CoverageElection,
} from "../../../../shared/proposalAcceptance";
import type { SignedRecordProposal } from "./renderRecordPdf";
import { clientChargeTotals } from "../../../../shared/clientCharges";
import { formatUsdCents } from "../../../../shared/money";
import { HOA_PROPOSAL_DARK_LOGO } from "../communications/proposalBrandAssets";
import {
  PROPOSAL_PAGE,
  proposalPageHeader,
  proposalPageFooter,
  proposalCard,
  proposalBodyLength,
  paperSignatureLines,
  proposalKicker,
} from "../communications/proposalPageStyle";

// Each returned packet has one intent and can omit the add-ons or coverage review.
export function signingSection(p: SignedRecordProposal, offset: number) {
  if(p.information?.program)return String(2+offset).padStart(2,"0");
  const decisions =
    3 +
    Number(!!p.information?.recommendation) +
    Number(!!p.optionalQuotes?.length) +
    Number(!!p.information?.coverageRequests?.length);
  return String(decisions + offset).padStart(2, "0");
}

/** One layout for handwritten decisions and the completed electronic record. */
export async function appendSigningForm(
  pdf: PDFDocument,
  p: SignedRecordProposal,
  form: {
    intent: ProposalSignedRecord["intent"];
    decision: ProposalDecision;
    blankDecisions?: boolean;
    signerName?: string;
    packetId?: string;
    record?: ProposalSignedRecord;
  },
) {
  const font = await pdf.embedFont(StandardFonts.Helvetica),
    bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const ink = await pdf.embedFont(StandardFonts.TimesRomanItalic),
    logo = await pdf.embedPng(HOA_PROPOSAL_DARK_LOGO);
  const { navy, muted, border, gold, pale, ink: inkColor } = PROPOSAL_PAGE;
  const labelsPdf = await signingText(pdf, bold, [form, p.wording]);
  const white = rgb(1, 1, 1);
  const program = p.information?.program;
  const elections = program?.choiceMode === 'POLICY_ELECTIONS';
  const marked = program?.removableQuoteIds ?? [];
  const selected = selectedProposalQuotes(p, form.decision);
  const selectedTotal = clientChargeTotals(selected).clientTotalCents;
  const completed = !!form.record || (elections && form.intent === 'BINDING_AUTHORIZATION');
  // Print the same selections on the signed record and the separate paper authorization.
  if (program?.choiceMode && completed) {
    const declined = marked.map(id => {
      const option = p.snapshot.options.find(o => (o.quoteId ?? o.id) === id);
      const response = option && form.decision.elections.find(e => e.optionId === option.id)?.choice;
      if (response !== 'SELECT' && !(elections && response === 'DECLINE'))
        throw new Error('The signed record is missing a required premium decision.');
      return response === 'DECLINE';
    });
    markSignedProgram(pdf.getPages(), marked.length, elections ? {declined, total:selectedTotal, font:bold} : undefined);
  }
  const first = proposalBodyLength(pdf);
  const modern = first < pdf.getPageCount();
  // Work on the derivative only. Replace the generic ink worksheet with this
  // version's designated form or signed evidence. Keep all proposal content.
  while (pdf.getPageCount() > first) pdf.removePage(pdf.getPageCount() - 1);
  let page = pdf.addPage([612, 792]),
    y = 686;
  function header() {
    proposalPageHeader(page, logo, bold, p.accountName, modern);
    y = 701;
  }
  let continuation = "Coverage decisions";
  function nextPage(label = continuation) {
    page = pdf.addPage([612, 792]);
    header();
    if (label) {
      page.drawText(`${label} (continued)`, { x: 45, y, font: bold, size: 13, color: navy });
      y -= 22;
    }
  }
  function room(height: number) {
    if (y - height < 65) nextPage();
  }
  function wrap(raw: string, size: number, width = 522, strong = false) {
    const f = strong ? bold : font,
      result: string[] = [];
    for (const para of raw.split("\n")) {
      let line = "";
      for (const word of para.split(/\s+/).filter(Boolean)) {
        const candidate = line ? `${line} ${word}` : word;
        if (labelsPdf.width(f, candidate, size) <= width) {
          line = candidate;
          continue;
        }
        if (line) {
          result.push(line);
          line = "";
        }
        for (const ch of word) {
          if (labelsPdf.width(f, line + ch, size) > width) {
            result.push(line);
            line = "";
          }
          line += ch;
        }
      }
      result.push(line);
    }
    return result;
  }
  function text(raw: string, size = 9, strong = false) {
    for (const value of wrap(raw, size, 522, strong)) {
      room(size + 3);
      if (value)
        labelsPdf.draw(page, value, {
          x: 45,
          y,
          font: strong ? bold : font,
          size,
          color: strong ? navy : inkColor,
        });
      y -= value ? size + 3 : 4;
    }
    y -= 1;
  }
  const labels: Record<CoverageElection, string> = {
    SELECT: "Include",
    DECLINE: "Decline",
    UNDECIDED: "Unanswered",
    REQUEST_QUOTE: "Request quote / changes",
  };
  header();
  const acknowledgment = form.intent === "ACKNOWLEDGMENT";
  const single=!!p.information?.program;
  if(!single){
  text(
    `${signingSection(p, 0)}  |  ${form.blankDecisions ? "YOUR DECISIONS" : "RECORDED DECISIONS"}`,
    8,
    true,
  );
  y -= 18;
  text(form.blankDecisions ? "Choose your coverage" : "Your confirmed choices", 25, true);
  y += 2;
  text(`${p.snapshot.reference} | Version ${p.snapshot.version}`, 9);
  y += 1;
  }
  const blank = form.blankDecisions;
  const displayedOption =
    (!blank && p.alternatives?.find((a) => a.id === form.decision.packageId)?.name) ||
    p.packageName;
  const signer = form.signerName ?? form.record?.name ?? "";
  const effective = formatProposalEffectiveTime(
    p.snapshot.requestedEffectiveAt,
    p.snapshot.requestedTimezone,
  );
  const totalText = single ? (elections && marked.length && !completed ? 'Proposed cost before declines: ' : 'Total program cost: ')+
    formatUsdCents(completed ? selectedTotal : clientChargeTotals([...p.quotes,...p.optionalQuotes]).clientTotalCents) : blank
    ? p.alternatives?.length
      ? "Total: the cost of your chosen option plus only the optional coverages selected above."
      : `Base quoted policy cost: ${formatUsdCents(clientChargeTotals(p.quotes).clientTotalCents)}. Add only the optional costs you select.`
    : `Selected quoted policy cost: ${formatUsdCents(selectedTotal)}`;

  function rule(left: number, right: number, baseline: number, color = border) {
    page.drawLine({
      start: { x: left, y: baseline },
      end: { x: right, y: baseline },
      color,
      thickness: 0.7,
    });
  }
  function check(x: number, center: number) {
    page.drawRectangle({
      x: x - 5.5,
      y: center - 5.5,
      width: 11,
      height: 11,
      borderColor: navy,
      borderWidth: 0.85,
    });
  }
  function band(label: string, hint = "") {
    page.drawRectangle({ x: 45, y: y - 22, width: 522, height: 22, color: navy });
    page.drawText(label, { x: 54, y: y - 14.5, font: bold, size: 9.5, color: white });
    if (hint)
      page.drawText(hint, {
        x: 558 - font.widthOfTextAtSize(hint, 8),
        y: y - 14,
        font,
        size: 8,
        color: white,
      });
    y -= 22;
  }
  if(!single){
  text(`Designated signer: ${signer}   |   Requested effective time: ${effective}`, 8.5);
  y -= 2;
  if (blank && p.alternatives?.length) {
    let start = true;
    for (const option of p.alternatives) {
      const cost = formatUsdCents(
        clientChargeTotals(p.quotes.filter((q) => option.quoteIds.includes(q.id))).clientTotalCents,
      );
      const lines = wrap(option.name, 9, 370, true);
      while (lines.length) {
        if (y - (start ? 22 : 0) - (10 + lines.length * 11) < 65) {
          nextPage();
          start = true;
        }
        if (start) band("Coverage option - choose one", "Base cost");
        start = false;
        const part = lines.splice(0, Math.floor((y - 75) / 11));
        const height = 10 + part.length * 11;
        part.forEach((line, i) =>
          labelsPdf.draw(page, line, { x: 77, y: y - 14 - i * 11, font: bold, size: 9, color: navy }),
        );
        if (!lines.length) {
          check(61, y - height / 2);
          page.drawText(cost, {
            x: 558 - labelsPdf.width(bold, cost, 9),
            y: y - 14,
            font: bold,
            size: 9,
            color: navy,
          });
        }
        y -= height;
        rule(45, 567, y);
      }
    }
    y -= 9;
  } else {
    const lines = wrap(displayedOption, 11, 492, true);
    const heading = p.alternatives?.length ? "SELECTED OPTION" : "BASE PACKAGE";
    const height = 32 + lines.length * 14 + (blank ? 0 : 23);
    if (height > 300) {
      text(heading, 8, true);
      text(displayedOption, 11, true);
      if (!blank) text(totalText, 13, true);
    } else {
      room(height + 18);
      proposalCard(page, y, height);
      page.drawText(heading, { x: 60, y: y - 16, font: bold, size: 7.5, color: muted });
      lines.forEach((line, i) =>
        labelsPdf.draw(page, line, { x: 60, y: y - 32 - i * 14, font: bold, size: 11, color: navy }),
      );
      if (!blank)
        page.drawText(totalText, { x: 60, y: y - height + 14, font: bold, size: 13, color: navy });
      y -= height + 10;
    }
  }

  }
  // Keep action labels above their boxes on every page, including continued worksheets.
  function decisions(review: boolean) {
    const options = p.snapshot.options.filter((o) => o.id.startsWith("review-") === review);
    if (!options.length) return;
    const columns: [CoverageElection, number][] = review
      ? [["DECLINE", 368], ["REQUEST_QUOTE", 506]]
      : [["SELECT", 319], ["DECLINE", 398], ["REQUEST_QUOTE", 506]];
    const heading = () => {
      band(
        review ? "Additional coverage review" : "Optional quoted policies",
        blank
          ? review
            ? "Mark one response per item"
            : "Mark one box per optional coverage"
          : review
            ? "Additional requests only. Your selections above are unchanged."
            : "Only selected costs are included",
      );
      if (blank) {
        page.drawRectangle({ x: 45, y: y - 18, width: 522, height: 18, color: pale });
        page.drawText(
          review
            ? "Requests do not add coverage. Blanks stay unresolved."
            : "Additional cost if selected",
          { x: 54, y: y - 12, font: bold, size: 8, color: muted },
        );
        for (const [choice, x] of columns) {
          const label = review && choice === "DECLINE" ? "No change / no quote" : labels[choice];
          page.drawText(label, {
            x: x - labelsPdf.width(bold, label, 8) / 2,
            y: y - 12,
            font: bold,
            size: 8,
            color: navy,
          });
        }
        y -= 18;
      }
    };
    let firstRow = true;
    for (const [index, option] of options.entries()) {
      const choice = blank
        ? undefined
        : form.decision.elections.find((e) => e.optionId === option.id)?.choice;
      const quote = p.optionalQuotes.find((q) => q.id === (option.quoteId ?? option.id));
      const status = choice
        ? review && choice === "DECLINE"
          ? "No change / no quote"
          : {
              SELECT: "Selected",
              DECLINE: "Declined",
              UNDECIDED: "Undecided",
              REQUEST_QUOTE: "Quote requested - not included",
            }[choice]
        : "Unanswered";
      const title = blank ? option.label : `${option.label}: ${status}`;
      const subtitle = quote
        ? `${quote.carrierName} | ${formatUsdCents(clientChargeTotals([quote]).clientTotalCents)}${blank ? "" : choice === "SELECT" ? " included in total" : " quoted, excluded from total"}`
        : !review
          ? "Not quoted. A request does not add coverage."
          : "";
      const details =
        !blank && review && option.details ? `Item reviewed: ${option.details}` : option.details;
      const width = blank ? 232 : 504;
      const rows = [
        ...wrap(title, 9, width, true).map((value) => ({ value, strong: true })),
        ...[subtitle, details].flatMap((v) =>
          v ? wrap(v, 8, width).map((value) => ({ value, strong: false })) : [],
        ),
      ];
      while (rows.length) {
        const leading = blank ? 10 : 12;
        const padding = blank ? 6 : 10;
        if (
          y - (firstRow ? (blank ? 40 : 22) : 0) - Math.max(21, rows.length * leading + padding) <
          65
        ) {
          nextPage();
          firstRow = true;
        }
        if (firstRow) heading();
        firstRow = false;
        const part = rows.splice(0, Math.floor((y - 65 - padding) / leading));
        const height = Math.max(21, part.length * leading + padding);
        if (index % 2)
          page.drawRectangle({ x: 45, y: y - height, width: 522, height, color: pale });
        part.forEach(({ value, strong }, i) =>
          labelsPdf.draw(page, value, {
            x: 54,
            y: y - (height - (part.length - 1) * leading) / 2 - 3 - i * leading,
            font: strong ? bold : font,
            size: strong ? 9 : 8,
            color: strong ? navy : inkColor,
          }),
        );
        if (blank && !rows.length) {
          for (const [action, x] of columns)
            if (action !== "SELECT" || option.quoted) check(x, y - height / 2);
        }
        y -= height;
        rule(45, 567, y);
      }
    }
    y -= 9;
  }
  if(!single){
  decisions(false);
  decisions(true);
  if (!p.snapshot.options.length) text("No optional coverage selections in this proposal.");
  }
  let notesDeferred = false;
  if (blank&&!single) {
    const height = wrap(totalText, 9, 522, true).length * 12 + 58;
    // Move the writing area to the signature page when the last row fills this page.
    if (y - height >= 65) {
      y -= 4;
      text(totalText, 9, true);
      notes();
    } else notesDeferred = true;
  } else if (form.decision.questions) {
    room(40);
    text("Questions / requested changes", 10, true);
    text(form.decision.questions);
  }
  function notes() {
    text("Questions / requested changes (optional, attach more space if needed)", 8.5);
    for (let i = 0; i < 2; i++) {
      y -= 16;
      rule(45, 567, y, muted);
    }
    y -= 12;
  }
  // Separate, clearly identified signatures attest to the preceding versioned worksheet.
  if(!single)nextPage("");
  continuation = acknowledgment ? "Proposal acknowledgment" : "Binding authorization";
  if(modern){
    proposalKicker(page,bold,y,acknowledgment?'04   ·   ACKNOWLEDGMENT':'04   ·   BINDING AUTHORIZATION');
    y-=12;
  }else text(
    acknowledgment
      ? `${signingSection(p, 1)}  |  ACKNOWLEDGMENT`
      : `${signingSection(p, 1)}  |  BINDING AUTHORIZATION`,
    8,
    true,
  );
  y -= 18;
  text(
    form.record
      ? acknowledgment
        ? "Signed proposal acknowledgment"
        : "Signed authorization to request binding"
      : acknowledgment
        ? "Proposal acknowledgment"
        : "Authorization to request binding",
    25,
    true,
  );
  text(
    `${p.snapshot.reference} | Version ${p.snapshot.version}   |   Requested effective time: ${effective}`,
    9,
  );
  y -= 12;
  const paperChoices=!form.record&&p.information?.program?.choiceMode==='BIND_OR_DECLINE'&&!!p.information.program.removableQuoteIds.length;
  if(elections && !completed && marked.length){
    text(modern?"Mark each response in Program details. Declining removes only that policy and its charges. Sign to acknowledge your selections.":"Mark each response on the premium table. Declining removes only that policy and its charges. Sign to acknowledge your selections.",9,true);
    y-=6;
  }
  if(paperChoices){
    text(acknowledgment
      ? "Check the premium table before signing. If you marked Decline, stop here. Leave the signature blank, print your name, title, date and time below, and return all pages. This declines the entire proposal."
      : "Marked Decline? Leave the signature blank. Enter your name, title, date and time below and return all pages.",9,true);
    y-=acknowledgment?6:3;
  }
  if (!acknowledgment)
    text(
      "This is separate authorization to request binding. Carrier confirmation is still required.",
      9,
      true,
    );
  // Keep ordinary wording and its signature together; long wording can flow safely.
  const wording = acknowledgment ? p.wording.acknowledgment : p.wording.bindingAuthorization;
  const approvedWording =
    form.record?.method === "EMAIL_CODE"
      ? wording
      : wording.replace("electronic signature", "written signature");
  const summaryLines = single ? [
    totalText, ...programOrder([...p.quotes,...p.optionalQuotes]).map(q=>coverageName(q)+' · '+q.carrierName+' · '+formatUsdCents(clientChargeTotals([q]).clientTotalCents)+
      (completed && program?.choiceMode && marked.includes(q.id)
        ? selected.some(item => item.id === q.id) ? ' · Request to bind' : ' · Declined (excluded from total)'
        : ''))

  ] : form.blankDecisions
    ? [
        "The completed decision worksheet in this same packet records your chosen option and coverage responses. Return it with this signature.",
        totalText,
      ]
    : [`Selected option: ${displayedOption}`, totalText];
  if (!single&&!form.blankDecisions) {
    const groups = new Map<string, string[]>();
    for (const option of p.snapshot.options) {
      const choice = form.decision.elections.find((e) => e.optionId === option.id)?.choice;
      const label =
        option.id.startsWith("review-") && choice === "DECLINE"
          ? "No additional request"
          : choice
            ? labels[choice]
            : "Unanswered";
      groups.set(label, [...(groups.get(label) ?? []), option.label]);
    }
    for (const [label, items] of groups) summaryLines.push(`${label}: ${items.join("; ")}.`);
  }
  text(approvedWording, acknowledgment ? 10 : 9);
  y -= 8;
  if (!acknowledgment && !form.blankDecisions) {
    const applicable = selected.filter(
      (q) => publicCoverageDetails(q.coverageDetails).requirements.length || q.clientConditions,
    );
    if (applicable.length) {
      room(70);
      y -= 2;
      text(single?"Program binding requirements":"Selected-policy binding requirements", 12, true);
      text(
        "Confirm the recorded items with your representative. Requirements keep their stated timing; this list does not establish coverage.",
        9,
      );
    }
    for (const q of applicable) {
      const details = publicCoverageDetails(q.coverageDetails);
      room(40);
      y -= paperChoices?3:5;
      text(`Requirements - ${q.carrierName} (${q.lines.join(", ")})`, 10, true);
      for (const r of details.requirements)
        text(
          [
            r.description,
            `Status: ${r.status.toLowerCase()}`,
            r.dueDate ? `Due: ${r.dueDate}` : "",
            r.responsibleParty ? `Responsible: ${r.responsibleParty}` : "",
          ]
            .filter(Boolean)
            .join(" | "),
          9,
        );
      if (q.clientConditions) text(q.clientConditions, 9);
    }
    y -= 5;
  }

  const r = form.record;
  const summaryHeight =
    32 + summaryLines.reduce((sum, value, i) => sum + wrap(value, 9, 490, i < 2).length * 12, 0);
  const afterSignature = r ? 29 : 53;
  const deferredNotes = notesDeferred ? 66 : 0;
  const summaryAndNotes = summaryHeight + 12 + afterSignature + deferredNotes;
  // Keep the recipient visible if a printed signature page is separated from its worksheet.
  const recipientLines = !r && signer ? wrap(`Designated signer: ${signer}`, 8.5, 366, true) : [];
  const recipientSpace = Math.max(0, recipientLines.length - 1) * 11;
  // A single row of identity fields leaves the same amount of space for ink.
  const compactIdentity =
    !r && !acknowledgment && y - summaryAndNotes - recipientSpace - 163 < 65 && y - summaryAndNotes - recipientSpace - 122 >= 65;
  const signatureHeight = r ? 110 : (compactIdentity ? 122 : 163) + recipientSpace;
  const blockHeight = summaryAndNotes + signatureHeight;
  if (blockHeight <= 614) room(blockHeight);
  if (summaryHeight <= 300) {
    proposalCard(page, y, summaryHeight);
    page.drawText(single?"Program summary":"Decision summary", { x: 60, y: y - 16, font: bold, size: 10, color: navy });
    let baseline = y - 31;
    summaryLines.forEach((value, i) => {
      for (const line of wrap(value, 9, 490, i < 2)) {
        labelsPdf.draw(page, line, {
          x: 60,
          y: baseline,
          font: i < 2 ? bold : font,
          size: 9,
          color: i < 2 ? navy : inkColor,
        });
        baseline -= 12;
      }
    });
    y -= summaryHeight + 12;
  } else {
    room(46);
    text(single?"Program summary":"Decision summary", 10, true);
    summaryLines.forEach((value, i) => text(value, 9, i < 2));
    y -= 8;
  }
  room(signatureHeight + afterSignature + deferredNotes);
  if (notesDeferred) {
    y -= 6;
    notes();
  }
  const top = y;
  const signaturePage = page;
  if (!modern || r) {
    proposalCard(page, top, signatureHeight);
    page.drawLine({ start: { x: 53, y: top }, end: { x: 559, y: top }, color: gold, thickness: 1.8 });
  } else rule(45,567,top);
  page.drawText(
    r
      ? r.method === "PAPER_VERIFIED"
        ? "AGENCY-VERIFIED PAPER SIGNATURE"
        : r.signature
          ? "ELECTRONIC SIGNATURE"
          : "RECORDED SIGNER - LEGACY RECORD"
      : "WRITTEN SIGNATURE",
    { x: 58, y: top - 17, font: bold, size: 8, color: muted },
  );
  recipientLines.forEach((line, i) => labelsPdf.draw(page, line, {
    x: 552 - labelsPdf.width(bold, line, 8.5),
    y: top - 17 - i * 11,
    font: bold,
    size: 8.5,
    color: navy,
  }));
  if (r?.signature?.kind === "TYPED")
    labelsPdf.draw(page, r.signature.text, {
      x: 58,
      y: top - 55,
      size: Math.min(28, 490 / Math.max(1, labelsPdf.width(ink, r.signature.text, 1))),
      font: ink,
      color: navy,
    });
  else if (r?.signature?.kind === "DRAWN") {
    const points = r.signature.strokes.flat(),
      xs = points.map((p) => p.x),
      ys = points.map((p) => p.y),
      minX = Math.min(...xs),
      minY = Math.min(...ys),
      scale = Math.min(
        475 / Math.max(1, Math.max(...xs) - minX),
        36 / Math.max(1, Math.max(...ys) - minY),
      );
    for (const stroke of r.signature.strokes)
      for (let i = 1; i < stroke.length; i++)
        page.drawLine({
          start: {
            x: 58 + (stroke[i - 1].x - minX) * scale,
            y: top - 26 - (stroke[i - 1].y - minY) * scale,
          },
          end: {
            x: 58 + (stroke[i].x - minX) * scale,
            y: top - 26 - (stroke[i].y - minY) * scale,
          },
          thickness: 1.5,
          color: navy,
        });
  } else if (r?.method === "PAPER_VERIFIED") {
    page.drawText("Written signature verified", {
      x: 58,
      y: top - 37,
      font: bold,
      size: 13,
      color: navy,
    });
    page.drawText("See the original signature in the returned scan following the audit trail.", {
      x: 58,
      y: top - 53,
      font,
      size: 9,
      color: inkColor,
    });
  } else if (r) {
    page.drawText("No visible signature captured in this earlier record", {
      x: 58,
      y: top - 48,
      font,
      size: 9,
      color: muted,
    });
  }
  if(r || !modern)rule(58,552,top-66-recipientSpace,r?border:muted);
  if (r) {
    const identity = `${r.name} | ${r.title}`;
    labelsPdf.draw(page, identity, {
      x: 58,
      y: top - 82,
      font: bold,
      size: Math.min(9, 490 / Math.max(1, labelsPdf.width(bold, identity, 1))),
      color: navy,
    });
    page.drawText(`Signed ${r.signedAt} (UTC)`, {
      x: 58,
      y: top - 98,
      font,
      size: 8.5,
      color: inkColor,
    });
  } else if (modern) {
    paperSignatureLines(page,bold,top-recipientSpace,compactIdentity);
  } else {
    const fields: [string, number, number, number][] = compactIdentity
      ? [
          ["Printed full name", 58, 217, 82],
          ["Title / authority", 232, 351, 82],
          [paperChoices?"Date and time (include time zone)":"Date and time signed (include time zone)", 366, 552, 82],
        ]
      : [
          ["Printed full name", 58, 330, 82],
          ["Title / authority", 346, 552, 82],
          [paperChoices?"Date and time":"Date and time signed", 58, 330, 123],
          ["Time zone", 346, 552, 123],
        ];
    for (const [label, x, end, offset] of fields) {
      page.drawText(label, { x, y: top - offset - recipientSpace, font: bold, size: 8.5, color: navy });
      rule(x, end, top - offset - 24 - recipientSpace, muted);
    }
  }
  y = top - signatureHeight - 16;
  text(
    "Coverage is not established by this document. Carrier confirmation remains a separate step.",
    8,
    true,
  );
  if (!r)
    text(
      (paperChoices?"Return all pages to your representative.":"Return the complete signed packet to your representative.")+"\nAcknowledgment and binding authorization require separate signatures. Paper copies are free.",
      8,
    );
  // Signed records are numbered together with the audit trail once it is complete.
  if (form.record) return { page: signaturePage, top, first, modern };
  for (let i = first; i < pdf.getPageCount(); i++) {
    const sheet = pdf.getPage(i);
    if (form.packetId)
      sheet.drawText(`Paper packet: ${form.packetId}`, {
        x: 45,
        y: 47,
        font,
        size: 6.5,
        color: muted,
      });
    proposalPageFooter(
      sheet,
      font,
      bold,
      `${p.snapshot.reference} | Version ${p.snapshot.version} | ${acknowledgment ? "Acknowledgment" : "Binding authorization"}`,
      `Signing form  ${i - first + 1} / ${pdf.getPageCount() - first}`,
      modern,
    );
  }
}
