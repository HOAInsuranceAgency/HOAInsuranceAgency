import {includedDecision} from '../../../shared/proposalProgram';
import { useId, useState } from "react";
import { Tabs, TabPanel } from "./ui/Tabs";
import "./PaperProposalPanel.css";
import { client, type CrmDocument, friendlyError } from "../lib/client";
import { communicationRequest } from "../lib/communications";
import { listAllPages } from "../../../shared/pagination";
import type {
  ProposalDecision,
  ProposalSignedRecord,
  CoverageElection,
} from "../../../shared/proposalAcceptance";
import { useAsyncResource } from "../lib/useAsyncResource";
import { useLiveUpdateBlock } from "../lib/useLiveUpdates";
import { Button } from "./ui/Button";
import { Textarea } from "./ui/Textarea";
import { Input } from "./ui/Input";
import { Select } from "./ui/Select";

interface PaperProposalProps {
  accountId: string;
  optionId: string;
  proposalId: string;
  onSaved: () => void;
  standalone?: boolean;
}
export default function PaperProposalPanel({
  standalone,
  ...props
}: PaperProposalProps) {
  const [mounted, setMounted] = useState(false);
  if (standalone) return <PaperEditor key={JSON.stringify([props.accountId, props.proposalId])} {...props} />;
  return (
    <details
      className="paper-signing-disclosure"
      onToggle={(e) => {
        if (e.currentTarget.open) setMounted(true);
      }}
    >
      <summary>Paper signing &amp; returned signatures</summary>
      {mounted && <PaperEditor key={JSON.stringify([props.accountId, props.proposalId])} {...props} />}
    </details>
  );
}
function PaperEditor({
  accountId,
  optionId,
  proposalId,
  onSaved,
}: Omit<PaperProposalProps, "standalone">) {
  const tabsId = useId(),
    [stage, setStage] = useState<"prepare" | "verify">("prepare");
  const context = useAsyncResource(
    () =>
      communicationRequest("paperProposalContext", { accountId, proposalId }),
    [accountId, proposalId],
  );
  const docs = useAsyncResource(
    () =>
      listAllPages<CrmDocument>((nextToken) =>
        client.models.Document.listDocumentByEntityId(
          { entityId: accountId },
          { nextToken },
        ),
      ),
    [accountId],
    { initialData: [] },
  );
  const [selectedPackage,setSelectedPackage]=useState(''),[reviewPackage,setReviewPackage]=useState('');
  const [signerId, setSignerId] = useState(""),
    [intent, setIntent] =
      useState<ProposalSignedRecord["intent"]>("ACKNOWLEDGMENT"),
    [choices, setChoices] = useState<Record<string, CoverageElection>>({}),
    [questions, setQuestions] = useState("");
  const [blankDecisions, setBlankDecisions] = useState(true),
    [reviewChoices, setReviewChoices] = useState<
      Record<string, CoverageElection>
    >({}),
    [reviewQuestions, setReviewQuestions] = useState("");
  const [packetId, setPacketId] = useState(""),
    [documentId, setDocumentId] = useState(""),
    [name, setName] = useState(""),
    [title, setTitle] = useState(""),
    [signedAt, setSignedAt] = useState(""),
    [evidence, setEvidence] = useState(""),
    [checked, setChecked] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [download, setDownload] = useState("");
  useLiveUpdateBlock(
    busy ||
      !!packetId || !!selectedPackage || !!title || !!signedAt ||
      !!name ||
      !!signerId ||
      !!questions ||
      !!evidence ||
      !!documentId ||
      Object.keys(choices).length > 0,
  );
  const p = context.data,
    packet = p?.packets.find((v) => v.id === packetId),
    doc = docs.data.find((d) => d.id === documentId);
  const [marks,setMarks]=useState<Record<string,string>>({});
  const lines=p?.policyElections && packet?.intent==='BINDING_AUTHORIZATION' ? [] : p?.decisionLines??[];
  const declinedLine=!p?.policyElections && lines.find(l=>marks[l.id]==='DECLINE');
  const multiplePackages = (p?.alternatives?.length ?? 0) > 1;
  const acknowledgment = p?.acknowledgments?.find(a => a.signerId === signerId);
  const useAcknowledgment = intent === "BINDING_AUTHORIZATION" && p?.acknowledgments !== undefined;
  const confirmedDecision = useAcknowledgment ? acknowledgment?.decision : undefined;
  function preparationIssue() {
    if (acknowledgment?.authorized) return "This signer already completed both signatures.";
    if (intent === "ACKNOWLEDGMENT" && acknowledgment)
      return "This signer already acknowledged this version. Choose separate binding authorization to continue.";
    if (!useAcknowledgment) return "";
    if (!signerId) return "Choose a signer to review their acknowledged selections.";
    if (!acknowledgment) return "Verify this signer’s acknowledgment first.";
    if (!confirmedDecision) return "Resolve open questions and coverage decisions before preparing authorization.";
    return "";
  }
  const blocked = preparationIssue();
  function resetReturn() {
    setMarks({});
    setReviewPackage("");
    setReviewChoices({});
    setReviewQuestions("");
    setChecked({});
    setTitle("");
    setSignedAt("");
    setEvidence("");
  }
  async function prepare() {
    if (!p || busy || blocked) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const decision: ProposalDecision = confirmedDecision ?? (p.singleProgram?includedDecision(p.packageId,p.options):{
        packageId: intent==='ACKNOWLEDGMENT'&&blankDecisions?p.packageId:(selectedPackage||((p.alternatives?.length??0)>1?'':p.packageId)),
        elections: p.options.map((o) => ({
          optionId: o.id,
          choice: choices[o.id] ?? "UNDECIDED",
        })),
        questions,
      });
      const result = await communicationRequest(
        "preparePaperProposal",
        {
          accountId,
          proposalId,
          signerId,
          intent,
          decision,
          blankDecisions: !p.singleProgram && intent === "ACKNOWLEDGMENT" && blankDecisions,
        },
        true,
      );
      setDownload(result.url);
      setSelectedPackage("");
      setSignerId("");
      setChoices({});
      setQuestions("");
      await Promise.all([context.refetch(), docs.refetch()]);
      setNotice(
        "Paper packet prepared. No signature or binding authorization has been recorded.",
      );
    } catch (e) {
      setError(friendlyError(e, "Could not prepare paper signing."));
    } finally {
      setBusy(false);
    }
  }
  async function verify() {
    if (!doc || !packet || busy || docs.loading) return;
    setBusy(true);
    setError("");
    try {
      await communicationRequest(
        "verifyPaperProposal",
        {
          accountId,
          proposalId,
          packetId,
          documentId,
          documentVersion: doc.updatedAt,
          name,
          title,
          signedAt: new Date(signedAt).toISOString(),
          evidence,
          ...(declinedLine?{declinedQuoteId:declinedLine.id,declineReviewed:!!checked.decline,confirmEntireProposal:!!checked.decisions}:
            lines.length?{
          requestedQuoteIds:lines.filter(l=>marks[l.id]==='BIND').map(l=>l.id),
          ...(p?.policyElections?{declinedQuoteIds:lines.filter(l=>marks[l.id]==='DECLINE').map(l=>l.id)}:{})
        }:{}),
          ...(packet.blankDecisions
            ? {
                decision: {
                  packageId: reviewPackage||((p!.alternatives?.length??0)>1?'':p!.packageId),
                  elections: p!.options.map((o) => ({
                    optionId: o.id,
                    choice: reviewChoices[o.id],
                  })),
                  questions: reviewQuestions,
                },
              }
            : {}),
          exactVersionReviewed: !!checked.version,
          signatureReviewed: !!checked.signature,
          authorityReviewed: !!checked.authority,
          decisionsReviewed: !!checked.decisions,
        },
        true,
      );
      setNotice(
        declinedLine?'The entire proposal was declined. Signing is closed for all signers.':packet.intent === "BINDING_AUTHORIZATION"
          ? "Paper binding authorization verified and retained. Confirm all required signatures before requesting binding. Carrier confirmation is still required."
          : "Paper signature verified and retained. Binding authorization remains a separate signed intent.",
      );
      resetReturn();
      setName("");
      setDocumentId("");
      setPacketId("");
      await context.refetch();
      onSaved();
    } catch (e) {
      setError(friendlyError(e, "Could not verify the returned signature."));
    } finally {
      setBusy(false);
    }
  }
  async function retained(id: string) {
    try {
      const result = await communicationRequest("proposalAcceptanceDocument", {
        accountId,
        optionId,
        proposalId,
        paperPacketId: id,
      });
      setDownload(result.url);
    } catch (e) {
      setError(friendlyError(e, "Could not retrieve paper packet."));
    }
  }
  if (context.error)
    return (
      <p role="alert">
        {context.error}
        <Button onClick={() => void context.refetch()}>Retry</Button>
      </p>
    );
  if (!p) return <p>Loading paper signing…</p>;
  return (
    <section
      className="workflow-surface paper-signing"
      aria-label="Paper signing workspace"
    >
      <header className="paper-signing__header">
        <div>
          <h3>Paper signing</h3>
          <p>
            {p.reference
              ? `${p.reference} · Version ${p.version}`
              : "Prepare and retain signed paper copies."}
          </p>
        </div>
        <span className="workflow-tag">Paper copies · No fee</span>
      </header>
      <div className="paper-signing__layout">
        <div className="paper-signing__main">
          <Tabs
            id={tabsId}
            label="Paper signing actions"
            value={stage}
            onChange={setStage}
            items={[
              { value: "prepare", label: "Prepare packet", disabled: busy },
              ...(p.canVerify
                ? [
                    {
                      value: "verify" as const,
                      label: lines.length?"Verify returned packet":"Verify returned signature",
                      disabled: busy || !p.packets.length,
                    },
                  ]
                : []),
            ]}
          />
          <TabPanel
            tabsId={tabsId}
            value={stage}
            className="paper-signing__content"
          >
            {stage === "prepare" ? (
              <>
                <div className="workflow-section-heading">
                  <h4>Prepare a paper signing packet</h4>
                  <p>Choose the signer and the form they need to sign.</p>
                </div>
                <fieldset
                  disabled={busy}
                  className="form-grid paper-signing__fields"
                >
                  <label className="field">
                    Designated signer
                    <Select
                      value={signerId}
                      onChange={(e) => { setSignerId(e.target.value); setDownload(""); setNotice(""); setError(""); }}
                    >
                      <option value="">Choose signer</option>
                      {p.signers.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </Select>
                  </label>
                  <label className="field">
                    Signing intent
                    <Select
                      value={intent}
                      onChange={(e) => {
                        setIntent(e.target.value as typeof intent);
                        setDownload(""); setNotice(""); setError("");
                      }}
                    >
                      <option value="ACKNOWLEDGMENT">
                        Proposal acknowledgment
                      </option>
                      <option value="BINDING_AUTHORIZATION">
                        Separate binding authorization
                      </option>
                    </Select>
                  </label>
                </fieldset>
                {p.singleProgram && !blocked && <p className="paper-signing__confirmed">{p.policyElections && p.decisionLines?.length ? 'Record each marked policy separately. Declined policies are excluded from the total and binding request.' : lines.length?'On the premium table, a decline on any marked line closes the entire proposal.':'Contact the representative for changes before signing.'}</p>}
                {!p.singleProgram && intent === "ACKNOWLEDGMENT" && !blocked && (
                  <label className="proposal-section-choice">
                    <Input
                      type="checkbox"
                      checked={blankDecisions}
                      disabled={busy}
                      onChange={(e) => setBlankDecisions(e.target.checked)}
                    />
                    Leave selection checkboxes blank for the client to complete
                  </label>
                )}
                {blocked && <p role="status" className="paper-signing__confirmed">{blocked}</p>}
                {confirmedDecision && !blocked && (
                  <section className="paper-signing__confirmed" aria-live="polite">
                    <h4>Verified selections</h4>
                    <strong>{p.alternatives?.find(a=>a.id===confirmedDecision.packageId)?.name ?? "Selected package"}</strong>
                    {(["SELECT","DECLINE"] as const).map(choice => {
                      const labels = confirmedDecision.elections.flatMap(e => {
                        const option = p.options.find(o=>o.id===e.optionId);
                        return e.choice===choice && option?.quoted ? [option.label] : [];
                      });
                      return labels.length ? <p key={choice}>{choice==="SELECT"?"Included":"Declined"} · {labels.join(", ")}</p> : null;
                    })}
                    <p className="small muted">This packet uses the signed acknowledgment, including all coverage responses. A separate signature is required.</p>
                  </section>
                )}
                {!p.singleProgram && !blocked && !useAcknowledgment && (!!p.options.length || (p.alternatives?.length??0)>1) &&
                  !(intent === "ACKNOWLEDGMENT" && blankDecisions) && (
                    <section className="paper-signing__options">
                      <h4>Coverage decisions</h4>{(p.alternatives?.length??0)>1&&<label className="field">Coverage option<Select disabled={busy} value={selectedPackage} onChange={e=>setSelectedPackage(e.target.value)}><option value="">Choose the client-selected option</option>{p.alternatives!.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</Select></label>}
                      <div className="form-grid paper-signing__fields">
                        {p.options.map((o) => (
                          <label className="field" key={o.id}>
                            {o.label}
                            <Select
                              disabled={busy}
                              value={choices[o.id] ?? "UNDECIDED"}
                              onChange={(e) =>
                                setChoices({
                                  ...choices,
                                  [o.id]: e.target.value as CoverageElection,
                                })
                              }
                            >
                              <option value="UNDECIDED">Undecided</option>
                              {o.quoted && (
                                <option value="SELECT">Select coverage</option>
                              )}
                              <option value="DECLINE">{o.id.startsWith("review-")?"No change / no quote":"Decline coverage"}</option>
                              <option value="REQUEST_QUOTE">
                                Request quote / changes
                              </option>
                            </Select>
                          </label>
                        ))}
                      </div>
                    </section>
                  )}
                {!p.singleProgram && !blocked && !useAcknowledgment && <details className="workflow-optional">
                  <summary>
                    Questions or requested changes <span>Optional</span>
                  </summary>
                  <label className="field">
                    Questions or requested changes
                    <Textarea
                      disabled={busy}
                      rows={3}
                      value={questions}
                      maxLength={4000}
                      onChange={(e) => setQuestions(e.target.value)}
                    />
                  </label>
                </details>}
                <div className="paper-signing__actions">
                  <Button
                    variant="primary"
                    disabled={busy || !signerId || !!blocked || (!useAcknowledgment && multiplePackages && !selectedPackage && !(intent === "ACKNOWLEDGMENT" && blankDecisions))}
                    onClick={() => void prepare()}
                  >
                    {busy ? "Preparing…" : "Prepare paper PDF"}
                  </Button>
                  <span>Preparing a packet does not record a signature.</span>
                </div>
              </>
            ) : (
              <>
                <div className="workflow-section-heading">
                  <h4>{lines.length?'Verify a returned paper packet':'Verify a returned paper signature'}</h4>
                  <p>
                    Match the returned PDF to its packet, then confirm the
                    signer and decisions.
                  </p>
                </div>
                <div className="paper-signing__source-heading">
                  <h4>Returned document</h4>
                  <Button
                    variant="link"
                    disabled={busy || docs.loading}
                    onClick={() => {
                      setChecked({});
                      void docs.refetch();
                    }}
                  >
                    Refresh uploaded documents
                  </Button>
                </div>
                <fieldset
                  disabled={busy}
                  className="form-grid paper-signing__fields"
                >
                  <label className="field">
                    Signing packet
                    <Select
                      value={packetId}
                      onChange={(e) => {
                        setPacketId(e.target.value);
                        resetReturn();
                        setDocumentId("");
                        setError("");
                        setNotice("");
                        setDownload("");
                        const selected = p.packets.find(
                          (v) => v.id === e.target.value,
                        );
                        setName(
                          p.signers.find((s) => s.id === selected?.signerId)
                            ?.name ?? "",
                        );
                      }}
                    >
                      <option value="">Choose exact packet</option>
                      {p.packets.map((v) => (
                        <option key={v.id} value={v.id}>
                          {p.signers.find((s) => s.id === v.signerId)?.name} ·{" "}
                          {v.intent === "ACKNOWLEDGMENT"
                            ? "Acknowledgment"
                            : "Binding authorization"}{" "}
                          · {new Date(v.createdAt).toLocaleDateString()} ·{" "}
                          {v.id.slice(0, 8)}
                        </option>
                      ))}
                    </Select>
                  </label>
                  <div className="field">
                    <label htmlFor={`${tabsId}-document`}>
                      {lines.length?'Returned PDF':'Returned signed PDF'}
                    </label>
                    <Select
                      id={`${tabsId}-document`}
                      aria-describedby={`${tabsId}-document-help`}
                      value={documentId}
                      onChange={(e) => {
                        if (documentId) resetReturn();
                        setDocumentId(e.target.value);
                        setChecked({});
                        setError("");
                      }}
                    >
                      <option value="">Choose uploaded PDF</option>
                      {docs.data
                        .filter(
                          (d) =>
                            d.entityType === "ACCOUNT" &&
                            d.contentType === "application/pdf" &&
                            (!d.id.startsWith("sample-return-") || d.id === "sample-return-" + packetId),
                        )
                        .map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.name}
                          </option>
                        ))}
                    </Select>
                    <small id={`${tabsId}-document-help`}>
                      {docs.data.some(d=>d.id.startsWith("sample-return-"))
                        ? "Local test only. Choose the simulated return with the matching packet ID or upload a fictional scan in Documents."
                        : "Upload the complete returned PDF in Documents first."}
                    </small>
                  </div>
                </fieldset>
                {packet&&lines.length>0&&<fieldset className="paper-signing__checks" disabled={busy}>
                  <legend>Returned premium table</legend>
                  <p>Record the marks exactly as returned. {p.policyElections?'Decline excludes only the marked policy.':'A single decline closes this entire proposal.'} Resolve missing or conflicting marks before accepting it.</p>
                  {lines.map(item=><label key={item.id} className="field">{item.label}
                    <Select value={marks[item.id]??''} onChange={event=>{setMarks({...marks,[item.id]:event.target.value});setChecked({});}}>
                      <option value="">Check returned line…</option>
                      <option value="BIND">Request to bind</option><option value="DECLINE">Decline</option>
                    </Select>
                  </label>)}
                </fieldset>}
                {packet?.blankDecisions && (
                  <section className="paper-signing__options">
                    <h4>Record the handwritten decisions</h4>{(p.alternatives?.length??0)>1&&<label className="field">Handwritten coverage option<Select disabled={busy} value={reviewPackage} onChange={e=>{setReviewPackage(e.target.value);setChecked({...checked,decisions:false});}}><option value="">Choose the option marked on the returned PDF</option>{p.alternatives!.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</Select></label>}
                    <p>
                      Copy each selection from the returned PDF. Record an
                      unanswered item as undecided; do not choose for the
                      client.
                    </p>
                    <div className="form-grid paper-signing__fields">
                      {p.options.map((o) => (
                        <label className="field" key={o.id}>
                          {o.label}
                          <Select
                            disabled={busy}
                            value={reviewChoices[o.id] ?? ""}
                            onChange={(e) => {
                              setReviewChoices({
                                ...reviewChoices,
                                [o.id]: e.target.value as CoverageElection,
                              });
                              setChecked({ ...checked, decisions: false });
                            }}
                          >
                            <option value="">
                              Choose the recorded decision
                            </option>
                            {o.quoted && (
                              <option value="SELECT">Include coverage</option>
                            )}
                            <option value="DECLINE">{o.id.startsWith("review-")?"No change / no quote":"Decline coverage"}</option>
                            <option value="UNDECIDED">
                              Undecided / left blank
                            </option>
                            <option value="REQUEST_QUOTE">
                              Request quote / changes
                            </option>
                          </Select>
                        </label>
                      ))}
                    </div>
                    <label className="field">
                      Handwritten questions or requested changes
                      <Textarea
                        disabled={busy}
                        rows={2}
                        maxLength={4000}
                        value={reviewQuestions}
                        onChange={(e) => {
                          setReviewQuestions(e.target.value);
                          setChecked({ ...checked, decisions: false });
                        }}
                      />
                    </label>
                  </section>
                )}
                <h4 className="paper-signing__group-title">
                  Signer &amp; review
                </h4>
                <fieldset
                  disabled={busy}
                  className="form-grid paper-signing__fields paper-signing__identity"
                >
                  <label className="field">
                    Printed full name
                    <Input
                      value={name}
                      maxLength={160}
                      onChange={(e) => { setName(e.target.value); setChecked({}); }}
                    />
                  </label>
                  <label className="field">
                    Signer title / authority
                    <Input
                      value={title}
                      maxLength={160}
                      onChange={(e) => { setTitle(e.target.value); setChecked({}); }}
                    />
                  </label>
                  <label className="field">
                    {declinedLine?'Time of decline (your local time)':'Actual signing time (your local time)'}
                    <Input
                      type="datetime-local"
                      step={1}
                      value={signedAt}
                      onChange={(e) => { setSignedAt(e.target.value); setChecked({}); }}
                    />
                  </label>
                  <label className="field paper-signing__wide">
                    Identity, authority and document verification reference
                    <Textarea
                      rows={2}
                      value={evidence}
                      maxLength={2000}
                      onChange={(e) => { setEvidence(e.target.value); setChecked({}); }}
                    />
                  </label>
                </fieldset>
                <fieldset disabled={busy} className="paper-signing__checks">
                  <legend>Confirm before saving</legend>
                  {(
                    [
                      [
                        "version",
                        "Exact proposal version and paper packet match",
                      ],
                      declinedLine?[
                        "decline",
                        "I verified the marked decline, printed name and date directly with the designated signer. No acceptance will be recorded.",
                      ]:[
                        "signature",
                        "Written signature, name and signing date are present",
                      ],
                      [
                        "authority",
                        "Signer identity and authority have been verified",
                      ],
                      [
                        "decisions",
                        declinedLine?'Decline is marked. Close this entire proposal for all signers.':packet?.blankDecisions
                          ? "Entered decisions and questions match the returned signed PDF; quoted terms are unchanged"
                          : "All coverage decisions and terms match this packet",
                      ],
                    ] as const
                  ).map(([key, label]) => (
                    <label key={key} className="proposal-section-choice">
                      <Input
                        type="checkbox"
                        checked={!!checked[key]}
                        onChange={(e) =>
                          setChecked({ ...checked, [key]: e.target.checked })
                        }
                      />
                      {label}
                    </label>
                  ))}
                </fieldset>
                <div className="paper-signing__actions">
                  <Button
                    variant="primary"
                    disabled={
                      busy || docs.loading ||
                      !packet ||
                      !!(
                        packet.blankDecisions &&
                        ((multiplePackages && !reviewPackage) || p.options.some((o) => !reviewChoices[o.id]))
                      ) ||
                      (!declinedLine&&lines.some(item=>marks[item.id]!=='BIND'&&!(p.policyElections&&marks[item.id]==='DECLINE'))) ||
                      !doc ||
                      !name.trim() ||
                      !title.trim() ||
                      !signedAt ||
                      !evidence.trim() ||
                      ["version", declinedLine?"decline":"signature", "authority", "decisions"].some(
                        (k) => !checked[k],
                      )
                    }
                    onClick={() => void verify()}
                  >
                    {busy ? "Saving…" : declinedLine?"Record decline of entire proposal":"Verify & retain signed record"}
                  </Button>
                  <span>{declinedLine?'The returned PDF and verification will be retained with the decline.':'Your review is retained with the signed PDF.'}</span>
                </div>
              </>
            )}
          </TabPanel>
          {download && (
            <div className="paper-signing__download">
              <div>
                <strong>Paper packet ready</strong>
                <small>{download.startsWith("blob:") ? "Local copy for this browser tab." : "The download link is available for two minutes."}</small>
              </div>
              <a href={download} download={download.startsWith("blob:") ? "Paper signing packet.pdf" : undefined} target="_blank" rel="noopener noreferrer">
                Download paper packet <span aria-hidden="true">↓</span>
              </a>
            </div>
          )}
          {docs.error && <p role="alert">{docs.error}</p>}
          {error && <p role="alert">{error}</p>}
          {notice && (
            <p role="status" className="paper-signing__notice">
              {notice}
            </p>
          )}
        </div>
        <aside
          className="paper-signing__aside"
          aria-label="Paper signing guidance and packets"
        >
          <div className="workflow-section-heading">
            <h4>
              {p.packets.length
                ? "Prepared packets"
                : "From packet to signed record"}
            </h4>
            <p>
              {p.packets.length
                ? `${p.packets.length} retained ${p.packets.length === 1 ? "packet" : "packets"} for this version`
                : "Three steps. One retained record."}
            </p>
          </div>
          {p.packets.length ? (
            <ul className="paper-signing__packets">
              {[...p.packets].reverse().map((v) => (
                <li key={v.id}>
                  <strong>
                    {p.signers.find((s) => s.id === v.signerId)?.name}
                  </strong>
                  <span>
                    {v.intent === "ACKNOWLEDGMENT"
                      ? "Proposal acknowledgment"
                      : "Binding authorization"}
                  </span>
                  <small>
                    {new Date(v.createdAt).toLocaleDateString()} ·{" "}
                    {v.id.slice(0, 8)}
                  </small>
                  <Button
                    variant="link"
                    disabled={busy}
                    onClick={() => void retained(v.id)}
                  >
                    Prepare download
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <ol className="paper-signing__steps">
              <li>
                <strong>Prepare the packet</strong>
                <span>Use the current proposal and chosen signing intent.</span>
              </li>
              <li>
                <strong>Collect the written signature</strong>
                <span>
                  Return the complete packet and upload it to Documents.
                </span>
              </li>
              <li>
                <strong>Verify &amp; retain</strong>
                <span>
                  An administrator checks the signature and saves the record.
                </span>
              </li>
            </ol>
          )}
          <div className="paper-signing__note">
            <strong>Acknowledgment and authorization are separate.</strong>
            <p>
              {p.acknowledgments?.length === p.signers.length && p.signers.length > 0
                ? "Review all required signatures before requesting carrier confirmation."
                : "Verify the acknowledgment before preparing binding authorization."}
              {" "}A signed packet does not establish coverage.
            </p>
          </div>
        </aside>
      </div>
    </section>
  );
}
