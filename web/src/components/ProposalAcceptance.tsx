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

import { useEffect, useRef, useState } from "react";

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

import "./ProposalAcceptance.css";



export function ProposalAcceptance({

  request = proposalClientRequest,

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

    if (next.proposal) {

      const p = next.proposal;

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

      setSent(true);

      setNotice("A verification code was sent to your designated email.");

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
        ...(p?.program?.choiceMode&&intent==='ACKNOWLEDGMENT'?{requestedQuoteIds:bindRequests}:{}),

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

      setNotice(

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

  const p = view?.proposal,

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
      setNotice('Your carrier application is signed and saved separately.');
    });
  }

  const selectedQuotes=p&&decision?selectedProposalQuotes(p,decision):[];
  const chosenQuotes=p?.program?programOrder(selectedQuotes):selectedQuotes;
  const lineDecisions=p?.program?.choiceMode==='BIND_OR_DECLINE';
  const missingMarks=lineDecisions&&!ack?p!.program!.removableQuoteIds.filter(id=>!bindRequests.includes(id)):[];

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

  const requirements = [
    ...(lineDecisions&&!ack&&p!.program!.removableQuoteIds.length?[{label:'Review each marked premium line',done:missingMarks.length===0,href:'#program-premium'}]:[]),

    ...((p?.alternatives?.length??0)>1 ? [{label:'Select one coverage option',done:!!decision?.packageId,href:'#client-proposal-document'}] : []),



    {

      label: "Enter your full name and title / role",

      done: signerMatches && !!name.trim() && !!title.trim(),

      href: "#client-signer",

    },

    {

      label: "Confirm authority to act for the association",

      done: authority,

      href: "#client-signer",

    },

    {

      label: "Consent to electronic records and signatures",

      done: consent,

      href: "#client-consent-agree",

    },

    {

      label: "Type or draw a valid signature",

      done: signatureReady,

      href: "#client-signature",

    },

    {

      label: "Adopt your signature for this step",

      done: adoptSignature && signatureReady,

      href: "#client-signature",

    },

  ];

  const incomplete = requirements.filter((r) => !r.done);

  const signatureBlocked = busy || removals.length>0 || needsStatusRefresh || (!!ack && pending);
  useEffect(() => {
    if (!focusNext.current || !ack || busy || needsStatusRefresh) return;
    focusNext.current = false;
    signingHeading.current?.focus({ preventScroll: true });
    signingHeading.current?.scrollIntoView?.({ block: "start" });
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
      {record.intent === "ACKNOWLEDGMENT" ? "Download signed acknowledgment" : "Download signed authorization"}
    </button>
      </div>
    ))}
    {electronicForms.map(form=>form.recordId&&<div className="proposal-signed" key={form.quoteId}>
      <strong>Carrier application signed · {applicationName(form.quoteId)}</strong>
      <small>{form.signedAt&&new Date(form.signedAt).toLocaleString()}</small>
      {delivery[form.recordId]&&<small>{delivery[form.recordId]==='preview'?'Local email preview · Separate PDF attached · No email sent':
        delivery[form.recordId]==='accepted'?'Signed PDF sent to '+view.maskedEmail:'Email delivery unconfirmed. Download your signed PDF here.'}</small>}
      <button className="secondary" disabled={busy} onClick={()=>void download(form.recordId,form.quoteId)}>Download signed carrier application</button>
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

  if (!token)
    return (

      <div className="hoa-proposal-client">

        <h1>Open your private proposal link</h1>

        <p>

          Contact your representative if you need a new link or a paper copy.

        </p>

      </div>

    );

  return (

    <div className="hoa-proposal-client">

      <header>

        <span className="proposal-eyebrow">

          HOA INSURANCE AGENCY · CLIENT REVIEW

        </span>

        <h1>{p?.accountName ?? "Your insurance proposal"}</h1>

        <p>

          {view?.reference ?? "Secure proposal review"}

          {p ? ` · Version ${p.version}` : ""}

        </p>

      </header>

      {withdrawn ? (

        <section>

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

          {!p?.program?.declined&&!p?.program?.requestedRemovals&&<nav className={hasCarrierStep?"proposal-progress has-carrier-step":"proposal-progress"} aria-label="Proposal progress">

            <span

              aria-current={!view?.verified ? "step" : undefined}

              className={!view?.verified ? "current" : "complete"}

            >

              1 · Verify email

            </span>

            <span

              aria-current={view?.verified && !ack ? "step" : undefined}

              className={

                view?.verified && !ack ? "current" : ack ? "complete" : ""

              }

            >

              2 · Review &amp; acknowledge

            </span>

            <span

              aria-current={ack && !authorization ? "step" : undefined}

              className={authorization ? "complete" : ack ? "current" : ""}

            >

              3 · Authorize request{authorization ? " · Recorded" : ""}

            </span>
            {hasCarrierStep&&<span aria-current={nextForm?'step':undefined} className={nextForm?'current':authorization?'complete':''}>4 · Carrier application</span>}
            <span aria-current={authorization&&!nextForm ? "step" : undefined} className={authorization&&!nextForm ? "current" : ""}>{hasCarrierStep?'5':'4'} · Done</span>
          </nav>}

          {!view?.verified ? (

            <section className="proposal-verify">

              <h2>Verify your email</h2>

              <p>

                {view

                  ? `We’ll send a one-time code to ${view.maskedEmail}.`

                  : "Loading your private proposal…"}

              </p>

              <p className="proposal-muted">

                Email verification does not sign a document or authorize

                binding.

              </p>

              <button disabled={busy || !view} onClick={() => void send()}>

                {sent ? "Send another code" : "Send verification code"}

              </button>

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

                </form>

              )}

            </section>

          ) : (

            p &&

            decision && (

              p.program?.declined ? (
                <main className="program-hold" role="status">
                  <span className="proposal-eyebrow">SIGNING CLOSED</span>
                  <h2>This proposal was declined</h2>
                  <p>The entire proposal is closed for all signers. No binding request will be made on this version.</p>
                  <ProgramContact contact={p.program.contact}/>
                  {signedCopies}
                </main>
              ) : p.program?.requestedRemovals ? (
                <main className="program-hold" role="status">
                  <span className="proposal-eyebrow">REQUEST RECEIVED</span>
                  <h2>Signing is paused for this proposal</h2>
                  <p>Removal requested for {p.program.requestedRemovals.join(', ')}. No coverage or price has changed.</p>
                  <p>Everyone must wait for a revised proposal and new signing links from {p.program.contact.name}.</p>
                  <ProgramContact contact={p.program.contact}/>
                  {signedCopies}
                </main>
              ) : authorization&&nextForm ? (
                <main className="carrier-sign-step">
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
                </main>
              ) : authorization ? (
                <main className="proposal-completion">
                  <div className="proposal-milestone">
                    <div className="proposal-seal" aria-hidden="true">✓</div>
                    <div>
                      <span>{paperForms.length ? "Separate paper form required" : electronicForms.length?"Step 5 of 5 · Signing complete":"Step 4 of 4 · Signing complete" }</span>
                      <h2 tabIndex={-1} ref={signingHeading}>{paperForms.length ? "Proposal signed. Check your carrier forms." : electronicForms.length?"Your documents are signed":"Both signatures recorded"}</h2>
                      <p>Thank you, {p.signerName}. {electronicForms.length?'Your signed proposal, authorization and carrier documents are available separately below.':'You’ve acknowledged the proposal and authorized a request to bind.'}</p>
                    </div>
                    <div className="proposal-milestone-total">
                      <span>{p.program?'Total program cost':'Selected policy cost'}</span><strong>{formatUsdCents(total)}</strong>
                    </div>
                  </div>
                  <div className="proposal-receipt">
                    <div>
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
                        <button className="secondary" disabled={busy} onClick={() => void download()}>Download proposal PDF</button>
                        {consentTerms}
                      </section>
                      <section>
                        <h2>What happens next</h2>
                        <p><strong>{p.authorizedToRequestBinding
                          ? "All required authorizations received."
                          : p.choicesDiffer
                            ? "Coverage selections differ. Please contact your representative before proceeding."
                            : "Your authorization is recorded. Other signer decisions or review items remain."}</strong></p>
                        <p>Coverage requires carrier confirmation. Your representative will coordinate the request once {p.program?'all required signatures are in.':'all required signatures and decisions agree.'}</p>
                        <p className="proposal-muted">Separate broker-fee disclosures, if required, remain separate documents.</p>
                        {refresh}
                      </section>
                    </div>
                    <section aria-label="Your review summary">
                      <span className="proposal-eyebrow">{p.program?'Your program':'Your selection'}</span>
                      <h2>{p.program?'Coverage summary':p.alternatives?.find(a=>a.id===decision.packageId)?.name ?? p.packageName}</h2>
                      {chosenQuotes.map(q=><div className="proposal-receipt-line" key={q.id}>
                        <div><strong>{q.lines.join(', ')}</strong><br/>{q.carrierName}</div>
                        <strong>{formatUsdCents(clientChargeTotals([q]).clientTotalCents)}</strong>
                      </div>)}
                      <p>Requested effective time<br/><strong>{formatProposalEffectiveTime(p.requestedEffectiveAt,p.requestedTimezone)}</strong></p>
                      {decisionList}
                    </section>
                  </div>
                </main>
              ) : <div className="proposal-review-layout">
                <main>

                  <ReviewContainer className={authorizing ? "proposal-recorded-choices" : undefined}>
                    {authorizing && <summary>{p.program?'Review your acknowledged program':'Review signed choices & original proposal'}</summary>}
                    {p.program ? <>
                      <ProgramReview proposal={p} removals={removals}
                      requested={ack?p.program.removableQuoteIds:bindRequests} acknowledged={!!ack}
                      onBind={id=>{setRemovals([]);setBindRequests(ids=>ids.includes(id)?ids:[...ids,id]);}} busy={busy||needsStatusRefresh}
                      download={()=>void download()} onToggle={id=>setRemovals(ids=>ids.includes(id)?ids.filter(v=>v!==id):lineDecisions?[id]:[...ids,id])}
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

              <section id="client-signing" hidden={removals.length>0}>

                    {authorizing ? (
                      <div className="proposal-milestone">
                        <div>
                          <span>{hasCarrierStep?"Step 3 of 5 · Authorization":"Step 3 of 4 · Final signature"}</span>
                          <h2 tabIndex={-1} ref={signingHeading}>Separate binding authorization</h2>
                          <p>{hasCarrierStep?"After authorization, you’ll review and sign the carrier application separately.":"Acknowledgment signed · One signature left"}</p>
                        </div>
                        <div className="proposal-milestone-total">
                          <span>Request to bind</span><strong>{formatUsdCents(total)}</strong>
                          <small>{formatProposalEffectiveTime(p.requestedEffectiveAt,p.requestedTimezone)}</small>
                        </div>
                      </div>
                    ) : <h2 tabIndex={-1} ref={signingHeading}>
                      {ack && pending ? "Your representative needs to follow up" : "Proposal acknowledgment"}
                    </h2>}
                    {signedCopies}
                    {authorizing && p.program && <p className="proposal-muted">Need a change? Review your acknowledged program above before authorizing.</p>}
                    {authorizing && <p className="proposal-next-step">
                      <strong>Sign again to authorize the request</strong>
                      Check the cost and effective time, then sign below. Coverage still requires carrier confirmation.
                    </p>}
                {!ack && <p className="proposal-next-step">
                  <strong>{p.program?'Review your program':'Review your choices'}{decision.packageId ? ' · ' + formatUsdCents(total) : ''}</strong>
                  {!p.program && decision.elections.length > 0 && "Your signature includes the declines and no-change selections shown above. "}
                  {pending ? "Your representative will follow up before you can authorize a binding request." : "You’ll sign separately to authorize a binding request."}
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

                      <fieldset disabled={signatureBlocked}>

                        <legend className="proposal-required-note">

                          Required to sign{" "}

                          {ack

                            ? "the separate binding authorization"

                            : "your acknowledgment"}

                        </legend>

                        <div className="proposal-signing-grid">

                          <div>

                            <div

                              className="proposal-signer-fields"

                              id="client-signer"

                            >

                              <label>

                                Your full name

                                <input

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

                                  value={title}

                                  maxLength={160}

                                  onChange={(e) => setTitle(e.target.value)}

                                />

                              </label>

                            </div>

                            <label className="proposal-check">

                              <input

                                type="checkbox"

                                checked={authority}

                                onChange={(e) => setAuthority(e.target.checked)}

                              />

                              I am authorized to act for this association.

                            </label>





                      <label className="proposal-check" id="client-consent-agree">
                        <input
                          type="checkbox"
                          checked={consent}

                                onChange={(e) => setConsent(e.target.checked)}

                              />

                        I consent to electronic records and signatures as described above and can keep a copy of the proposal.

                            </label>

                          </div>

                          <div id="client-signature">

                            <ProposalSignatureInput

                              key={`${ack?.id ?? "acknowledgment"}:${signatureReset}`}

                              disabled={signatureBlocked}

                              onChange={(value) => {

                                setSignature(value);

                                setAdoptSignature(false);

                              }}

                            />

                            <label className="proposal-check">

                              <input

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

                            {incomplete.length

                              ? `${incomplete.length} required ${incomplete.length === 1 ? "item remains" : "items remain"}. ${incomplete[0].label}.`

                              : "All signing requirements complete. Review the statement above before signing."}

                          </p>

                          <button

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

                </main>

                <aside aria-label="Your review summary">

                  <section>

                    <span className="proposal-eyebrow">

                      {p.program?'TOTAL PROGRAM COST':'YOUR DECISION SUMMARY'}

                    </span>

                    <h2>{decision.packageId?formatUsdCents(total):'Choose an option'}</h2>

                    <p>{p.program?'Includes all listed policies and fees':'Selected quoted policy cost'}</p>

                    {p.program?<dl className="proposal-cost-breakdown">
                      {chosenQuotes.map(quote=><div key={quote.id}><dt>{quote.lines.join(', ')}</dt><dd>{formatUsdCents(clientChargeTotals([quote]).clientTotalCents)}</dd></div>)}
                    </dl>:<dl className="proposal-cost-breakdown">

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
                    {!!removals.length&&<p className="proposal-notice">{lineDecisions?'Review the decline before proceeding.':needsStatusRefresh?'Check your removal request before continuing.':'Submit your removal request or undo it before signing.'}</p>}
                    {!authorization && !removals.length && (

                      <div className="proposal-checklist">

                        <h3>

                          {ack

                            ? "Before authorization"

                            : "Before acknowledgment"}

                        </h3>

                        <p className="proposal-muted">

                          {needsStatusRefresh

                            ? "Refresh signing status before continuing."

                            : ack && pending

                              ? "Representative follow-up required before authorization."

                              : `${requirements.length - incomplete.length} of ${requirements.length} signing requirements complete`}

                        </p>

                    {!(ack && pending) && (<ul>

                          {requirements.map((r) => (

                            <li

                              key={r.label}

                              className={r.done ? "complete" : ""}

                            >

                              <span aria-hidden="true">

                                {r.done ? "✓" : "○"}

                              </span>

                              <a href={r.href}>

                                {r.label}

                                <span className="proposal-sr-only">

                                  {r.done ? " — complete" : " — required"}

                                </span>

                              </a>

                            </li>

                          ))}

                        </ul>)}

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

                    <dl>

                      <dt>Requested effective time</dt>

                      <dd>

                        {formatProposalEffectiveTime(p.requestedEffectiveAt,p.requestedTimezone)}

                      </dd>

                      <dt>Required signers</dt>

                      <dd>{p.requiredSigners}</dd>

                    </dl>

                    <p className="proposal-notice">

                      Signing does not establish coverage. Your representative

                      must coordinate the request and obtain carrier

                      confirmation.

                    </p>

                    {authorization && (

                      <p>

                        {p.authorizedToRequestBinding

                          ? "All required authorizations received."

                          : p.choicesDiffer
                            ? "Coverage selections differ. Please contact your representative before proceeding."
                            : "Your authorization is recorded. Other signer decisions or review items remain."}

                      </p>

                    )}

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

                </aside>

              </div>

            )

          )}

        </>

      )}

      {notice && (

        <p className="proposal-notice" role="status">

          {notice}

        </p>

      )}

      {error && (

        <p className="proposal-error" role="alert">

          {error}

          {!view && (

            <button onClick={() => setRetry((v) => v + 1)}>Retry</button>

          )}

        </p>

      )}

    </div>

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

            {quote.effectiveDate} to {quote.expirationDate}

          </dd>

        </div>

        <div>

          <dt>Offer valid through</dt>

          <dd>{quote.offerExpiresAt || "Confirm with your representative"}</dd>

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
function ProgramContact({contact}:{contact:NonNullable<VerifiedProposal['program']>['contact']}){
  return <p className="program-contact">Questions? Contact {contact.name} · <a href={'mailto:'+contact.email}>{contact.email}</a> · <a href={'tel:'+contact.phone}>{contact.phone}</a></p>;
}
function ProgramReview({proposal:p,removals,busy,onToggle,onSubmit,download,requested,onBind,acknowledged}:{
  requested:string[];onBind:(id:string)=>void;acknowledged:boolean;
  proposal:VerifiedProposal; removals:string[]; busy:boolean; onToggle:(id:string)=>void; onSubmit:()=>void;download:()=>void;
}){
  const program=p.program!;
  const quotes=programOrder([...p.quotes,...p.optionalQuotes]);
  const choices=program.choiceMode==='BIND_OR_DECLINE';
  const marked=program.removableQuoteIds.length>0;
  return <section id="client-proposal-document" className="program-review">
    <div className="proposal-section-heading">
      <div><span className="proposal-eyebrow">PROGRAM OVERVIEW</span><h2>Your proposed coverage</h2></div>
      <button className="secondary" type="button" disabled={busy} onClick={download}>Download proposal PDF</button>
    </div>
    {p.recommendation&&<ul className="client-program-points">{programHighlights(p.recommendation.rationale).map((item,i)=><li key={i}>{item}</li>)}</ul>}
    <h3 id="program-premium">Premium and binding</h3>
    <p className="proposal-muted">{choices&&marked?'Choose one response on each marked line. Declining any line closes the entire proposal for all signers. Request to bind still requires a separate signed authorization.':'Open a coverage line for limits and conditions. All listed coverage is included.'}</p>
    {quotes.map(q=>{
      const removable=program.removableQuoteIds.includes(q.id);
      const pending=removals.includes(q.id);
      return <div className={'program-policy'+(pending?' is-requested':'')} key={q.id}>
        <details>
          <summary><span><strong>{coverageName(q)}</strong><small>{q.carrierName}</small></span>
            <strong>{formatUsdCents(clientChargeTotals([q]).clientTotalCents)}</strong></summary>
          <div className="proposal-option-body"><QuoteComparison quote={q} detailsOnly /></div>
        </details>
        {choices&&removable&&<fieldset className="program-choices" disabled={busy||acknowledged||!!removals.length}>
          <legend>{coverageName(q)} · {q.carrierName}</legend>
          <label><input type="radio" name={'decision-'+q.id} checked={requested.includes(q.id)&&!pending}
            onChange={()=>onBind(q.id)}/>Request to bind</label>
          <label><input type="radio" name={'decision-'+q.id} checked={pending}
            onChange={()=>onToggle(q.id)}/>Decline</label>
        </fieldset>}
        {choices&&!removable&&<span className="program-included">Included</span>}
        {choices&&pending&&<div role="alert" className="program-confirm">
          <strong>Decline the entire proposal?</strong>
          <p>This stops signing for everyone. It does not remove just {coverageName(q)}. To change a single line, contact {program.contact.name} instead.</p>
          <div><button type="button" className="secondary" disabled={busy} onClick={()=>onToggle(q.id)}>Go back</button>
          <button type="button" disabled={busy} onClick={onSubmit}>Decline entire proposal</button></div>
        </div>}
        {!choices&&removable&&<button className="secondary" type="button" aria-pressed={pending}
          aria-label={(pending?'Undo removal request for ':'Request removal of ')+q.lines.join(', ')+' with '+q.carrierName}
          disabled={busy} onClick={()=>onToggle(q.id)}>{pending?'Undo request':'Request removal'}</button>}
      </div>;
    })}
    {!choices&&!!removals.length&&<div className="program-confirm" role="status">
      <strong>Request a revised proposal</strong>
      <ul>{quotes.filter(q=>removals.includes(q.id)).map(q=><li key={q.id}>{q.lines.join(', ')} · {q.carrierName}</li>)}</ul>
      <p>Submitting pauses signing for everyone. Your representative will review the request and issue a new proposal before anyone signs. This total stays unchanged.</p>
      <button type="button" onClick={onSubmit} disabled={busy}>Submit removal request</button>
    </div>}
    <ProgramContact contact={program.contact}/>
    {choices?<details className="program-reference">
      <summary>Coverage details</summary>
      {programSections(quotes).map(section=><section key={section.heading}>
        <h3>{section.heading}</h3>
        {section.tables.map((table,i)=><div key={i}>
          {table.heading&&<h4>{table.heading}</h4>}
          <dl>{table.rows.map(([label,value],j)=><div key={j}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        </div>)}
      </section>)}
      <p>Contact your representative for any terms or prices that are missing.</p>
    </details>:<details className="program-reference">
      <summary>Coverage details</summary>
      <dl>{programCoverage(quotes).map(([name,info])=><div key={name}><dt>{name}</dt><dd>{info}</dd></div>)}</dl>
      <p>Contact your representative for any terms or prices that are missing.</p>
    </details>}
    {!!program.marketing.length&&<details className="program-reference">
      <summary>Alternative Marketing · {program.marketing.length} other {program.marketing.length===1?'quote':'quotes'}</summary>
      <p>For reference only. These quotes are outside your program and total.</p>
      <dl>{program.marketing.map((m,i)=><div key={i}><dt>{m.carrier} · {m.price}</dt><dd>{m.coverage} · {m.highlights}</dd></div>)}</dl>
    </details>}
    {!!p.declines?.length&&<details className="program-reference"><summary>Carriers that declined to quote</summary>
      {p.declines.map((d,i)=><p key={i}>{d.carrier} · {d.reason}</p>)}</details>}
  </section>;
}
