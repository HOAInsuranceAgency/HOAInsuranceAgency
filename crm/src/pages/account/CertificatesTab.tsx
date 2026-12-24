import { listAllPages } from "../../../../shared/pagination";
import { Textarea } from "../../components/ui/Textarea";
import { Table } from "../../components/ui/Table";
import { Input } from "../../components/ui/Input";
import { Button } from "../../components/ui/Button";
import { finalPolicyNumber } from "../../../../shared/certificatePolicy";
import { needsCertificatePolicies } from "../../../../shared/certificateReservation";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import RecordTabStatus from "../../components/RecordTabStatus";
import AiFilledList from "../../components/AiFilledList";
import FilePreviewModal from "../../components/FilePreview";
import BusinessDraftButton from "../../components/BusinessDraftButton";
import { client, fmtDate, friendlyError, type Account, type Certificate, type UserProfile } from "../../lib/client";
import {
  attachCertificate, draftFrom, loadInsurers, policiesFor,
  recordCertificate, resumeCertificate, reviewCertificate, ReviewExpired, type CertificateReservation, type CertificateReview,
} from "../../lib/certificateIssuance";
import { acord25CoverageRows } from "../../lib/acord25Coverage";
import { downloadFile } from "../../lib/storage";
import { useSort, SortTh } from "../../lib/useSort";
import { isAuthorizationError } from "../../../../shared/authorizationError";
import { useAsyncResource } from "../../lib/useAsyncResource";
import { useLiveUpdateBlock } from "../../lib/useLiveUpdates";
import { useFormState } from "../../lib/useFormState";
import "./CertificatesTab.css";

const PdfPreview = lazy(() => import("../../components/PdfPreview"));

interface Props {
  account: Account;
  sourceCommunicationId?: string;
  profile: UserProfile;
}

export function CertificatesTab(props: Props) {
  return <CertificatesTabContent key={JSON.stringify([props.account.id, props.profile.id, props.sourceCommunicationId])} {...props} />;
}

type Editor = { replaces?: Certificate; resume?: Certificate; reused?: Certificate; reservation?: CertificateReservation };
const settings = <a href="/settings?tab=signature" target="_blank" rel="noopener noreferrer">My signature ↗</a>;

function CertificatesTabContent({ account, profile, sourceCommunicationId }: Props) {
  const readOptions = { clearDataOnError: isAuthorizationError, live: true };
  const history = useAsyncResource(
    () => listAllPages(nextToken => client.models.Certificate.list({ filter: { accountId: { eq: account.id } }, nextToken })),
    [account.id], { ...readOptions, initialData: [] as Certificate[], errorMessage: "Failed to load certificates" }
  );
  const policies = useAsyncResource(() => policiesFor(account.id), [account.id], {
    ...readOptions, initialData: [], errorMessage: "Failed to load policies",
  });
  const insurers = useAsyncResource(loadInsurers, [], {
    ...readOptions, initialData: [], errorMessage: "Failed to load carriers",
  });
  const sources = [
    { label: "certificates", resource: history }, { label: "policies", resource: policies }, { label: "carriers", resource: insurers },
  ];
  const ready = sources.every(({ resource: r }) => r.loaded && !r.loading && !r.error && !r.refreshError);
  const certs = history.data;
  const unfinished = certs.filter(c => !c.s3Key);
  const [editor, setEditor] = useState<Editor | null>(sourceCommunicationId ? {} : null);
  const { form, setF, reset, dirty } = useFormState(draftFrom());
  const [review, setReview] = useState<(CertificateReview & { url: string }) | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [preview, setPreview] = useState<Certificate | null>(null);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [busy, setBusy] = useState("");
  const running = useRef(false);
  const workspace = useRef<HTMLDivElement>(null);
  useLiveUpdateBlock(!!editor && (dirty || !!review || !!editor.reservation), "edit");
  useLiveUpdateBlock(!!busy, "write");
  useEffect(() => () => { if (review) URL.revokeObjectURL(review.url); }, [review]);
  useEffect(() => {
    if (editor) workspace.current?.scrollIntoView?.({ block: "nearest" });
  }, [editor, review]);

  function start(next: Editor | null) {
    if (running.current) return;
    if (!next && editor?.reservation) void history.refetch();
    setEditor(next);
    setReview(null);
    setConfirmed(false);
    setError("");
    setSuccess("");
    reset(draftFrom(next?.resume ?? next?.replaces ?? next?.reused));
  }

  function back() {
    setReview(null);
    setConfirmed(false);
    setError("");
  }

  async function run(action: string, job: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setBusy(action);
    setError("");
    setSuccess("");
    try {
      await job();
    } catch (err) {
      if (err instanceof ReviewExpired) {
        back();
        await Promise.all([policies.refetch(), insurers.refetch()]);
      }
      setError(friendlyError(err, "Could not complete this step. Your entries are still here."));
    } finally {
      setBusy("");
      running.current = false;
    }
  }

  function remember(record: Certificate) {
    history.setData(records => [record, ...records.filter(c => c.id !== record.id)]);
  }

  function complete(record: Certificate) {
    remember(record);
    setSuccess(`${record.certificateNumber} · PDF saved for ${record.holderName}. Ready to download or prepare an email.`);
  }

  function resume(record: Certificate) {
    void run("Checking upload", async () => {
      const result = await resumeCertificate(record, profile.userId);
      if (result.complete) return complete(result.complete);
      reset(draftFrom(result.unfinished));
      setEditor({ resume: result.unfinished });
    });
  }

  const selected = form.selectedPolicies.map(id => policies.data.find(p => p.id === id));
  const missing = form.selectedPolicies.filter((_, i) => !selected[i]);
  const needsNumber = selected.some(p => p && !finalPolicyNumber(p));
  const requirements = [
    !form.holderName.trim() && "Enter a certificate holder",
    editor?.replaces && !form.reason.trim() && "Add a replacement reason",
    !selected.length && "Select a policy",
    ready && missing.length > 0 && "Remove unavailable policies",
    selected.some(p => p?.status === "CANCELLED") && "Remove cancelled policies",
    needsNumber && "Confirm pending numbers in policy handoff",
  ].filter(Boolean);
  let coverageError = "";
  try {
    acord25CoverageRows(selected.filter((p): p is NonNullable<typeof p> => !!p));
  } catch (err) {
    coverageError = friendlyError(err, "Check the selected policies.");
  }
  function prepare() {
    if (!editor || !ready || requirements.length || coverageError) return;
    void run("Preparing PDF", async () => {
      const copy = await reviewCertificate(account.id, profile, form);
      const url = URL.createObjectURL(new Blob([copy.bytes as BlobPart], { type: "application/pdf" }));
      setReview({ ...copy, url });
      setConfirmed(false);
    });
  }

  function issue() {
    if (!editor || !confirmed || !review || !ready) return;
    void run("Issuing", async () => {
      const { record, bytes } = await recordCertificate(account.id, profile, form, review, {
        ...editor, sourceCommunicationId,
        onReserved: reservation => setEditor({ ...editor, reservation }),
      });
      remember(record);
      setEditor(null);
      setReview(null);
      setConfirmed(false);
      reset(draftFrom());
      try {
        complete(await attachCertificate(record, bytes));
      } catch (err) {
        throw new Error(`${record.certificateNumber} is reserved. Choose Resume in history to finish without a new number. ${friendlyError(err, "Check the connection and try again.")}`);
      }
    });
  }

  async function downloadPdf(cert: Certificate) {
    if (!cert.s3Key) return;
    setError("");
    try {
      await downloadFile(cert.s3Key, { filename: cert.certificateNumber ? `Certificate ${cert.certificateNumber}.pdf` : undefined });
    } catch (err) {
      setError(`Could not download the certificate. ${friendlyError(err, "Try again.")}`);
    }
  }

  const { sorted, sortKey, dir, toggle } = useSort(
    certs,
    {
      number: (c) => c.certificateNumber,
      holder: (c) => c.holderName,
      form: (c) => c.formType ?? "ACORD_25",
      issued: (c) => c.issuedAt,
      by: (c) => c.issuedBy,
    },
    "issued",
    "desc"
  );
  const selectForReservation = needsCertificatePolicies(editor?.resume);
  const locked = !!busy || (!!editor?.resume && !selectForReservation);
  const active = account.stage === "CLIENT";
  const title = editor?.resume ? `Finish ${editor.resume.certificateNumber}` :
    editor?.replaces ? `Replace ${editor.replaces.certificateNumber}` : "New certificate";
  const notice = error && <p role="alert" className="coi-error">{error}</p>;

  return (
    <div className="card coi">
      <div className="coi-heading">
        <div><h2>Certificates of Insurance</h2><span className="muted small">ACORD 25 · {account.name}</span></div>
        {active && !editor && <Button variant="primary" disabled={!!busy} onClick={() => start({})}>+ New certificate</Button>}
      </div>
      {!editor && ready && <RecordTabStatus label="Certificate work summary" metrics={[
        { label: "PDFs on file", value: certs.length - unfinished.length },
        { label: "Unfinished", value: unfinished.length, attention: true },
        { label: "Recorded policies", value: policies.data.length },
      ]}>{!active ? "Certificates can be issued after this lead becomes a client." :
        unfinished.length ? "Resume unfinished records in history to keep their reserved numbers." :
        policies.data.length ? "Start a new certificate or reuse a previous holder. Review the signed PDF before issuing." :
        "Add a policy on the Policies tab before preparing a certificate."}</RecordTabStatus>}
      {sources.map(({ resource: r, label }) => (r.error || r.refreshError) && <p key={label} className="coi-error" role="alert">
        {r.error || r.refreshError} <Button variant="secondary" disabled={r.loading || !!busy} onClick={() => void r.refetch()}>Retry {label}</Button>
      </p>)}
      {active && <>
        {editor && <div className="coi-editor" ref={workspace}>
          <div className="coi-heading">
            <div><span className="coi-step">{review ? "2 / 2  ·  Review & issue" : "1 / 2  ·  Certificate details"}</span>
              <h3>{title}</h3></div>
            <Button variant="link" disabled={!!busy} onClick={() => start(null)}>Cancel</Button>
          </div>
          {!review ? <>
            {editor.reused && <p className="coi-info">Copied from {editor.reused.certificateNumber}. Check the policies for the new certificate.</p>}
            {editor.resume && <p className="coi-info">{selectForReservation
              ? "Choose the policies for this reserved number. The holder stays unchanged. Issuing locks your selection."
              : "No PDF was attached. Review the details again to finish this reserved number."}</p>}
            <fieldset className="coi-grid" disabled={locked}>
              <section>
                <h4>Holder details</h4>
                <label className="field">Certificate holder <span className="coi-required">*</span>
                  <Input required disabled={!!editor.resume} value={form.holderName} onChange={e => setF("holderName", e.target.value)} />
                </label>
                <label className="field">Holder address
                  <Input disabled={!!editor.resume} value={form.holderAddress} onChange={e => setF("holderAddress", e.target.value)} />
                </label>
                <label className="field">Description of operations
                  <Textarea rows={2} disabled={!!editor.resume} value={form.description} onChange={e => setF("description", e.target.value)} />
                </label>
                {editor.replaces && <label className="field">Replacement reason <span className="coi-required">*</span>
                  <Input required value={form.reason} onChange={e => setF("reason", e.target.value)} />
                  <small>Internal only. The original PDF stays in history.</small>
                </label>}
              </section>
              <section>
                <h4>Policies on certificate <span className="coi-required">*</span> <span className="coi-count">{selected.length} selected</span></h4>
                {!policies.loaded ? <p>Loading policies…</p> : policies.error ? <p>Retry policies above.</p> :
                  policies.data.length === 0 ? <p>No policies on this account.</p> :
                  policies.data.map(p => {
                    const lines = p.lines?.filter(Boolean).join(", ") || "Policy";
                    const issuer = p.issuingCompanyName || insurers.data.find(c => c.id === p.carrierId)?.name;
                    const number = finalPolicyNumber(p);
                    const cancelled = p.status === "CANCELLED";
                    const checked = form.selectedPolicies.includes(p.id);
                    return <label className={`coi-policy${checked ? " selected" : ""}`} key={p.id}>
                      <Input type="checkbox" checked={checked} disabled={(!number || cancelled) && !checked}
                        aria-label={`${number || "Number pending"} — ${lines}`}
                        onChange={() => setF("selectedPolicies", ids => checked ? ids.filter(id => id !== p.id) : [...ids, p.id])} />
                      <span><strong>{lines}</strong><small>{issuer || "Check issuing company"}</small></span>
                      <span>{number || "Number pending"}<small>{cancelled ? "Cancelled" : !number ? "Confirm in policy handoff" :
                        [p.effectiveDate, p.expirationDate].filter(Boolean).map(d => fmtDate(d!)).join(" – ")}</small></span>
                    </label>;
                  })}
                {ready && missing.map(id => <Button key={id} variant="link" onClick={() =>
                  setF("selectedPolicies", ids => ids.filter(value => value !== id))}>Remove unavailable policy</Button>)}
                {coverageError && <p className="coi-error" role="alert">{coverageError}</p>}
              </section>
            </fieldset>
            <div className="coi-signature"><span>Issuing as <strong>{profile.firstName} {profile.lastName}</strong></span>
              {settings}<span>Signature setup opens separately. Your entries stay here.</span></div>
            {notice}
            <div className="coi-actions">
              <span aria-live="polite">{!ready ? "Waiting for current records" : requirements.join(" · ") ||
                (editor.reservation ? `Review again to continue with ${editor.reservation.certificateNumber}.` :
                  editor.resume ? "Review to finish using the existing number." : "Review the signed PDF before a number is reserved.")}</span>
              <Button variant="primary" disabled={!!busy || !ready || !!requirements.length || !!coverageError} onClick={prepare}>
                {busy ? `${busy}…` : "Review signed PDF"}
              </Button>
            </div>
          </> : <div className="coi-review">
            <div className="coi-document"><Suspense fallback={<p>Opening PDF…</p>}>
              <PdfPreview url={review.url} title="Certificate review copy" />
            </Suspense></div>
            <section>
              <span className="coi-step">Review copy · Not issued</span>
              <h3>{form.holderName}</h3>
              <p>{form.holderAddress}</p>
              <ul>{review.selected.map(p => <li key={p.id}>{p.policyNumber} · {p.lines?.filter(Boolean).join(", ")}</li>)}</ul>
              {editor.replaces && <p>Reason for replacement · {form.reason}</p>}
              <p>Issuing as <strong>{review.issuer}</strong> · {settings}</p>
              {review.notes.map(note => <p className="coi-info" key={note}>{note}</p>)}
              <AiFilledList fields={review.applied} />
              <label className="coi-confirm"><Input type="checkbox" checked={confirmed} disabled={!!busy}
                onChange={e => setConfirmed(e.target.checked)} />
                I reviewed the holder, policies, dates, limits, description, signature and any suggested fields.
              </label>
              {notice}
              <div className="coi-actions">
                <Button variant="link" disabled={!!busy} onClick={back}>{editor.resume ? "Back" : "Edit details"}</Button>
                <Button variant="primary" disabled={!!busy || !ready || !confirmed} onClick={issue}>
                  {busy ? "Issuing…" : "Issue reviewed certificate"}
                </Button>
              </div>
              <small>Issuing saves the numbered PDF. Email is a separate step.</small>
            </section>
          </div>}
        </div>}
        {!editor && notice}
        {success && <p className="coi-success" role="status">{success}</p>}
        <div className="coi-heading"><h3>Certificate history</h3>
          {busy === "Checking upload" && <span role="status">Checking upload…</span>}
        </div>
        {!history.loaded ? <p>Loading…</p> : !certs.length && !history.error ?
          <p className="muted small">No certificates issued.</p> :
          <div className="table-wrap">
            <Table>
              <thead><tr>
                <SortTh label="Cert #" colKey="number" sortKey={sortKey} dir={dir} onToggle={toggle} />
                <SortTh label="Holder" colKey="holder" sortKey={sortKey} dir={dir} onToggle={toggle} />
                <SortTh label="Form" colKey="form" sortKey={sortKey} dir={dir} onToggle={toggle} />
                <SortTh label="Issued" colKey="issued" sortKey={sortKey} dir={dir} onToggle={toggle} />
                <SortTh label="By" colKey="by" sortKey={sortKey} dir={dir} onToggle={toggle} />
                <th>Actions</th>
              </tr></thead>
              <tbody>{sorted.map(c => {
                const prior = certs.find(row => row.id === c.replacesCertificateId);
                const replacement = certs.find(row => row.s3Key && row.replacesCertificateId === c.id);
                return <tr key={c.id}>
                  <td><strong>{c.certificateNumber || "—"}</strong>
                    {!c.s3Key && <small className="coi-pending">Unfinished</small>}
                    {replacement && <small>Replaced by {replacement.certificateNumber}</small>}
                    {prior && <small>{c.s3Key ? "Replaces" : "For"} {prior.certificateNumber} · {c.replacementReason}</small>}
                  </td>
                  <td className="coi-holder">{c.holderName}</td>
                  <td><span className="badge gray">{c.formType === "ACORD_25" ? "ACORD 25" : c.formType || "ACORD 25"}</span></td>
                  <td className="coi-date">{c.s3Key ? fmtDate(c.issuedAt?.slice(0, 10)) : "—"}</td>
                  <td className="coi-by">{c.issuedBy || "—"}</td>
                  <td><div className="coi-row-actions">
                    {c.s3Key ? <>
                      <Button variant="link" onClick={() => setPreview(c)}>Preview</Button>
                      <Button variant="link" onClick={() => void downloadPdf(c)}>Download</Button>
                      <BusinessDraftButton accountId={account.id} kind="CERTIFICATE" recordId={c.id} label="Prepare email in Front"
                        disabled={!!busy || !ready} />
                      <Button variant="link" disabled={!!busy || !!editor || !ready} onClick={() => start({ reused: c })}>Reuse details</Button>
                      <Button variant="link" disabled={!!busy || !!editor || !ready} onClick={() => start({ replaces: c })}>Create replacement</Button>
                    </> : c.issuedByUserId && c.issuedByUserId !== profile.userId ?
                      <span className="muted small">Waiting for {c.issuedBy || "the issuing user"}</span> :
                      <Button variant="secondary" disabled={!!busy || !!editor || !ready} onClick={() => resume(c)}>Resume</Button>}
                  </div></td>
                </tr>;
              })}</tbody>
            </Table>
          </div>}
      </>}
      {preview?.s3Key && <FilePreviewModal s3Key={preview.s3Key} name={`ACORD 25 — ${preview.holderName}.pdf`} onClose={() => setPreview(null)} />}
    </div>
  );
}
