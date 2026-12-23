import {programHighlights} from '../../../shared/proposalRecommendation';
import {programOrder,coverageName,programSections} from '../../../shared/proposalProgramLayout';
import {includedDecision,programCoverage} from '../../../shared/proposalProgram';
import {quotePropertyScheduleFacts} from '../../../shared/quotePropertySchedule';

import { formatProposalEffectiveTime } from '../../../shared/proposalTime';

import { selectedProposalQuotes, proposalComparisonRows, comparisonLabels as visibleComparisonLabels } from '../../../shared/proposalComparison';

import CarrierApplicationSigning from './CarrierApplicationSigning';
import ProposalSignatureInput from "./ProposalSignature";

import {

  normalizedSignatureName,
  parseProposalSignature,

  type ProposalSignature,

} from "../../../shared/proposalSignature";

import { useCallback, useEffect, useRef, useState } from "react";

import type { ClientProposalView } from "../../../shared/proposalClient";

import type {

  CoverageElection,

  ProposalDecision,

} from "../../../shared/proposalAcceptance";

import {

  coverageGroups,

  publicCoverageDetails,

  COVERAGE_FIELDS,

  type CoverageGroup,

} from "../../../shared/coverageDetails";

import type { PublicProposalQuote } from "../../../shared/frontBusinessDelivery";

import { formatUsdDollars } from "../../../shared/money";

import { clientChargeTotals } from "../../../shared/clientCharges";

import { formatUsdCents } from "../../../shared/money";

import { proposalClientRequest } from "../lib/proposalClient";

import { ProposalPortal, Icon } from "./ProposalPortal";
import "./ProposalAcceptance.css";



export function ProposalAcceptance({

  request: submit = proposalClientRequest,

  previewToken,

}: {

  request?: typeof proposalClientRequest;

  previewToken?: string;

}) {

  const [token] = useState(

    () =>

      previewToken ??

      (typeof window === "undefined"

        ? ""

        : (new URLSearchParams(window.location.hash.slice(1)).get("token") ??

          "")),

  );

  const [view, setView] = useState<ClientProposalView | null>(null),

    [session, setSession] = useState(""),

    [code, setCode] = useState(""),

    [sent, setSent] = useState(false),

    [busy, setBusy] = useState(false),

    [error, setError] = useState(""),

    [notice, setNotice] = useState(""),
    [announcement, setAnnouncement] = useState(""),

    [withdrawn, setWithdrawn] = useState(false),

    [retry, setRetry] = useState(0);

  const [bindRequests,setBindRequests]=useState<string[]>([]);
  const [removals,setRemovals]=useState<string[]>([]);
  const [decision, setDecision] = useState<ProposalDecision | null>(null),

    [name, setName] = useState(""),

    [title, setTitle] = useState(""),

    [authority, setAuthority] = useState(false),

    [consent, setConsent] = useState(false),

    [delivery, setDelivery] = useState<Record<string, string>>({});
  const signingHeading = useRef<HTMLHeadingElement>(null);
  const focusNext = useRef(false);

  const [signature, setSignature] = useState<ProposalSignature | null>(null),

    [adoptSignature, setAdoptSignature] = useState(false);

  const [needsStatusRefresh, setNeedsStatusRefresh] = useState(false),

    [signatureReset, setSignatureReset] = useState(0);

  const lock = useRef(false);

  // Downloads, application forms and signing all use the same expiring session.
  // Re-verify explicitly. Never replay a signature or reuse a previous mark.
  const request = useCallback<typeof proposalClientRequest>(async input => {
    try {
      return await submit(input);
    } catch (error) {
      if (error instanceof Error && error.message === "Verify your email again to continue.") {
        setSession("");
        setCode("");
        setSent(false);
        setView(current => current && {
          reference: current.reference, expiresAt: current.expiresAt,
          maskedEmail: current.maskedEmail, verified: false,
        });
        setName("");
        setTitle("");
        setDecision(null);
        setBindRequests([]);
        setRemovals([]);
        setConsent(false);
        setAuthority(false);
        setAdoptSignature(false);
        setSignature(null);
        setSignatureReset(n => n + 1);
        setNeedsStatusRefresh(false);
        setDelivery({});
        setAnnouncement("");
        setNotice("");
        focusNext.current = false;
        setError(error.message);
      }
      throw error;
    }
  }, [submit]);

  const apply = (result: Record<string, unknown>) => {

    if (

      typeof result.reference !== "string" ||

      typeof result.verified !== "boolean" ||

      typeof result.maskedEmail !== "string" ||

      typeof result.expiresAt !== "string"

    )

      throw new Error("The proposal response could not be read.");

    const next = result as unknown as ClientProposalView;

    setView(next);

    if (next.verified && next.proposal) {

      const p = next.proposal;
      setBindRequests([]);

      setName((value) => value || p.signerName);

      setDecision(

        p.signatures.find((s) => s.intent === "ACKNOWLEDGMENT")?.decision ?? (p.program ? includedDecision(p.packageId,p.options) : {

          packageId: (p.alternatives?.length??0)>1 ? '' : p.packageId,

          elections: p.options.map((o) => ({

            optionId: o.id,

            choice: "DECLINE",

          })),

          questions: "",

        }),

      );

    }
    return next;

  };

  useEffect(() => {

    if (!previewToken && typeof window !== "undefined")

      window.history.replaceState(

        {},

        "",

        window.location.pathname + window.location.search,

      );

  }, [previewToken]);

  useEffect(() => {

    if (!token) return;

    let active = true;

    setError("");

    request({ action: "view", token })

      .then((result) => {

        if (active) apply(result);

      })

      .catch((e) => {

        if (active)

          setError(e instanceof Error ? e.message : "Could not load proposal.");

      });

    return () => {

      active = false;

    };

  }, [token, request, retry]);

  async function run(action: () => Promise<void>) {

    if (lock.current) return;

    lock.current = true;

    setBusy(true);

    setError("");

    setNotice("");
    setAnnouncement("");

    try {

      await action();

    } catch (e) {

      setError(

        e instanceof Error

          ? e.message

          : "This request could not be completed. Please retry.",

      );

    } finally {

      lock.current = false;

      setBusy(false);

    }

  }

  async function send() {

    await run(async () => {

      await request({ action: "requestCode", token });

      if (sent) setNotice("A new code was sent to your designated email.");
      setSent(true);
    });

  }

  async function verify() {

    await run(async () => {

      const result = await request({ action: "verifyCode", token, code });

      if (typeof result.session !== "string")

        throw new Error("Verification could not be completed.");

      setSession(result.session);

      setCode("");

      apply(result);

    });

  }

  async function download(recordId?: string, applicationQuoteId?: string) {

    await run(async () => {

      const result = await request({

        action: applicationQuoteId ? "downloadApplication" : "download",
        ...(applicationQuoteId ? {quoteId:applicationQuoteId}:{}),
        token,
        session,
        ...(recordId ? { recordId } : {}),

      });

      if (

        typeof result.url !== "string" ||

        !(

          /^https:\/\//.test(result.url) ||

          (previewToken && result.url.startsWith("blob:"))

        )

      )

        throw new Error("The document link could not be verified.");

      // Fetch a short-lived URL on demand for the existing, frozen file.
      const link = document.createElement("a");
      link.href = result.url;
      link.download = applicationQuoteId ? (recordId?"Signed-carrier-application-"+recordId+".pdf":"Carrier-application.pdf") : recordId ? "HOA-signed-" + recordId + ".pdf" : "HOA-proposal.pdf";
      link.rel = "noopener noreferrer";
      document.body.appendChild(link);
      link.click();
      link.remove();
      if (result.url.startsWith("blob:")) {
        const url = result.url;
        window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      }
    });
  }

  async function sign(intent: "ACKNOWLEDGMENT" | "BINDING_AUTHORIZATION") {

    if (needsStatusRefresh) return;

    await run(async () => {

      setNeedsStatusRefresh(true);

      const receipt = await request({

        action: "sign",
        ...(p?.program?.choiceMode&&intent==='ACKNOWLEDGMENT'?{requestedQuoteIds:bindRequests,...(policyElections?{declinedQuoteIds:declinedIds}:{})}:{}),

        token,

        session,

        intent,

        decision,

        name,

        title,

        authority,

        consent,



        signature,

        adoptSignature,

      });

      if(typeof receipt.recordId === "string" && typeof receipt.delivery === "string"){
        const id = receipt.recordId, status = receipt.delivery;
        setDelivery(previous => ({...previous,[id]:status}));
      }
      focusNext.current = true;
      setSignature(null);

      setAdoptSignature(false);

      const updated = apply(await request({ action: "view", token, session }));

      setNeedsStatusRefresh(false);

      setAnnouncement(

        intent === "ACKNOWLEDGMENT"

          ? "Acknowledgment recorded. Binding authorization is a separate step."

          : updated.proposal?.applicationForms?.some(form=>form.fields&&!form.recordId)
            ? "Authorization recorded. Review and sign your separate carrier application."
          : updated.proposal?.authorizedToRequestBinding
            ? "All required authorizations received. Your representative will coordinate the binding request."
            : updated.proposal?.choicesDiffer
              ? "Your authorization is recorded. Contact your representative to resolve different coverage selections."
              : "Your authorization is recorded. All required signers must agree before the request can proceed.",

      );

    });

  }

  const p = view?.verified ? view.proposal : undefined,

    ack = p?.signatures.find((s) => s.intent === "ACKNOWLEDGMENT"),

    authorization = p?.signatures.find(

      (s) => s.intent === "BINDING_AUTHORIZATION",

    );

  const electronicForms=p?.applicationForms?.filter(form=>form.fields)??[];
  const hasCarrierStep=!!(electronicForms.length||p?.upcomingApplicationCount);
  const nextForm=electronicForms.find(form=>!form.recordId);
  const paperForms=p?.applicationQuoteIds?.filter(id=>!electronicForms.some(f=>f.quoteId===id))??[];
  const applicationName=(id:string)=>{
    const quote=[...p?.quotes??[],...p?.optionalQuotes??[]].find(q=>q.id===id);
    return quote?[quote.carrierName,quote.lines.join(', ')].join(' · '):'Carrier application';
  };
  async function signForm(signature:ProposalSignature){
    if(!nextForm||!p||!authorization||needsStatusRefresh)return;
    await run(async()=>{
      setNeedsStatusRefresh(true);
      const result=await request({action:'signApplication',token,session,quoteId:nextForm.quoteId,
        proposalId:p.id,sourceSha256:nextForm.sha256,authorizationId:authorization.id,
        signature,adoptSignature:true,confirmed:true});
      const id=result.recordId,status=result.delivery;
      if(typeof id==='string'&&typeof status==='string')setDelivery(old=>({...old,[id]:status}));
      focusNext.current=true;
      const latest=apply(await request({action:'view',token,session}));
      if(!latest.proposal?.applicationForms?.some(f=>f.quoteId===nextForm.quoteId&&f.recordId))
        throw new Error('Refresh signing status to check whether the application was saved.');
      setNeedsStatusRefresh(false);
      setAnnouncement('Your carrier application is signed and saved separately.');
    });
  }

  const selectedQuotes=p&&decision?selectedProposalQuotes(p,decision):[];
  const chosenQuotes=p?.program?programOrder(selectedQuotes):selectedQuotes;
  const policyElections = p?.program?.choiceMode === 'POLICY_ELECTIONS';
  const lineDecisions = policyElections || p?.program?.choiceMode === 'BIND_OR_DECLINE';
  const declinedIds = policyElections && decision ? decision.elections
    .filter(e => e.choice === 'DECLINE')
    .map(e => p?.options.find(o => o.id === e.optionId)?.quoteId ?? e.optionId) : [];
  const excludedQuotes = p?.optionalQuotes.filter(q => declinedIds.includes(q.id)) ?? [];

  function choosePolicy(id: string, include: boolean) {
    if (ack || !decision || !p?.program?.removableQuoteIds.includes(id)) return;
    setBindRequests(ids => include ? [...ids.filter(v => v !== id), id] : ids.filter(v => v !== id));
    const option = p.options.find(o => (o.quoteId ?? o.id) === id);
    if (!policyElections || !option) return;
    setDecision({...decision, elections: decision.elections.map(e => e.optionId === option.id
      ? {...e, choice: include ? 'SELECT' : 'DECLINE'} : e)});
    // The signature must cover the prices and decisions that were visible when it was adopted.
    setSignature(null);
    setAdoptSignature(false);
    setSignatureReset(value => value + 1);
  }
  const markedIds = lineDecisions && !ack ? p.program?.removableQuoteIds ?? [] : [];
  const missingMarks = markedIds.filter(id => !bindRequests.includes(id) && !declinedIds.includes(id));

  const selectedBase = p?.alternatives?.length ? p.quotes.filter(q=>p.alternatives?.find(a=>a.id===decision?.packageId)?.quoteIds.includes(q.id)) : p?.quotes??[];

  const baseTotal = clientChargeTotals(selectedBase).clientTotalCents;

  const total = clientChargeTotals(chosenQuotes).clientTotalCents;

  const alternativeRows = p?.alternatives?.map(a=>({alternative:a,rows:proposalComparisonRows(p.quotes.filter(q=>a.quoteIds.includes(q.id)))}))??[];

  const recommendedOption = p?.alternatives?.find(a=>a.id===p.recommendation?.optionId);

  const recommendedQuotes = p&&recommendedOption ? [...p.quotes.filter(q=>recommendedOption.quoteIds.includes(q.id)),...p.optionalQuotes.filter(q=>p.recommendation?.optionalQuoteIds.includes(q.id))] : [];

  const comparisonLabels = visibleComparisonLabels(alternativeRows.map(a=>a.rows));

  const signerMatches = !!p && normalizedSignatureName(name) === normalizedSignatureName(p.signerName);
  let signatureReady = false;

  try {

    parseProposalSignature(signature, name);

    signatureReady = true;

  } catch {

    /* The signing action remains unavailable until the mark is complete. */

  }

  const pending =

    !!decision &&

    (!!decision.questions.trim() ||

      decision.elections.some(

        (e) => e.choice === "UNDECIDED" || e.choice === "REQUEST_QUOTE",

      ));

  const remainingChoices =

    decision?.elections.filter(

      (e) => e.choice === "UNDECIDED" || e.choice === "REQUEST_QUOTE",

    ).length ?? 0;

  const firstMissing = chosenQuotes.find(quote => missingMarks.includes(quote.id));
  const policyTarget = firstMissing
    ? "#policy-response-" + markedIds.indexOf(firstMissing.id)
    : "#program-premium";
  const requirements = [
    ...(markedIds.length ? [{
      label: 'Respond to marked policies', done: !missingMarks.length, href: policyTarget
    }] : []),
    ...((p?.alternatives?.length ?? 0) > 1 ? [{
      label: 'Select one coverage option', done: !!decision?.packageId, href: '#client-proposal-document'
    }] : []),
    {label: "Enter your name and role", done: signerMatches && !!name.trim() && !!title.trim(), href: signerMatches ? "#client-title" : "#client-name"},
    {label: "Confirm your authority", done: authority, href: "#client-authority"},
    {label: "Consent to e-signing", done: consent, href: "#client-consent-check"},
    {label: "Type or draw your signature", done: signatureReady, href: "#client-signature"},
    {label: "Adopt your signature", done: adoptSignature && signatureReady, href: signatureReady ? "#client-adopt" : "#client-signature"},
  ];

  const incomplete = requirements.filter((r) => !r.done);

  const nextAction = missingMarks.length
    ? {label: "Review marked policies", href: policyTarget}
    : !decision?.packageId
      ? {label: "Review coverage options", href: "#client-proposal-document"}
      : !incomplete.length
        ? {label: "Review before signing", href: "#client-submit"}
        : {label: ack ? "Go to authorization" : "Go to acknowledgment", href: "#client-intent"};
  const signatureBlocked = busy || removals.length>0 || needsStatusRefresh || (!!ack && pending);
  useEffect(() => {
    if (!focusNext.current || !ack || busy || needsStatusRefresh) return;
    focusNext.current = false;
    signingHeading.current?.focus({ preventScroll: true });
    // Include the new step and the link back to the acknowledged terms in the viewport.
    const start = signingHeading.current?.closest(".hoa-proposal-client")?.querySelector(".portal-progress");
    (start ?? signingHeading.current)?.scrollIntoView?.({ block: "start" });
  }, [ack, authorization, busy, needsStatusRefresh,nextForm?.quoteId]);

  const authorizing = !!ack && !authorization && !pending;
  const ReviewContainer = authorizing ? "details" : "div";
  const recommendedIds = new Set(p?.options.filter(option => {
    const id = option.quoteId ?? option.id;
    return option.quoted && p.recommendation?.optionalQuoteIds.includes(id)
      && p.optionalQuotes.some(quote => quote.id === id);
  }).map(option => option.id));

  const signedCopies = p && decision && view && (<>
    {p.signatures.map((record) => (
      <div className="proposal-signed" key={record.id}>
        <strong>
          {record.intent === "ACKNOWLEDGMENT"
            ? "Acknowledgment signed"
            : p.authorizedToRequestBinding ? "Binding request authorized" : "Your authorization recorded"}
        </strong>
        <small>
          {new Date(record.signedAt).toLocaleString()}
        </small>
    {delivery[record.id] && <small role="status">
      {delivery[record.id] === "preview" ? "Local email preview · Signed PDF attached · No email sent" :
        delivery[record.id] === "accepted" ? "Signed PDF sent to " + view.maskedEmail :
        "Email delivery unconfirmed. Download your signed PDF here or contact your representative."}
    </small>}
    <button className="secondary" disabled={busy}
      onClick={() => void download(record.id)}>
      <Icon name="download" size={16}/> {record.intent === "ACKNOWLEDGMENT" ? "Download signed acknowledgment" : "Download signed authorization"}
    </button>
      </div>
    ))}
    {electronicForms.map(form=>form.recordId&&<div className="proposal-signed" key={form.quoteId}>
      <strong>Carrier application signed · {applicationName(form.quoteId)}</strong>
      <small>{form.signedAt&&new Date(form.signedAt).toLocaleString()}</small>
      {delivery[form.recordId]&&<small>{delivery[form.recordId]==='preview'?'Local email preview · Separate PDF attached · No email sent':
        delivery[form.recordId]==='accepted'?'Signed PDF sent to '+view.maskedEmail:'Email delivery unconfirmed. Download your signed PDF here.'}</small>}
      <button className="secondary" disabled={busy} onClick={()=>void download(form.recordId,form.quoteId)}><Icon name="download" size={16}/> Download signed carrier application</button>
    </div>)}
  </>);
  const consentTerms = p && decision && view && (<>
    <details id="client-consent">
      <summary>
        Electronic-signature consent & paper copies
      </summary>
      <div className="proposal-wording">
        {p.wording.electronicConsent}
      </div>
      <div className="proposal-consent-help">
        <strong>Paper copies and future consent</strong>
        <p>
          Paper copies are free. Contact
          insurance@ProtectMyHOA.com or 508-233-2261.
        </p>
        <button
          className="secondary"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await request({
                action: "withdrawConsent",
                token,
                session,
              });
              setWithdrawn(true);
            })
          }
        >
          Withdraw future electronic consent
        </button>
      </div>
    </details>
  </>);
  const decisionList = p && !p.program && decision && view && (<>
    {[false,true].map(review=>{
      const options=p.options.filter(o=>(o.id.startsWith("review-")&&!o.quoted)===review);
      if(!options.length)return null;
      return <div className="proposal-decision-group" key={review?'review':'options'}>
      <h3>{review?'Requests for new terms':'Quoted additions'}</h3>
      <ul className="proposal-decision-list">
        {options.map((o) => {
          const choice =
            decision.elections.find((e) => e.optionId === o.id)
              ?.choice ?? "UNDECIDED";
          return (
            <li key={o.id}>
              <span>{o.label}</span>
              <strong>
                {choice === "SELECT"
                  ? "Included"
                  : choice === "DECLINE"
                    ? o.id.startsWith("review-") ? "No change / no quote" : "Declined"
                    : choice === "REQUEST_QUOTE"
                      ? "Quote requested"
                      : "Undecided"}
              </strong>
            </li>
          );
        })}
      </ul>
      </div>;
    })}
  </>);
  const refresh = p && decision && view && (<>
    {(ack || needsStatusRefresh) && (
      <button
        className="secondary"
        disabled={busy}
        onClick={() =>
          void run(async () => {
            apply(
              await request({ action: "view", token, session }),
            );
            setNeedsStatusRefresh(false);
            setSignature(null);
            setAdoptSignature(false);
            setSignatureReset((value) => value + 1);
            setNotice("Signing status refreshed.");
          })
        }
      >
        Refresh signing status
      </button>
    )}
  </>);

  if (!token) return (
    <ProposalPortal>
      <section className="proposal-verify">
        <Icon name="lock" size={30}/>
        <h2>Open your private proposal link</h2>
        <p>Contact your representative if you need a new link or a paper copy.</p>
      </section>
    </ProposalPortal>
  );

  const step = !view?.verified ? 1 : !ack ? 2 : !authorization ? 3 : nextForm ? 4 : hasCarrierStep ? 5 : 4;
  const closed = withdrawn || p?.program?.declined || p?.program?.requestedRemovals;
  const term = chosenQuotes[0];
  // Only show a single term when every included policy has the same dates.
  const commonTerm = p?.program && term?.effectiveDate && term.expirationDate &&
    chosenQuotes.every(q => q.effectiveDate === term.effectiveDate && q.expirationDate === term.expirationDate)
      ? displayDate(term.effectiveDate) + " – " + displayDate(term.expirationDate) : undefined;

  return (
    <ProposalPortal association={p?.accountName} reference={view?.reference}
      version={p?.version} term={commonTerm} step={closed ? undefined : step} carrierStep={hasCarrierStep}>
      {withdrawn ? (

          <section className="proposal-verify">

          <h2>Paper delivery requested</h2>

          <p>

            Your electronic consent was withdrawn for future records under this

            link. Prior signatures and coverage are unchanged. Contact

            insurance@ProtectMyHOA.com or 508-233-2261 to arrange paper delivery

            and signing.

          </p>

        </section>

      ) : (

        <>

          {!view?.verified ? (

            <section className="proposal-verify">

              <span className="portal-symbol"><Icon name="mail" size={25}/></span>
              <h2>{sent ? "Check your email" : "Verify your email"}</h2>
              {view ? <p>{sent ? 'Enter the six-digit code sent to ' : 'We’ll send a one-time code to '}<strong>{view.maskedEmail}</strong>.</p>
                : !error && <p role="status">Loading your private proposal…</p>}
              {!sent && view && <button disabled={busy} onClick={() => void send()}>
                Send verification code
              </button>}

              {sent && (

                <form

                  onSubmit={(e) => {

                    e.preventDefault();

                    void verify();

                  }}

                >

                  <label>

                    Six-digit code

                    <input

                      autoFocus
                      inputMode="numeric"

                      autoComplete="one-time-code"

                      maxLength={6}

                      value={code}

                      onChange={(e) =>

                        setCode(e.target.value.replace(/\D/g, ""))

                      }

                    />

                  </label>

                  <button disabled={busy || code.length !== 6}>

                    Verify & review

                  </button>

                  <button className="secondary" type="button" disabled={busy} onClick={() => void send()}>Send another code</button>
                </form>
              )}
              <p className="proposal-muted">Verification gives you access to review the proposal. Signing and authorization come later.</p>
            </section>

          ) : (

            p &&

            decision && (

              p.program?.declined ? (
                <div className="program-hold" role="status">
                  <span className="proposal-eyebrow">SIGNING CLOSED</span>
                  <h2>This proposal was declined</h2>
                  <p>The entire proposal is closed for all signers. No binding request will be made on this version.</p>
                  <ProgramContact contact={p.program.contact}/>
                  {signedCopies}
                </div>
              ) : p.program?.requestedRemovals ? (
                <div className="program-hold" role="status">
                  <span className="proposal-eyebrow">REQUEST RECEIVED</span>
                  <h2>Signing is paused for this proposal</h2>
                  <p>Removal requested for {p.program.requestedRemovals.join(', ')}. No coverage or price has changed.</p>
                  <p>Everyone must wait for a revised proposal and new signing links from {p.program.contact.name}.</p>
                  <ProgramContact contact={p.program.contact}/>
                  {signedCopies}
                </div>
              ) : authorization&&nextForm ? (
                <div className="carrier-sign-step">
                  <div className="carrier-sign-header">
                    <span className="proposal-eyebrow">Step 4 of 5 · Authorization recorded</span>
                    <h2 tabIndex={-1} ref={signingHeading}>{applicationName(nextForm.quoteId)}</h2>
                  </div>
                  <CarrierApplicationSigning key={nextForm.quoteId} form={nextForm} index={electronicForms.indexOf(nextForm)+1}
                    count={electronicForms.length} request={request} token={token} session={session} local={!!previewToken}
                    blocked={busy||needsStatusRefresh} signerName={p.signerName} consentTerms={consentTerms}
                    recovery={needsStatusRefresh&&!busy&&refresh} onDownload={()=>void download(undefined,nextForm.quoteId)}
                    onSign={s=>void signForm(s)}/>
                  <details className="carrier-sign-prior"><summary>Previously signed documents</summary>{signedCopies}</details>
                </div>
              ) : authorization ? (
                <div className="proposal-completion">
                  <div className="proposal-milestone">
                    <div className="proposal-seal"><Icon name="check" size={30}/></div>
                    <div>
                      <span>{paperForms.length ? "Separate paper form required" : electronicForms.length?"Step 5 of 5 · Signing complete":"Step 4 of 4 · Signing complete" }</span>
                      <h2 tabIndex={-1} ref={signingHeading}>{paperForms.length ? "Proposal signed. Check your carrier forms." : electronicForms.length?"Your documents are signed":"Both signatures recorded"}</h2>
                      <p>Thank you, {p.signerName}. {electronicForms.length?'Your signed proposal, authorization and carrier documents are available separately below.':'You’ve acknowledged the proposal and authorized a request to bind.'}</p>
                    </div>
                    <div className="proposal-milestone-total">
                      <span>{p.program?'Total program cost':'Selected policy cost'}</span><strong>{formatUsdCents(total)}</strong>
                    </div>
                  </div>
                  <section className="proposal-followup">
                    <div>
                      <h3>What happens next</h3>
                      <p><strong>{p.authorizedToRequestBinding
                        ? "All required authorizations received."
                        : p.choicesDiffer
                          ? "Coverage selections differ. Please contact your representative before proceeding."
                          : "Your authorization is recorded. Other signer decisions or review items remain."}</strong>{" "}
                        {p.authorizedToRequestBinding
                          ? "Your representative will coordinate the request. Coverage requires carrier confirmation."
                          : "Coverage requires carrier confirmation. Your representative will coordinate the request once " +
                            (p.program ? "all required signatures are in." : "all required signatures and decisions agree.")}</p>
                      <p className="proposal-muted">Separate broker-fee disclosures, if required, remain separate documents.</p>
                    </div>
                    {refresh}
                  </section>
                  <div className="proposal-receipt">
                    <section>
                        {!!paperForms.length && <div className="carrier-return">
                          <h2>Carrier application required</h2>
                          <p>Sign each carrier form separately and return it securely to your representative before binding. If you already returned it, keep a copy for your records.</p>
                          {paperForms.map(id=>{
                            const quote=[...p.quotes,...p.optionalQuotes].find(q=>q.id===id);
                            return <button key={id} className="secondary" disabled={busy} onClick={()=>void download(undefined,id)}>Download application · {quote?.carrierName} · {quote?.lines.join(', ')}</button>;
                          })}
                        </div>}
                        <h2>Your signed documents</h2>
                        {signedCopies}
                        <button className="secondary" disabled={busy} onClick={() => void download()}><Icon name="download" size={16}/> {declinedIds.length ? "Download original proposal PDF" : "Download proposal PDF"}</button>
                        {consentTerms}
                      </section>
                    <section aria-label="Your review summary">
                      {!p.program && <span className="proposal-eyebrow">YOUR SELECTION</span>}
                      <h2>{p.program?'Coverage summary':p.alternatives?.find(a=>a.id===decision.packageId)?.name ?? p.packageName}</h2>
                      {chosenQuotes.map(q=><div className="proposal-receipt-line" key={q.id}>
                        <div><strong>{q.lines.join(', ')}</strong><br/>{q.carrierName}</div>
                        <strong>{formatUsdCents(clientChargeTotals([q]).clientTotalCents)}</strong>
                      </div>)}
                      {excludedQuotes.map(q=><div className="proposal-receipt-line" key={q.id}>
                <div><strong>{coverageName(q)}</strong><br/>{q.carrierName}</div>
                <strong>Declined · Excluded from total</strong>
              </div>)}
              <p>Requested effective time<br/><strong>{formatProposalEffectiveTime(p.requestedEffectiveAt,p.requestedTimezone)}</strong></p>
                      {decisionList}
                      {p.program && <ProgramContact contact={p.program.contact}/>}
                    </section>
                  </div>
                </div>
              ) : <div className="proposal-review-layout">
                <div className="proposal-review-content">

                  <ReviewContainer className={authorizing ? "proposal-recorded-choices" : undefined}>
                    {authorizing && <summary>{p.program?'Review your acknowledged program':'Review signed choices & original proposal'}</summary>}
                    {p.program ? <>
                      <ProgramReview proposal={p} total={total} removals={removals} declined={declinedIds}
                      requested={ack?p.program.removableQuoteIds.filter(id=>!declinedIds.includes(id)):bindRequests} acknowledged={!!ack}
                      onBind={id=>choosePolicy(id,true)} busy={busy||needsStatusRefresh}
                      download={()=>void download()} onToggle={id=>policyElections?choosePolicy(id,false):setRemovals(ids=>ids.includes(id)?ids.filter(v=>v!==id):lineDecisions?[id]:[...ids,id])}
                      onSubmit={()=>void run(async()=>{
                        setNeedsStatusRefresh(true);
                        apply(await request(lineDecisions?
                          {action:'declineProgram',token,session,quoteId:removals[0],confirmEntireProposal:true}:
                          {action:'requestRemoval',token,session,quoteIds:removals}));
                        setRemovals([]);
                        setNeedsStatusRefresh(false);
                        window.scrollTo?.(0,0);
                      })}/>
                      {!!removals.length && needsStatusRefresh && !busy && (
                        <div className="proposal-notice" role="status">
                          <p>Refresh to check whether your request was received before trying again.</p>
                          {refresh}
                        </div>
                      )}
                    </> : <>
                  <section id="client-proposal-document">

                    <div className="proposal-section-heading">

                      <div>

                        <span className="proposal-eyebrow">

                          {recommendedOption?'OUR RECOMMENDATION & YOUR OPTIONS':'COMPARE YOUR COVERAGE OPTIONS'}

                        </span>

                        <h2>{p.packageName}</h2>

                        <p className="proposal-muted">

                          {ack ? (authorization
                            ? 'Your acknowledgment and binding authorization are recorded. Review your signed choices below. Coverage requires carrier confirmation.'
                            : 'Your acknowledgment is recorded. Review your signed choices and the separate binding authorization below.')
                            : <>
                              {recommendedOption?'Start with our recommendation and compare the options below. ':'Compare the terms and choose one option. Bundled policies stay together. '}
                              {p.optionalQuotes.length?'Review your additions and total before signing.':p.options.length?'Review the coverage questions before signing.':'Confirm your selection before signing.'}
                            </>}

                        </p>

                      </div>

                      <div className="proposal-document-action">

                  <button className="secondary" disabled={busy} onClick={() => void download()}>
                    Download proposal PDF
                  </button>

                      </div>

                    </div>

                    {!!p.declines?.length && <details className="proposal-declined-markets">
                      <summary>Carriers that declined to quote ({p.declines.length})</summary>
                      {p.declines.map((d,i)=><p key={i}><strong>{d.carrier}</strong> · {d.reason}</p>)}
                    </details>}
                    {recommendedOption&&p.recommendation&&<section className="proposal-recommendation" aria-label="Agency recommendation"><div><span className="proposal-eyebrow">RECOMMENDED PROGRAM</span><h3>{recommendedOption.name}</h3><p>{p.recommendation.rationale}</p><ul>{recommendedQuotes.map(q=><li key={q.id}>{q.lines.join(', ')} · {q.carrierName}{p.recommendation!.optionalQuoteIds.includes(q.id)?' · Recommended addition':''}</li>)}</ul></div><div className="proposal-recommendation-cost"><span>Recommended policy-term cost</span><strong>{formatUsdCents(clientChargeTotals(recommendedQuotes).clientTotalCents)}</strong><p>{p.recommendation.optionalQuoteIds.length?'Includes recorded fees and recommended additions.':'Includes recorded fees.'}</p>{!ack&&<button type="button" disabled={busy||needsStatusRefresh} onClick={() => setDecision({
                      ...decision,
                      packageId: recommendedOption.id,
                      elections: decision.elections.map(e => recommendedIds.has(e.optionId)
                        ? {...e, choice: 'SELECT'} : e),
                    })}>{decision.packageId===recommendedOption.id&&decision.elections.every(e=>!recommendedIds.has(e.optionId)||e.choice==='SELECT')?'Recommended option selected':'Choose this recommended option'}</button>}{!ack&&p.optionalQuotes.length>0&&<p>{recommendedIds.size ? "Includes the recommended additions. You can change any selection below." : "Select any additions below."}</p>}</div></section>}

                    {(p.alternatives?.length??0)>1 ? <>

                      <p className="proposal-swipe-hint">Swipe to compare all {alternativeRows.length} options.{!ack&&" Select one."}</p>
                      <div className="proposal-alternatives-table" role="region" aria-label="Compare coverage options side by side" tabIndex={0}>

                        <table><thead><tr><th scope="col">Compare recorded terms</th>{alternativeRows.map(({alternative:a})=><th scope="col" key={a.id}><span className="proposal-eyebrow">{decision.packageId===a.id?'YOUR SELECTION':p.recommendation?.optionId===a.id?'RECOMMENDED':'ALTERNATIVE'}</span><h3>{a.name}</h3>{!ack&&<label className="proposal-alternative-select"><input type="radio" name="coverage-alternative" checked={decision.packageId===a.id} disabled={busy||!!ack} onChange={()=>setDecision({...decision,packageId:a.id})}/>Select this option</label>}</th>)}</tr></thead><tbody>{comparisonLabels.map(label=><tr key={label}><th scope="row">{label}</th>{alternativeRows.map(({alternative:a,rows})=><td key={a.id} className={decision.packageId===a.id?'proposal-selected-column':''}>{rows[label]||'Not recorded — confirm with your representative'}</td>)}</tr>)}</tbody></table>

                      </div>

                      {!decision.packageId&&<p className="proposal-required-note">Required: select one option above before signing. Alternative costs are not added together.</p>}

                    </> : <div className="proposal-comparison-grid">{p.quotes.map(q=><article className="proposal-coverage-card" key={q.id}><span className="proposal-choice-state">Included in base package</span><h3>{q.lines.join(', ')}</h3><QuoteComparison quote={q}/></article>)}</div>}

                    <p className="proposal-muted">

                      Use the PDF for complete recorded limits, deductibles,

                      endorsements, conditions and billing terms. Policies and

                      endorsements govern coverage.

                    </p>



                  </section>

                  {p.options.length > 0 && (

                    <section id="client-coverage-choices">

                      <div className="proposal-section-heading">

                        <div>

                          <span className="proposal-eyebrow">

                            {ack?'YOUR RESPONSES':p.optionalQuotes.length?'CHOOSE YOUR ADDITIONS':'REVIEW COVERAGE'}

                          </span>

                          <h2>{p.optionalQuotes.length?'Optional coverage decisions':'Coverage questions'}</h2>

                          <p className="proposal-muted">

                            {ack?'Your responses are recorded with this proposal.':p.optionalQuotes.length
                              ? 'Choose Include or Decline for each addition. Your total updates as you make changes.'
                              : 'Choose a response for each item. Requests for new terms do not change the quoted total.'}

                          </p>

                        </div>

                        <span className="proposal-choice-count">

                          {remainingChoices ? remainingChoices + ' for follow-up' : decision.elections.filter(e => e.choice === 'SELECT').length + ' included'}

                        </span>

                      </div>

                      {ack && (

                        <p className="proposal-muted">

                          Your signed choices are locked to this version.

                          Contact your representative to make a change.

                        </p>

                      )}

                      <div className="proposal-comparison-grid">

                        {[false,true].map(review => {
                          const items=p.options.filter(option=>(option.id.startsWith("review-") && !option.quoted)===review);
                          if(!items.length)return null;
                          return <div key={String(review)} className={review?'proposal-review-questions':'proposal-priced-offers'}>
                            {review && <div className="proposal-review-intro">
                              <h3>Additional coverage review</h3>
                              <p className="proposal-muted">These questions cover new or changed terms. Requesting a quote adds no cost or coverage to your selection.</p>
                            </div>}
                            {items.map((option) => {

                          const q = p.optionalQuotes.find(

                            (q) => q.id === (option.quoteId ?? option.id),

                          );

                          const choice =

                            decision.elections.find(

                              (e) => e.optionId === option.id,

                            )?.choice ?? "UNDECIDED";

                          const controls = (
                      <label className="proposal-decision-control">
                        <span className="proposal-sr-only">Your choice for {option.label}</span>
                        <select value={choice} disabled={!!ack || busy || needsStatusRefresh}
                          onChange={event => {
                            const value = event.currentTarget.value as CoverageElection;
                            setDecision({...decision, elections:decision.elections.map(
                              item => item.optionId === option.id ? {...item,choice:value} : item
                            )});
                          }}>
                          {choice === "UNDECIDED" && <option disabled value="UNDECIDED">Undecided on signed record</option>}
                          <option value="DECLINE">{review ? "No change / no quote" : "Decline"}</option>
                          {option.quoted && q
                            ? <option value="SELECT">Include</option>
                            : <option value="REQUEST_QUOTE">Request a quote</option>}
                        </select>
                      </label>
                    );
                    if(review) return <div className="proposal-review-row" key={option.id}>
                            <div><strong>{option.label}</strong>{option.details && <p className="proposal-muted">{option.details}</p>}</div>
                            {controls}
                          </div>;
                          return (
                      <article className={`proposal-coverage-card proposal-option-card choice-${choice.toLowerCase()}`} key={option.id}>
                        <div className="proposal-option-summary">

                                <span className="proposal-choice-state">

                                  {choice === "SELECT"

                                    ? "Selected addition"

                                    : choice === "DECLINE"

                                      ? option.id.startsWith("review-") ? "No change / no quote" : "Declined"

                                      : choice === "REQUEST_QUOTE"

                                        ? "Quote requested"

                                        : "Decision needed"}

                                </span>

                                <h3>{option.label}</h3>

                                <p className="proposal-carrier-name">

                                  {q?.carrierName || (option.id.startsWith("review-") ? "Additional coverage review" : "Quote not yet available")}

                                </p>

                                <div className="proposal-quote-cost">

                                  <strong>

                                    {q

                                      ? formatUsdCents(

                                          clientChargeTotals([q])

                                            .clientTotalCents,

                                        )

                                      : "Request a quote"}

                                  </strong>

                                  <span>

                                    {q

                                      ? "Additional quoted policy cost"

                                      : "Price and terms to be confirmed"}

                                  </span>

                                </div>

                          {controls}
                        </div>
                        <details>
                          <summary className="proposal-option-toggle">

                                  <span className="when-closed">

                                    {ack

                                      ? "View recorded decision"

                                      : "View coverage details"}

                                  </span>

                                  <span className="when-open">

                                    Hide details

                                  </span>

                                  <span aria-hidden="true">⌄</span>

                          </summary>

                              <div className="proposal-option-body">

                                {option.details&&<p className="proposal-muted">{option.details}</p>}

                                {q ? (

                                  <QuoteComparison

                                    quote={q}

                                    additional

                                    detailsOnly

                                  />

                                ) : (

                                  <p className="proposal-muted">

                                    No quoted price or terms yet. Requesting a

                                    quote does not add coverage.

                                  </p>

                                )}

                          </div>
                        </details>
                      </article>
                          );
                        })}
                        </div>;
                      })}

                      </div>

                      <p className="proposal-muted">

              Requests for a quote or changes pause binding authorization until your representative follows up.

                      </p>

                    </section>

                  )}

              {(!ack || decision.questions.trim()) && <section id="client-questions" className="proposal-questions">

                    <details open={!!decision.questions}>

                      <summary>

                        Questions or requested changes{" "}

                        <span className="proposal-muted">

                          {ack ? "Submitted with your acknowledgment" : "Optional · pauses binding authorization"}

                        </span>

                      </summary>

                      <textarea

                        aria-label="Questions or requested changes"

                        rows={3}

                        maxLength={4000}

                        disabled={!!ack || busy || needsStatusRefresh}

                        value={decision.questions}

                        onChange={(e) =>

                          setDecision({

                            ...decision,

                            questions: e.target.value,

                          })

                        }

                      />

                      <p className="proposal-muted">

                        Your representative must resolve these questions before

                        you authorize a binding request.

                      </p>

                    </details>

              </section>}
                    </>}
                  </ReviewContainer>

              <section id="client-signing" hidden={removals.length>0} aria-labelledby="client-intent">

                    {authorizing ? (
                      <div className="proposal-milestone">
                        <div>
                          <span>{hasCarrierStep?"Step 3 of 5 · Authorization":"Step 3 of 4 · Final signature"}</span>
                          <h2 id="client-intent" tabIndex={-1} ref={signingHeading}>Separate binding authorization</h2>
                          <p>{hasCarrierStep?"After authorization, you’ll review and sign the carrier application separately.":"Acknowledgment signed · One signature left"}</p>
                        </div>
                        <div className="proposal-milestone-total">
                          <span>Request to bind</span><strong>{formatUsdCents(total)}</strong>
                          <small>{formatProposalEffectiveTime(p.requestedEffectiveAt,p.requestedTimezone)}</small>
                        </div>
                      </div>
                    ) : <div className="client-intent-heading">
                      <span className="portal-symbol"><Icon name="pen" size={22}/></span>
                      <div>
                        <h2 id="client-intent" tabIndex={-1} ref={signingHeading}>
                          {ack && pending ? "Your representative needs to follow up" : "Proposal acknowledgment"}
                        </h2>
                        {!ack && <p>
                          {!p.program && decision.elections.length > 0 && "Your signature includes the declines and no-change selections shown above. "}
                          {pending ? "Your representative will follow up before you can authorize a binding request." : "Acknowledge your review here. You’ll sign separately to authorize a binding request."}
                        </p>}
                      </div>
                    </div>}
                    {signedCopies}
                    {authorizing && <p className="proposal-next-step">
                      Check the cost and effective time, then sign again to authorize the request. Coverage still requires carrier confirmation.
                    </p>}
                <div className="proposal-wording">
                  {(ack && !pending ? p.wording.bindingAuthorization : p.wording.acknowledgment)
                    .split(/\n\s*\n/).map((para, index) => <p key={index}>{para}</p>)}
                </div>

                    {ack && pending && (

                      <p className="proposal-notice">

                        Your acknowledgment records unresolved choices or

                        questions. Your representative must resolve them and

                        provide an updated version before you authorize binding.

                      </p>

                    )}

                    {consentTerms}

                    {!authorization && !(ack && pending) && (

                      <fieldset disabled={signatureBlocked} className={authorizing ? "binding-authorization" : undefined}>
                        {authorizing ? (
                          <legend className="binding-heading">
                            <span>
                              <strong><Icon name="shield" size={20} />Binding authorization</strong>
                              <small>Separate signature required</small>
                            </span>
                          </legend>
                        ) : (
                          <legend className="proposal-required-note">Required to sign your acknowledgment</legend>
                        )}

                        <div className="proposal-signing-grid">

                    <div>
                      <h3>Your details</h3>

                            <div

                              className="proposal-signer-fields"

                              id="client-signer"

                            >

                              <label>

                                Your full name

                                <input

                            id="client-name"
                            autoComplete="name"

                                  value={name}

                                  maxLength={160}

                                  aria-invalid={!signerMatches}
                                  aria-describedby={signerMatches ? undefined : "client-name-error"}
                                  onChange={(e) => setName(e.target.value)}
                                />
                                {!signerMatches && <small id="client-name-error" role="alert">
                                  Use the designated signer’s name ({p.signerName}). Contact your representative if the signer needs to change.
                                </small>}

                              </label>

                              <label>

                                Title / role

                                <input

                            id="client-title"
                            autoComplete="organization-title"
                            placeholder="e.g. Board president"
                            value={title}

                                  maxLength={160}

                                  onChange={(e) => setTitle(e.target.value)}

                                />

                              </label>

                            </div>

                            <label className="proposal-check">

                              <input

                          id="client-authority"
                          type="checkbox"

                                checked={authority}

                                onChange={(e) => setAuthority(e.target.checked)}

                              />

                              I am authorized to act for this association.

                            </label>





                      <label className="proposal-check" id="client-consent-agree">
                        <input
                          id="client-consent-check"
                          type="checkbox"
                          checked={consent}

                                onChange={(e) => setConsent(e.target.checked)}

                              />

                        I consent to electronic records and signatures as described above and can keep a copy of the proposal.

                            </label>

                          </div>

                    <div>
                      <h3 id="client-signature" tabIndex={-1}>
                        {authorizing ? "Signature to request binding" : "Your signature"}
                      </h3>

                            <ProposalSignatureInput

                              key={`${ack?.id ?? "acknowledgment"}:${signatureReset}`}

                              disabled={signatureBlocked}

                              onChange={(value) => {

                                setSignature(value);

                                setAdoptSignature(false);

                              }}

                            />

                      {signature && !signatureReady && <p role="status" className="signature-feedback">
                        {signature.kind === "TYPED" ? "Type your name exactly as it appears in Your full name." : "Please draw a complete signature or switch to typing."}
                      </p>}
                      <label className="proposal-check">

                              <input

                          id="client-adopt"
                          type="checkbox"

                                checked={adoptSignature}

                                disabled={!signatureReady}

                                onChange={(e) =>

                                  setAdoptSignature(e.target.checked)

                                }

                              />

                              I adopt the signature shown above to sign{" "}

                              {ack

                                ? "the separate authorization to request binding"

                                : "the proposal acknowledgment"}

                              .

                            </label>

                          </div>

                        </div>

                        <div className="proposal-sign-action">

                          <p id="client-signing-requirements" role="status">
                      {p.program && <strong>Program total · {formatUsdCents(total)}{excludedQuotes.length > 0 && ' · Declined: ' + excludedQuotes.map(coverageName).join(', ')}</strong>}

                            {incomplete.length

                              ? `${incomplete.length} required ${incomplete.length === 1 ? "item remains" : "items remain"}. ${incomplete[0].label}.`

                              : "All signing requirements complete. Review the statement above before signing."}

                          </p>

                          <button

                    id="client-submit"
                    aria-describedby="client-signing-requirements"

                        disabled={incomplete.length > 0 || busy

                            }

                            onClick={() =>

                              void sign(

                                ack

                                  ? "BINDING_AUTHORIZATION"

                                  : "ACKNOWLEDGMENT",

                              )

                            }

                          >

                            {ack

                              ? "Sign & authorize binding request"

                              : "Sign acknowledgment"}

                          </button>

                        </div>

                      </fieldset>

                    )}



                  </section>

                </div>

                <aside aria-label="Your review summary">

                  <section className="client-summary">
                    <div className="client-cost" aria-live="polite" aria-atomic="true">
                      <span className="proposal-eyebrow">{p.program?'TOTAL PROGRAM COST':'YOUR DECISION SUMMARY'}</span>
                      <h2>{decision.packageId?formatUsdCents(total):'Choose an option'}</h2>
                      {excludedQuotes.length ? <p>Excludes {excludedQuotes.map(coverageName).join(', ')} · {formatUsdCents(clientChargeTotals(excludedQuotes).clientTotalCents)} removed</p>
              : <p>{p.program?'Includes all listed policies and fees':'Selected quoted policy cost'}</p>}
                    </div>
                    {!p.program && <dl className="proposal-cost-breakdown">

                      <div>

                        <dt>{p.alternatives?.find(a=>a.id===decision.packageId)?.name??'Base package'}</dt>

                        <dd>

                          {formatUsdCents(

                            baseTotal,

                          )}

                        </dd>

                      </div>

                      {p.optionalQuotes.length>0&&<div>

                        <dt>Selected additions</dt>

                        <dd>

                          {formatUsdCents(

                            total -

                              baseTotal,

                          )}

                        </dd>

                      </div>}

                    </dl>}
                    <dl className="client-facts">
                      <div>
                        <dt>Requested effective time</dt>
                        <dd>{formatProposalEffectiveTime(p.requestedEffectiveAt,p.requestedTimezone)}</dd>
                      </div>
                      <div><dt>Required signers</dt><dd>{p.requiredSigners}</dd></div>
                    </dl>
                    {!removals.length && !needsStatusRefresh && !(ack && pending) && (
                      <a className="client-continue" href={nextAction.href}>
                        {nextAction.label}<Icon name="next"/>
                      </a>
                    )}
                    {!!removals.length && <p className="proposal-notice">{lineDecisions?'Review the decline before proceeding.':needsStatusRefresh?'Check your removal request before continuing.':'Submit your removal request or undo it before signing.'}</p>}
                    {!removals.length && (
                      <div className="proposal-checklist">
                        <div className="client-progress-title">
                          <h3>Signing checklist</h3>
                          {!needsStatusRefresh && !(ack && pending) && <span>{requirements.length - incomplete.length} of {requirements.length}</span>}
                        </div>
                        {needsStatusRefresh ? <p>Refresh signing status before continuing.</p>
                        : ack && pending ? <p>Representative follow-up required before authorization.</p>
                        : <>
                          <progress aria-label="Signing requirements complete" value={requirements.length-incomplete.length} max={requirements.length}/>
                          <ul>
                            {requirements.map(r => (
                              <li key={r.label} className={r.done ? "complete" : ""}>
                                <a href={r.href}>
                                  <span className="client-check">{r.done && <Icon name="check" size={13}/>}</span>
                                  {r.label}
                                  <span className="proposal-sr-only">{r.done ? " — complete" : " — required"}</span>
                                  <Icon name="next" size={16}/>
                                </a>
                              </li>
                            ))}
                          </ul>
                        </>}
                        {pending && (

                          <p className="proposal-required-note">

                            {remainingChoices > 0

                              ? `${remainingChoices} coverage ${remainingChoices === 1 ? "choice needs" : "choices need"} follow-up. `

                              : ""}

                            {decision.questions.trim()

                              ? "Questions need a response. "

                              : ""}

                        Your representative must address these before binding authorization.

                          </p>

                        )}

                      </div>

                    )}

                    {decisionList}

                    <p className="client-binding-note">
                      <Icon name="info" size={18}/><span><strong>Signing does not establish coverage.</strong> Your representative must coordinate the request and obtain carrier confirmation.</span>
                    </p>
                    {!removals.length && needsStatusRefresh && (

                      <p className="proposal-notice">

                        Check signing status before submitting another

                        signature. Refresh to see whether your submission was

                        recorded.

                      </p>

                    )}

                    {!removals.length && refresh}

                    <p className="proposal-muted">

                      Separate broker-fee disclosures, if required, remain

                      separate documents.

                    </p>

                  </section>
                  {p.program && <ProgramContact contact={p.program.contact}/>}
                </aside>

              </div>

            )

          )}

        </>

      )}

      <span className="proposal-sr-only" role="status">{announcement}</span>
      {notice && <p className="proposal-notice" role="status">{notice}</p>}

      {error && (

        <div className="proposal-error">
          <span role="alert">{error}</span>
          {!view ? <button onClick={() => setRetry(v => v + 1)}>Retry</button>
            : <button className="secondary" type="button" onClick={() => setError("")}>Dismiss</button>}
        </div>

      )}

    </ProposalPortal>

  );

}



function QuoteComparison({

  quote,

  additional = false,

  detailsOnly = false,

}: {

  quote: PublicProposalQuote;

  additional?: boolean;

  detailsOnly?: boolean;

}) {

  const groups = coverageGroups(quote.lines),

    details = publicCoverageDetails(quote.coverageDetails);

  const terms: [string, string][] = quotePropertyScheduleFacts(details.propertySchedule);

  if (groups.includes("property")) {

    if (quote.blanketLimit != null)

      terms.push(["Property limit", formatUsdDollars(quote.blanketLimit)]);

    if (quote.perOccurrenceDeductible != null)

      terms.push([

        "Per-occurrence deductible",

        formatUsdDollars(quote.perOccurrenceDeductible),

      ]);

  }

  if (groups.includes("liability")) {

    if (quote.glEachOccurrence != null)

      terms.push([

        "Liability each occurrence",

        formatUsdDollars(quote.glEachOccurrence),

      ]);

    if (quote.glGeneralAggregate != null)

      terms.push([

        "Liability aggregate",

        formatUsdDollars(quote.glGeneralAggregate),

      ]);

  }

  for (const group of groups)

    for (const [key, label] of Object.entries(

      COVERAGE_FIELDS[group as CoverageGroup] ?? {},

    )) {

      const value = details.terms[group as CoverageGroup]?.[key];

      if (value) terms.push([label, value]);

    }

  return (

    <div className="proposal-quote-comparison">

      {!detailsOnly && (

        <>

          <p className="proposal-carrier-name">{quote.carrierName}</p>

          <div className="proposal-quote-cost">

            <strong>

              {formatUsdCents(clientChargeTotals([quote]).clientTotalCents)}

            </strong>

            <span>

              {additional

                ? "Additional quoted policy cost"

                : "Quoted policy cost"}

            </span>

          </div>

        </>

      )}

      <dl className="proposal-quote-facts">

        <div>

          <dt>Policy term</dt>

          <dd>

            {displayDate(quote.effectiveDate)} to {displayDate(quote.expirationDate)}

          </dd>

        </div>

        <div>

          <dt>Offer valid through</dt>

          <dd>{displayDate(quote.offerExpiresAt) || "Confirm with your representative"}</dd>

        </div>

        {(detailsOnly ? terms : terms.slice(0, 4)).map(([label, value], i) => (

          <div key={`${label}-${i}`}>

            <dt>{label}</dt>

            <dd>{value}</dd>

          </div>

        ))}

      </dl>

      {!terms.length && (

        <p className="proposal-muted">

          Review the proposal PDF for limits, deductibles and conditions.

          Missing terms are not represented as included.

        </p>

      )}

      {!!quote.clientConditions && (

        <details className="proposal-option-details">

          <summary>Carrier conditions</summary>

          <p>{quote.clientConditions}</p>

        </details>

      )}

    </div>

  );

}

type VerifiedProposal = NonNullable<ClientProposalView['proposal']>;
function displayDate(value?: string | null) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(value + "T00:00:00Z");
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
        timeZone: "UTC",
      });
}

function ProgramContact({ contact }: { contact: NonNullable<VerifiedProposal["program"]>["contact"] }) {
  return (
    <div className="program-contact">
      <span className="proposal-eyebrow">YOUR HOA REPRESENTATIVE</span>
      <strong>{contact.name}</strong>
      <a href={"mailto:" + contact.email}>
        <Icon name="mail" size={16} />
        {contact.email}
      </a>
      <a href={"tel:" + contact.phone}>
        <Icon name="phone" size={16} />
        {contact.phone}
      </a>
    </div>
  );
}

function ProgramHighlights({ items, original }: { items: string[]; original: boolean }) {
  const panel = (
    <div className="program-highlights">
      {!original && <h3>Program highlights</h3>}
      <ul>
        {items.map((item, i) => {
          // Emphasize the standard labels without rewriting the rep's reviewed text.
          const label = item.match(/^(?:Property blanket limit(?= of )|Property deductible:|General liability:|Also included:|Coverage includes(?= ))/)?.[0];
          return (
            <li key={i} className={item.startsWith("Total for the policy term:") ? "program-highlight-total" : undefined}>
              {label ? <><strong>{label}</strong>{item.slice(label.length)}</> : item}
            </li>
          );
        })}
      </ul>
    </div>
  );
  if (!original) return panel;
  return (
    <details className="program-reference">
      <summary>
        <Icon name="file" />
        Original proposal highlights · Before declines
        <Icon name="down" />
      </summary>
      {panel}
    </details>
  );
}

function ProgramReview({
  proposal: p,
  total,
  removals,
  declined,
  busy,
  onToggle,
  onSubmit,
  download,
  requested,
  onBind,
  acknowledged,
}: {
  requested: string[];
  onBind: (id: string) => void;
  acknowledged: boolean;
  proposal: VerifiedProposal;
  total: number;
  removals: string[];
  declined: string[];
  busy: boolean;
  onToggle: (id: string) => void;
  onSubmit: () => void;
  download: () => void;
}) {
  const program = p.program!;
  const quotes = programOrder([...p.quotes, ...p.optionalQuotes]);
  const perPolicy = program.choiceMode === "POLICY_ELECTIONS";
  const choices = perPolicy || program.choiceMode === "BIND_OR_DECLINE";
  const marked = program.removableQuoteIds.length > 0;
  const highlights = p.recommendation && programHighlights(p.recommendation.rationale);
  return (
    <section id="client-proposal-document" className="program-review" tabIndex={-1}>
      <div className="program-heading">
        <div>
          <h2>Your proposed coverage</h2>
          <p>Open a policy to review limits, deductibles and conditions.</p>
        </div>
        <button className="secondary" type="button" disabled={busy} onClick={download}>
          <Icon name="download" size={17} />
          {declined.length ? "Download original proposal PDF" : "Download proposal PDF"}
        </button>
      </div>
      <div className="client-mobile-total" aria-live="polite" aria-atomic="true">
        Total program cost <strong>{formatUsdCents(total)}</strong>
      </div>
      <div id="program-premium" tabIndex={-1}>
        {choices && marked && !acknowledged && (
          <div className="program-instructions">
            <Icon name="info" size={20} />
            <div>
              <strong>Respond to each marked policy.</strong>{" "}
              {perPolicy ? "Declining removes only that policy and its cost. You can change your responses until you sign."
                : "Declining one closes the entire proposal for all signers."} Binding requires a separate signed authorization.
            </div>
          </div>
        )}
        {quotes.map((q) => {
          const removable = program.removableQuoteIds.includes(q.id);
          const pending = removals.includes(q.id);
          const excluded = declined.includes(q.id);
          const responded = requested.includes(q.id) && !pending;
          const symbol = coverageGroups(q.lines).includes("property")
            ? "building"
            : q.lines.includes("D&O")
              ? "people"
              : "shield";
          return (
            <div
              className="program-policy"
              key={q.id}
              id={
                choices && removable
                  ? "policy-response-" + program.removableQuoteIds.indexOf(q.id)
                  : undefined
              }
              tabIndex={choices && removable ? -1 : undefined}
            >
              <details>
                <summary>
                  <span className="portal-symbol">
                    <Icon name={symbol} size={22} />
                  </span>
                  <span className="policy-name">
                    <strong>{coverageName(q)}</strong>
                    <small>{q.carrierName}</small>
                  </span>
                  {excluded ? (
                    <span className="program-excluded">Declined</span>
                  ) : choices && removable && !responded ? (
                    <span className="program-needed">{pending ? "Confirm decline" : "Response needed"}</span>
                  ) : (
                    <span className="program-included">
                      <Icon name="check" size={15} />
                      {choices && removable ? "Requested" : "Included"}
                    </span>
                  )}
                  <strong className={excluded ? "policy-price excluded-price" : "policy-price"}>
                    {formatUsdCents(clientChargeTotals([q]).clientTotalCents)}
                  </strong>
                  <Icon name="down" />
                </summary>
                <div className="proposal-option-body">
                  <QuoteComparison quote={q} detailsOnly />
                </div>
              </details>
              {choices && removable && (
                <fieldset className="program-choices" disabled={busy || acknowledged || !!removals.length}>
                  <legend>
                    {coverageName(q)} · {q.carrierName}
                  </legend>
                  <label>
                    <input
                      type="radio"
                      name={"decision-" + q.id}
                      checked={responded}
                      onChange={() => onBind(q.id)}
                    />
                    Request to bind
                  </label>
                  <label>
                    <input
                      type="radio"
                      name={"decision-" + q.id}
                      checked={pending || excluded}
                      onChange={() => onToggle(q.id)}
                    />
                    Decline
                  </label>
                </fieldset>
              )}
              {choices && pending && (
                <div role="alert" className="program-confirm">
                  <strong>Decline the entire proposal?</strong>
                  <p>
                    This stops signing for everyone. It does not remove just {coverageName(q)}. To change a
                    single line, contact {program.contact.name} instead.
                  </p>
                  <div>
                    <button
                      type="button"
                      className="secondary"
                      disabled={busy}
                      onClick={() => onToggle(q.id)}
                    >
                      Go back
                    </button>
                    <button type="button" disabled={busy} onClick={onSubmit}>
                      Decline entire proposal
                    </button>
                  </div>
                </div>
              )}
              {!choices && removable && (
                <button
                  className="secondary"
                  type="button"
                  aria-pressed={pending}
                  aria-label={
                    (pending ? "Undo removal request for " : "Request removal of ") +
                    q.lines.join(", ") +
                    " with " +
                    q.carrierName
                  }
                  disabled={busy}
                  onClick={() => onToggle(q.id)}
                >
                  {pending ? "Undo request" : "Request removal"}
                </button>
              )}
            </div>
          );
        })}
      </div>
      {!choices && !!removals.length && (
        <div className="program-confirm" role="status">
          <strong>Request a revised proposal</strong>
          <ul>
            {quotes
              .filter((q) => removals.includes(q.id))
              .map((q) => (
                <li key={q.id}>
                  {q.lines.join(", ")} · {q.carrierName}
                </li>
              ))}
          </ul>
          <p>
            Submitting pauses signing for everyone. Your representative will review the request and issue a
            new proposal before anyone signs. This total stays unchanged.
          </p>
          <button type="button" onClick={onSubmit} disabled={busy}>
            Submit removal request
          </button>
        </div>
      )}
      {!!highlights?.length && <ProgramHighlights items={highlights} original={declined.length > 0} />}
      {choices ? (
        <details className="program-reference">
          <summary>
            <Icon name="file" />
            {declined.length ? "Original coverage details" : "Coverage details"}
            <Icon name="down" />
          </summary>
          {declined.length > 0 && <p>As originally quoted. Your request excludes {quotes.filter(q=>declined.includes(q.id)).map(coverageName).join(', ')}.</p>}
          {programSections(quotes).map((section) => (
            <div className="program-terms" key={section.heading}>
              <h3>{section.heading}</h3>
              {section.tables.map((table, i) => (
                <div key={i}>
                  {table.heading && <h4>{table.heading}</h4>}
                  <dl>
                    {table.rows.map(([label, value], j) => (
                      <div key={j}>
                        <dt>{label}</dt>
                        <dd>{value}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              ))}
            </div>
          ))}
          <p>Contact your representative for any terms or prices that are missing.</p>
        </details>
      ) : (
        <details className="program-reference">
          <summary>
            <Icon name="file" />
            Coverage details
            <Icon name="down" />
          </summary>
          <dl>
            {programCoverage(quotes).map(([name, info]) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd>{info}</dd>
              </div>
            ))}
          </dl>
          <p>Contact your representative for any terms or prices that are missing.</p>
        </details>
      )}
      {!!program.marketing.length && (
        <details className="program-reference">
          <summary>
            <Icon name="building" />
            Alternative Marketing · {program.marketing.length} other{" "}
            {program.marketing.length === 1 ? "quote" : "quotes"}
            <Icon name="down" />
          </summary>
          <p>For reference only. These quotes are outside your program and total.</p>
          <dl>
            {program.marketing.map((m, i) => (
              <div key={i}>
                <dt>
                  {m.carrier} · {m.price}
                </dt>
                <dd>
                  {m.coverage} · {m.highlights}
                </dd>
              </div>
            ))}
          </dl>
        </details>
      )}
      {!!p.declines?.length && (
        <details className="program-reference">
          <summary>
            <Icon name="file" />
            Carriers that declined to quote
            <Icon name="down" />
          </summary>
          {p.declines.map((d, i) => (
            <p key={i}>
              {d.carrier} · {d.reason}
            </p>
          ))}
        </details>
      )}
    </section>
  );
}
